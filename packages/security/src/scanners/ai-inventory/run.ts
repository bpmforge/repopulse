import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { security, safeErrorText, type Database } from '@repopulse/shared';
import { listTreeFiles } from '../../snapshot/index.js';
import {
  AI_INVENTORY_MAX_BYTES,
  AI_INVENTORY_VERSION,
  inventoryFiles,
  inventoryWantsText,
  type AiInventory,
  type InventoryFile,
} from './detect.js';

// The AI inventory pass (W30-05), run inside a scan batch's snapshot bracket
// (C1a as amended: the tree exists for the length of one batch). It stores
// names, versions, paths and line numbers only, never source. A failure is
// stored as a failed row, so the register says "could not be read" instead
// of "none found".

export interface InventorySnapshotArgs {
  db: Database;
  workspaceId: number;
  repoId: number;
  commitSha: string;
  dir: string;
}

/** Reads the snapshot into the inventory, without touching the database. */
export function inventoryDir(dir: string): AiInventory {
  // A tree that is not there must never read as "none found".
  if (!existsSync(dir)) throw new Error('the snapshot directory does not exist');
  const files: InventoryFile[] = listTreeFiles(dir).map((rel) => {
    if (!inventoryWantsText(rel)) return { path: rel, text: null };
    try {
      const full = path.join(dir, rel);
      if (statSync(full).size > AI_INVENTORY_MAX_BYTES) return { path: rel, text: null };
      const text = readFileSync(full, 'utf8');
      return { path: rel, text: text.includes('\u0000') ? null : text };
    } catch {
      return { path: rel, text: null };
    }
  });
  return inventoryFiles(files);
}

export async function inventorySnapshot(
  args: InventorySnapshotArgs,
): Promise<{ status: 'succeeded' | 'failed'; entries: number }> {
  let row: typeof security.aiInventories.$inferInsert;
  const base = {
    workspaceId: args.workspaceId,
    repoId: args.repoId,
    commitSha: args.commitSha,
    version: AI_INVENTORY_VERSION,
    createdAt: new Date(),
  };
  try {
    const inv = inventoryDir(args.dir);
    row = {
      ...base,
      status: 'succeeded',
      entries: inv.entries as unknown as Record<string, unknown>[],
      checked: inv.checked,
      notChecked: inv.not_checked,
      filesRead: inv.files_read,
      error: null,
    };
  } catch (err) {
    row = {
      ...base,
      status: 'failed',
      entries: [],
      checked: [],
      notChecked: [],
      filesRead: 0,
      error: safeErrorText(err),
    };
  }
  const set = {
    status: row.status,
    version: row.version,
    entries: row.entries,
    checked: row.checked,
    notChecked: row.notChecked,
    filesRead: row.filesRead,
    error: row.error,
    createdAt: row.createdAt,
  };
  await args.db
    .insert(security.aiInventories)
    .values(row)
    .onConflictDoUpdate({
      target: [
        security.aiInventories.workspaceId,
        security.aiInventories.repoId,
        security.aiInventories.commitSha,
      ],
      set,
    });
  return { status: row.status as 'succeeded' | 'failed', entries: (row.entries ?? []).length };
}
