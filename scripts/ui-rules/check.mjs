#!/usr/bin/env node
// W28-01 — measure the UI rules on a running demo stack (CK-1).
//
// Rules: docs/design/ux-rules/ui-rules-measured.md. This script measures the
// ones a browser can measure; the rest stay with the human review. It signs in
// with the demo account, visits a fixed route list at three widths and writes
// a PASS/FAIL table per rule ID plus the raw numbers as JSON.
//
//   DEMO_MODE=1 pnpm dev          # in another terminal
//   pnpm ui:rules                 # -> docs/design/ux-rules/checks/latest.{md,json}
//   pnpm ui:rules --out before    # -> .../checks/before.{md,json}
//
// It only talks to the local web app (UI_RULES_BASE_URL, default
// http://localhost:5273). It never touches a forge or the network.
/* global document, window, getComputedStyle */
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const BASE = process.env.UI_RULES_BASE_URL ?? 'http://localhost:5273';
const EMAIL = process.env.UI_RULES_EMAIL ?? 'demo@repopulse.local';
const PASSWORD = process.env.UI_RULES_PASSWORD ?? 'demo-password';
const outArg = process.argv.indexOf('--out');
const OUT_NAME = outArg > -1 ? process.argv[outArg + 1] : 'latest';
const OUT_DIR = join(ROOT, 'docs', 'design', 'ux-rules', 'checks');

const ALL_WIDTHS = [
  { name: 'desk', width: 1440, height: 900 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'phone', width: 390, height: 844 },
];
// --widths phone,desk narrows a run while fixing one rule; the gate run uses all three.
const widthsArg = process.argv.indexOf('--widths');
const WIDTHS = widthsArg > -1
  ? ALL_WIDTHS.filter((w) => process.argv[widthsArg + 1].split(',').includes(w.name))
  : ALL_WIDTHS;

/** Routes to check. `:repo` is replaced with the first seeded repository id. */
const ROUTES = [
  '/',
  '/findings',
  '/repos',
  '/repos/:repo',
  '/repos/:repo/findings',
  '/repos/:repo/security',
  '/repos/:repo/code-health',
  '/pull-requests',
  '/plans',
  '/reports',
  '/admin/models',
  '/admin/setup',
  '/findings?finding=:finding',
];

/** LW-6 applies to pages whose job is the list itself. */
const LIST_ROUTES = new Set(['/findings', '/repos/:repo/findings', '/pull-requests', '/repos']);

// The spacing scale (SP-1): the 4-px grid. 0 is "no gap", not a gap.
const ON_SCALE = (px) => px === 0 || px % 4 === 0;

/** Runs in the page. Returns raw measurements for one route at one width. */
function measure() {
  const main = document.querySelector('main') ?? document.body;
  const vw = document.documentElement.clientWidth;
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    // checkVisibility also hides what sits inside a closed <details>, which
    // keeps a layout box in Chromium but cannot be seen or tapped.
    if (el.checkVisibility) return el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0;
  };
  const px = (v) => (v.endsWith('px') ? Math.round(parseFloat(v) * 100) / 100 : null);

  // SP-1: every margin, padding and gap in main.
  const spacing = new Map();
  const all = [...main.querySelectorAll('*')].filter(visible);
  for (const el of all) {
    const cs = getComputedStyle(el);
    for (const prop of [
      'marginTop', 'marginBottom', 'marginLeft', 'marginRight',
      'paddingTop', 'paddingBottom', 'paddingLeft', 'paddingRight',
      'rowGap', 'columnGap',
    ]) {
      const v = px(cs[prop]);
      if (v === null || v < 0) continue;
      // auto margins resolve to px too; skip centring margins wider than 96.
      if (prop.startsWith('margin') && v > 96) continue;
      spacing.set(v, (spacing.get(v) ?? 0) + 1);
    }
  }

  // TY-1 / TY-2: font sizes of elements that hold their own text.
  /** Samples of what failed, so a run says where to look (--detail). */
  const offenders = [];
  const label = (el) =>
    `${el.tagName.toLowerCase()}${el.dataset.testid ? `[${el.dataset.testid}]` : ''} "${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30)}"`;
  const fontSizes = new Map();
  let smallParagraphs = 0;
  let mutedParagraphs = 0;
  let paragraphs = 0;
  for (const el of all) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 0);
    if (!own) continue;
    const fs = px(getComputedStyle(el).fontSize);
    fontSizes.set(fs, (fontSizes.get(fs) ?? 0) + 1);
    if (el.tagName === 'P' && el.textContent.trim().length >= 60) {
      paragraphs++;
      if (fs < 16) mutedParagraphs++;
      if (fs < 14) {
        smallParagraphs++;
        offenders.push({ rule: 'TY-2', fs, cls: el.className, text: el.textContent.trim().slice(0, 60) });
      }
    }
  }

  // IN-2: inputs.
  const inputs = [...main.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=hidden]), select, textarea')].filter(visible);
  const smallInputs = inputs.filter((el) => px(getComputedStyle(el).fontSize) < 16 || el.getBoundingClientRect().height < 40).length;

  // TG-1 / GL-10: tap targets outside running text.
  const targets = [...document.querySelectorAll('a[href], button, input, select, textarea, summary, [role=button], [role=tab], [role=menuitem]')]
    .filter(visible)
    // Visually hidden until focused (the skip link): 1x1 px, not a tap target.
    .filter((el) => el.getBoundingClientRect().width > 1)
    // Behind an open modal (the finding drawer): only the dialog takes taps.
    .filter((el) => {
      const modal = [...document.querySelectorAll('[aria-modal=true]')].find(visible);
      return !modal || modal.contains(el);
    })
    // Covered by a drawer or clipped away: a finger cannot reach it.
    .filter((el) => {
      const r = el.getBoundingClientRect();
      const x = Math.min(Math.max(r.left + r.width / 2, 0), vw - 1);
      const y = r.top + r.height / 2;
      if (y < 0 || y >= window.innerHeight) return true; // off screen: judge by size alone
      const hit = document.elementFromPoint(x, y);
      return !!hit && (el.contains(hit) || hit.contains(el) || (el.closest('label') !== null && hit.closest('label') === el.closest('label')));
    })
    .filter((el) => !(el.tagName === 'A' && el.closest('p, li') && el.closest('p, li').textContent.trim().length > el.textContent.trim().length + 10))
    .filter((el) => !(el.tagName === 'INPUT' && ['checkbox', 'radio'].includes(el.type) && el.closest('label')));
  const boxes = targets.map((el) => {
    // A label wrapping the control is its hit area.
    const hit = el.closest('label') ?? el;
    return hit.getBoundingClientRect();
  });
  const under24 = boxes.filter((b) => Math.min(b.width, b.height) < 24).length;
  const under44 = boxes.filter((b) => b.height < 44 || b.width < 44).length;
  boxes.forEach((b, i) => {
    if (b.height < 44 || b.width < 44)
      offenders.push({ rule: 'TG-1', size: `${Math.round(b.width)}x${Math.round(b.height)}`, el: label(targets[i]) });
  });
  let crowded = 0;
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      const dx = Math.max(0, Math.max(a.left, b.left) - Math.min(a.right, b.right));
      const dy = Math.max(0, Math.max(a.top, b.top) - Math.min(a.bottom, b.bottom));
      const overlap = dx === 0 && dy === 0;
      if (!overlap && Math.max(dx, dy) < 8 && Math.min(dx, dy) === 0) {
        crowded++;
        offenders.push({ rule: 'GL-10', gap: Math.round(Math.max(dx, dy)), a: label(targets[i]), b: label(targets[j]) });
      }
    }
  }

  // RS-1: horizontal overflow.
  const pageOverflow = document.documentElement.scrollWidth > vw + 1;
  const overflowing = all.filter((el) => {
    const r = el.getBoundingClientRect();
    if (r.right <= vw + 1) return false;
    // Content inside a horizontal scroller is allowed past the edge.
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const o = getComputedStyle(p).overflowX;
      if (o === 'auto' || o === 'scroll' || o === 'hidden' || o === 'clip') return false;
    }
    return true;
  }).length;

  // LW-6 / DT-4: controls above the first table row; sticky header.
  const firstRow = main.querySelector('table tbody tr');
  let controlsAbove = null;
  let firstRowTop = null;
  let stickyHeader = null;
  let rowCount = 0;
  if (firstRow) {
    const top = firstRow.getBoundingClientRect().top + window.scrollY;
    firstRowTop = Math.round(top);
    controlsAbove = [...main.querySelectorAll('button, select, input:not([type=hidden]), [role=button], summary')]
      .filter(visible)
      .filter((el) => el.getBoundingClientRect().top + window.scrollY < top)
      .filter((el) => !el.closest('table')).length;
    const table = firstRow.closest('table');
    rowCount = table.querySelectorAll('tbody tr').length;
    const th = table.querySelector('thead th');
    if (th) {
      const pos = (el) => getComputedStyle(el).position;
      const declared = pos(th) === 'sticky' || pos(th.parentElement) === 'sticky' || pos(th.closest('thead')) === 'sticky';
      // Sticky only works against the page's scroller: a wrapper with its own
      // overflow (overflow-x: auto makes overflow-y auto too) catches it, and
      // the header then scrolls away with the rows.
      let caught = false;
      for (let p = th.parentElement; p && p !== main && p !== document.body; p = p.parentElement) {
        if (getComputedStyle(p).overflowY !== 'visible') caught = true;
      }
      stickyHeader = declared && !caught;
    }
  }

  return {
    spacing: Object.fromEntries(spacing),
    fontSizes: Object.fromEntries(fontSizes),
    paragraphs, smallParagraphs, mutedParagraphs,
    inputs: inputs.length, smallInputs,
    targets: boxes.length, under24, under44, crowded,
    pageOverflow, overflowing,
    firstRowTop, controlsAbove, rowCount, stickyHeader,
    offenders,
  };
}

async function signIn(page) {
  await page.goto(`${BASE}/`);
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  const defer = page.getByTestId('persona-defer');
  await defer.waitFor({ timeout: 15_000 }).then(() => defer.click()).catch(() => {
/* no persona prompt on this account: nothing to dismiss */ });
}

async function settle(page) {
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {
/* a page that never goes idle is measured as it stands after the timeout */ });
  await page.waitForTimeout(400);
}

function launch() {
  const executablePath = process.env.UI_RULES_CHROMIUM;
  return chromium.launch(executablePath ? { executablePath } : {});
}

const browser = await launch();
const results = [];
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await signIn(page);
  const repos = await page.evaluate(async () => {
    const r = await fetch('/api/v1/repos', { credentials: 'include' });
    return r.ok ? r.json() : null;
  });
  const list = Array.isArray(repos) ? repos : (repos?.items ?? repos?.repos ?? []);
  const repoId = list[0]?.id;
  const findingId = await page.evaluate(async () => {
    const r = await fetch('/api/v1/findings?limit=1', { credentials: 'include' });
    if (!r.ok) return null;
    const j = await r.json();
    const items = Array.isArray(j) ? j : (j.items ?? j.findings ?? []);
    return items[0]?.id ?? null;
  });

  for (const w of WIDTHS) {
    await page.setViewportSize({ width: w.width, height: w.height });
    for (const route of ROUTES) {
      if (route.includes(':repo') && !repoId) continue;
      if (route.includes(':finding') && !findingId) continue;
      const path = route.replace(':repo', String(repoId)).replace(':finding', String(findingId));
      await page.goto(`${BASE}${path}`);
      await settle(page);
      const m = await page.evaluate(measure);
      results.push({ route, width: w.name, ...m });
    }
  }
} finally {
  await browser.close();
}

// ---- Verdicts ---------------------------------------------------------------
const rows = [];
const rule = (id, name, check) => rows.push({ id, name, ...check });

const offScale = new Map();
for (const r of results) {
  for (const [v, n] of Object.entries(r.spacing)) {
    if (!ON_SCALE(Number(v))) offScale.set(Number(v), (offScale.get(Number(v)) ?? 0) + n);
  }
}
const offList = [...offScale.entries()].sort((a, b) => b[1] - a[1]);
rule('SP-1', 'Spacing on the 4-px scale', {
  pass: offList.length === 0,
  value: offList.length === 0 ? 'all on scale' : `${offList.length} off-scale values: ${offList.slice(0, 8).map(([v, n]) => `${v}px×${n}`).join(', ')}`,
  target: '0 off-scale values',
});

const sizesPerRoute = results.filter((r) => r.width === 'desk').map((r) => ({ route: r.route, sizes: Object.keys(r.fontSizes).map(Number).sort((a, b) => a - b) }));
const allSizes = [...new Set(results.flatMap((r) => Object.keys(r.fontSizes).map(Number)))].sort((a, b) => a - b);
const maxPerScreen = Math.max(...sizesPerRoute.map((s) => s.sizes.length));
const tooClose = allSizes.filter((s, i) => i > 0 && s - allSizes[i - 1] < 2 && s < 24);
rule('TY-1', 'One type scale, 4–6 sizes per screen', {
  pass: maxPerScreen <= 6 && tooClose.length === 0,
  value: `${allSizes.length} sizes in the app (${allSizes.join(', ')}); up to ${maxPerScreen} on one screen; ${tooClose.length} pairs 1 px apart`,
  target: '≤6 per screen, none 1 px apart (12/14/16 allowed, see TY-1 note)',
});

const paras = results.reduce((a, r) => a + r.paragraphs, 0);
const smallParas = results.reduce((a, r) => a + r.smallParagraphs, 0);
rule('TY-2', 'Paragraph text ≥16 px (help notes ≥14, see TY-2 note)', {
  pass: smallParas === 0,
  value: `${smallParas} of ${paras} paragraphs under 14 px; ${results.reduce((a, r) => a + r.mutedParagraphs, 0)} at 14 (help notes)`,
  target: '0 under 14',
});

const phone = results.filter((r) => r.width === 'phone');
const inputs = phone.reduce((a, r) => a + r.inputs, 0);
const smallInputs = phone.reduce((a, r) => a + r.smallInputs, 0);
rule('IN-2', 'Inputs 16 px text, ≥40 px tall (phone)', {
  pass: smallInputs === 0,
  value: `${smallInputs} of ${inputs} inputs too small at 390`,
  target: '0',
});

const targets = phone.reduce((a, r) => a + r.targets, 0);
const u24 = phone.reduce((a, r) => a + r.under24, 0);
const u44 = phone.reduce((a, r) => a + r.under44, 0);
rule('TG-1', 'Tap targets 44 px (phone), never under 24', {
  pass: u44 === 0,
  value: `${u44} of ${targets} under 44 px, ${u24} under 24 px at 390`,
  target: '0 under 44',
});
const crowded = phone.reduce((a, r) => a + r.crowded, 0);
rule('GL-10', 'Tap targets ≥8 px apart (phone)', {
  pass: crowded === 0,
  value: `${crowded} neighbouring pairs closer than 8 px at 390`,
  target: '0',
});

const overflowRoutes = results.filter((r) => r.pageOverflow || r.overflowing > 0);
rule('RS-1', 'No horizontal overflow', {
  pass: overflowRoutes.length === 0,
  value: overflowRoutes.length === 0 ? 'none' : overflowRoutes.map((r) => `${r.route}@${r.width}${r.pageOverflow ? ' (page scrolls)' : ''} ${r.overflowing} el`).join('; '),
  target: 'none',
});

const tables = results.filter((r) => r.width === 'desk' && r.firstRowTop !== null && LIST_ROUTES.has(r.route));
const lw6Fail = tables.filter((r) => r.controlsAbove > 8 || r.firstRowTop > 900);
rule('LW-6', 'Few controls before the first table row; row above the fold', {
  pass: lw6Fail.length === 0,
  value: tables.map((r) => `${r.route}: ${r.controlsAbove} controls, row at y ${r.firstRowTop}`).join('; ') || 'no tables',
  target: '≤8 controls, first row y ≤900 at 1440×900',
});

const longTables = results.filter((r) => r.width === 'desk' && r.rowCount > 10);
const dt4Fail = longTables.filter((r) => !r.stickyHeader);
rule('DT-4', 'Sticky header on long tables', {
  pass: dt4Fail.length === 0,
  value: longTables.map((r) => `${r.route}: ${r.rowCount} rows, ${r.stickyHeader ? 'sticky' : 'not sticky'}`).join('; ') || 'no long tables',
  target: 'sticky when >10 rows',
});

// ---- Write ------------------------------------------------------------------
mkdirSync(OUT_DIR, { recursive: true });
const date = new Date().toISOString().slice(0, 10);
const md = [
  `# UI rule check — ${OUT_NAME} (${date})`,
  '',
  `Routes: ${ROUTES.length} × widths ${WIDTHS.map((w) => w.width).join('/')} on the demo stack. Rules: docs/design/ux-rules/ui-rules-measured.md.`,
  '',
  '| Rule | Check | Result | Measured | Target |',
  '|---|---|---|---|---|',
  ...rows.map((r) => `| ${r.id} | ${r.name} | ${r.pass ? 'PASS' : '**FAIL**'} | ${r.value} | ${r.target} |`),
  '',
  `${rows.filter((r) => r.pass).length} of ${rows.length} pass.`,
  '',
].join('\n');
writeFileSync(join(OUT_DIR, `${OUT_NAME}.md`), md);
writeFileSync(join(OUT_DIR, `${OUT_NAME}.json`), JSON.stringify({ date, base: BASE, rows, results }, null, 2) + '\n');
console.log(md);
