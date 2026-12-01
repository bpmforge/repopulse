#!/usr/bin/env node
// validate-plan.mjs — RepoPulse ticket-board validator (no dependencies).
// Validates plan.json schema, dependency graph and wave gating; prints
// per-wave/status counts and the current claimable set. Exit 1 on violation.
//
// Gate rule (PLAYBOOK.md): a wave-N ticket (N>0) is claimable only when every
// non-infra ticket in earlier waves is done. Exception: W0 is always claimable.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadBoard, PLAN_FILE, ARCHIVE_FILE } from './lib/plan-files.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

// One entry per real workspace package plus the three non-package buckets
// (infra, api, web, deploy). 'shared' was missing while six W16 tickets already
// declared it and packages/shared shipped as @repopulse/shared — the same lag as
// the wave regex below, and masked by it, because the id check `continue`s.
const MODULES = ['infra', 'forge', 'ingest', 'metrics', 'analysis', 'insights', 'reports', 'auth', 'api', 'web', 'deploy', 'security', 'shared'];
const STATUSES = ['todo', 'in_progress', 'blocked', 'done'];
const POINTS = [1, 2, 3, 5, 8];
const TICKET_KEYS = ['id', 'title', 'phase', 'module', 'stories', 'write_scope', 'depends_on', 'acceptance', 'points', 'status', 'notes'];
// Documented gate exceptions for forward-wave depends_on entries.
//
// W4-22 -> W12-05: W12 was filed and executed OUT OF ORDER (ROADMAP.md W12),
// so its phase number records when it was filed, not when it ran — every W12
// ticket is already done. W4-22 publishes sync events from the queue processors
// W12-05 wired, which is a real dependency pointing at completed work, not a
// wave-gate violation. The check itself stays on for every other pair.
const FORWARD_DEP_EXCEPTIONS = new Set(['W4-22->W12-05']);

const errors = [];
const warnings = [];
const err = (msg) => errors.push(msg);
// Sizing guardrails (points on the Fibonacci set, 2-5 acceptance criteria) exist
// to force a ticket to be SPLIT before work starts. Once a ticket is done, the
// board is a historical record: a delivered 13-pointer is evidence the rule was
// missed, and editing the number to satisfy the schema would falsify the ledger.
// So they hard-fail while a ticket is still claimable and degrade to warnings
// after it closes.
const sizing = (t, msg) => (t.status === 'done' ? warnings : errors).push(msg);

// The board is two files (W30-13): plan.json holds open work, plan.archive.json
// every done ticket. All checks below run over BOTH, as one board, exactly as
// they did over the single file; the split only adds the placement rule.
let plan;
let openBoard;
let archiveBoard;
try {
  const b = loadBoard(ROOT);
  openBoard = b.open;
  archiveBoard = b.archive;
  plan = { version: openBoard.version, tickets: b.tickets };
} catch (e) {
  console.error(`FATAL: cannot read/parse the board (${PLAN_FILE}, ${ARCHIVE_FILE}): ${e.message}`);
  process.exit(1);
}

if (openBoard.version !== 1) err(`${PLAN_FILE}: version must be 1 (got ${openBoard.version})`);
if (archiveBoard.version !== 1) err(`${ARCHIVE_FILE}: version must be 1 (got ${archiveBoard.version})`);
if (!Array.isArray(openBoard.tickets) || !Array.isArray(archiveBoard.tickets) || plan.tickets.length === 0) {
  console.error(`FATAL: ${PLAN_FILE} and ${ARCHIVE_FILE} must each hold a tickets array, and the board must not be empty`);
  process.exit(1);
}
// Placement: done tickets live in the archive, open ones in plan.json.
const misplacedDone = openBoard.tickets.filter((t) => t && t.status === 'done').map((t) => t.id);
if (misplacedDone.length) {
  const shown = misplacedDone.slice(0, 10).join(', ') + (misplacedDone.length > 10 ? ` and ${misplacedDone.length - 10} more` : '');
  err(`${PLAN_FILE} holds ${misplacedDone.length} done ticket(s) (${shown}): run node scripts/archive-done.mjs`);
}
for (const t of archiveBoard.tickets) {
  if (t && t.status !== 'done') err(`${t.id}: status ${t.status} in ${ARCHIVE_FILE}; reopened work moves back to ${PLAN_FILE}`);
}

const byId = new Map();

for (const t of plan.tickets) {
  const label = t && typeof t.id === 'string' ? t.id : JSON.stringify(t).slice(0, 60);

  for (const k of TICKET_KEYS) if (!(k in t)) err(`${label}: missing required field "${k}"`);
  for (const k of Object.keys(t)) if (!TICKET_KEYS.includes(k)) err(`${label}: unknown field "${k}" (schema allows exactly: ${TICKET_KEYS.join(', ')})`);

  // W13 is the local-first-run wave (clone -> running app), filed 2026-08-18.
  // W14 is the run-it-for-real wave (first real forge ingestion, CI off GitHub).
  // W15 is the standalone-auth wave (D14): the forge stops being the identity
  // provider, so a customer can deploy this without registering an App with a
  // vendor they may not use.
  // W16 is the make-it-real wave: demo mode, provider UI, dead ends, polish.
  // W17 is the product-completion wave (RP-01..RP-34 of the standalone-product
  // handoff, DECISIONS.md D15) — shipping this as an installable product.
  // W18 is post-v1 enhancement: checks found missing by comparing RepoPulse
  // with the public slop-scorecard and the 2026 review-tool landscape.
  // W19 is the configurable-AI-layer wave: customer-chosen models, per-role
  // routing, evidence-fed triage and the standing mechanical-upgrade track.
  // W20 works through docs/work/UX_TODO.md, the UX and UI review of every flow.
  // W21 works through the 2026-10-26 gap analysis.
  // W24 fixes the UX review findings on the Models page and the Security tab (2026-11-02).
  // W25 fixes the AI scan gaps found on the fresh 0.2.0 install (2026-11-06).
  // W28 applies the measured UI rules (docs/design/ux-rules, 2026-11-30).
  // W29 fixes what the rules review left after W28 (hierarchy, copy, phone detail, 2026-12-01).
  // W30 is the agent-written-code wave from the 2026-12-01 product and code review
  // (MCP server, AI inventory, model cost rules, fewer model calls).
  //
  // This range LAGGED the board once already: the pattern stopped at 15 while a
  // complete 59-ticket W16 was on the board, so every W16 ticket failed here and
  // `continue` skipped its remaining checks. The validator reported 59 identical
  // id errors and could not print a claimable set at all. Widen this WITH the
  // wave, in the same commit that opens it.
  const m = typeof t.id === 'string' && t.id.match(/^W([0-9]|1[0-9]|2[0-9]|30)-(\d{2})$/);
  // The message names the CURRENT range rather than a range that was true two
  // waves ago — a stale error message sends the next person to the wrong fix.
  if (!m) { err(`${label}: id must match W<0-30>-<nn>`); continue; }
  if (byId.has(t.id)) err(`${t.id}: duplicate id`);
  byId.set(t.id, t);

  if (t.phase !== Number(m[1])) err(`${t.id}: phase ${t.phase} does not match id wave prefix W${m[1]}`);
  if (typeof t.title !== 'string' || !t.title.trim()) err(`${t.id}: title must be a non-empty string`);
  if (!MODULES.includes(t.module)) err(`${t.id}: module "${t.module}" not in {${MODULES.join('|')}}`);
  if (!STATUSES.includes(t.status)) err(`${t.id}: status "${t.status}" not in {${STATUSES.join('|')}}`);
  if (!POINTS.includes(t.points)) sizing(t, `${t.id}: points ${t.points} not in {${POINTS.join(',')}}`);
  if (!Array.isArray(t.write_scope) || t.write_scope.length === 0 || t.write_scope.some((s) => typeof s !== 'string' || !s.trim())) {
    err(`${t.id}: write_scope must be a non-empty array of non-empty glob strings`);
  }
  if (!Array.isArray(t.acceptance) || t.acceptance.some((s) => typeof s !== 'string' || !s.trim())) {
    err(`${t.id}: acceptance must be an array of non-empty criterion strings`);
  } else if (t.acceptance.length < 2 || t.acceptance.length > 5) {
    sizing(t, `${t.id}: acceptance has ${t.acceptance.length} criteria, expected 2-5`);
  }
  if (!Array.isArray(t.depends_on) || t.depends_on.some((d) => typeof d !== 'string')) err(`${t.id}: depends_on must be an array of ticket ids`);
  if (!Array.isArray(t.stories) || t.stories.some((s) => !/^E\d+\.\d+$/.test(s))) {
    err(`${t.id}: stories must be an array of story ids matching E<n>.<n> (may be empty for infra/harness tickets)`);
  }
  if (!Array.isArray(t.notes) || t.notes.some((n) => typeof n !== 'string')) err(`${t.id}: notes must be an array of strings`);
}

// Dependency graph: existence, self-deps, forward-wave deps, cycles.
for (const t of plan.tickets) {
  if (!byId.has(t.id) || !Array.isArray(t.depends_on)) continue;
  for (const d of t.depends_on) {
    if (d === t.id) { err(`${t.id}: depends on itself`); continue; }
    const dep = byId.get(d);
    if (!dep) { err(`${t.id}: depends_on "${d}" does not exist`); continue; }
    if (dep.phase > t.phase && !FORWARD_DEP_EXCEPTIONS.has(`${t.id}->${d}`)) {
      err(`${t.id} (W${t.phase}): forward-wave dependency on ${d} (W${dep.phase}) with no documented gate exception`);
    }
  }
}

// Cycle detection (iterative DFS, 3-color).
const color = new Map(); // 0 white, 1 gray, 2 black
for (const start of byId.keys()) {
  if (color.get(start)) continue;
  const stack = [[start, 0]];
  while (stack.length) {
    const [id, i] = stack[stack.length - 1];
    if (i === 0) color.set(id, 1);
    const deps = (byId.get(id).depends_on || []).filter((d) => byId.has(d));
    if (i < deps.length) {
      stack[stack.length - 1][1]++;
      const next = deps[i];
      if (color.get(next) === 1) {
        err(`dependency cycle detected: ${next} <- ... <- ${id}`);
      } else if (!color.get(next)) {
        stack.push([next, 0]);
      }
    } else {
      color.set(id, 2);
      stack.pop();
    }
  }
}

// ---- Reporting -------------------------------------------------------------
const isDone = (id) => byId.get(id)?.status === 'done';
// A BLOCKED ticket does not hold the wave gate closed (W7-09, 2026-08-19).
//
// `blocked` means "cannot be done here" — it needs a credential, a host, or a
// budget only a human can supply. Treating it like `todo` stalls every later
// wave on infrastructure nobody can produce tonight: parking W7-05/06/07 took
// the claimable set to ZERO with 40+ tickets of buildable work behind them.
//
// This is not a weakening of the gate. The gate exists so a wave is not built
// on an unfinished one; a ticket explicitly marked blocked, with what it needs
// and from whom recorded in docs/STATUS.md, is a decision rather than an
// oversight. `todo` still blocks, which is the case the gate was written for.
const gateSatisfied = (o) => o.status === 'done' || o.status === 'blocked';
// CARRIED FORWARD (2026-12-01, Brad: "do what you recommend" on the W30 fold).
//
// Some older tickets are still wanted but were rescheduled INTO a later wave's
// build order: the AI accuracy benchmark (W22-10) is the first step of W30, and
// the code-index tickets (W22-01/02/04/05) are its last. They are neither done
// nor blocked, so under the plain rule they would hold W30 closed forever while
// being part of W30's own plan. Each entry names the wave it was carried into;
// for gating it counts as a ticket of that wave, both ways (see wave() below).
// It is still listed under its own wave; the list is explicit so a todo ticket
// can never be waved through by accident.
const CARRIED_FORWARD = new Map([
  ...['W21-20', 'W22-01', 'W22-02', 'W22-04', 'W22-05', 'W22-06', 'W22-07', 'W22-08', 'W22-10',
    'W25-14', 'W25-15', 'W25-17', 'W27-35', 'W27-42'].map((id) => [id, 30]),
]);
for (const [id] of CARRIED_FORWARD) {
  const c = byId.get(id);
  if (!c) err(`CARRIED_FORWARD names ${id}, which is not on the board`);
  else if (c.status === 'done' || c.status === 'blocked') warnings.push(`CARRIED_FORWARD: ${id} is ${c.status}; remove it from the list`);
}
// A carried ticket is gated, and gates others, as a ticket of the wave it was
// carried into.
const wave = (o) => CARRIED_FORWARD.get(o.id) ?? o.phase;
const waveGateOpen = (t) =>
  wave(t) === 0 ||
  plan.tickets.every((o) => wave(o) >= wave(t) || o.module === 'infra' || gateSatisfied(o));
const claimable = plan.tickets
  .filter((t) => t.status === 'todo' && (t.depends_on || []).every(isDone) && waveGateOpen(t))
  .map((t) => t.id)
  .sort();

const waves = [...new Set(plan.tickets.map((t) => t.phase))].sort((a, b) => a - b);
console.log('Tickets per wave/status:');
let totalPoints = 0;
for (const w of waves) {
  const ts = plan.tickets.filter((t) => t.phase === w);
  const pts = ts.reduce((s, t) => s + (t.points || 0), 0);
  totalPoints += pts;
  const byStatus = STATUSES.map((s) => `${s}:${ts.filter((t) => t.status === s).length}`).join(' ');
  console.log(`  W${w}: ${String(ts.length).padStart(2)} tickets, ${String(pts).padStart(3)} pts  (${byStatus})`);
}
console.log(`  total: ${plan.tickets.length} tickets, ${totalPoints} pts`);
console.log(`Claimable now (${claimable.length}): ${claimable.join(', ') || '(none)'}`);

if (warnings.length) {
  console.log(`\nWARN: ${warnings.length} sizing guardrail(s) exceeded by already-done tickets:`);
  for (const w of warnings) console.log(`  - ${w}`);
}

if (errors.length) {
  console.error(`\nFAIL: ${errors.length} violation(s):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log('\nOK: plan.json is valid.');
