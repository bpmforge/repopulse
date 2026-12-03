// The model side of the batch agreement check (W30-08): the judge's own
// packing and batched call (packTriageBatch, runTriageBatch), and a hit whose
// part of a batched answer was rejected asked again alone, as a judge run does.
import type { AnalysisGateway } from '@repopulse/analysis';
import { packTriageBatch, runTriageBatch } from '../triage/batch.js';
import type { TriageCandidate } from '../triage/types.js';
import type { BatchJudge } from './batch-agreement.js';
import { benchTriageCandidate } from './stages-model.js';
import type { JudgeVerdict } from './stages.js';

const meta = { repoId: '0', prNumber: 0, initiator: 'bench-batch-agreement' };

export function gatewayBatchJudge(opts: {
  gateway: AnalysisGateway;
  contextWindow?: number | null;
}): BatchJudge {
  const contextWindow = opts.contextWindow ?? null;
  return async (group, batchSize) => {
    const candidates = group.map((g) => benchTriageCandidate(g.finding, g.source));
    const verdict = new Map<string, JudgeVerdict>();
    let calls = 0;
    const ask = async (pending: TriageCandidate[], size: number): Promise<TriageCandidate[]> => {
      const again: TriageCandidate[] = [];
      let left = pending;
      while (left.length > 0) {
        const plan = packTriageBatch(left, { contextWindow, maxHits: size });
        left = plan.left;
        const r = await runTriageBatch(plan, { gateway: opts.gateway, meta });
        calls += r.calls;
        for (const p of r.proposals) verdict.set(p.dedupKey, p.verdict);
        if (r.batched) {
          const rejected = new Set(r.rejections.map((x) => x.dedupKey));
          again.push(
            ...plan.hits.map((h) => h.candidate).filter((c) => rejected.has(c.finding.dedupKey)),
          );
        }
      }
      return again;
    };
    const retry = await ask(candidates, batchSize);
    if (retry.length > 0) await ask(retry, 1);
    return {
      verdicts: candidates.map((c) => verdict.get(c.finding.dedupKey) ?? null),
      calls,
    };
  };
}
