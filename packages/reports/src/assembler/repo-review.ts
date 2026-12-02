import { and, desc, eq, sql } from 'drizzle-orm';
import { core, read, security, type Database } from '@repopulse/shared';
import type { ReportSection } from '../types/index.js';
import { severityWord } from './security-posture.js';

// Repository review (W30-17, PRODUCT_REVIEW_2026-12-01): one report for one
// repository that joins security, performance, code health, AI slop and model
// cost, built only from stored findings and registers.
//
// Three parts, in the order a reader needs them: a short answer, the top items
// per area, and an ordered plan. Every statement is a table row that links to
// what it rests on: a finding (`findingIdColumn`) or the list or register that
// holds the measure (`rowHrefs`). The one summary line restates counts that
// the areas table carries row by row.
//
// NO GRADE (N-9). No health score, no letter, no pass/fail: the areas carry
// counts and the plan carries an order, and both say what they are made of.

export interface RepoReviewParams {
  workspaceId: number;
  repoId: number;
  snapshotAt: Date;
}

export type ReviewArea = 'security' | 'performance' | 'model_cost' | 'health' | 'slop';

/** Plan order when the risk engine has not separated two findings. */
export const AREA_ORDER: readonly ReviewArea[] = [
  'security',
  'performance',
  'model_cost',
  'health',
  'slop',
];

export const AREA_LABEL: Record<ReviewArea, string> = {
  security: 'Security',
  performance: 'Performance',
  model_cost: 'Model cost',
  health: 'Code health',
  slop: 'AI slop',
};

/** The Findings list filters that show one area's open findings. */
function areaHref(area: ReviewArea, repoId: number): string {
  const base = `/findings?repos=${repoId}`;
  switch (area) {
    case 'security':
      return `${base}&dimension_group=security`;
    case 'performance':
      return `${base}&dimension=performance`;
    case 'model_cost':
      return `${base}&q=bpm-perf-ai-`;
    case 'slop':
      return `${base}&dimension=slop`;
    case 'health':
      // Code health spans several dimensions (code health, logging, tests,
      // best practices, registers); the repository's whole list holds them.
      return base;
  }
}

const SECURITY_DIMENSIONS = [
  'secrets',
  'dependency',
  'sast',
  'iac',
  'chain',
  'compound',
  'security',
];

/** The area a finding counts under. Model-cost rules are performance rules with their own area. */
export function areaOf(f: { dimension: string; ruleId: string | null }): ReviewArea {
  if (f.ruleId?.startsWith('bpm-perf-ai-')) return 'model_cost';
  if (SECURITY_DIMENSIONS.includes(f.dimension)) return 'security';
  if (f.dimension === 'performance') return 'performance';
  if (f.dimension === 'slop' || f.dimension === 'ai_slop') return 'slop';
  return 'health';
}

const BAND_RANK: Record<string, number> = { act: 0, schedule: 1, track: 2 };

export interface ReviewFinding {
  id: number;
  dimension: string;
  ruleId: string | null;
  severity: number;
  title: string;
  file: string | null;
  lineStart: number | null;
  recommendation: string;
  effectiveRisk: number | null;
  riskBand: string | null;
  model: boolean;
}

/**
 * The plan's order: the risk engine's band first, then area (security before
 * the rest), then priced risk, severity, and the id so ties never move.
 */
export function planOrder(a: ReviewFinding, b: ReviewFinding): number {
  const band = (BAND_RANK[a.riskBand ?? ''] ?? 3) - (BAND_RANK[b.riskBand ?? ''] ?? 3);
  if (band !== 0) return band;
  const area = AREA_ORDER.indexOf(areaOf(a)) - AREA_ORDER.indexOf(areaOf(b));
  if (area !== 0) return area;
  const risk = (b.effectiveRisk ?? -1) - (a.effectiveRisk ?? -1);
  if (risk !== 0) return risk;
  if (b.severity !== a.severity) return b.severity - a.severity;
  return a.id - b.id;
}

/** The first sentence of a recommendation, capped: the plan says what to do, the finding says how. */
export function firstStep(recommendation: string): string {
  const first = recommendation.trim().split(/(?<=[.!?])\s/)[0] ?? '';
  return first.length > 160 ? `${first.slice(0, 157)}…` : first;
}

/** Rows read per area: enough for the top three and the plan, bounded on any repository. */
const PER_AREA = 10;
const TOP_PER_AREA = 3;
const PLAN_STEPS = 10;

export async function repoReviewSections(
  db: Database,
  params: RepoReviewParams,
): Promise<ReportSection[]> {
  const { workspaceId, repoId, snapshotAt } = params;
  const [repo] = await db
    .select({ org: core.repos.org, name: core.repos.name })
    .from(core.repos)
    .where(and(eq(core.repos.workspaceId, workspaceId), eq(core.repos.id, repoId)));
  const repoName = repo ? `${repo.org}/${repo.name}` : `repository ${repoId}`;

  const area = sql<string>`case
    when ${read.findings.ruleId} like 'bpm-perf-ai-%' then 'model_cost'
    when ${read.findings.dimension} in (${sql.raw(SECURITY_DIMENSIONS.map((d) => `'${d}'`).join(', '))}) then 'security'
    when ${read.findings.dimension} = 'performance' then 'performance'
    when ${read.findings.dimension} in ('slop', 'ai_slop') then 'slop'
    else 'health' end`;
  // Open at the pin, active rules only: a shadow rule's guess is not a plan item.
  const scope = sql`${read.findings.workspaceId} = ${workspaceId}
    and ${read.findings.repoId} = ${repoId}
    and ${read.findings.status} in ('open', 'confirmed')
    and ${read.findings.experimental} = false
    and ${read.findings.firstSeenAt} <= ${snapshotAt.toISOString()}`;

  const counts = await db.execute<{ area: string; open: number; act: number; model: number }>(sql`
    select ${area} as area,
      count(*)::int as open,
      count(*) filter (where ${read.findings.riskBand} = 'act')::int as act,
      count(*) filter (where ${read.findings.analysisRunId} is not null)::int as model
    from ${read.findings}
    where ${scope}
    group by 1`);

  const ranked = await db.execute<{
    id: number;
    dimension: string;
    rule_id: string | null;
    severity: number;
    title: string;
    file: string | null;
    line_start: number | null;
    recommendation: string;
    effective_risk: string | null;
    risk_band: string | null;
    model: boolean;
  }>(sql`
    select id, dimension, rule_id, severity, title, file, line_start, recommendation,
      effective_risk, risk_band, model
    from (
      select ${read.findings.id} as id, ${read.findings.dimension} as dimension,
        ${read.findings.ruleId} as rule_id, ${read.findings.severity} as severity,
        ${read.findings.title} as title, ${read.findings.file} as file,
        ${read.findings.lineStart} as line_start,
        ${read.findings.recommendation} as recommendation,
        ${read.findings.effectiveRisk} as effective_risk, ${read.findings.riskBand} as risk_band,
        (${read.findings.analysisRunId} is not null) as model,
        row_number() over (
          partition by ${area}
          order by case ${read.findings.riskBand} when 'act' then 0 when 'schedule' then 1 when 'track' then 2 else 3 end,
            ${read.findings.effectiveRisk} desc nulls last, ${read.findings.severity} desc, ${read.findings.id}
        ) as n
      from ${read.findings}
      where ${scope}
    ) ranked
    where n <= ${PER_AREA}`);

  const findings: ReviewFinding[] = [...ranked].map((r) => ({
    id: Number(r.id),
    dimension: r.dimension,
    ruleId: r.rule_id,
    severity: Number(r.severity),
    title: r.title,
    file: r.file,
    lineStart: r.line_start === null ? null : Number(r.line_start),
    recommendation: r.recommendation,
    effectiveRisk: r.effective_risk === null ? null : Number(r.effective_risk),
    riskBand: r.risk_band,
    model: r.model === true,
  }));
  const byArea = new Map<ReviewArea, ReviewFinding[]>();
  for (const f of [...findings].sort(planOrder)) {
    const a = areaOf(f);
    byArea.set(a, [...(byArea.get(a) ?? []), f]);
  }
  const countOf = new Map([...counts].map((c) => [c.area as ReviewArea, c]));
  const total = [...counts].reduce((n, c) => n + Number(c.open), 0);
  const act = [...counts].reduce((n, c) => n + Number(c.act), 0);
  const plan = [...findings].sort(planOrder).slice(0, PLAN_STEPS);

  const sections: ReportSection[] = [];

  // 1. The short answer.
  sections.push({
    kind: 'summary',
    id: 'review_answer',
    markdown:
      total === 0
        ? `**${repoName}** has no open findings from active rules at this snapshot. That is a statement about what has been scanned; the coverage of each area is in the table below.`
        : `**${repoName}**: ${total} open ${total === 1 ? 'finding' : 'findings'}, ${act} in the risk engine's act band. ` +
          (plan[0] ? `Start with **${plan[0].title}** (step 1 of the plan). ` : '') +
          'Each area below links to its findings, and each plan step to the finding behind it. ' +
          'No grade: the order is the plan, the counts are what it rests on.',
  });

  // 2. The areas, then the top items in each.
  sections.push({
    kind: 'table',
    id: 'review_areas',
    columns: ['Area', 'Open', 'Act now', 'Raised by a model', 'First item', 'Finding #'],
    findingIdColumn: 5,
    rows: AREA_ORDER.map((a) => {
      const c = countOf.get(a);
      const first = byArea.get(a)?.[0];
      return [
        AREA_LABEL[a],
        Number(c?.open ?? 0),
        Number(c?.act ?? 0),
        Number(c?.model ?? 0),
        first?.title ?? 'None open',
        first?.id ?? null,
      ];
    }),
    rowHrefs: AREA_ORDER.map((a) => areaHref(a, repoId)),
  });

  for (const a of AREA_ORDER) {
    const top = (byArea.get(a) ?? []).slice(0, TOP_PER_AREA);
    sections.push(
      top.length > 0
        ? {
            kind: 'table',
            id: `review_top_${a}`,
            columns: ['Finding #', 'Finding', 'Where', 'Severity', 'Risk band'],
            findingIdColumn: 0,
            rows: top.map((f) => [
              f.id,
              f.title,
              f.file ? `${f.file}${f.lineStart ? `:${f.lineStart}` : ''}` : '',
              severityWord(f.severity),
              f.riskBand ?? 'not priced',
            ]),
          }
        : {
            kind: 'no_data',
            id: `review_top_${a}`,
            reason: `No open ${AREA_LABEL[a].toLowerCase()} findings from active rules at this snapshot. If nothing in this area has run on ${repoName}, its scanner coverage is on the Security and Code Health tabs.`,
          },
    );
  }

  // 3. The AI register (W30-05): what AI the repository uses, beside what it costs.
  const [inventory] = await db
    .select({
      status: security.aiInventories.status,
      commitSha: security.aiInventories.commitSha,
      entries: security.aiInventories.entries,
      createdAt: security.aiInventories.createdAt,
    })
    .from(security.aiInventories)
    .where(
      and(
        eq(security.aiInventories.workspaceId, workspaceId),
        eq(security.aiInventories.repoId, repoId),
        sql`${security.aiInventories.createdAt} <= ${snapshotAt.toISOString()}`,
      ),
    )
    .orderBy(desc(security.aiInventories.createdAt))
    .limit(1);
  if (inventory && inventory.status === 'succeeded' && inventory.entries.length > 0) {
    const kinds = new Map<string, Set<string>>();
    for (const e of inventory.entries) {
      const kind = String(e.kind ?? 'other');
      kinds.set(kind, (kinds.get(kind) ?? new Set()).add(String(e.name ?? '')));
    }
    const kindOrder = ['sdk', 'model', 'mcp', 'agent', 'prompt'];
    const kindLabel: Record<string, string> = {
      sdk: 'AI SDKs',
      model: 'Models named in code',
      mcp: 'MCP servers',
      agent: 'Agent frameworks and files',
      prompt: 'Prompt files',
    };
    const rows = [...kinds.entries()].sort(
      (x, y) => kindOrder.indexOf(x[0]) - kindOrder.indexOf(y[0]),
    );
    sections.push({
      kind: 'table',
      id: 'review_ai_inventory',
      columns: ['What', 'Count', 'Names'],
      rows: rows.map(([k, names]) => [
        kindLabel[k] ?? k,
        names.size,
        [...names].sort().slice(0, 6).join(', ') + (names.size > 6 ? ', …' : ''),
      ]),
      rowHrefs: rows.map(() => `/repos/${repoId}/security`),
    });
  } else {
    sections.push({
      kind: 'no_data',
      id: 'review_ai_inventory',
      reason:
        inventory?.status === 'failed'
          ? 'The last AI inventory of this repository failed, so what AI it uses is not known.'
          : inventory
            ? 'The AI inventory found no AI SDKs, models, MCP servers, agents or prompt files.'
            : 'This repository has not been inventoried for AI use yet (it runs with the next security scan).',
    });
  }

  // 4. The ordered plan.
  sections.push(
    plan.length > 0
      ? {
          kind: 'table',
          id: 'review_plan',
          columns: ['Step', 'Area', 'What to do', 'Finding', 'Finding #'],
          findingIdColumn: 4,
          rows: plan.map((f, i) => [
            i + 1,
            AREA_LABEL[areaOf(f)],
            firstStep(f.recommendation) || f.title,
            f.title,
            f.id,
          ]),
        }
      : {
          kind: 'no_data',
          id: 'review_plan',
          reason: 'Nothing to plan: no open findings from active rules at this snapshot.',
        },
  );

  return sections;
}
