import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AnalysisGateway } from '@repopulse/analysis';
import { PATCH_PROMPT_VERSION } from '../patches/prompt.js';
import { SECOND_CHECK_PROMPT_VERSION, type SecondCheckAsk } from '../patches/second-check.js';
import { benchGateway, benchModelFlags, flag } from './bench-gateway.js';
import { findYamlTool, runYamlPacks, yamlPacks } from './engines.js';
import {
  benchRuleRunner,
  fixCases,
  loadFixPairs,
  mergeFixerReport,
  modelReport,
  pairTree,
  renderFixer,
  runFixer,
  type FixDrafter,
  type FixerReport,
} from './fixer.js';
import { prepareBenchmark } from './run.js';

// The fixer benchmark (W30-26).
//
//   pnpm --filter @repopulse/security bench:fixer --cli haiku [--checker-cli sonnet]
//   pnpm --filter @repopulse/security bench:fixer --base-url <url> --model <id> [--api-key-env NAME]
//       [--checker-base-url <url> --checker-model <id> [--checker-api-key-env NAME]]
//   ... [--max-per-suite 25] [--suites changes,juliet-java,owasp-benchmark,fix-pairs]
//       [--concurrency 2] [--yaml-bin <path>] [--out <dir>] [--egress-log <file>]
//
// Cloud models only (Brad, 2026-12-01). Needs opengrep (or semgrep) on PATH:
// it finds the weaknesses and re-runs the rules on each patch. Juliet and the
// OWASP Benchmark must be prepared first (bench:prepare-juliet,
// bench:prepare-owasp); real CVE pairs by bench:prepare-fix-pairs. Writes
// docs/benchmarks/fixer.{json,md}, replacing only this drafting model's entry,
// so one file carries every model measured. Each model call off the network is
// audited first (NFR-9), to <out>/egress-audit.jsonl by default.

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

function checkerFlags(argv: string[]): string[] {
  // The checker's own flags, renamed to what benchModelFlags reads.
  const out: string[] = [];
  for (const name of ['cli', 'base-url', 'model', 'api-key-env']) {
    const v = flag(argv, `checker-${name}`);
    if (v !== undefined) out.push(`--${name}`, v);
  }
  return out;
}

function gatewayDrafter(gateway: AnalysisGateway, label: string): FixDrafter {
  return {
    model: label,
    async draft(prompt) {
      const c = await gateway.complete(prompt, {
        tier: 'T2',
        maxTokens: 45_000,
        temperature: 0,
        expectJson: true,
        meta: {
          repoId: '0',
          prNumber: 0,
          dimension: 'security',
          checklistVersion: PATCH_PROMPT_VERSION,
          role: 'patch',
          initiator: 'bench-fixer',
        },
      });
      // The report names models by their configured label, not the id the
      // provider returns, so runs of one model line up across provider updates.
      return { text: c.text, model: label };
    },
  };
}

function gatewayChecker(gateway: AnalysisGateway, label: string): SecondCheckAsk {
  return async ({ prompt }) => {
    const c = await gateway.complete(prompt, {
      tier: 'T2',
      maxTokens: 8_000,
      temperature: 0,
      expectJson: true,
      meta: {
        repoId: '0',
        prNumber: 0,
        dimension: 'security',
        checklistVersion: SECOND_CHECK_PROMPT_VERSION,
        role: 'triage',
        initiator: 'bench-fixer',
      },
    });
    return { text: c.text, model: label, connection: label };
  };
}

function headCommit(): string | null {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

async function main(argv: string[]): Promise<number> {
  const out = path.resolve(flag(argv, 'out') ?? path.join(REPO_ROOT, 'docs/benchmarks'));
  const flags = benchModelFlags(argv, out);
  if (!flags.cli && !(flags.baseUrl && flags.model)) {
    console.error(
      'usage: bench:fixer (--cli <model> | --base-url <url> --model <id> [--api-key-env NAME]) [--checker-cli <model> | --checker-base-url <url> --checker-model <id>] [--max-per-suite N] [--suites a,b] [--concurrency N] [--yaml-bin P] [--out DIR] [--egress-log FILE]',
    );
    return 2;
  }
  const yamlBin = flag(argv, 'yaml-bin');
  const tool = findYamlTool(yamlBin);
  if (!tool) {
    console.error('bench:fixer needs opengrep or semgrep on PATH (or --yaml-bin).');
    return 2;
  }
  const { gateway, label } = benchGateway({
    ...flags,
    concurrency: Math.max(flags.concurrency, 2),
  });
  const checkerArgv = checkerFlags(argv);
  const checker =
    checkerArgv.length > 0
      ? benchGateway({ ...benchModelFlags(checkerArgv, out), egressLog: flags.egressLog })
      : null;

  const prep = prepareBenchmark({ yaml: true, ...(yamlBin ? { yamlBin } : {}) });
  const packs = yamlPacks();
  const pairs = loadFixPairs()
    .map((pair) => ({ pair, tree: pairTree(pair) }))
    .filter(
      (p): p is { pair: (typeof p)['pair']; tree: NonNullable<(typeof p)['tree']> } =>
        p.tree !== null,
    );
  const pairFindings =
    pairs.length > 0
      ? runYamlPacks(
          tool,
          pairs.map((p) => p.tree),
          packs,
        ).findings
      : [];
  const only = flag(argv, 'suites')?.split(',');
  const cases = fixCases({
    suites: prep.suites,
    findings: prep.findings,
    match: prep.match,
    yamlRules: new Set(packs.rules.keys()),
    pairs: pairs.map((p) => ({ ...p, findings: pairFindings.filter((f) => f.tree === p.tree.id) })),
    ...(only ? { only } : {}),
    maxPerSuite: Number(flag(argv, 'max-per-suite') ?? 25),
  });
  const notPrepared = prep.suites.filter((s) => !s.prepared).map((s) => s.manifest.id);
  console.error(
    `fixer: ${cases.length} cases (${tool.name} ${tool.version}); not prepared: ${notPrepared.join(', ') || 'none'}; real CVE pairs prepared: ${pairs.length}; egress audit -> ${flags.egressLog}`,
  );

  let done = 0;
  const outcomes = await runFixer(cases, {
    drafter: gatewayDrafter(gateway, label),
    runners: [benchRuleRunner(tool, packs)],
    ...(checker ? { checker: gatewayChecker(checker.gateway, checker.label) } : {}),
    concurrency: flags.concurrency,
    onCase: (o) => console.error(`[${++done}/${cases.length}] ${o.key}: ${o.outcome} (${o.code})`),
  });

  const report = modelReport({
    model: label,
    checker: checker?.label ?? null,
    engine: `${tool.name} ${tool.version}`,
    measured: { date: new Date().toISOString().slice(0, 10), commit: headCommit() },
    outcomes,
  });
  const jsonFile = path.join(out, 'fixer.json');
  const prev = existsSync(jsonFile)
    ? (JSON.parse(readFileSync(jsonFile, 'utf8')) as FixerReport)
    : null;
  const merged = mergeFixerReport(prev, report);
  mkdirSync(out, { recursive: true });
  writeFileSync(jsonFile, JSON.stringify(merged, null, 2) + '\n');
  writeFileSync(path.join(out, 'fixer.md'), renderFixer(merged));
  console.log(renderFixer({ models: [report] }));
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(err);
    process.exit(1);
  },
);
