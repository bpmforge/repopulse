import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { and, desc, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { auditLog, core, plans, read, type Database } from '@repopulse/shared';
import { requireAdmin } from '../../lib/rbac.js';
import {
  artifactPresent,
  diffReports,
  removeReportArtifacts,
  uriToPath,
  type ReportData,
  type ReportParams,
  type ReportType,
} from '@repopulse/reports';
import { sendProblem } from '../../lib/problem.js';
import { readWorkspaceSettings } from '../../lib/workspace-settings.js';

// Report Center API (W5-04, FR-REPORTS-1/6/7, REPORTS.md §4).
//
// Downloads stream THROUGH this API behind the session check. Artifacts live on
// a local volume and must never be served from a public static path
// (REPORTS.md §4): a report carries an organisation's delivery data, and a
// guessable URL is a leak no amount of filename entropy fixes.

export interface ReportsRoutesOptions {
  db: Database;
  /** Enqueue onto reports.generate. Injectable so tests run without Redis. */
  enqueueReport?: (data: {
    reportId: number;
    workspaceId: number;
    params: ReportParams;
  }) => Promise<void>;
  /**
   * Repeatable-job seam for scheduled generation (R-A10). BullMQ already
   * stores and lists repeatable jobs, so there is no schedules TABLE — a table
   * would be a second source of truth that can disagree with the scheduler
   * actually holding the timer. Injectable so tests run without Redis.
   */
  schedules?: {
    list: (workspaceId: number) => Promise<
      {
        key: string;
        type: string;
        cadence: string;
        next: number | null;
        /** Null for a schedule created before the window was kept in its name. */
        windowDays?: number | null;
      }[]
    >;
    add: (workspaceId: number, type: string, cadence: string, windowDays: number) => Promise<void>;
    remove: (workspaceId: number, key: string) => Promise<void>;
  };
}

const TYPES: ReportType[] = [
  'repo_health',
  'org_exec',
  'security_posture',
  'delivery_dora',
  // W9-06 (FR-REPORTS-8).
  'code_health',
  // W30-17: one repository's joined review; exactly one repo_id.
  'repo_review',
];

/** Report types written about exactly one repository. */
const ONE_REPO_TYPES: ReportType[] = ['repo_review'];
const WINDOWS = [7, 30, 90, 365];

/**
 * The download question, answered from the DISK (W17-26). `has_pdf` used to be
 * `pdfUri !== null`, which is the row's memory of a file that may since have
 * been removed with its volume, cleaned with a scratch dir, or truncated by a
 * worker recreated mid-write; every one of those left a PDF link that opened a
 * 410. `artifact_missing` names the fourth state — the row says ready, the
 * file is gone — so the screen can offer regeneration instead of a link.
 */
async function artifactFields(row: {
  status: string;
  pdfUri: string | null;
}): Promise<{ has_pdf: boolean; artifact_missing: boolean }> {
  const present = await artifactPresent(row.pdfUri);
  return { has_pdf: present, artifact_missing: row.status === 'ready' && !present };
}

function fail(
  req: FastifyRequest,
  reply: FastifyReply,
  status: number,
  title: string,
  detail?: string,
): FastifyReply {
  sendProblem(req, reply, status, title, detail === undefined ? {} : { detail });
  return reply;
}

export default async function reportsRoutes(
  app: FastifyInstance,
  opts: ReportsRoutesOptions,
): Promise<void> {
  const { db } = opts;

  /** POST /reports — pin the params, then queue the generation. */
  app.post<{
    Body: { type?: unknown; repo_ids?: unknown; window_days?: unknown; annotation?: unknown };
  }>('/reports', async (request, reply) => {
    const workspaceId = request.workspace?.id;
    const userId = request.session.get('userId');
    if (workspaceId === undefined || userId === undefined) {
      return fail(request, reply, 401, 'No active session');
    }

    const type = request.body?.type;
    if (typeof type !== 'string' || !TYPES.includes(type as ReportType)) {
      return fail(
        request,
        reply,
        400,
        'Invalid report type',
        'type must be one of ' + TYPES.join(', '),
      );
    }
    const windowDays = Number(request.body?.window_days ?? 30);
    if (!WINDOWS.includes(windowDays)) {
      return fail(
        request,
        reply,
        400,
        'Invalid window',
        'window_days must be one of ' + WINDOWS.join(', '),
      );
    }
    const repoIds = Array.isArray(request.body?.repo_ids)
      ? [
          ...new Set(
            (request.body.repo_ids as unknown[])
              .map(Number)
              .filter((n) => Number.isInteger(n) && n > 0),
          ),
        ].sort((a, b) => a - b)
      : [];
    // W30-17: a review is one repository's plan; several blended into one
    // ordered list would rank one project's work against another's.
    if (ONE_REPO_TYPES.includes(type as ReportType) && repoIds.length !== 1) {
      return fail(
        request,
        reply,
        400,
        'Choose one repository',
        'A repository review covers exactly one repository: send one repo_id.',
      );
    }
    // W20-09 (UX_TODO ADM-05): the form now sends a repository set, so the
    // set is checked — another workspace's repository is a 404 (Law 5), and a
    // report "for repository 99" where 99 is nothing would be a label with
    // nothing behind it.
    if (repoIds.length > 0) {
      const known = await db
        .select({ id: core.repos.id })
        .from(core.repos)
        .where(and(eq(core.repos.workspaceId, workspaceId), inArray(core.repos.id, repoIds)));
      if (known.length !== repoIds.length) return fail(request, reply, 404, 'Not Found');
    }
    // The workspace's weights NOW, pinned with the report (W20-09, UX_TODO
    // ADM-71): Overview scores with the saved weights, and a report scored
    // with the code defaults disagreed with it the moment an admin changed
    // them. Pinned rather than read at assembly so a regeneration of this
    // report after a later edit still reproduces it.
    const { effective } = await readWorkspaceSettings(db, workspaceId);

    // "now" and the snapshot high-watermark resolve ONCE, here, and are
    // stored with the report (FR-REPORTS-7). Resolving them in the worker
    // would make two reports queued a second apart disagree, and would make
    // "regenerate with the same scope" quietly mean a different scope.
    const now = new Date();
    // W20-22 (UX_TODO ADM-23/66): the cover and every PDF page name the
    // workspace and who generated it (REPORTS.md §5, FR-REPORTS-6).
    const [ws] = await db
      .select({ name: core.workspaces.name })
      .from(core.workspaces)
      .where(eq(core.workspaces.id, workspaceId))
      .limit(1);
    const [author] = await db
      .select({ login: core.users.login })
      .from(core.users)
      .where(eq(core.users.id, userId))
      .limit(1);
    const params: ReportParams = {
      type: type as ReportType,
      workspaceId: String(workspaceId),
      repoIds: repoIds.map(String),
      windowDays: windowDays as ReportParams['windowDays'],
      windowEnd: now.toISOString(),
      snapshotAt: now.toISOString(),
      weightsVersion: 'v1',
      healthWeights: { ...effective.healthWeights },
      catalogVersion: 'v1',
      // Captured at generation and stored IN the params (R-A11), never as a
      // mutable column: a report is immutable, so changing the note means
      // generating a new report. That is the property that makes a report
      // quotable weeks later.
      ...(typeof request.body?.annotation === 'string' && request.body.annotation.trim() !== ''
        ? { annotation: request.body.annotation.trim().slice(0, 2000) }
        : {}),
      ...(ws ? { workspaceName: ws.name } : {}),
      ...(author?.login ? { generatedBy: author.login } : {}),
    };

    const [row] = await db
      .insert(read.reports)
      .values({
        workspaceId,
        type: params.type,
        params: params as unknown as Record<string, unknown>,
        status: 'queued',
        generatedBy: userId,
      })
      .returning();

    await opts.enqueueReport?.({ reportId: row!.id, workspaceId, params });

    auditLog(request.log, {
      event: 'report.generated',
      actorUserId: userId,
      workspaceId,
      ip: request.ip,
      ua: request.headers['user-agent'] ?? null,
      reportId: row!.id,
      reportType: params.type,
    });

    return reply.code(201).send({ id: row!.id, status: row!.status, params });
  });

  /**
   * GET /reports — history, newest first.
   *
   * W20-22 (UX_TODO ADM-52): paged by cursor, with a type and a date filter
   * and the total. It answered the newest 100 and nothing else, so a report
   * people had bookmarked or compared vanished from the list once the
   * workspace passed 100. `cursor` is the `next_cursor` of the page before
   * (`<generated_at ISO>~<id>`); `since`/`until` are YYYY-MM-DD, inclusive.
   */
  app.get<{
    Querystring: { limit?: string; cursor?: string; type?: string; since?: string; until?: string };
  }>('/reports', async (request, reply) => {
    const workspaceId = request.workspace?.id;
    if (workspaceId === undefined) return fail(request, reply, 401, 'No active session');
    const q = request.query;
    const limit = q.limit === undefined ? 100 : Number.parseInt(q.limit, 10);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
      return fail(request, reply, 400, 'Invalid limit', 'limit is 1-200');
    }
    if (q.type !== undefined && !TYPES.includes(q.type as ReportType)) {
      return fail(
        request,
        reply,
        400,
        'Invalid report type',
        'type must be one of ' + TYPES.join(', '),
      );
    }
    const day = /^\d{4}-\d{2}-\d{2}$/;
    if ((q.since && !day.test(q.since)) || (q.until && !day.test(q.until))) {
      return fail(request, reply, 400, 'Invalid date', 'since and until are YYYY-MM-DD');
    }
    let after: { at: Date; id: number } | null = null;
    if (q.cursor) {
      const [iso, idText] = q.cursor.split('~');
      const at = new Date(iso ?? '');
      const id = Number(idText);
      if (Number.isNaN(at.getTime()) || !Number.isInteger(id)) {
        return fail(request, reply, 400, 'Invalid cursor');
      }
      after = { at, id };
    }
    const filters = and(
      eq(read.reports.workspaceId, workspaceId),
      q.type ? eq(read.reports.type, q.type) : undefined,
      q.since ? gte(read.reports.generatedAt, new Date(`${q.since}T00:00:00.000Z`)) : undefined,
      q.until
        ? lt(
            read.reports.generatedAt,
            new Date(Date.parse(`${q.until}T00:00:00.000Z`) + 86_400_000),
          )
        : undefined,
    );
    const [counted] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(read.reports)
      .where(filters);
    const rows = await db
      .select({ report: read.reports, generatedByLogin: core.users.login })
      .from(read.reports)
      .leftJoin(core.users, eq(core.users.id, read.reports.generatedBy))
      .where(
        and(
          filters,
          after
            ? sql`(${read.reports.generatedAt}, ${read.reports.id}) < (${after.at.toISOString()}::timestamptz, ${after.id})`
            : undefined,
        ),
      )
      .orderBy(desc(read.reports.generatedAt), desc(read.reports.id))
      .limit(limit + 1);
    const more = rows.length > limit;
    const page = more ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1]?.report;
    return reply.send({
      total: counted?.n ?? 0,
      next_cursor: more && last ? `${last.generatedAt.toISOString()}~${last.id}` : null,
      items: await Promise.all(
        page.map(async ({ report: r, generatedByLogin }) => ({
          id: r.id,
          type: r.type,
          status: r.status,
          params: r.params,
          generated_at: r.generatedAt.toISOString(),
          // W20-19 (UX_TODO ADM-61): when it was last queued; differs from
          // generated_at only after a Retry.
          queued_at: r.queuedAt.toISOString(),
          // W20-09 (UX_TODO ADM-05): "By" in the history, so two rows of one
          // type can be told apart by who asked for them as well as by scope.
          generated_by: generatedByLogin ?? null,
          error: r.error,
          ...(await artifactFields(r)),
        })),
      ),
    });
  });

  /**
   * POST /reports/:id/retry — queue the SAME row again (W17-26).
   *
   * A failed report had no way back but "generate another one", which loses
   * the pinned params: the retry would resolve a new `snapshotAt` and quietly
   * measure a different moment. Re-queueing the row keeps the pins, the id
   * people already shared, and the annotation. Allowed for a failed report and
   * for a ready one whose artifact is gone — never for a queued or running one,
   * where a second job would race the first over the same files.
   */
  app.post<{ Params: { id: string } }>('/reports/:id/retry', async (request, reply) => {
    const workspaceId = request.workspace?.id;
    const userId = request.session.get('userId');
    if (workspaceId === undefined || userId === undefined) {
      return fail(request, reply, 401, 'No active session');
    }
    const id = Number(request.params.id);
    if (!Number.isInteger(id)) return fail(request, reply, 400, 'Invalid report id');

    const [row] = await db
      .select()
      .from(read.reports)
      .where(and(eq(read.reports.id, id), eq(read.reports.workspaceId, workspaceId)))
      .limit(1);
    if (!row) return fail(request, reply, 404, 'Not Found');

    const { artifact_missing } = await artifactFields(row);
    if (row.status !== 'failed' && !artifact_missing) {
      return fail(
        request,
        reply,
        409,
        'Report cannot be retried',
        row.status === 'ready'
          ? 'This report is ready and its PDF is present.'
          : 'status: ' + row.status,
      );
    }

    // Guarded on the status that was read: two people pressing Retry on the
    // same failed row queue ONE job — the second UPDATE matches nothing.
    const [requeued] = await db
      .update(read.reports)
      // W20-19 (UX_TODO ADM-61): queued_at moves to now and generated_at does
      // NOT. It used to, so last month's report retried today sorted and read
      // as today's in History while its cover said last month. The screen's
      // stale-job cutoff measures from queued_at; the pinned window and
      // snapshot live in params and do not move either.
      .set({ status: 'queued', error: null, pdfUri: null, queuedAt: new Date() })
      .where(and(eq(read.reports.id, id), eq(read.reports.status, row.status)))
      .returning({ id: read.reports.id });
    if (!requeued)
      return fail(request, reply, 409, 'Report cannot be retried', 'Its status just changed.');

    const params = row.params as unknown as ReportParams;
    await opts.enqueueReport?.({ reportId: row.id, workspaceId, params });

    auditLog(request.log, {
      event: 'report.generated',
      actorUserId: userId,
      workspaceId,
      ip: request.ip,
      ua: request.headers['user-agent'] ?? null,
      reportId: row.id,
      reportType: row.type,
      retry: true,
    });

    return reply.code(202).send({ id: row.id, status: 'queued', params });
  });

  /** GET /reports/:id — one report, with its stored ReportData when present. */
  app.get<{ Params: { id: string } }>('/reports/:id', async (request, reply) => {
    const workspaceId = request.workspace?.id;
    if (workspaceId === undefined) return fail(request, reply, 401, 'No active session');
    const id = Number(request.params.id);
    if (!Number.isInteger(id)) return fail(request, reply, 400, 'Invalid report id');

    const [row] = await db
      .select()
      .from(read.reports)
      .where(and(eq(read.reports.id, id), eq(read.reports.workspaceId, workspaceId)))
      .limit(1);
    // Tenancy (Law 5): another workspace's report is a 404, never a 403.
    if (!row) return fail(request, reply, 404, 'Not Found');

    let data: unknown = null;
    if (row.jsonUri) {
      try {
        data = JSON.parse(await readFile(uriToPath(row.jsonUri), 'utf8'));
      } catch {
        // A missing artifact must not 500 the status endpoint: the ROW is the
        // truth about whether generation succeeded, and the viewer can say the
        // artifact is gone rather than the report having failed.
        data = null;
      }
    }

    // W20-22 (UX_TODO ADM-23): the viewer's cover names who generated it,
    // also for a report stored before params carried the name.
    const [author] =
      row.generatedBy === null
        ? []
        : await db
            .select({ login: core.users.login })
            .from(core.users)
            .where(eq(core.users.id, row.generatedBy))
            .limit(1);

    return reply.send({
      id: row.id,
      type: row.type,
      status: row.status,
      params: row.params,
      generated_at: row.generatedAt.toISOString(),
      queued_at: row.queuedAt.toISOString(),
      generated_by: author?.login ?? null,
      error: row.error,
      ...(await artifactFields(row)),
      data,
    });
  });

  /**
   * DELETE /reports/:id — remove a report and its files (👑) (W20-19, UX_TODO
   * ADM-72).
   *
   * A report made with the wrong type or window, or with a mistyped or too
   * sensitive Context note, stayed in the History every member can open, and
   * failed attempts piled up there too. Admins only (decision 2026-10-20). A
   * report still being generated is refused: the worker would write its files
   * after the row was gone. A plan made from the report keeps its items; only
   * its link back to the report is cleared.
   */
  app.delete<{ Params: { id: string } }>(
    '/reports/:id',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const workspaceId = request.workspace?.id;
      const userId = request.session.get('userId');
      if (workspaceId === undefined || userId === undefined) {
        return fail(request, reply, 401, 'No active session');
      }
      const id = Number(request.params.id);
      if (!Number.isInteger(id)) return fail(request, reply, 400, 'Invalid report id');

      const [row] = await db
        .select()
        .from(read.reports)
        .where(and(eq(read.reports.id, id), eq(read.reports.workspaceId, workspaceId)))
        .limit(1);
      // Tenancy (Law 5): another workspace's report is a 404.
      if (!row) return fail(request, reply, 404, 'Not Found');
      if (row.status === 'running') {
        return fail(
          request,
          reply,
          409,
          'This report is being generated',
          'Delete it once it is ready or has failed; deleting now would leave its files behind.',
        );
      }

      const deleted = await db.transaction(async (tx) => {
        await tx
          .update(plans.improvementPlans)
          .set({ createdFromReportId: null })
          .where(
            and(
              eq(plans.improvementPlans.workspaceId, workspaceId),
              eq(plans.improvementPlans.createdFromReportId, id),
            ),
          );
        return tx
          .delete(read.reports)
          .where(
            and(
              eq(read.reports.id, id),
              eq(read.reports.workspaceId, workspaceId),
              // The status that was read: a worker that just picked it up wins.
              eq(read.reports.status, row.status),
            ),
          )
          .returning({ id: read.reports.id });
      });
      if (deleted.length === 0) {
        return fail(request, reply, 409, 'Report cannot be deleted', 'Its status just changed.');
      }

      const filesRemoved = await removeReportArtifacts({
        id,
        workspaceId,
        uris: [row.pdfUri, row.jsonUri, row.htmlUri],
      });

      auditLog(request.log, {
        event: 'report.deleted',
        actorUserId: userId,
        workspaceId,
        ip: request.ip,
        ua: request.headers['user-agent'] ?? null,
        reportId: id,
        reportType: row.type,
        status: row.status,
        filesRemoved,
      });
      return reply.send({ id, deleted: true, files_removed: filesRemoved });
    },
  );

  /** GET /reports/:id/download — streamed, session-checked, audited. */
  app.get<{ Params: { id: string } }>('/reports/:id/download', async (request, reply) => {
    const workspaceId = request.workspace?.id;
    const userId = request.session.get('userId');
    if (workspaceId === undefined || userId === undefined) {
      return fail(request, reply, 401, 'No active session');
    }
    const id = Number(request.params.id);
    if (!Number.isInteger(id)) return fail(request, reply, 400, 'Invalid report id');

    const [row] = await db
      .select()
      .from(read.reports)
      .where(and(eq(read.reports.id, id), eq(read.reports.workspaceId, workspaceId)))
      .limit(1);
    if (!row) return fail(request, reply, 404, 'Not Found');
    if (!row.pdfUri)
      return fail(request, reply, 409, 'Report is not ready', 'status: ' + row.status);

    const path = uriToPath(row.pdfUri);
    try {
      await stat(path);
    } catch {
      // 410, not 404: the report exists and its row says ready — what is gone
      // is the file, and saying so is what lets someone regenerate instead of
      // wondering whether they mistyped the id.
      return fail(
        request,
        reply,
        410,
        'Report artifact is gone',
        'The PDF was removed from storage.',
      );
    }

    auditLog(request.log, {
      event: 'report.downloaded',
      actorUserId: userId,
      workspaceId,
      ip: request.ip,
      ua: request.headers['user-agent'] ?? null,
      reportId: row.id,
    });

    return reply
      .header('content-type', 'application/pdf')
      .header('content-disposition', 'attachment; filename="' + reportFileName(row) + '"')
      .send(createReadStream(path));
  });

  /** GET /reports/:id/diff/:otherId — per-row deltas between two reports. */
  app.get<{ Params: { id: string; otherId: string } }>(
    '/reports/:id/diff/:otherId',
    async (request, reply) => {
      const workspaceId = request.workspace?.id;
      if (workspaceId === undefined) return fail(request, reply, 401, 'No active session');
      const ids = [Number(request.params.id), Number(request.params.otherId)];
      if (!ids.every(Number.isInteger)) return fail(request, reply, 400, 'Invalid report id');

      const rows = await db
        .select()
        .from(read.reports)
        .where(and(eq(read.reports.workspaceId, workspaceId), inArray(read.reports.id, ids)));
      if (rows.length !== 2) return fail(request, reply, 404, 'Not Found');

      const loaded: Record<number, ReportData | null> = {};
      for (const row of rows) {
        loaded[row.id] = null;
        if (!row.jsonUri) continue;
        try {
          loaded[row.id] = JSON.parse(await readFile(uriToPath(row.jsonUri), 'utf8')) as ReportData;
        } catch {
          loaded[row.id] = null;
        }
      }
      const before = loaded[ids[0] as number];
      const after = loaded[ids[1] as number];
      if (!before || !after) {
        // 409, not 500: both reports exist, but one has no stored data to
        // compare — which is a state, not a server fault.
        return fail(
          request,
          reply,
          409,
          'Report data unavailable',
          'One of these reports has no stored ReportData.',
        );
      }

      return reply.send({ before: ids[0], after: ids[1], ...diffReports(before, after) });
    },
  );

  /** GET /reports/schedules — what is scheduled, and when it next runs. */
  app.get('/reports/schedules', { preHandler: requireAdmin }, async (request, reply) => {
    const workspaceId = request.workspace?.id;
    if (workspaceId === undefined) return fail(request, reply, 401, 'No active session');
    const items = (await opts.schedules?.list(workspaceId)) ?? [];
    return reply.send({ items });
  });

  /** POST /reports/schedules — admin-only. In-app only; no delivery channel (N-4). */
  app.post<{ Body: { type?: unknown; cadence?: unknown; window_days?: unknown } }>(
    '/reports/schedules',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const workspaceId = request.workspace?.id;
      const userId = request.session.get('userId');
      if (workspaceId === undefined || userId === undefined) {
        return fail(request, reply, 401, 'No active session');
      }
      const type = request.body?.type;
      const cadence = request.body?.cadence;
      if (typeof type !== 'string' || !TYPES.includes(type as ReportType)) {
        return fail(request, reply, 400, 'Invalid report type');
      }
      // A schedule runs over every repository; a one-repository review cannot.
      if (ONE_REPO_TYPES.includes(type as ReportType)) {
        return fail(
          request,
          reply,
          400,
          'Not schedulable',
          'A repository review covers one repository; generate it from the Reports page.',
        );
      }
      if (cadence !== 'monthly' && cadence !== 'quarterly') {
        return fail(request, reply, 400, 'Invalid cadence', 'cadence must be monthly or quarterly');
      }
      const windowDays = Number(request.body?.window_days ?? 30);
      if (!WINDOWS.includes(windowDays)) return fail(request, reply, 400, 'Invalid window');

      // Refused rather than silently stacked (W20-09, UX_TODO ADM-07): BullMQ
      // keys a repeatable job on its name and pattern, so a second identical
      // schedule would be a no-op the screen reported as a new one.
      const existing = (await opts.schedules?.list(workspaceId)) ?? [];
      if (
        existing.some(
          (e) =>
            e.type === type &&
            e.cadence === cadence &&
            (e.windowDays === undefined || e.windowDays === null || e.windowDays === windowDays),
        )
      ) {
        return fail(
          request,
          reply,
          409,
          'Already scheduled',
          `A ${cadence} ${type} report is already scheduled; remove it first to change its window.`,
        );
      }
      await opts.schedules?.add(workspaceId, type, cadence, windowDays);
      auditLog(request.log, {
        event: 'report.scheduled',
        actorUserId: userId,
        workspaceId,
        ip: request.ip,
        ua: request.headers['user-agent'] ?? null,
        reportType: type,
        cadence,
      });
      return reply.code(201).send({ type, cadence, window_days: windowDays });
    },
  );

  /** DELETE /reports/schedules/:key — admin-only. */
  app.delete<{ Params: { key: string } }>(
    '/reports/schedules/:key',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const workspaceId = request.workspace?.id;
      if (workspaceId === undefined) return fail(request, reply, 401, 'No active session');
      await opts.schedules?.remove(workspaceId, decodeURIComponent(request.params.key));
      return reply.send({ key: request.params.key, deleted: true });
    },
  );
}

/**
 * W20-17 (UX_TODO ADM-55): every download was `report-<id>.pdf`, so a
 * recipient's downloads could not be told apart. `<type>-<date>-<id>.pdf`,
 * the date being when it was generated; the id keeps two same-day reports of
 * one type distinct. Only [a-z0-9-] reaches the header.
 */
export function reportFileName(row: {
  id: number;
  type: string;
  generatedAt: Date | string | null;
}): string {
  const type =
    row.type
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'report';
  const at = row.generatedAt === null ? new Date(NaN) : new Date(row.generatedAt);
  const date = Number.isNaN(at.getTime()) ? 'undated' : at.toISOString().slice(0, 10);
  return `${type}-${date}-${row.id}.pdf`;
}
