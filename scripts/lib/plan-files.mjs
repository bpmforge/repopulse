// plan-files.mjs — the ticket board lives in two files (W30-13, 2026-12-01).
//
//   plan.json          open work only: todo, in_progress, blocked. Small enough
//                      to read at the start of every session.
//   plan.archive.json  every done ticket, oldest first. The historical ledger;
//                      read it only when a ticket's history matters.
//
// plan.json had grown to 1.4 MB (490 tickets, 440 of them done), and a new
// session read all of it to find the ~30 open ones. Every tool that needs the
// WHOLE board (the validators, ticket scripts) loads both files through here,
// so a dependency on a done ticket still resolves and every check still holds.
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

export const PLAN_FILE = 'plan.json';
export const ARCHIVE_FILE = 'plan.archive.json';

const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));

/**
 * Load both board files. Returns the open board, the archive, and `tickets`:
 * archive first, then open, which keeps wave order for any reader that prints.
 */
export function loadBoard(root) {
  const open = readJson(path.join(root, PLAN_FILE));
  const archivePath = path.join(root, ARCHIVE_FILE);
  const archive = existsSync(archivePath) ? readJson(archivePath) : { version: 1, tickets: [] };
  const tickets = [
    ...(Array.isArray(archive.tickets) ? archive.tickets : []),
    ...(Array.isArray(open.tickets) ? open.tickets : []),
  ];
  return { open, archive, tickets };
}

/** The one serialisation both files use (2-space JSON, trailing newline). */
export const serialise = (board) => JSON.stringify(board, null, 2) + '\n';
