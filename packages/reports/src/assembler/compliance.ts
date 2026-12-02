import { and, eq, gte, inArray, isNotNull, lte } from 'drizzle-orm';
import { core, read, security, type Database } from '@repopulse/shared';
import { SECURITY_DIMENSIONS } from '@repopulse/insights';
import type { ReportSection } from '../types/index.js';
import {
  COMPLIANCE_MAPPING_VERSION,
  FRAMEWORKS,
  cwesOfFinding,
  mapFramework,
  type Framework,
  type MappedFinding,
  type RequirementRow,
} from '../compliance/map.js';
import type { SecurityPostureParams } from './security-posture.js';

// Compliance sections of the Security Posture pack (W30-19, REPORTS.md §9).
//
// One section per framework, listing open findings and findings fixed in the
// window by requirement. Read by auditors, so the rule of the whole report
// applies twice over: a requirement nothing assessed says "not assessed" and
// why, and one with no findings says "no open findings", never "passed".

const STATUS_WORD: Record<RequirementRow['status'], string> = {
  open_findings: 'open findings',
  no_open_findings: 'no open findings',
  not_assessed: 'not assessed',
};

const ids = (list: number[]) => (list.length === 0 ? '—' : list.map((i) => `#${i}`).join(', '));

function unmappedLine(n: number): string {
  if (n === 0) return '';
  return n === 1
    ? ' 1 finding in scope carries no CWE and is not mapped to any requirement.'
    : ` ${n} findings in scope carry no CWE and are not mapped to any requirement.`;
}

/** The sections for every framework, from rows already read. Pure. */
export function complianceSectionsFrom(args: {
  findings: readonly MappedFinding[];
  /** Scanner key → repositories in scope it completed a run over. */
  ranRepos: ReadonlyMap<string, number>;
  repoCount: number;
  frameworks?: readonly Framework[];
}): ReportSection[] {
  const ran = new Set([...args.ranRepos].filter(([, n]) => n > 0).map(([k]) => k));
  const by = (keys: string[]) =>
    keys.length === 0
      ? '—'
      : keys.map((k) => `${k} (${args.ranRepos.get(k) ?? 0} of ${args.repoCount})`).join(', ');
  const unmapped = args.findings.filter((f) => cwesOfFinding(f).length === 0);
  const sections: ReportSection[] = [];
  for (const fw of args.frameworks ?? FRAMEWORKS) {
    const rows = mapFramework(fw, args.findings, ran);
    const count = (s: RequirementRow['status']) => rows.filter((r) => r.status === s).length;
    // ASVS has 286 requirements; listing the unassessed ones as rows would
    // bury the ones with findings. They are named, by id, under the table.
    const compact = fw.key === 'asvs_403';
    const shown = compact ? rows.filter((r) => r.status !== 'not_assessed') : rows;
    const hidden = compact ? rows.filter((r) => r.status === 'not_assessed') : [];
    sections.push({
      kind: 'summary',
      id: `compliance_${fw.key}_summary`,
      markdown: [
        `**${fw.name}.** ${rows.length} requirements: ${count('open_findings')} with open findings, ${count('no_open_findings')} with no open findings, ${count('not_assessed')} not assessed.`,
        '',
        `"No open findings" means the scanners that check a requirement ran and raised nothing that is still open. It is not a pass: a scan checks the weakness classes its rules know, not the requirement as an auditor would. "Not assessed" means nothing Repo Pulse ships checked it.`,
        '',
        `Mapping: ${fw.source} Findings are joined to requirements by CWE (${COMPLIANCE_MAPPING_VERSION}).${unmappedLine(unmapped.length)}`,
      ].join('\n'),
    });
    sections.push(
      shown.length > 0
        ? {
            kind: 'table',
            id: `compliance_${fw.key}`,
            columns: [
              'Requirement',
              ...(compact ? ['Level'] : []),
              'Title',
              'Status',
              'Open findings',
              'Fixed in window',
              'Assessed by',
            ],
            rows: shown.map((r) => [
              r.id,
              ...(compact ? [r.level ? `L${r.level}` : '—'] : []),
              r.title.length > 140 ? `${r.title.slice(0, 137)}…` : r.title,
              r.status === 'not_assessed'
                ? `not assessed: ${r.notAssessedWhy}`
                : STATUS_WORD[r.status],
              ids(r.open),
              ids(r.fixed),
              by(r.assessedBy),
            ]),
          }
        : {
            kind: 'no_data',
            id: `compliance_${fw.key}`,
            reason: `No ${fw.name} requirement was assessed: none of the scanners that check its weakness classes has completed a run over these repositories. This is an absence of measurement, not a clean result.`,
          },
    );
    if (hidden.length > 0) {
      const byChapter = new Map<string, string[]>();
      const chapterOf = (id: string) => id.split('.')[0]!;
      for (const r of hidden) {
        (
          byChapter.get(chapterOf(r.id)) ?? byChapter.set(chapterOf(r.id), []).get(chapterOf(r.id))!
        ).push(r.id);
      }
      sections.push({
        kind: 'summary',
        id: `compliance_${fw.key}_not_assessed`,
        markdown: [
          `**Not assessed (${hidden.length}).** No scanner Repo Pulse ships checks these requirements, or the ones that do have not run here:`,
          '',
          ...[...byChapter].map(([chapter, list]) => `- ${chapter}: ${list.join(', ')}`),
        ].join('\n'),
      });
    }
  }
  return sections;
}

/** Reads the findings and scan runs in scope, then builds the sections. */
export async function complianceSections(
  db: Database,
  params: SecurityPostureParams,
): Promise<ReportSection[]> {
  const scope = (col: typeof read.findings.repoId | typeof security.scanRuns.repoId) =>
    params.repoIds.length > 0 ? inArray(col, params.repoIds) : undefined;
  const base = and(
    eq(read.findings.workspaceId, params.workspaceId),
    scope(read.findings.repoId),
    inArray(read.findings.dimension, SECURITY_DIMENSIONS),
    // Shadow-rule findings stay out, as everywhere in this report.
    eq(read.findings.experimental, false),
  );
  const cols = {
    id: read.findings.id,
    ruleId: read.findings.ruleId,
    dimension: read.findings.dimension,
  };
  const open = await db
    .select(cols)
    .from(read.findings)
    .where(
      and(
        base,
        inArray(read.findings.status, ['open', 'confirmed']),
        lte(read.findings.firstSeenAt, params.snapshotAt),
      ),
    );
  const fixed = await db
    .select(cols)
    .from(read.findings)
    .where(
      and(
        base,
        eq(read.findings.status, 'resolved'),
        isNotNull(read.findings.statusChangedAt),
        gte(read.findings.statusChangedAt, params.windowStart),
        lte(read.findings.statusChangedAt, params.snapshotAt),
      ),
    );
  const runs = await db
    .selectDistinct({ scannerKey: security.scanRuns.scannerKey, repoId: security.scanRuns.repoId })
    .from(security.scanRuns)
    .where(
      and(
        eq(security.scanRuns.workspaceId, params.workspaceId),
        scope(security.scanRuns.repoId),
        eq(security.scanRuns.status, 'succeeded'),
        isNotNull(security.scanRuns.finishedAt),
        lte(security.scanRuns.finishedAt, params.snapshotAt),
      ),
    );
  const ranRepos = new Map<string, number>();
  for (const r of runs) ranRepos.set(r.scannerKey, (ranRepos.get(r.scannerKey) ?? 0) + 1);
  const repoCount =
    params.repoIds.length > 0
      ? params.repoIds.length
      : (
          await db
            .select({ id: core.repos.id })
            .from(core.repos)
            .where(eq(core.repos.workspaceId, params.workspaceId))
        ).length;
  return complianceSectionsFrom({
    findings: [
      ...open.map((f) => ({ ...f, state: 'open' as const })),
      ...fixed.map((f) => ({ ...f, state: 'fixed' as const })),
    ],
    ranRepos,
    repoCount,
  });
}
