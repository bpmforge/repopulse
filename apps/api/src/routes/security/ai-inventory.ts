import { and, desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { core, security, type Database } from '@repopulse/shared';
import { sendProblem } from '../../lib/problem.js';

// The AI inventory register (W30-05): what AI a repository uses, from the
// newest inventory a scan batch stored. Reads our Postgres only (C1).

export interface AiInventoryView {
  status: 'not_scanned' | 'failed' | 'scanned';
  commit_sha: string | null;
  scanned_at: string | null;
  entries: { kind: string; name: string; detail: string | null; file: string; line: number }[];
  checked: string[];
  not_checked: { what: string; reason: string }[];
  error: string | null;
}

/** The newest stored inventory for a repository (workspace-filtered), or null. */
export async function latestAiInventory(
  db: Database,
  workspaceId: number,
  repoId: number,
  commitSha?: string,
) {
  const [row] = await db
    .select()
    .from(security.aiInventories)
    .where(
      and(
        eq(security.aiInventories.workspaceId, workspaceId),
        eq(security.aiInventories.repoId, repoId),
        ...(commitSha ? [eq(security.aiInventories.commitSha, commitSha)] : []),
      ),
    )
    .orderBy(desc(security.aiInventories.createdAt), desc(security.aiInventories.id))
    .limit(1);
  return row ?? null;
}

export function aiInventoryView(
  row: Awaited<ReturnType<typeof latestAiInventory>>,
): AiInventoryView {
  if (!row) {
    return {
      status: 'not_scanned',
      commit_sha: null,
      scanned_at: null,
      entries: [],
      checked: [],
      not_checked: [],
      error: null,
    };
  }
  return {
    status: row.status === 'failed' ? 'failed' : 'scanned',
    commit_sha: row.commitSha,
    scanned_at: row.createdAt.toISOString(),
    entries: row.entries as unknown as AiInventoryView['entries'],
    checked: row.checked,
    not_checked: row.notChecked,
    // A storage-safe reason (safeErrorText); no source in it.
    error: row.error,
  };
}

/**
 * CycloneDX components for the inventory, to add to an SBOM export. Models are
 * `machine-learning-model`; MCP servers `application`; agent and prompt files
 * `file`; SDKs `library` only when the SBOM does not already list them. Each
 * carries `repopulse:ai-inventory:*` properties with the file and line.
 */
export function aiInventoryComponents(
  view: AiInventoryView,
  existing: readonly { name?: unknown }[],
): Record<string, unknown>[] {
  const have = new Set(existing.map((c) => (typeof c.name === 'string' ? c.name : '')));
  const out: Record<string, unknown>[] = [];
  view.entries.forEach((e, i) => {
    if (e.kind === 'sdk' && have.has(e.name)) return;
    const type =
      e.kind === 'model'
        ? 'machine-learning-model'
        : e.kind === 'mcp'
          ? 'application'
          : e.kind === 'sdk'
            ? 'library'
            : 'file';
    const name = e.kind === 'agent' || e.kind === 'prompt' ? e.file : e.name;
    out.push({
      type,
      'bom-ref': `repopulse-ai-inventory-${i}`,
      name,
      ...(e.kind === 'sdk' && e.detail ? { version: e.detail } : {}),
      properties: [
        { name: 'repopulse:ai-inventory:kind', value: e.kind },
        { name: 'repopulse:ai-inventory:location', value: `${e.file}:${e.line}` },
        ...(e.detail && e.kind !== 'sdk'
          ? [{ name: 'repopulse:ai-inventory:detail', value: e.detail }]
          : []),
        ...(e.kind === 'agent' || e.kind === 'prompt'
          ? [{ name: 'repopulse:ai-inventory:role', value: e.name }]
          : []),
      ],
    });
  });
  return out;
}

export default async function aiInventoryRoutes(
  app: FastifyInstance,
  opts: { db: Database },
): Promise<void> {
  const { db } = opts;

  /** GET /repos/:repoId/ai-inventory — the register on the Security tab. */
  app.get<{ Params: { repoId: string } }>('/repos/:repoId/ai-inventory', async (request, reply) => {
    const workspaceId = request.workspace?.id;
    if (workspaceId === undefined) {
      sendProblem(request, reply, 401, 'No active session');
      return reply;
    }
    const repoId = Number(request.params.repoId);
    if (!Number.isInteger(repoId)) {
      sendProblem(request, reply, 400, 'Invalid repo id');
      return reply;
    }
    const [repo] = await db
      .select({ id: core.repos.id })
      .from(core.repos)
      .where(and(eq(core.repos.id, repoId), eq(core.repos.workspaceId, workspaceId)))
      .limit(1);
    if (!repo) {
      sendProblem(request, reply, 404, 'Repo not found');
      return reply;
    }
    return reply.send(aiInventoryView(await latestAiInventory(db, workspaceId, repoId)));
  });
}
