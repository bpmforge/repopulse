// Merge duplicate AI findings before the second model checks them (W30-11).
//
// The specialists read overlapping windows, and a combined review asks several
// checklists at once, so the same problem can come back two or three times:
// same file, overlapping lines, same area, worded a little differently. Each
// copy cost a verify call and showed up as its own finding. They are merged
// into one here, BEFORE verification and before they are stored: the most
// severe (then most confident) copy leads, the merged finding takes the
// highest severity of the group, and every other copy's evidence quote is kept
// on it (`also`) so nothing a model pointed at is lost.

export interface MergeableFinding {
  dimension: string;
  severity: number;
  confidence: number;
  file: string;
  line_range: [number, number];
  title: string;
  evidence_quote: string;
}

/** A copy folded into another finding: what it quoted and where. */
export interface MergedQuote {
  title: string;
  evidence_quote: string;
  line_range: [number, number];
}

export type Merged<T> = T & { also?: MergedQuote[] };

const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * Groups by file and area; within a group, findings whose line ranges overlap
 * (directly or through another finding of the group) are one. Order of the
 * result follows the first appearance of each group's lead in the input.
 */
export function mergeDuplicateFindings<T extends MergeableFinding>(
  findings: readonly T[],
): { findings: Merged<T>[]; before: number; after: number } {
  const groups = new Map<string, { f: T; i: number }[]>();
  findings.forEach((f, i) => {
    const k = `${f.file}\u0000${f.dimension}`;
    const g = groups.get(k);
    if (g) g.push({ f, i });
    else groups.set(k, [{ f, i }]);
  });
  const out: { lead: number; finding: Merged<T> }[] = [];
  for (const g of groups.values()) {
    const sorted = [...g].sort(
      (a, b) => a.f.line_range[0] - b.f.line_range[0] || a.f.line_range[1] - b.f.line_range[1],
    );
    let cluster: { f: T; i: number }[] = [];
    let end = Number.NEGATIVE_INFINITY;
    const flush = () => {
      if (cluster.length === 0) return;
      const lead = [...cluster].sort(
        (a, b) => b.f.severity - a.f.severity || b.f.confidence - a.f.confidence || a.i - b.i,
      )[0]!;
      const seen = new Set([norm(lead.f.evidence_quote)]);
      const also: MergedQuote[] = [];
      for (const c of cluster) {
        if (c === lead) continue;
        const q = norm(c.f.evidence_quote);
        if (seen.has(q)) continue;
        seen.add(q);
        also.push({
          title: c.f.title,
          evidence_quote: c.f.evidence_quote,
          line_range: c.f.line_range,
        });
      }
      const finding: Merged<T> = {
        ...lead.f,
        severity: Math.max(...cluster.map((c) => c.f.severity)),
        ...(also.length > 0 ? { also } : {}),
      };
      out.push({ lead: Math.min(...cluster.map((c) => c.i)), finding });
      cluster = [];
    };
    for (const x of sorted) {
      const [start, stop] = x.f.line_range;
      if (cluster.length > 0 && start > end) flush();
      cluster.push(x);
      end = cluster.length === 1 ? stop : Math.max(end, stop);
    }
    flush();
  }
  out.sort((a, b) => a.lead - b.lead);
  return { findings: out.map((o) => o.finding), before: findings.length, after: out.length };
}
