import { mkdir, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import type { ReportData } from '../types/index.js';

// PDF pipeline (W5-04, REPORTS.md §3).
//
// Playwright is the print engine, sanctioned in TECH_STACK.md ("doubles as the
// PDF engine") — no new dependency. It is imported LAZILY inside the render
// call so that importing this package (the API does, for its types) never
// pulls a browser driver into a process that will not print.

/** Where a report's artifacts live. REPORTS.md §3: local volume, URI-shaped. */
export function reportDir(dataDir: string, workspaceId: number, reportId: number): string {
  // RESOLVED to an absolute path. DATA_DIR defaults to './.data', and the
  // worker and the API run with different working directories under
  // `pnpm --filter` — so a relative URI written by the worker pointed at
  // nothing from the API, and a report that generated perfectly failed to
  // download with "artifact is gone".
  return resolve(join(dataDir, 'reports', String(workspaceId), String(reportId)));
}

/** Report titles as the viewer prints them (kept in step with the print route). */
export const REPORT_TITLES: Record<string, string> = {
  repo_health: 'Repository Health',
  org_exec: 'Organization Executive Summary',
  security_posture: 'Security Posture',
  delivery_dora: 'Delivery / DORA',
  code_health: 'Code Health',
  repo_review: 'Repository Review',
};

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** "acme/api, acme/web" or "All repositories" — from the stored data only. */
export function reportScopeText(data: ReportData): string {
  if (data.params.repoIds.length === 0) return 'All repositories';
  const names = data.dataQuality.map((d) => d.repoName ?? d.repoId);
  const list = names.length > 0 ? names : data.params.repoIds;
  return list.length > 3
    ? `${list.slice(0, 3).join(', ')} and ${list.length - 3} more`
    : list.join(', ');
}

/** Whether the report quotes endoflife.date (its MIT licence asks to be named). */
export function usesEndOfLifeData(data: ReportData): boolean {
  return JSON.stringify(data.sections).includes('endoflife.date');
}

const PDF_TEXT =
  'font-size:8px;width:100%;padding:0 12mm;color:#666;display:flex;justify-content:space-between;gap:8px';

/**
 * Every PDF page says which report it is from (W20-22, UX_TODO ADM-66;
 * FR-REPORTS-6): title, scope and generated date in the header; workspace and
 * page number in the footer. A page printed or forwarded on its own carried
 * only a page number. Dates come from the pinned params, never a clock.
 */
export function pdfHeaderTemplate(data: ReportData): string {
  const title = REPORT_TITLES[data.params.type] ?? data.params.type;
  const date = data.params.windowEnd.slice(0, 10);
  return (
    `<div style="${PDF_TEXT}">` +
    `<span>${escapeHtml(title)} · ${escapeHtml(reportScopeText(data))}</span>` +
    `<span>${data.params.windowDays}-day window · generated ${escapeHtml(date)}</span></div>`
  );
}

/**
 * The footer: the workspace, and the endoflife.date credit only in a report
 * that uses that data (it was on every page of every report).
 */
export function pdfFooterTemplate(data: ReportData): string {
  const left = [
    data.params.workspaceName ? `Workspace: ${escapeHtml(data.params.workspaceName)}` : '',
    usesEndOfLifeData(data) ? 'EOL dates from endoflife.date (MIT)' : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    `<div style="${PDF_TEXT}">` +
    `<span>${left}</span>` +
    '<span><span class="pageNumber"></span>/<span class="totalPages"></span></span></div>'
  );
}

export interface RenderDeps {
  dataDir: string;
  /** Base URL of the web app serving /print/reports/:id. */
  printBaseUrl: string;
  /**
   * Where a reader opens RepoPulse (PUBLIC_BASE_URL). Finding rows in the PDF
   * link here (W20-15, UX_TODO X-23): the print base is usually an internal
   * address, e.g. http://web:8080, that nobody reading the PDF can reach.
   * Defaults to the print base.
   */
  linkBaseUrl?: string;
  /** Injectable so tests can drive the pipeline without a browser. */
  printToPdf?: (url: string, data: ReportData, linkBaseUrl: string) => Promise<Buffer>;
}

export interface RenderResult {
  jsonUri: string;
  pdfUri: string;
  bytes: number;
}

/**
 * Playwright print with everything that makes the bytes reproducible fixed:
 * a pinned viewport, no animations, and a wait for the page to say it is
 * ready rather than a timeout race (REPORTS.md §3 byte-stability).
 */
async function playwrightPrint(
  url: string,
  data: ReportData,
  linkBaseUrl: string,
): Promise<Buffer> {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1240, height: 1754 } });
    // The ReportData is INJECTED, not fetched. Two reasons, both load-bearing:
    // this browser has no session, so an authenticated fetch would 401 and the
    // PDF would be a login-shaped blank; and REPORTS.md §3 requires the print
    // to render from the STORED data with no live queries, which injection
    // guarantees rather than merely intends.
    // `globalThis`, not `window`: this callback is serialized and run in the
    // browser, but it is TYPE-CHECKED here, where no DOM lib is configured.
    await page.addInitScript(
      (payload) => {
        const g = globalThis as unknown as {
          __REPORT_DATA?: unknown;
          __REPORT_LINK_BASE?: unknown;
        };
        g.__REPORT_DATA = payload.data;
        g.__REPORT_LINK_BASE = payload.linkBaseUrl;
      },
      { data: data as unknown, linkBaseUrl },
    );
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    // The print route sets this once every chart has rendered. Printing on a
    // timer instead produces a PDF whose contents depend on how busy the
    // machine was — the exact thing byte-stability forbids.
    await page.waitForFunction('window.__REPORT_READY === true', undefined, { timeout: 30_000 });
    return await page.pdf({
      format: 'A4',
      printBackground: true,
      displayHeaderFooter: true,
      // W20-22 (UX_TODO ADM-66): which report, scope, date and workspace, on
      // every page. Data attribution (W10-02, Law 2): endoflife.date is
      // MIT-licensed and asks to be named — in a report that quotes it.
      headerTemplate: pdfHeaderTemplate(data),
      footerTemplate: pdfFooterTemplate(data),
      margin: { top: '18mm', bottom: '18mm', left: '12mm', right: '12mm' },
    });
  } finally {
    await browser.close();
  }
}

/**
 * Write-then-rename (W17-26). A `writeFile` straight onto `report.pdf`
 * truncates the file first and fills it afterwards, so a worker recreated in
 * the middle of a re-render — BullMQ replays a stalled job on the new worker —
 * left a zero-length or half-written PDF under a row that still said `ready`.
 * The rename is atomic on one filesystem: the old bytes stay whole until the
 * new ones are complete, and a crash in between leaves only a `.tmp` beside
 * them.
 */
async function writeAtomic(path: string, content: string | Buffer): Promise<void> {
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
  try {
    await writeFile(tmp, content);
    await rename(tmp, path);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}

/**
 * Stores the ReportData, prints it, stores the PDF. Returns URIs, never blobs —
 * the DB holds pointers (REPORTS.md §3) so a report is downloadable without
 * loading megabytes through Postgres.
 */
export async function renderReport(
  data: ReportData,
  reportId: number,
  deps: RenderDeps,
): Promise<RenderResult> {
  const workspaceId = Number(data.params.workspaceId);
  const dir = reportDir(deps.dataDir, workspaceId, reportId);
  await mkdir(dir, { recursive: true });

  const jsonPath = join(dir, 'report.json');
  // Stored BEFORE printing: if the print fails, the data that produced it is
  // still on disk and a regeneration does not have to re-read the warehouse
  // (whose snapshots may have moved on).
  await writeAtomic(jsonPath, JSON.stringify(data, null, 2));

  const url = `${deps.printBaseUrl.replace(/\/$/, '')}/print/reports/${reportId}`;
  const linkBaseUrl = (deps.linkBaseUrl || deps.printBaseUrl).replace(/\/$/, '');
  const pdf = await (deps.printToPdf ?? playwrightPrint)(url, data, linkBaseUrl);
  const pdfPath = join(dir, 'report.pdf');
  await writeAtomic(pdfPath, pdf);

  return { jsonUri: `file://${jsonPath}`, pdfUri: `file://${pdfPath}`, bytes: pdf.byteLength };
}

/** file:// URI → path, for streaming a download back through the API. */
export function uriToPath(uri: string): string {
  return uri.startsWith('file://') ? uri.slice('file://'.length) : uri;
}

/**
 * Whether a stored artifact URI still points at a non-empty file (W17-26).
 *
 * The row says `ready`; this says whether the download behind it would work.
 * They disagree after a volume is recreated, a scratch dir is cleaned, or a
 * worker dies mid-write — and every screen that offered a PDF link off the
 * row alone offered a link to a 410. Zero bytes counts as absent: a truncated
 * file is a broken download with a valid path.
 */
export async function artifactPresent(uri: string | null | undefined): Promise<boolean> {
  if (!uri) return false;
  try {
    const s = await stat(uriToPath(uri));
    return s.isFile() && s.size > 0;
  } catch {
    return false;
  }
}

/**
 * Delete a report's files from disk (W20-19, UX_TODO ADM-72): the PDF, the
 * stored ReportData and any HTML, then the report's own directory once it is
 * empty. Returns how many files were removed.
 *
 * Only files inside a `reports/<workspaceId>/<reportId>` directory are touched,
 * the layout reportDir() writes. A URI pointing anywhere else (a hand-edited
 * row, a restored database on a different volume layout) is left alone rather
 * than trusted as a path to delete. A file already gone is not an error.
 */
export async function removeReportArtifacts(row: {
  id: number;
  workspaceId: number;
  uris: readonly (string | null | undefined)[];
}): Promise<number> {
  let removed = 0;
  const dirs = new Set<string>();
  for (const uri of row.uris) {
    if (!uri) continue;
    const path = resolve(uriToPath(uri));
    const dir = dirname(path);
    const ownDir =
      basename(dir) === String(row.id) &&
      basename(dirname(dir)) === String(row.workspaceId) &&
      basename(dirname(dirname(dir))) === 'reports';
    if (!ownDir) continue;
    try {
      await rm(path);
      removed += 1;
    } catch {
      // Already gone (the artifact_missing case) or unreadable: nothing to do.
    }
    dirs.add(dir);
  }
  for (const dir of dirs) {
    try {
      await rmdir(dir);
    } catch {
      // Not empty (a temp file from an interrupted write) or already gone.
    }
  }
  return removed;
}
