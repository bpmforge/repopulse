import { and, asc, desc, eq, gte, inArray, isNotNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  PROOF_LEVEL_LABEL,
  PROOF_LEVEL_SENTENCE,
  core,
  facts,
  proofLevelOf,
  read,
  security,
  type Database,
} from '@repopulse/shared';
import {
  SCANNER_DEFAULTS,
  isEnabled,
  keptFixId,
  listScanners,
  reportTestResult,
  resolvePatchTarget,
} from '@repopulse/security';
import { prFindings, severityLabel } from '../pulls/new-findings.js';

// The four read tools of the MCP endpoint (W30-01).
//
// Every function here takes the caller's scope: one workspace and the
// repositories the token names. Every query is filtered on both (Law 5); a
// repository or finding outside them is answered exactly like one that does
// not exist, so a caller cannot learn what other tenants or repositories hold.
// Everything is read from our own database (C1): no forge call, no model call,
// and nothing is written anywhere (D9a).

export interface McpScope {
  workspaceId: number;
  /** The repositories the token may read. */
  repoIds: readonly number[];
  /** W30-25: the token's id, named on a test result it reports. */
  tokenId?: number;
}

/** A tool answer: either the data, or a plain-language reason it has none. */
export type ToolAnswer = { ok: true; data: unknown } | { ok: false; reason: string };

const LIVE = ['open', 'confirmed'];
const EVIDENCE_CHARS = 1200;
const DAY_MS = 86_400_000;

/** The repository a `repo` argument names ("org/name" or an id), within the scope. */
export async function resolveRepo(
  db: Database,
  scope: McpScope,
  repo: string,
): Promise<{ id: number; name: string } | null> {
  const trimmed = repo.trim();
  const asId = /^\d+$/.test(trimmed) ? Number(trimmed) : null;
  const slash = trimmed.indexOf('/');
  const rows = await db
    .select({ id: core.repos.id, org: core.repos.org, name: core.repos.name })
    .from(core.repos)
    .where(
      and(
        eq(core.repos.workspaceId, scope.workspaceId),
        inArray(core.repos.id, [...scope.repoIds]),
        asId !== null
          ? eq(core.repos.id, asId)
          : slash > 0
            ? and(
                eq(core.repos.org, trimmed.slice(0, slash)),
                eq(core.repos.name, trimmed.slice(slash + 1)),
              )
            : eq(core.repos.name, trimmed),
      ),
    )
    .limit(2);
  // A bare name two organisations share is ambiguous: refuse rather than guess.
  if (rows.length !== 1) return null;
  const r = rows[0]!;
  return { id: r.id, name: `${r.org}/${r.name}` };
}

const noRepo = (repo: string): ToolAnswer => ({
  ok: false,
  reason: `No repository "${repo}" that this token can read. Use "org/name" as Repo Pulse shows it.`,
});

/** Newest kept fix per finding, as words (W30-23). */
async function fixesFor(
  db: Database,
  workspaceId: number,
  findingIds: number[],
): Promise<Map<number, { proof_level: string; proof: string }>> {
  const out = new Map<number, { proof_level: string; proof: string }>();
  if (findingIds.length === 0) return out;
  const rows = await db
    .select({
      findingId: read.verifiedPatches.findingId,
      status: read.verifiedPatches.status,
      proofLevel: read.verifiedPatches.proofLevel,
    })
    .from(read.verifiedPatches)
    .where(
      and(
        eq(read.verifiedPatches.workspaceId, workspaceId),
        eq(read.verifiedPatches.status, 'verified'),
        inArray(read.verifiedPatches.findingId, findingIds),
      ),
    )
    .orderBy(desc(read.verifiedPatches.id));
  for (const r of rows) {
    const level = proofLevelOf(r);
    if (level && !out.has(r.findingId)) {
      out.set(r.findingId, { proof_level: level, proof: PROOF_LEVEL_LABEL[level] });
    }
  }
  return out;
}

interface FindingRow {
  id: number;
  title: string;
  severity: number;
  dimension: string;
  ruleId: string | null;
  scannerKey: string | null;
  file: string | null;
  lineStart: number | null;
  lineEnd: number | null;
  evidence: string;
  recommendation: string;
  verifyStatus: string;
  riskBand: string | null;
  status: string;
  experimental: boolean;
}

const FINDING_COLUMNS = {
  id: read.findings.id,
  title: read.findings.title,
  severity: read.findings.severity,
  dimension: read.findings.dimension,
  ruleId: read.findings.ruleId,
  scannerKey: read.findings.scannerKey,
  file: read.findings.file,
  lineStart: read.findings.lineStart,
  lineEnd: read.findings.lineEnd,
  evidence: read.findings.evidence,
  recommendation: read.findings.recommendation,
  verifyStatus: read.findings.verifyStatus,
  riskBand: read.findings.riskBand,
  status: read.findings.status,
  experimental: read.findings.experimental,
};

function findingOut(
  f: FindingRow,
  fix: { proof_level: string; proof: string } | undefined,
): Record<string, unknown> {
  return {
    id: f.id,
    title: f.title,
    severity: severityLabel(f.severity),
    dimension: f.dimension,
    rule_id: f.ruleId,
    scanner: f.scannerKey,
    file: f.file,
    line_start: f.lineStart,
    line_end: f.lineEnd,
    evidence:
      f.evidence.length > EVIDENCE_CHARS ? `${f.evidence.slice(0, EVIDENCE_CHARS)}…` : f.evidence,
    suggested_fix: f.recommendation,
    status: f.status,
    // A second model's verdict on the finding, when one ran.
    verify_status: f.verifyStatus,
    risk_band: f.riskBand,
    shadow_rule: f.experimental,
    fix: fix ?? null,
  };
}

export interface FindingsArgs {
  repo: string;
  file?: string | undefined;
  pull_request?: number | undefined;
  commit?: string | undefined;
  include_shadow?: boolean | undefined;
  limit?: number | undefined;
}

/** Open findings in a repository: in one file, one pull request, or seen at one commit. */
export async function findingsTool(
  db: Database,
  scope: McpScope,
  args: FindingsArgs,
): Promise<ToolAnswer> {
  const repo = await resolveRepo(db, scope, args.repo);
  if (!repo) return noRepo(args.repo);
  const limit = Math.min(Math.max(args.limit ?? 50, 1), 200);
  const shadow = args.include_shadow === true;

  if (args.pull_request !== undefined) {
    const pr = await prFindings(db, {
      workspaceId: scope.workspaceId,
      repoId: repo.id,
      prNumber: args.pull_request,
      newOnly: true,
      includeExperimental: shadow,
      cursor: null,
      limit,
    });
    if (!pr) {
      return {
        ok: false,
        reason: `Repo Pulse has no pull request #${args.pull_request} in ${repo.name}.`,
      };
    }
    const items = args.file ? pr.items.filter((i) => i.file === args.file) : pr.items;
    return {
      ok: true,
      data: {
        repository: repo.name,
        pull_request: pr.pull,
        head_scanned: pr.head.scanned,
        scanners_pending: pr.head.pending,
        findings: items.map((i) => ({
          id: i.id,
          title: i.title,
          severity: i.severity_label,
          dimension: i.dimension,
          rule_id: i.rule_id,
          scanner: i.scanner_key,
          file: i.file,
          line_start: i.line_start,
          line_end: i.line_end,
          evidence: i.evidence,
          suggested_fix: i.suggested_fix,
          status: i.status,
          verify_status: i.verify_status,
          seen_at_head: i.seen_at_head,
          shadow_rule: i.experimental,
          fix: i.fix ? { proof_level: i.fix.proof_level, proof: i.fix.proof } : null,
        })),
        more: pr.next_cursor !== null,
      },
    };
  }

  const filters = [
    eq(read.findings.workspaceId, scope.workspaceId),
    eq(read.findings.repoId, repo.id),
    inArray(read.findings.status, LIVE),
    ...(shadow ? [] : [eq(read.findings.experimental, false)]),
    ...(args.file !== undefined ? [eq(read.findings.file, args.file)] : []),
  ];
  let base = db.select(FINDING_COLUMNS).from(read.findings).$dynamic();
  if (args.commit !== undefined) {
    const sha = args.commit.trim().toLowerCase();
    if (!/^[0-9a-f]{7,40}$/.test(sha)) {
      return { ok: false, reason: 'commit must be a hexadecimal commit SHA (7 to 40 characters).' };
    }
    // Seen by a scan at that commit: the run that raised it, or the last run
    // that saw it again. Matched on a prefix so a short SHA works.
    base = base.innerJoin(
      security.scanRuns,
      and(
        eq(security.scanRuns.workspaceId, scope.workspaceId),
        sql`${security.scanRuns.id} in (${read.findings.scanRunId}, ${read.findings.lastSeenScanRunId})`,
        sql`${security.scanRuns.commitSha} like ${`${sha}%`}`,
      ),
    );
  }
  const rows = await base
    .where(and(...filters))
    .orderBy(
      sql`${read.findings.effectiveRisk} desc nulls last`,
      desc(read.findings.severity),
      asc(read.findings.id),
    )
    .limit(limit + 1);
  const unique = [...new Map(rows.map((r) => [r.id, r])).values()];
  const page = unique.slice(0, limit);
  const fixes = await fixesFor(
    db,
    scope.workspaceId,
    page.map((r) => r.id),
  );
  return {
    ok: true,
    data: {
      repository: repo.name,
      ...(args.file !== undefined ? { file: args.file } : {}),
      ...(args.commit !== undefined ? { commit: args.commit } : {}),
      findings: page.map((r) => findingOut(r, fixes.get(r.id))),
      more: unique.length > limit,
      note:
        page.length === 0
          ? 'No open findings match. That means none were raised, not that the code was checked: see repo_rules for what runs on this repository.'
          : undefined,
    },
  };
}

/** The proven fix for one finding, with its level of proof in words. */
export async function verifiedPatchTool(
  db: Database,
  scope: McpScope,
  args: { finding_id: number },
): Promise<ToolAnswer> {
  const [finding] = await db
    .select({ id: read.findings.id, repoId: read.findings.repoId, file: read.findings.file })
    .from(read.findings)
    .where(
      and(
        eq(read.findings.workspaceId, scope.workspaceId),
        eq(read.findings.id, args.finding_id),
        inArray(read.findings.repoId, [...scope.repoIds]),
      ),
    )
    .limit(1);
  if (!finding)
    return { ok: false, reason: `No finding ${args.finding_id} that this token can read.` };

  // Only kept fixes: a draft the re-scan rejected is never handed out.
  const [patch] = await db
    .select()
    .from(read.verifiedPatches)
    .where(
      and(
        eq(read.verifiedPatches.workspaceId, scope.workspaceId),
        eq(read.verifiedPatches.findingId, finding.id),
        eq(read.verifiedPatches.status, 'verified'),
        isNotNull(read.verifiedPatches.diff),
      ),
    )
    .orderBy(desc(read.verifiedPatches.id))
    .limit(1);
  if (!patch) {
    return {
      ok: true,
      data: {
        finding_id: finding.id,
        status: 'none',
        note: 'Repo Pulse has no proven fix for this finding. A person can ask for one on the finding page.',
      },
    };
  }
  const level = proofLevelOf(patch) ?? 'rule_cleared';
  const target = await resolvePatchTarget(db, scope.workspaceId, finding.id);
  const current = target.ok && target.commitSha === patch.commitSha;
  const base = (finding.file ?? 'fix').split('/').pop() ?? 'fix';
  const filename = `repopulse-finding-${finding.id}-${base.replace(/[^A-Za-z0-9._-]/g, '_')}.patch`;
  return {
    ok: true,
    data: {
      finding_id: finding.id,
      status: current ? 'ready' : 'stale',
      proof: { level, label: PROOF_LEVEL_LABEL[level], sentence: PROOF_LEVEL_SENTENCE[level] },
      commit_sha: patch.commitSha,
      file: finding.file,
      filename,
      diff: patch.diff,
      apply: `Save the diff as ${filename} and run: git apply ${filename} (from the repository root). Repo Pulse does not apply it for you.`,
      note: current
        ? undefined
        : 'This fix was made against an older scan of the file; it may need a rebase or a small edit.',
    },
  };
}

/** What runs on a repository, and the rules that hold findings open in it today. */
export async function repoRulesTool(
  db: Database,
  scope: McpScope,
  args: { repo: string },
): Promise<ToolAnswer> {
  const repo = await resolveRepo(db, scope, args.repo);
  if (!repo) return noRepo(args.repo);

  const stored = await db
    .select({
      key: security.repoScannerConfig.scannerKey,
      enabled: security.repoScannerConfig.enabled,
    })
    .from(security.repoScannerConfig)
    .where(
      and(
        eq(security.repoScannerConfig.workspaceId, scope.workspaceId),
        eq(security.repoScannerConfig.repoId, repo.id),
      ),
    );
  const byKey = new Map(stored.map((r) => [r.key, r]));
  const keys = [
    ...new Set([...SCANNER_DEFAULTS.map((d) => d.key), ...listScanners().map((s) => s.key)]),
  ].sort();
  const scanners = keys.map((key) => ({
    key,
    enabled: isEnabled(key, byKey.get(key)),
    why: SCANNER_DEFAULTS.find((d) => d.key === key)?.rationale ?? null,
  }));

  // The rules with open findings here, most first: what this repository is
  // held to in practice, and how each finding is fixed.
  const counts = await db
    .select({
      scannerKey: read.findings.scannerKey,
      ruleId: read.findings.ruleId,
      dimension: read.findings.dimension,
      experimental: read.findings.experimental,
      open: sql<number>`count(*)::int`,
      title: sql<string>`(array_agg(${read.findings.title} order by ${read.findings.id} desc))[1]`,
      fix: sql<string>`(array_agg(${read.findings.recommendation} order by ${read.findings.id} desc))[1]`,
    })
    .from(read.findings)
    .where(
      and(
        eq(read.findings.workspaceId, scope.workspaceId),
        eq(read.findings.repoId, repo.id),
        inArray(read.findings.status, LIVE),
      ),
    )
    // Findings with no rule id (a checklist or AI review) are grouped by
    // scanner and area, so they still show what the repository is held to.
    .groupBy(
      read.findings.scannerKey,
      read.findings.ruleId,
      read.findings.dimension,
      read.findings.experimental,
    )
    .orderBy(desc(sql`count(*)`), asc(read.findings.ruleId))
    .limit(60);

  const custom = await db
    .select({ ruleId: security.ruleRegistry.ruleId, status: security.ruleRegistry.status })
    .from(security.ruleRegistry)
    .where(
      and(
        eq(security.ruleRegistry.workspaceId, scope.workspaceId),
        inArray(security.ruleRegistry.status, ['active', 'candidate']),
      ),
    )
    .orderBy(asc(security.ruleRegistry.ruleId));

  const rule = (r: (typeof counts)[number]) => ({
    rule_id: r.ruleId,
    scanner: r.scannerKey,
    dimension: r.dimension,
    open_findings: r.open,
    example: r.title,
    how_to_fix: r.fix,
  });
  return {
    ok: true,
    data: {
      repository: repo.name,
      scanners,
      rules_with_open_findings: counts.filter((r) => !r.experimental).map(rule),
      // Measured but not yet counted: a rule earns its place on its record.
      shadow_rules: counts.filter((r) => r.experimental).map(rule),
      workspace_rules: custom.map((r) => ({
        rule_id: r.ruleId,
        status: r.status === 'active' ? 'enforced' : 'shadow (measured, not counted)',
      })),
      note: 'Write code these rules would not flag. A shadow rule is still being measured: its findings do not count yet.',
    },
  };
}

/** How risky a file is to change: churn, owners, open findings and past ones. */
export async function riskContextTool(
  db: Database,
  scope: McpScope,
  args: { repo: string; file: string; now?: Date },
): Promise<ToolAnswer> {
  const repo = await resolveRepo(db, scope, args.repo);
  if (!repo) return noRepo(args.repo);
  const now = args.now ?? new Date();
  const since = new Date(now.getTime() - 90 * DAY_MS);

  const [churn] = await db
    .select({
      commits: sql<number>`count(distinct ${facts.commits.id})::int`,
      lines: sql<number>`coalesce(sum(${facts.commitFiles.additions} + ${facts.commitFiles.deletions}), 0)::int`,
      last: sql<string | null>`max(${facts.commits.authoredAt})`,
    })
    .from(facts.commitFiles)
    .innerJoin(facts.commits, eq(facts.commitFiles.commitId, facts.commits.id))
    .where(
      and(
        eq(facts.commitFiles.workspaceId, scope.workspaceId),
        eq(facts.commitFiles.repoId, repo.id),
        eq(facts.commitFiles.path, args.file),
        eq(facts.commits.isMerge, false),
        gte(facts.commits.authoredAt, since),
      ),
    );

  const author = alias(core.identities, 'author');
  const owner = alias(core.identities, 'owner');
  const owners = await db
    .select({
      login: owner.forgeLogin,
      lines: sql<number>`sum(${facts.commitFiles.additions} + ${facts.commitFiles.deletions})::int`,
    })
    .from(facts.commitFiles)
    .innerJoin(facts.commits, eq(facts.commitFiles.commitId, facts.commits.id))
    .innerJoin(author, eq(facts.commits.authorIdentityId, author.id))
    .innerJoin(
      owner,
      and(
        eq(owner.id, sql`coalesce(${author.mergedIntoId}, ${author.id})`),
        eq(owner.workspaceId, scope.workspaceId),
      ),
    )
    .where(
      and(
        eq(facts.commitFiles.workspaceId, scope.workspaceId),
        eq(facts.commitFiles.repoId, repo.id),
        eq(facts.commitFiles.path, args.file),
        eq(facts.commits.isMerge, false),
        eq(author.isBot, false),
        eq(owner.isBot, false),
      ),
    )
    .groupBy(owner.id, owner.forgeLogin)
    .orderBy(desc(sql`sum(${facts.commitFiles.additions} + ${facts.commitFiles.deletions})`))
    .limit(5);
  const ownerTotal = owners.reduce((s, o) => s + (o.lines ?? 0), 0);

  const byStatus = await db
    .select({
      status: read.findings.status,
      severity: read.findings.severity,
      n: sql<number>`count(*)::int`,
    })
    .from(read.findings)
    .where(
      and(
        eq(read.findings.workspaceId, scope.workspaceId),
        eq(read.findings.repoId, repo.id),
        eq(read.findings.file, args.file),
        eq(read.findings.experimental, false),
      ),
    )
    .groupBy(read.findings.status, read.findings.severity);
  const open: Record<string, number> = {};
  let fixedBefore = 0;
  let dismissed = 0;
  for (const r of byStatus) {
    if (LIVE.includes(r.status)) {
      const k = severityLabel(r.severity);
      open[k] = (open[k] ?? 0) + r.n;
    } else if (r.status === 'resolved') fixedBefore += r.n;
    else dismissed += r.n;
  }
  const [band] = await db
    .select({ band: read.findings.riskBand })
    .from(read.findings)
    .where(
      and(
        eq(read.findings.workspaceId, scope.workspaceId),
        eq(read.findings.repoId, repo.id),
        eq(read.findings.file, args.file),
        inArray(read.findings.status, LIVE),
        eq(read.findings.experimental, false),
        isNotNull(read.findings.effectiveRisk),
      ),
    )
    .orderBy(sql`${read.findings.effectiveRisk} desc`)
    .limit(1);

  const [prs] = await db
    .select({ n: sql<number>`count(distinct ${facts.prFiles.pullRequestId})::int` })
    .from(facts.prFiles)
    .innerJoin(facts.pullRequests, eq(facts.prFiles.pullRequestId, facts.pullRequests.id))
    .where(
      and(
        eq(facts.prFiles.workspaceId, scope.workspaceId),
        eq(facts.prFiles.repoId, repo.id),
        eq(facts.prFiles.path, args.file),
        gte(facts.pullRequests.createdAt, since),
      ),
    );

  const known = (churn?.commits ?? 0) > 0 || owners.length > 0 || byStatus.length > 0;
  return {
    ok: true,
    data: {
      repository: repo.name,
      file: args.file,
      churn_90_days: {
        commits: churn?.commits ?? 0,
        lines_changed: churn?.lines ?? 0,
        last_changed: churn?.last ? new Date(churn.last).toISOString() : null,
        pull_requests: prs?.n ?? 0,
      },
      owners: owners.map((o) => ({
        login: o.login,
        share: ownerTotal === 0 ? 0 : Math.round(((o.lines ?? 0) / ownerTotal) * 100) / 100,
      })),
      open_findings: open,
      highest_open_risk_band: band?.band ?? null,
      past_findings: { fixed: fixedBefore, dismissed },
      note: known
        ? undefined
        : 'Repo Pulse has no history for this path: it may be new, renamed, or not on the default branch.',
    },
  };
}

/** What a change would add: the worker's check, through the caller's scope. */
export async function checkDiffTool(
  db: Database,
  scope: McpScope,
  args: { repo: string; diff: string; base_commit?: string | undefined },
  runCheck: (job: {
    kind: 'check_diff';
    workspaceId: number;
    repoId: number;
    diff: string;
    baseCommit?: string;
  }) => Promise<unknown>,
): Promise<ToolAnswer> {
  const repo = await resolveRepo(db, scope, args.repo);
  if (!repo) return noRepo(args.repo);
  let result: unknown;
  try {
    result = await runCheck({
      kind: 'check_diff',
      workspaceId: scope.workspaceId,
      repoId: repo.id,
      diff: args.diff,
      ...(args.base_commit !== undefined ? { baseCommit: args.base_commit } : {}),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      reason: /timed out|timeout/i.test(message)
        ? 'The check took longer than two minutes, so there is no answer. Ask again with a smaller change.'
        : 'The check could not run: the Repo Pulse worker did not answer.',
    };
  }
  const r = result as { ok: boolean; reason?: string } & Record<string, unknown>;
  if (!r.ok) return { ok: false, reason: r.reason ?? 'The check could not run.' };
  const data: Record<string, unknown> = { repository: repo.name, ...r };
  delete data['ok'];
  return { ok: true, data };
}

/**
 * verify_fix (W30-03): a fix a coding agent wrote, proven or not by the same
 * re-scan Repo Pulse's own fixes go through. The finding must be one the token
 * can read. The attempt is kept against the finding as submitted by an agent;
 * nothing is applied to any repository (D9a).
 */
export async function verifyFixTool(
  db: Database,
  scope: McpScope,
  args: {
    finding_id: number;
    diff?: string | undefined;
    test_result?:
      { before: 'pass' | 'fail'; after: 'pass' | 'fail'; commit_sha: string } | undefined;
  },
  runCheck: (job: {
    kind: 'verify_fix';
    workspaceId: number;
    findingId: number;
    diff: string;
  }) => Promise<unknown>,
): Promise<ToolAnswer> {
  if (args.diff === undefined && args.test_result === undefined) {
    return { ok: false, reason: 'Send a diff to prove, or a test_result for a kept fix.' };
  }
  if (args.diff !== undefined && Buffer.byteLength(args.diff, 'utf8') > VERIFY_FIX_MAX_BYTES) {
    return {
      ok: false,
      reason: 'The patch is larger than 256 KB; send the change for this one finding only.',
    };
  }
  const [finding] = await db
    .select({ id: read.findings.id })
    .from(read.findings)
    .where(
      and(
        eq(read.findings.workspaceId, scope.workspaceId),
        eq(read.findings.id, args.finding_id),
        inArray(read.findings.repoId, [...scope.repoIds]),
      ),
    )
    .limit(1);
  if (!finding)
    return { ok: false, reason: `No finding ${args.finding_id} that this token can read.` };
  // W30-25: the customer's run of the test shipped with a kept fix. Repo Pulse
  // runs nothing (N-2); it records what the agent's own run reported.
  if (args.test_result !== undefined) {
    const t = args.test_result;
    const target = await resolvePatchTarget(db, scope.workspaceId, finding.id);
    if (!target.ok) return { ok: false, reason: target.reason };
    const patchId = await keptFixId(db, scope.workspaceId, finding.id, target.commitSha);
    if (patchId === null) {
      return { ok: false, reason: 'This finding has no kept fix to report a test result for.' };
    }
    const reported = await reportTestResult(db, {
      workspaceId: scope.workspaceId,
      patchId,
      before: t.before,
      after: t.after,
      commitSha: t.commit_sha.toLowerCase(),
      reportedBy: scope.tokenId !== undefined ? `mcp_token:${scope.tokenId}` : 'mcp',
      via: 'mcp',
    });
    if (!reported.ok) return { ok: false, reason: reported.reason };
    return {
      ok: true,
      data: {
        finding_id: finding.id,
        test_result: { counts: reported.record.counts, reason: reported.record.reason },
        proof: {
          level: reported.proofLevel,
          label: PROOF_LEVEL_LABEL[reported.proofLevel],
          sentence: PROOF_LEVEL_SENTENCE[reported.proofLevel],
        },
      },
    };
  }
  const diff = args.diff!;
  let result: unknown;
  try {
    result = await runCheck({
      kind: 'verify_fix',
      workspaceId: scope.workspaceId,
      findingId: finding.id,
      diff,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      reason: /timed out|timeout/i.test(message)
        ? 'The re-scan took longer than two minutes, so there is no answer. Ask again.'
        : 'The re-scan could not run: the Repo Pulse worker did not answer.',
    };
  }
  const r = result as { ok: boolean; reason?: string } & Record<string, unknown>;
  if (!r.ok) return { ok: false, reason: r.reason ?? 'The re-scan could not run.' };
  const data: Record<string, unknown> = { ...r, submitted_by: 'agent' };
  delete data['ok'];
  return { ok: true, data };
}

const VERIFY_FIX_MAX_BYTES = 256 * 1024;

/**
 * package_check (W30-04): is this package real, safe and current. Answered by
 * the worker from the databases deploy/scan-db-sync.sh synced; no network call
 * at request time. Not tied to a repository, so any mcp:read token may ask.
 */
export async function packageCheckTool(
  scope: McpScope,
  args: { ecosystem: string; name: string; version?: string | undefined },
  runCheck: (job: {
    kind: 'package_check';
    workspaceId: number;
    ecosystem: string;
    name: string;
    version?: string;
  }) => Promise<unknown>,
): Promise<ToolAnswer> {
  let result: unknown;
  try {
    result = await runCheck({
      kind: 'package_check',
      workspaceId: scope.workspaceId,
      ecosystem: args.ecosystem,
      name: args.name,
      ...(args.version !== undefined ? { version: args.version } : {}),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      reason: /timed out|timeout/i.test(message)
        ? 'The package check took longer than two minutes, so there is no answer. Ask again.'
        : 'The package check could not run: the Repo Pulse worker did not answer.',
    };
  }
  const r = result as { ok: boolean; reason?: string } & Record<string, unknown>;
  if (!r.ok) return { ok: false, reason: r.reason ?? 'The package check could not run.' };
  const data: Record<string, unknown> = { ...r };
  delete data['ok'];
  return { ok: true, data };
}
