import { and, eq, inArray, sql } from 'drizzle-orm';
import { core, plans, read, security, type Database } from '@repopulse/shared';

// The Overview's decisions-first blocks (W30-16): what is waiting on a person,
// and what ran and what did not. "Fix first" is the risk engine's own top five
// (GET /risk/top) marked with GET /patches/ready, so it has no query here.
//
// Warehouse-only and bounded: a handful of counts and one DISTINCT ON over
// scan_runs, whatever the size of the workspace. Every query is workspace-
// filtered (Law 5).

export interface DecisionItem {
  key: 'proposed_plan_items' | 'contradicted_findings' | 'rules_to_review' | 'rules_to_demote';
  count: number;
  /** A sentence fragment after the number: "3 plan items proposed, not yet accepted". */
  label: string;
  href: string;
  /** Rule work happens on an admin page; a member sees the count, not a dead link. */
  admin_only: boolean;
}

/** The coverage row for the repository-wide AI review, beside the scanners. */
export const AI_REVIEW_KEY = 'ai_review';

export type CoverageState = 'ran' | 'partial' | 'failed' | 'running' | 'never';

export interface ScannerCoverage {
  scanner_key: string;
  ran: number;
  partial: number;
  failed: number;
  running: number;
  never: number;
  /** Most recent finished run in scope, ISO; null when none finished. */
  last_finished_at: string | null;
}

export interface DecisionsResponse {
  decide: DecisionItem[];
  /** Every open or confirmed finding in scope, of every kind and severity. */
  open_findings: number;
  coverage: {
    repos: number;
    scanners: ScannerCoverage[];
  };
  generated_at: string;
}

/** Which bucket a repository's latest run of one scanner falls in. */
export function coverageStateOf(
  run: { status: string; partial: boolean } | undefined,
): CoverageState {
  if (!run) return 'never';
  if (run.status === 'queued' || run.status === 'running') return 'running';
  if (run.status === 'succeeded') return run.partial ? 'partial' : 'ran';
  return 'failed';
}

export async function collectDecisions(
  db: Database,
  workspaceId: number,
  repoIds: readonly number[],
): Promise<DecisionsResponse> {
  const scoped = repoIds.length > 0;
  const repos = await db
    .select({ id: core.repos.id })
    .from(core.repos)
    .where(
      and(
        eq(core.repos.workspaceId, workspaceId),
        eq(core.repos.isArchived, false),
        scoped ? inArray(core.repos.id, [...repoIds]) : undefined,
      ),
    );
  const ids = repos.map((r) => r.id);

  const [proposed] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(plans.planItems)
    .innerJoin(plans.improvementPlans, eq(plans.improvementPlans.id, plans.planItems.planId))
    .where(
      and(
        eq(plans.planItems.workspaceId, workspaceId),
        eq(plans.improvementPlans.workspaceId, workspaceId),
        eq(plans.planItems.status, 'proposed'),
        eq(plans.improvementPlans.status, 'active'),
        // A plan scoped to any repository in view counts; an org-wide plan
        // (no repos) counts only on the org-wide view.
        scoped
          ? sql`${plans.improvementPlans.repoIds} && ${sql.raw(`ARRAY[${repoIds.join(',')}]::bigint[]`)}`
          : undefined,
      ),
    );

  const findingScope = and(
    eq(read.findings.workspaceId, workspaceId),
    inArray(read.findings.status, ['open', 'confirmed']),
    scoped ? inArray(read.findings.repoId, [...repoIds]) : undefined,
  );
  const [counts] = await db
    .select({
      open: sql<number>`count(*)::int`,
      contradicted: sql<number>`count(*) filter (where ${read.findings.verifyStatus} = 'contradicted')::int`,
    })
    .from(read.findings)
    .where(findingScope);

  // Rule state is per workspace, not per repository.
  const [rules] = await db
    .select({
      proposed: sql<number>`count(*) filter (where ${security.ruleRegistry.status} = 'proposed')::int`,
      demote: sql<number>`count(*) filter (where ${security.ruleRegistry.demotionCandidate})::int`,
    })
    .from(security.ruleRegistry)
    .where(eq(security.ruleRegistry.workspaceId, workspaceId));

  // Labels take the count: "1 finding where…", "2 findings where…".
  const decide: DecisionItem[] = [
    {
      key: 'contradicted_findings' as const,
      count: counts?.contradicted ?? 0,
      label: (n: number) =>
        `${n === 1 ? 'finding' : 'findings'} where a second model disagreed with the first, waiting for a person to decide`,
      href: '/findings?verify_status=contradicted',
      admin_only: false,
    },
    {
      key: 'proposed_plan_items' as const,
      count: proposed?.n ?? 0,
      label: (n: number) =>
        `${n === 1 ? 'plan item' : 'plan items'} proposed, not yet accepted or dismissed`,
      href: '/plans',
      admin_only: false,
    },
    {
      key: 'rules_to_review' as const,
      count: rules?.proposed ?? 0,
      label: (n: number) =>
        `proposed ${n === 1 ? 'rule' : 'rules'} waiting for review in the rule workbench`,
      href: '/admin/rules',
      admin_only: true,
    },
    {
      key: 'rules_to_demote' as const,
      count: rules?.demote ?? 0,
      label: (n: number) =>
        `${n === 1 ? 'rule' : 'rules'} over the false-positive limit, to demote or fix`,
      href: '/admin/rules',
      admin_only: true,
    },
  ]
    .filter((d) => d.count > 0)
    .map((d) => ({ ...d, label: d.label(d.count) }));

  // The latest run of each scanner on each repository in scope.
  const latest =
    ids.length === 0
      ? []
      : await db
          .selectDistinctOn([security.scanRuns.repoId, security.scanRuns.scannerKey], {
            repoId: security.scanRuns.repoId,
            scannerKey: security.scanRuns.scannerKey,
            status: security.scanRuns.status,
            partial: security.scanRuns.partial,
            finishedAt: security.scanRuns.finishedAt,
          })
          .from(security.scanRuns)
          .where(
            and(
              eq(security.scanRuns.workspaceId, workspaceId),
              inArray(security.scanRuns.repoId, ids),
            ),
          )
          .orderBy(
            security.scanRuns.repoId,
            security.scanRuns.scannerKey,
            sql`${security.scanRuns.id} desc`,
          );

  // Scanners switched on for a repository that never ran are "never", not absent.
  const enabled =
    ids.length === 0
      ? []
      : await db
          .select({
            repoId: security.repoScannerConfig.repoId,
            scannerKey: security.repoScannerConfig.scannerKey,
          })
          .from(security.repoScannerConfig)
          .where(
            and(
              eq(security.repoScannerConfig.workspaceId, workspaceId),
              eq(security.repoScannerConfig.enabled, true),
              inArray(security.repoScannerConfig.repoId, ids),
            ),
          );

  // The repository-wide AI review (W25) is coverage too: a model pass that
  // never ran, or failed, is as much a gap as a scanner. Judge runs are not:
  // they re-read findings, not code.
  const aiRuns =
    ids.length === 0
      ? []
      : await db
          .selectDistinctOn([read.aiPassRuns.repoId], {
            repoId: read.aiPassRuns.repoId,
            status: read.aiPassRuns.status,
            finishedAt: read.aiPassRuns.finishedAt,
          })
          .from(read.aiPassRuns)
          .where(
            and(
              eq(read.aiPassRuns.workspaceId, workspaceId),
              inArray(read.aiPassRuns.repoId, ids),
              sql`${read.aiPassRuns.mode} <> 'judge'`,
              sql`${read.aiPassRuns.status} <> 'skipped'`,
            ),
          )
          .orderBy(read.aiPassRuns.repoId, sql`${read.aiPassRuns.id} desc`);
  for (const r of aiRuns) {
    latest.push({
      repoId: r.repoId,
      scannerKey: AI_REVIEW_KEY,
      status: r.status === 'pending' ? 'queued' : r.status,
      partial: false,
      finishedAt: r.finishedAt,
    });
  }

  const keys = [
    ...new Set([...latest.map((r) => r.scannerKey), ...enabled.map((r) => r.scannerKey)]),
  ].sort();
  const runOf = new Map(latest.map((r) => [`${r.repoId}:${r.scannerKey}`, r]));
  const scanners: ScannerCoverage[] = keys.map((key) => {
    const row: ScannerCoverage = {
      scanner_key: key,
      ran: 0,
      partial: 0,
      failed: 0,
      running: 0,
      never: 0,
      last_finished_at: null,
    };
    for (const id of ids) {
      const run = runOf.get(`${id}:${key}`);
      row[coverageStateOf(run)] += 1;
      const at = run?.finishedAt?.toISOString() ?? null;
      if (at && (row.last_finished_at === null || at > row.last_finished_at))
        row.last_finished_at = at;
    }
    return row;
  });

  return {
    decide,
    open_findings: counts?.open ?? 0,
    coverage: { repos: ids.length, scanners },
    generated_at: new Date().toISOString(),
  };
}
