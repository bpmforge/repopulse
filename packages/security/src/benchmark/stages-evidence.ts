// W22-02: the judge's evidence for the staged benchmark, built from each suite
// tree exactly as a scan builds it: the scan-time packet (capturePackets) and
// the code map's view (buildCodeIndex + the fact pack, read through the same
// selection the stored map uses). Run the benchmark with and without it to
// measure what the packer changes.
import { buildCodeIndex } from '../index/code-index.js';
import { capturePackets } from '../index/capture.js';
import { extractFacts, type CodeFact } from '../index/facts.js';
import { graphContextFromIndex } from '../index/graph-context.js';
import type { BenchFinding } from './match.js';
import type { JudgeEvidence } from './stages.js';

export function suiteEvidence(opts: { facts: boolean; log?: (line: string) => void }): {
  label: string;
  of: (items: { finding: BenchFinding; treeDir: string }[]) => Promise<(JudgeEvidence | null)[]>;
} {
  const log = opts.log ?? (() => {});
  return {
    label: `scan-time packet + code map${opts.facts ? ' + fact pack' : ''}`,
    async of(items) {
      const out: (JudgeEvidence | null)[] = items.map(() => null);
      const byTree = new Map<string, number[]>();
      items.forEach((it, i) => byTree.set(it.treeDir, [...(byTree.get(it.treeDir) ?? []), i]));
      for (const [dir, idx] of byTree) {
        const started = Date.now();
        const index = await buildCodeIndex(dir);
        let facts: CodeFact[] = [];
        if (opts.facts) {
          const run = await extractFacts({ targetDir: dir });
          facts = run.facts;
          if (run.status !== 'succeeded') log(`facts ${dir}: ${run.reason ?? run.status}`);
        }
        const packets = await capturePackets(
          dir,
          idx.map((i) => {
            const f = items[i]!.finding;
            return { file: f.file, lineStart: f.lineStart, lineEnd: f.lineEnd };
          }),
        );
        for (const [k, i] of idx.entries()) {
          const f = items[i]!.finding;
          out[i] = {
            packet: packets[k] ?? null,
            graph: await graphContextFromIndex(index, facts, { file: f.file, line: f.lineStart }),
          };
        }
        log(
          `evidence ${dir}: ${idx.length} findings, ${index.files.length} files, ${facts.length} facts, ${Date.now() - started} ms`,
        );
      }
      return out;
    },
  };
}
