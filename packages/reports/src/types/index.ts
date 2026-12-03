import type { MetricCatalogEntry } from '@repopulse/metrics';

// Report contracts (W5-03) — shapes are docs/design/REPORTS.md §2/§6 verbatim.
// REPORTS.md is law here the way METRICS.md is law for the numbers: if a shape
// needs to change, the doc changes in the same PR.

export type ReportType =
  | 'repo_health'
  | 'org_exec'
  | 'security_posture'
  | 'delivery_dora'
  // W9-06 (FR-REPORTS-8). Renders enriched when the W9 scanners have run and
  // degrades to debt signals when they have not — saying which, rather than
  // letting the reader infer it from empty sections.
  | 'code_health'
  // W30-17: one repository, every area (security, performance, model cost,
  // code health, AI slop) joined into a short answer, top items and a plan.
  // No grade (N-9).
  | 'repo_review';

export interface ReportParams {
  type: ReportType;
  workspaceId: string;
  repoIds: string[];
  windowDays: 7 | 30 | 90 | 365;
  /** "now", resolved ONCE at generation so a regeneration cannot drift. */
  windowEnd: string;
  /**
   * THE determinism pin (§2): assembly reads only metric_snapshot rows with
   * computed_at <= this. Without it, a report regenerated ten minutes later
   * silently includes a newer snapshot and two "identical" reports disagree.
   */
  snapshotAt: string;
  weightsVersion: string;
  /**
   * The workspace's health-score weights, read when Generate was pressed and
   * pinned here (W20-09, UX_TODO ADM-71). The assembler used the code
   * defaults while Overview and the repo pages used the weights an admin saved
   * in Settings, so once anyone changed them a report could score a repository
   * differently from the dashboard for the same window. Optional so a report
   * stored before this field existed still re-renders, with the defaults it
   * was generated under.
   */
  healthWeights?: Record<string, number>;
  catalogVersion: string;
  /**
   * Optional human context captured AT GENERATION and stored with the params
   * (R-A11) — "this quarter includes the payments migration". Part of params
   * rather than a mutable column on purpose: a report is immutable, so an
   * annotation cannot be edited onto one after the fact. Changing the note
   * means generating a new report, which is exactly the guarantee that makes a
   * report quotable.
   */
  annotation?: string;
  /**
   * The workspace's name and who pressed Generate (W20-22, UX_TODO ADM-23 /
   * ADM-66, REPORTS.md §5, FR-REPORTS-6), pinned like the rest so the cover
   * and every PDF page say where the report came from. A scheduled report
   * says "schedule". Optional: reports stored before this have neither.
   */
  workspaceName?: string;
  generatedBy?: string;
}

export interface ScoreBreakdownRow {
  subScore: string;
  input: string;
  rawValue: number | null;
  normalized: number | null;
  weight: number;
  contribution: number;
}

export interface EgressSummary {
  calls: number;
  bytes: number;
  repos: number;
}

export type ReportSection =
  | { kind: 'summary'; id?: string; markdown: string }
  | { kind: 'score_breakdown'; rows: ScoreBreakdownRow[] }
  | {
      kind: 'table';
      id: string;
      columns: string[];
      rows: unknown[][];
      /**
       * W20-15 (UX_TODO X-23): the column holding each row's finding id, on
       * tables whose rows ARE findings. The viewer links that cell to
       * /findings?finding=<id> (absolute, PUBLIC_BASE_URL, in the PDF), so a
       * reader can get from a report row back to the finding.
       */
      findingIdColumn?: number;
      /**
       * W30-17: a link per row to the list or register that holds the row's
       * measure, for rows that are not one finding (an area's counts, an AI
       * inventory line). App-relative (`/findings?repos=3&dimension=slop`);
       * null for a row with nothing to link.
       */
      rowHrefs?: (string | null)[];
    }
  | { kind: 'chart'; id: string; echartsOption: object }
  /**
   * FR-REPORTS-2: sections NEVER render blank. A missing section reads as a
   * rendering bug; a section that says which data is absent and why is
   * information — and it is the difference between "this repo has no findings"
   * and "nothing has analysed this repo yet".
   */
  | { kind: 'no_data'; id: string; reason: string };

export interface ReportDataQuality {
  repoId: string;
  /**
   * `org/name` (W16-05, F11). The Basis table listed repositories by numeric id
   * while the very next paragraph of the same report called one
   * "**acme/infra**" — one document naming the same thing two ways, and the
   * useless way first.
   *
   * Optional so an already-stored report still renders: report data is
   * persisted and re-read (REPORTS.md §3), so a required field would break
   * every report generated before this change.
   */
  repoName?: string;
  phase: string;
  /** True when the window is not fully covered by ingested history. */
  partial: boolean;
  /** Hours between the newest snapshot used and windowEnd — the Basis box's sync lag (§5.2). */
  syncLagHours: number | null;
}

export interface ReportData {
  params: ReportParams;
  /** Ordered per the §1 outlines. */
  sections: ReportSection[];
  appendix: { definitions: MetricCatalogEntry[]; egressSummary?: EgressSummary };
  dataQuality: ReportDataQuality[];
}

export interface ReportAssembler {
  /** Pure warehouse reads, deterministic for identical params. */
  assemble(params: ReportParams): Promise<ReportData>;
}
