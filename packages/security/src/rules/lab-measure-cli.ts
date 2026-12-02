import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { benchGateway, benchModelFlags, flag } from '../benchmark/bench-gateway.js';
import {
  countingGateway,
  deriveLabMeasured,
  judgeLabFinding,
  labApi,
  labMeasuredModule,
  measureRules,
  renderLabMeasured,
  type RuleHits,
} from './lab-measure.js';
import { LAB_MEASURED_MANIFEST } from './lab-measured.data.js';
import { renderRulePrecision } from './rulepack-precision.js';
import { shippedRuleIds } from './shipped-ids.js';

// Rule Lab measurement (W30-29).
//
//   RULE_LAB_EMAIL=... RULE_LAB_PASSWORD=... \
//   pnpm --filter @repopulse/security rule-lab:measure --server https://<lab install> \
//       --results ~/.repopulse-rule-lab/results.json --cli haiku [--max-per-rule 30]
//   pnpm --filter @repopulse/security rule-lab:measure --render-only
//       regenerate docs/benchmarks/rule-precision.md from the committed data
//
// Reads the shadow hits the Lab install holds for the repositories in a Rule
// Lab run's results, judges up to --max-per-rule per rule with the product's
// judge (cloud models only), and writes src/rules/lab-measured.data.ts,
// docs/benchmarks/rule-lab.md and docs/benchmarks/rule-precision.md (every
// shipped rule with its measured precision, published with each release).
// Every model call is audited first (NFR-9).

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../../../..');
const DATA_FILE = path.join(HERE, 'lab-measured.data.ts');
const DOCS = path.join(REPO_ROOT, 'docs/benchmarks');

function writePrecision(manifest = LAB_MEASURED_MANIFEST): void {
  const report = JSON.parse(readFileSync(path.join(DOCS, 'report.json'), 'utf8'));
  writeFileSync(
    path.join(DOCS, 'rule-precision.md'),
    renderRulePrecision({ shipped: [...shippedRuleIds()], report, lab: manifest }),
  );
}

interface LabResults {
  server: string;
  repos: {
    full_name: string;
    scanned_commits: string[];
    rules: { rule_id: string; shadow: number }[];
    error?: string;
  }[];
}

async function main(argv: string[]): Promise<number> {
  if (argv.includes('--render-only')) {
    writePrecision();
    writeFileSync(path.join(DOCS, 'rule-lab.md'), renderLabMeasured(LAB_MEASURED_MANIFEST));
    return 0;
  }
  const server = flag(argv, 'server');
  const resultsFile = flag(argv, 'results');
  const flags = benchModelFlags(argv, DOCS);
  // The Lab account's sign-in, from variables the operator names (default
  // RULE_LAB_EMAIL / RULE_LAB_PASSWORD, as the runner reads): dev tooling, like
  // the bench CLIs' --api-key-env, not configuration of an install.
  const email = process.env[flag(argv, 'email-env') ?? 'RULE_LAB_EMAIL'];
  const password = process.env[flag(argv, 'password-env') ?? 'RULE_LAB_PASSWORD'];
  if (
    !server ||
    !resultsFile ||
    !email ||
    !password ||
    (!flags.cli && !(flags.baseUrl && flags.model))
  ) {
    console.error(
      'usage: rule-lab:measure --server URL --results FILE (--cli <model> | --base-url <url> --model <id>) [--max-per-rule N], with RULE_LAB_EMAIL / RULE_LAB_PASSWORD; or --render-only',
    );
    return 2;
  }
  const maxPerRule = Number(flag(argv, 'max-per-rule') ?? 30);
  const results = JSON.parse(readFileSync(path.resolve(resultsFile), 'utf8')) as LabResults;
  const api = labApi({ server });
  await api.login(email, password);

  // Every shadow rule with hits, and the repositories they are in.
  const byRule = new Map<string, RuleHits>();
  for (const repo of results.repos) {
    if (repo.error) continue;
    const id = await api.repoId(repo.full_name);
    if (id === null) {
      console.error(`${repo.full_name}: not on this install; skipped`);
      continue;
    }
    const at = `${repo.full_name}@${(repo.scanned_commits[0] ?? 'unknown').slice(0, 12)}`;
    for (const r of repo.rules) {
      if (r.shadow === 0) continue;
      const entry = byRule.get(r.rule_id) ?? {
        ruleId: r.rule_id,
        hits: 0,
        repos: [],
        findings: [],
      };
      entry.hits += r.shadow;
      entry.repos.push(at);
      entry.findings.push(...(await api.shadowFindings(id, r.rule_id, maxPerRule)));
      byRule.set(r.rule_id, entry);
    }
  }
  const rules = [...byRule.values()].sort((a, b) => (a.ruleId < b.ruleId ? -1 : 1));
  const { gateway: raw, label } = benchGateway(flags);
  const { gateway, usage } = countingGateway(raw);
  console.error(
    `judging ${rules.length} shadow rules, up to ${maxPerRule} hits each, with ${label}`,
  );
  const entries = await measureRules(rules, (f) => judgeLabFinding(f, gateway), {
    maxPerRule,
    onHit: (rule, v) => console.error(`${rule}: ${v}`),
  });
  const manifest = deriveLabMeasured(entries, {
    date: new Date().toISOString().slice(0, 10),
    server: new URL(server).host,
    judge: {
      model: label,
      calls: usage.calls,
      tokensIn: usage.tokensIn,
      tokensOut: usage.tokensOut,
    },
  });
  writeFileSync(DATA_FILE, labMeasuredModule(manifest));
  writeFileSync(path.join(DOCS, 'rule-lab.md'), renderLabMeasured(manifest));
  writePrecision(manifest);
  console.log(renderLabMeasured(manifest));
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(err);
    process.exit(1);
  },
);
