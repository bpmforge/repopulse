// The model side of the staged benchmark (W22-10): the product's own judge and
// specialist review, called through the analysis gateway exactly as a scan
// calls them, one finding or one file at a time.
import { runSpecialists, type AnalysisGateway, type SpecialistId } from '@repopulse/analysis';
import { runTriage } from '../triage/run.js';
import type { TriageCandidate } from '../triage/types.js';
import type { BenchFinding } from './match.js';
import type { HuntFinding, JudgeEvidence, JudgeVerdict, StageModel } from './stages.js';

/** The areas the hunt asks: the ones whose findings the corpus has labels for. */
export const HUNT_SPECIALISTS: readonly SpecialistId[] = ['security', 'performance', 'ai_slop'];

const meta = { repoId: '0', prNumber: 0, initiator: 'bench-stages' };

/** A benchmark rule finding as the judge's candidate, the shape a scan hands it. */
export function benchTriageCandidate(
  f: BenchFinding,
  source: string,
  evidence?: JudgeEvidence | null,
): TriageCandidate {
  const quote = source
    .split('\n')
    .slice(f.lineStart - 1, f.lineEnd)
    .join('\n')
    .slice(0, 600);
  return {
    finding: {
      dedupKey: benchKey(f),
      scannerKey: f.dimension,
      ruleId: f.ruleId,
      title: f.ruleId,
      dimension: f.dimension,
      file: f.file,
      lineStart: f.lineStart,
      lineEnd: f.lineEnd,
      evidenceQuote: quote,
      cwe: f.cwe,
    },
    reachability: { tier: null },
    source,
    effectiveRisk: 5,
    ...(evidence ? { packet: evidence.packet, graph: evidence.graph } : {}),
  };
}

/** One finding's identity across the benchmark tools. */
export const benchKey = (f: BenchFinding): string =>
  `${f.suite}/${f.tree}/${f.file}:${f.lineStart}:${f.ruleId}`;

export function gatewayStageModel(opts: {
  gateway: AnalysisGateway;
  model: string;
  contextWindow?: number | null;
}): StageModel {
  return {
    model: opts.model,
    async judge(f: BenchFinding, source: string, evidence): Promise<JudgeVerdict> {
      const result = await runTriage([benchTriageCandidate(f, source, evidence)], {
        gateway: opts.gateway,
        limit: 1,
        contextWindow: opts.contextWindow ?? null,
        meta,
      });
      const p = result.proposals[0];
      if (!p) {
        const why = result.rejections[0];
        throw new Error(`no verdict${why ? `: ${JSON.stringify(why).slice(0, 200)}` : ''}`);
      }
      return p.verdict;
    },
    async hunt(file): Promise<HuntFinding[]> {
      const run = await runSpecialists(
        { kind: 'file', path: file.path, content: file.content },
        {
          gateway: opts.gateway,
          only: [...HUNT_SPECIALISTS],
          force: true,
          prTitle: 'benchmark file',
          meta,
          contextWindowFor: () => opts.contextWindow ?? null,
        },
      );
      if (run.findings.length === 0 && run.failures.length > 0) {
        throw new Error(
          `every area failed: ${run.failures.map((x) => JSON.stringify(x).slice(0, 120)).join('; ')}`,
        );
      }
      return run.findings.map((x) => ({
        lineStart: x.line_range[0],
        lineEnd: x.line_range[1],
        dimension: x.dimension,
        cwe: null,
      }));
    },
  };
}
