#!/usr/bin/env node
// archive-done.mjs — move every done ticket from plan.json to plan.archive.json
// (W30-13). Run it after closing a ticket; validate-plan.mjs fails while a done
// ticket is still in plan.json and names this script.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadBoard, serialise, PLAN_FILE, ARCHIVE_FILE } from './lib/plan-files.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const { open, archive } = loadBoard(ROOT);
const done = open.tickets.filter((t) => t.status === 'done');
if (done.length === 0) {
  console.log('Nothing to archive: plan.json holds no done tickets.');
  process.exit(0);
}
const nextArchive = {
  $schema_note:
    archive.$schema_note ??
    'Archived ticket board: every DONE ticket, moved out of plan.json by scripts/archive-done.mjs (W30-13). Same ticket schema as plan.json. Read only when a ticket\'s history matters; open work lives in plan.json.',
  version: 1,
  tickets: [...(archive.tickets ?? []), ...done],
};
const nextOpen = { ...open, tickets: open.tickets.filter((t) => t.status !== 'done') };
writeFileSync(path.join(ROOT, ARCHIVE_FILE), serialise(nextArchive));
writeFileSync(path.join(ROOT, PLAN_FILE), serialise(nextOpen));
const ids = done.map((t) => t.id);
console.log(`Archived ${ids.length}: ${ids.slice(0, 20).join(', ')}${ids.length > 20 ? ` and ${ids.length - 20} more` : ''}`);
