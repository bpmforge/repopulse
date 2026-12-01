// The gateway the benchmark CLIs use (W22-10, W30-08), with the egress audit
// the product requires (NFR-9).
//
// A model off the operator's network is refused unless every call is audited
// first (gateway/index.ts withEgressAudit). The product writes the audit to
// Postgres; a benchmark run on a laptop has no database, so it writes the same
// rows (attempted, then succeeded / failed / denied; hashes and byte counts,
// never content) to a JSON-lines file. A write that fails still refuses the
// call, as in the product. Nothing here skips the audit.
import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import {
  createAnalysisGateway,
  createEgressAuditor,
  type AnalysisGateway,
  type EgressAuditRow,
} from '@repopulse/analysis';

export interface BenchModelFlags {
  /** Claude Code CLI model alias (haiku, sonnet...): the claude_cli transport. */
  cli?: string | undefined;
  /** Or an OpenAI-compatible endpoint and model id. */
  baseUrl?: string | undefined;
  model?: string | undefined;
  /** Name of the environment variable holding that endpoint's API key. */
  apiKeyEnv?: string | undefined;
  contextWindow?: number | undefined;
  concurrency: number;
  /** JSON-lines file the egress audit rows go to. */
  egressLog: string;
}

/** One audit row per line; throws (so the call is refused) if it cannot write. */
export function fileEgressWriter(file: string): (row: EgressAuditRow) => Promise<void> {
  mkdirSync(path.dirname(file), { recursive: true });
  return async (row) => {
    appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), ...row }) + '\n');
  };
}

export function benchGateway(f: BenchModelFlags): { gateway: AnalysisGateway; label: string } {
  const model = f.cli ?? f.model;
  if (!model || (!f.cli && !f.baseUrl))
    throw new Error('need --cli <model> or --base-url and --model');
  const window = f.contextWindow !== undefined ? { contextWindow: f.contextWindow } : {};
  const key = f.apiKeyEnv ? process.env[f.apiKeyEnv] : undefined;
  const gateway = createAnalysisGateway({
    hosts: [
      f.cli
        ? {
            baseUrl: 'https://api.anthropic.com',
            modelSlot: f.cli,
            providerId: 1,
            name: `Claude Code CLI (${f.cli})`,
            transport: 'claude_cli' as const,
            ...window,
          }
        : {
            baseUrl: f.baseUrl!,
            modelSlot: model,
            providerId: 1,
            name: model,
            ...window,
            ...(key ? { auth: { apiKey: key } } : {}),
          },
    ],
    concurrencyCap: f.concurrency,
    egressAuditor: createEgressAuditor({ write: fileEgressWriter(f.egressLog) }),
    // The benchmark is not a workspace: ids 0 mark its rows as a bench run.
    resolveAuditIds: async () => ({ workspaceId: 0, repoId: 0 }),
  });
  return { gateway, label: f.cli ? `${f.cli} (Claude Code CLI)` : model };
}

export function flag(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
}

/** The model flags both bench CLIs take. */
export function benchModelFlags(
  argv: string[],
  out: string,
  contextWindow?: number,
): BenchModelFlags {
  return {
    cli: flag(argv, 'cli'),
    baseUrl: flag(argv, 'base-url'),
    model: flag(argv, 'model'),
    apiKeyEnv: flag(argv, 'api-key-env'),
    concurrency: Number(flag(argv, 'concurrency') ?? 4),
    egressLog: path.resolve(flag(argv, 'egress-log') ?? path.join(out, 'egress-audit.jsonl')),
    ...(contextWindow !== undefined ? { contextWindow } : {}),
  };
}
