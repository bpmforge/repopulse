import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { benchGateway, benchModelFlags, flag } from './bench-gateway.js';
import { prepareBenchmark } from './run.js';
import { suiteEvidence } from './stages-evidence.js';
import { gatewayStageModel } from './stages-model.js';
import { renderStages, runStages } from './stages.js';

// Staged accuracy (W22-10): rules alone, + AI judge, + AI hunt, per language.
//
//   pnpm --filter @repopulse/security bench:stages --cli haiku
//       the customer-supplied Claude Code CLI (must be installed and signed in)
//   pnpm --filter @repopulse/security bench:stages --base-url <url> --model <id> [--api-key-env NAME]
//       any OpenAI-compatible endpoint
//   ... [--concurrency 4] [--judge-max-per-suite N] [--hunt-max-per-suite N]
//       [--no-yaml] [--yaml-bin <path>] [--out <dir>] [--egress-log <file>]
//       [--evidence [--no-facts]]   W22-02: give the judge the scan-time packet
//       and the code map (and the fact pack, unless --no-facts), as a scan does;
//       run once without and once with, same --judge-max-per-suite, to compare.
//
// Cloud models only for now (Brad, 2026-12-01: local-model evals dropped).
// Writes docs/benchmarks/stages.{json,md}. Every call to a model off the
// network is audited first (NFR-9), to <out>/egress-audit.jsonl by default
// (gitignored). Needs the YAML engine (opengrep) on PATH for the rules stage
// to match the published benchmark.

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

async function main(argv: string[]): Promise<number> {
  const out = path.resolve(flag(argv, 'out') ?? path.join(REPO_ROOT, 'docs/benchmarks'));
  const flags = benchModelFlags(argv, out);
  if (!flags.cli && !(flags.baseUrl && flags.model)) {
    console.error(
      'usage: bench:stages (--cli <model> | --base-url <url> --model <id> [--api-key-env NAME]) [--concurrency N] [--judge-max-per-suite N] [--hunt-max-per-suite N] [--no-yaml] [--yaml-bin P] [--out DIR] [--egress-log FILE] [--evidence [--no-facts]]',
    );
    return 2;
  }
  const huntMax = flag(argv, 'hunt-max-per-suite');
  const judgeMax = flag(argv, 'judge-max-per-suite');
  const yamlBin = flag(argv, 'yaml-bin');
  const { gateway, label } = benchGateway(flags);

  const prep = prepareBenchmark({
    yaml: !argv.includes('--no-yaml'),
    ...(yamlBin ? { yamlBin } : {}),
  });
  console.error(
    `rules: ${prep.findings.length} findings (${prep.fastRules} fast-lane rules, yaml ${prep.yaml.status}); egress audit -> ${flags.egressLog}`,
  );
  const report = await runStages(
    { suites: prep.suites, findings: prep.findings, match: prep.match },
    gatewayStageModel({ gateway, model: label }),
    {
      concurrency: flags.concurrency,
      ...(huntMax ? { huntMaxFiles: Number(huntMax) } : {}),
      ...(judgeMax ? { judgeMaxPerSuite: Number(judgeMax) } : {}),
      ...(argv.includes('--evidence')
        ? {
            evidence: suiteEvidence({
              facts: !argv.includes('--no-facts'),
              log: (l) => console.error(l),
            }),
          }
        : {}),
    },
  );
  mkdirSync(out, { recursive: true });
  writeFileSync(path.join(out, 'stages.json'), JSON.stringify(report, null, 2) + '\n');
  writeFileSync(path.join(out, 'stages.md'), renderStages(report));
  console.log(renderStages(report));
  return report.complete ? 0 : 1;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(err);
    process.exit(1);
  },
);
