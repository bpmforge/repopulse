import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAnalysisGateway } from '@repopulse/analysis';
import { prepareBenchmark } from './run.js';
import { gatewayStageModel } from './stages-model.js';
import { renderStages, runStages } from './stages.js';

// Staged accuracy (W22-10): rules alone, + AI judge, + AI hunt, per language.
//
//   pnpm --filter @repopulse/security bench:stages --cli haiku
//       the customer-supplied Claude Code CLI (must be installed and signed in)
//   pnpm --filter @repopulse/security bench:stages --base-url <url> --model <id> [--api-key-env NAME]
//       any OpenAI-compatible endpoint
//   ... [--concurrency 4] [--hunt-max-per-suite N] [--no-yaml] [--yaml-bin <path>] [--out <dir>]
//
// Cloud models only for now (Brad, 2026-12-01: local-model evals dropped).
// Writes docs/benchmarks/stages.{json,md}. Needs the YAML engine (opengrep) on
// PATH for the rules stage to match the published benchmark; without it the
// fast lane alone runs and the report says so through its rule counts.

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

function flag(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
}

async function main(argv: string[]): Promise<number> {
  const cli = flag(argv, 'cli');
  const baseUrl = flag(argv, 'base-url');
  const model = cli ?? flag(argv, 'model');
  if (!model || (!cli && !baseUrl)) {
    console.error(
      'usage: bench:stages (--cli <model> | --base-url <url> --model <id> [--api-key-env NAME]) [--concurrency N] [--hunt-max-per-suite N] [--no-yaml] [--yaml-bin P] [--out DIR]',
    );
    return 2;
  }
  const out = path.resolve(flag(argv, 'out') ?? path.join(REPO_ROOT, 'docs/benchmarks'));
  const concurrency = Number(flag(argv, 'concurrency') ?? 4);
  const huntMax = flag(argv, 'hunt-max-per-suite');
  const keyEnv = flag(argv, 'api-key-env');
  const yamlBin = flag(argv, 'yaml-bin');

  const gateway = createAnalysisGateway({
    hosts: [
      cli
        ? {
            baseUrl: 'https://api.anthropic.com',
            modelSlot: cli,
            providerId: 1,
            name: `Claude Code CLI (${cli})`,
            transport: 'claude_cli' as const,
          }
        : {
            baseUrl: baseUrl!,
            modelSlot: model,
            providerId: 1,
            name: model,
            ...(keyEnv && process.env[keyEnv] ? { auth: { apiKey: process.env[keyEnv] } } : {}),
          },
    ],
    concurrencyCap: concurrency,
  });

  const prep = prepareBenchmark({
    yaml: !argv.includes('--no-yaml'),
    ...(yamlBin ? { yamlBin } : {}),
  });
  console.error(
    `rules: ${prep.findings.length} findings (${prep.fastRules} fast-lane rules, yaml ${prep.yaml.status})`,
  );
  const report = await runStages(
    { suites: prep.suites, findings: prep.findings, match: prep.match },
    gatewayStageModel({ gateway, model: cli ? `${cli} (Claude Code CLI)` : model }),
    { concurrency, ...(huntMax ? { huntMaxFiles: Number(huntMax) } : {}) },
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
