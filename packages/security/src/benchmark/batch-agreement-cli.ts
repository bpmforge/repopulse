import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderBatchAgreement, runBatchAgreement } from './batch-agreement.js';
import { gatewayBatchJudge } from './batch-agreement-model.js';
import { benchGateway, benchModelFlags, flag } from './bench-gateway.js';
import { prepareBenchmark } from './run.js';

// Judge verdicts at batch 4 vs a larger batch (W30-08), on the benchmark's rule findings.
//
//   pnpm --filter @repopulse/security bench:batch-agreement --cli haiku
//   pnpm --filter @repopulse/security bench:batch-agreement --base-url <url> --model <id> [--api-key-env NAME]
//   ... [--small 4] [--large 16] [--context-window 200000] [--max-findings N]
//       [--concurrency 4] [--no-yaml] [--yaml-bin <path>] [--out <dir>]
//
// Writes docs/benchmarks/judge-batch.{json,md}. Cloud models only for now. Each
// call off the network is audited first (NFR-9), to <out>/egress-audit.jsonl.

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

async function main(argv: string[]): Promise<number> {
  const out = path.resolve(flag(argv, 'out') ?? path.join(REPO_ROOT, 'docs/benchmarks'));
  const contextWindow = Number(flag(argv, 'context-window') ?? 200_000);
  const flags = benchModelFlags(argv, out, contextWindow);
  if (!flags.cli && !(flags.baseUrl && flags.model)) {
    console.error(
      'usage: bench:batch-agreement (--cli <model> | --base-url <url> --model <id> [--api-key-env NAME]) [--small N] [--large N] [--context-window N] [--max-findings N] [--concurrency N] [--no-yaml] [--yaml-bin P] [--out DIR] [--egress-log FILE]',
    );
    return 2;
  }
  const small = Number(flag(argv, 'small') ?? 4);
  const large = Number(flag(argv, 'large') ?? 16);
  const maxFindings = flag(argv, 'max-findings');
  const yamlBin = flag(argv, 'yaml-bin');
  const { gateway, label } = benchGateway(flags);

  const prep = prepareBenchmark({
    yaml: !argv.includes('--no-yaml'),
    ...(yamlBin ? { yamlBin } : {}),
  });
  const report = await runBatchAgreement(
    { suites: prep.suites, findings: prep.findings, match: prep.match },
    gatewayBatchJudge({ gateway, contextWindow }),
    {
      model: label,
      sizes: [small, large],
      concurrency: flags.concurrency,
      ...(maxFindings ? { maxFindings: Number(maxFindings) } : {}),
    },
  );
  mkdirSync(out, { recursive: true });
  writeFileSync(path.join(out, 'judge-batch.json'), JSON.stringify(report, null, 2) + '\n');
  writeFileSync(path.join(out, 'judge-batch.md'), renderBatchAgreement(report));
  console.log(renderBatchAgreement(report));
  return report.errors.length === 0 ? 0 : 1;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(err);
    process.exit(1);
  },
);
