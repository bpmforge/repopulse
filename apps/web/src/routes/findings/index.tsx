import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { Link, createFileRoute, useNavigate } from '@tanstack/react-router';
import { WidgetFrame, frameState, PageHeader, Popover } from '../../components/index.js';
import { useApiQuery, queryKeyFor } from '../../api/useApiQuery.js';
import { apiFetch, buildUrl } from '../../api/client.js';
import { ErrorNote } from '../../components/primitives/ErrorNote.js';
import { FindingDetail } from '../../widgets/findings/FindingDetail.js';
import { TriageQueue } from '../../widgets/findings/TriageQueue.js';
import { BulkActions } from '../../widgets/findings/BulkActions.js';
import { useOverlayLayout } from '../../widgets/findings/layout.js';
import { trapTab } from '../../widgets/findings/focusTrap.js';
import {
  ALL_DIMENSIONS as DIMENSIONS,
  DIMENSIONS_AWAITING_PRODUCER,
  awaitingProducer,
  DEFAULT_STATUS_FILTER,
  FINDINGS_PAGE_SIZE,
  RISK_BAND_LABEL,
  SEVERITY_LABEL,
  STATUS_FILTERS,
  ageOf,
  dimensionLabel,
  locationOf,
  statusLabel,
  VERIFY_LABEL,
  type Finding,
  type FindingFacets,
  type FindingPage,
  type FindingStats,
  type RuleFacet,
  type ShadowMode,
  type TestsMode,
} from '../../widgets/findings/contracts.js';
import { FindingSeverityBadge } from '../../widgets/findings/FindingSeverity.js';
import { SaveAsViewButton } from '../../views/SaveAsViewButton.js';
import type { ViewConfig } from '../../views/contracts.js';
import { ShadowBadge } from '../../widgets/findings/ShadowBadge.js';
import { TestCodeBadge } from '../../widgets/findings/TestCodeBadge.js';
import { ExportFindings } from '../../widgets/findings/ExportFindings.js';
import { TicketLink } from '../../widgets/findings/ExternalTicket.js';
import { ReadyFixes, useReadyFixes } from '../../widgets/findings/ReadyFixes.js';
import {
  FindingGroupsPanel,
  GROUP_THRESHOLD,
  effectiveGroupBy,
  groupLabel,
  type GroupBy,
} from '../../widgets/findings/FindingGroups.js';
import { AiAccuracyNote } from '../../widgets/findings/AiAccuracyNote.js';

// Findings Explorer (W6-04, UX_SPEC §4.e, FR-WEB-9).
//
// The last of four rail destinations that linked nowhere since W4-02.

/**
 * `?finding=` — the open finding, in the URL (W16-16, F14).
 *
 * For a triage tool the workflow is "look at this one", and there was no way
 * to send someone that one: the open row lived in component state, so a
 * pasted URL always landed on the list. FR-WEB-2 already requires a pasted URL
 * to restore the identical screen.
 *
 * Lenient, like the root's own validateSearch: a junk value opens nothing
 * rather than white-screening the whole explorer.
 */
export function validateFindingsSearch(search: Record<string, unknown>): FindingsSearch {
  const raw = search.finding;
  const id = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : Number.NaN;
  return {
    ...(Number.isInteger(id) && id > 0 ? { finding: id } : {}),
    ...validateFilterSearch(search),
  };
}

/**
 * The explorer's filters, in the URL (W20-03, UX_TODO FND-03 / FND-04).
 *
 * They lived in component state, so a reload, Back, or a shared link lost
 * them — and because validateSearch REPLACES the search object, a drill-down
 * sending `?dimension=secrets` (the Security tab's "Open in Findings") had it
 * stripped and landed on the unfiltered, workspace-wide list. Names match the
 * API's own query parameters so a link reads the same at both ends.
 *
 * Status defaults to "still to fix" (open + confirmed, W20-08 FND-49) and is
 * left out of the URL when it is; `any` is the explicit "every status".
 * Lenient, like `finding`: a junk value is dropped rather than white-screening
 * the screen.
 */
export interface FindingsSearch {
  finding?: number;
  dimension?: string;
  status?: string;
  severity_min?: number;
  verify_status?: string;
  scanner_key?: string;
  in_chain?: boolean;
  rule_id?: string;
  experimental?: 'include' | 'only';
  /** W25-17: findings in test code ('include' or 'only'); left out by default. */
  tests?: 'include' | 'only';
  /** W26-05: any column but risk (risk is the default, so it is never written). */
  sort?: Exclude<FindingSortKey, 'risk'>;
  /** W26-05: only when it differs from the column's own default. */
  dir?: SortDir;
  /** W20-13 (FND-20): free text over title, file, CVE id and rule id. */
  q?: string;
  /** W20-13 (FND-64): known exploited only. */
  kev?: boolean;
  /** W20-13 (FND-64): act | schedule | track. */
  risk_band?: string;
  /** W20-13 (FND-64): one CVE, exactly (links from the Security tab). */
  cve_id?: string;
  /** W20-13 (FND-19): the API's confidence floor, 2–5. */
  confidence_min?: number;
  /** W20-13 (FND-46): one attack chain's findings. */
  chain_id?: string;
  /** W20-21 (FND-22): an explicit list of ids ("Show these" after a bulk action). */
  ids?: string;
  /** W20-21 (FND-68): the findings one scan run raised, or closed. */
  scan_run_id?: string;
  closed_by_scan_run?: string;
  /** W20-21 (AI-32): the findings one AI pass raised, or any model's. */
  ai_pass_run_id?: string;
  found_by?: 'model';
  /** W20-21 (FND-55): from the Overview tile — every security dimension, one severity. */
  dimension_group?: 'security';
  severity?: number;
  /** W25-14: the list rolled up by rule or folder; `none` turns the default off. */
  group_by?: GroupBy;
  /** W25-14: one folder group (`apps/api`, `.` for the root, `-` for no file). */
  folder?: string;
}

const FILTER_STATUSES = STATUS_FILTERS.map((s) => s.value);
const VERIFY_STATUSES = ['confirmed', 'unverified', 'contradicted'];

function validateFilterSearch(search: Record<string, unknown>): Omit<FindingsSearch, 'finding'> {
  const str = (v: unknown) => (typeof v === 'string' && v.length > 0 && v.length <= 200 ? v : '');
  const out: Omit<FindingsSearch, 'finding'> = {};
  const dimension = str(search.dimension);
  if ((DIMENSIONS as readonly string[]).includes(dimension)) out.dimension = dimension;
  const status = str(search.status);
  if (status === 'any' || (FILTER_STATUSES.includes(status) && status !== DEFAULT_STATUS_FILTER)) {
    out.status = status;
  }
  const sev = Number(search.severity_min);
  if (Number.isInteger(sev) && sev >= 2 && sev <= 5) out.severity_min = sev;
  const verify = str(search.verify_status);
  if (VERIFY_STATUSES.includes(verify)) out.verify_status = verify;
  const scanner = str(search.scanner_key);
  if (scanner) out.scanner_key = scanner;
  if (search.in_chain === true || search.in_chain === 'true') out.in_chain = true;
  const rule = str(search.rule_id);
  if (rule) out.rule_id = rule;
  if (search.experimental === 'include' || search.experimental === 'only') {
    out.experimental = search.experimental;
  }
  if (search.tests === 'include' || search.tests === 'only') out.tests = search.tests;
  if (isSortKey(search.sort) && search.sort !== 'risk') out.sort = search.sort;
  if (search.dir === 'asc' || search.dir === 'desc') {
    const key: FindingSortKey = out.sort ?? 'risk';
    if (search.dir !== SORT_DEFAULT_DIR[key]) out.dir = search.dir;
  }
  const q = str(search.q);
  if (q) out.q = q;
  if (search.kev === true || search.kev === 'true') out.kev = true;
  const band = str(search.risk_band);
  if (band in RISK_BAND_LABEL) out.risk_band = band;
  const cve = str(search.cve_id);
  if (cve) out.cve_id = cve;
  const conf = Number(search.confidence_min);
  if (Number.isInteger(conf) && conf >= 2 && conf <= 5) out.confidence_min = conf;
  const chain = str(search.chain_id);
  if (chain) out.chain_id = chain;
  // Id lists: digits and commas only, so a link cannot smuggle anything else.
  const idList = (v: unknown) => {
    const raw = typeof v === 'number' ? String(v) : str(v);
    return /^\d+(,\d+)*$/.test(raw) ? raw : '';
  };
  const ids =
    typeof search.ids === 'string' && /^\d+(,\d+)*$/.test(search.ids) && search.ids.length <= 2000
      ? search.ids
      : '';
  if (ids) out.ids = ids;
  const scanRun = idList(search.scan_run_id);
  if (scanRun) out.scan_run_id = scanRun;
  const closedBy = idList(search.closed_by_scan_run);
  if (closedBy) out.closed_by_scan_run = closedBy;
  const pass = idList(search.ai_pass_run_id);
  if (pass) out.ai_pass_run_id = pass;
  if (search.found_by === 'model') out.found_by = 'model';
  if (search.dimension_group === 'security') out.dimension_group = 'security';
  const exact = Number(search.severity);
  if (Number.isInteger(exact) && exact >= 1 && exact <= 5) out.severity = exact;
  if (search.group_by === 'rule' || search.group_by === 'folder' || search.group_by === 'none') {
    out.group_by = search.group_by;
  }
  const folder = str(search.folder);
  if (folder) out.folder = folder;
  return out;
}

/**
 * The explorer's filters as a saved view (W20-16, UX_TODO FND-03).
 *
 * Every filter has been in the URL since W20-03; what was missing was a way
 * to KEEP a set of them. A view of target `findings` stores exactly what
 * validateFilterSearch accepts (plus the topbar's repository filter), so
 * opening it later lands on the same list. The open finding is left out: a
 * view is a list, not one row.
 */
export function findingsViewConfig(search: Record<string, unknown>): ViewConfig {
  const filters: Record<string, string | number | boolean> = { ...validateFilterSearch(search) };
  const repos = typeof search.repos === 'string' && search.repos !== 'all' ? search.repos : '';
  if (repos) filters.repos = repos;
  const repoIds = repos
    .split(',')
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0);
  return { repo_ids: repoIds, window: '30d', layout: [], target: 'findings', search: filters };
}

export const Route = createFileRoute('/findings/')({
  validateSearch: validateFindingsSearch,
  component: FindingsExplorer,
});

const LIST = { endpoint: '/findings' } as const;

/**
 * The shadow facet's choices (W18-29). Active-only is the default and the API's
 * own default: a rule in shadow is still being measured, and its guesses must
 * not sit in the triage list looking like the proven rules' findings.
 */
const SHADOW_OPTIONS: { value: ShadowMode; label: string }[] = [
  { value: 'exclude', label: 'Active rules only' },
  { value: 'only', label: 'Shadow rules only' },
  { value: 'include', label: 'Active and shadow' },
];

/**
 * The test-code facet's choices (W25-17). Leaving test code out is the default
 * and the API's: a long or repetitive test is not what anyone came to fix.
 * Secrets and dependency findings in tests are listed whatever this says.
 */
const TESTS_OPTIONS: { value: TestsMode; label: string }[] = [
  { value: 'exclude', label: 'Leave out test code' },
  { value: 'only', label: 'Test code only' },
  { value: 'include', label: 'Include test code' },
];

/**
 * The rule facet, grouped by the scanner that raised it, in the order the
 * facet endpoint returned (rule id). A rule with no scanner key came from the
 * model review and is grouped under its own heading rather than dropped.
 */
function groupRules(rules: readonly RuleFacet[]): [string, RuleFacet[]][] {
  const groups = new Map<string, RuleFacet[]>();
  for (const r of rules) {
    const key = r.scanner_key ?? 'other';
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups.entries()];
}

/** The Verification filter's choices (W28-04: also the chip text). */
const VERIFY_FILTER_LABEL: Record<string, string> = {
  confirmed: 'Confirmed on AI review',
  unverified: 'Not independently verified',
  contradicted: 'Contradicted on review',
};

/** "3 active · 2 shadow" — the counts that decide whether a choice is worth making. */
function ruleCounts(r: RuleFacet): string {
  const parts = [];
  if (r.active > 0) parts.push(`${r.active} active`);
  if (r.shadow > 0) parts.push(`${r.shadow} shadow`);
  return parts.join(' · ');
}

/** The HTTP status behind a failed by-id fetch, if the error carries one. */
function statusOf(error: unknown): number | undefined {
  return (error as { status?: number } | null | undefined)?.status;
}

// W30-15: FindingsExplorer is split into hooks for its state (filters, list,
// open finding) and one component per part of the screen. Every part reads
// the same URL state; none keeps a copy.

type FilterPatch = Partial<Record<keyof FindingsSearch, string | boolean>>;
/** The search params as the route hands them over (the filters, the window and the repos). */
type ExplorerSearch = ReturnType<typeof Route.useSearch>;

/** Every filter's value, read back from the URL. Pure. */
function filterValuesOf(search: ExplorerSearch) {
  const openId = search.finding ?? null;
  const dimension = search.dimension ?? '';
  // W20-08 (UX_TODO FND-49): "still to fix" by default, the definition the
  // Security tab and Sensitive changes count by. `open` alone dropped a
  // finding from this list the moment someone confirmed it.
  const status = search.status === 'any' ? '' : (search.status ?? DEFAULT_STATUS_FILTER);
  const severityMin = search.severity_min ? String(search.severity_min) : '';
  const verifyStatus = search.verify_status ?? '';
  // W8-10 scanner facets. A secrets finding was storable and countable before
  // this and not FILTERABLE — the API dropped an unknown dimension silently,
  // so asking for the thing you wanted showed you everything instead.
  const scannerKey = search.scanner_key ?? '';
  const inChain = search.in_chain === true;
  // W18-29: the shadow facet and the rule facet.
  const shadowMode: ShadowMode = search.experimental ?? 'exclude';
  // W25-17: the test-code facet.
  const testsMode: TestsMode = search.tests ?? 'exclude';
  const ruleId = search.rule_id ?? '';
  const folderFilter = search.folder ?? '';
  const sort = search.sort;
  const sortKey: FindingSortKey = sort ?? 'risk';
  const sortDir: SortDir = search.dir ?? SORT_DEFAULT_DIR[sortKey];
  const text = search.q ?? '';
  const kev = search.kev === true;
  const riskBand = search.risk_band ?? '';
  const cveId = search.cve_id ?? '';
  const confidenceMin = search.confidence_min ? String(search.confidence_min) : '';
  const chainId = search.chain_id ?? '';
  const idsFilter = search.ids ?? '';
  const scanRunFilter = search.scan_run_id ?? '';
  const closedByFilter = search.closed_by_scan_run ?? '';
  const passFilter = search.ai_pass_run_id ?? '';
  const foundByModel = search.found_by === 'model';
  const securityGroup = search.dimension_group === 'security';
  const severityExact = search.severity ? String(search.severity) : '';
  // The global repository filter, at last read by a screen (W16-50). The API
  // has supported repo_id since W6-04; the topbar has serialized `?repos=`
  // since W4-02; nothing joined them.
  const repos = search.repos;
  return {
    openId,
    dimension,
    status,
    severityMin,
    verifyStatus,
    scannerKey,
    inChain,
    shadowMode,
    testsMode,
    ruleId,
    folderFilter,
    sort,
    sortKey,
    sortDir,
    text,
    kev,
    riskBand,
    cveId,
    confidenceMin,
    chainId,
    idsFilter,
    scanRunFilter,
    closedByFilter,
    passFilter,
    foundByModel,
    securityGroup,
    severityExact,
    repos,
  };
}

type FilterValues = ReturnType<typeof filterValuesOf>;

/** The API query for these filters. Pure. */
function filterQueryOf(v: FilterValues, search: ExplorerSearch) {
  const {
    repos,
    dimension,
    status,
    severityMin,
    verifyStatus,
    scannerKey,
    inChain,
    ruleId,
    folderFilter,
    shadowMode,
    testsMode,
    sort,
    text,
    kev,
    riskBand,
    cveId,
    confidenceMin,
    chainId,
    idsFilter,
    scanRunFilter,
    closedByFilter,
    passFilter,
    foundByModel,
    securityGroup,
    severityExact,
  } = v;
  return {
    ...(repos ? { repo_id: repos } : {}),
    ...(dimension ? { dimension } : {}),
    ...(status ? { status } : {}),
    ...(severityMin ? { severity_min: severityMin } : {}),
    ...(verifyStatus ? { verify_status: verifyStatus } : {}),
    ...(scannerKey ? { scanner_key: scannerKey } : {}),
    ...(inChain ? { in_chain: 'true' } : {}),
    ...(ruleId ? { rule_id: ruleId } : {}),
    ...(folderFilter ? { folder: folderFilter } : {}),
    // Sent only off the default, so the default list keeps the query key (and
    // the cache entry) every other screen of this list already shares.
    ...(shadowMode !== 'exclude' ? { experimental: shadowMode } : {}),
    ...(testsMode !== 'exclude' ? { tests: testsMode } : {}),
    ...(sort ? { sort } : {}),
    ...(search.dir ? { dir: search.dir } : {}),
    ...(text ? { q: text } : {}),
    ...(kev ? { kev: 'true' } : {}),
    ...(riskBand ? { risk_band: riskBand } : {}),
    ...(cveId ? { cve_id: cveId } : {}),
    ...(confidenceMin ? { confidence_min: confidenceMin } : {}),
    ...(chainId ? { chain_id: chainId } : {}),
    ...(idsFilter ? { ids: idsFilter } : {}),
    ...(scanRunFilter ? { scan_run_id: scanRunFilter } : {}),
    ...(closedByFilter ? { closed_by_scan_run: closedByFilter } : {}),
    ...(passFilter ? { ai_pass_run_id: passFilter } : {}),
    ...(foundByModel ? { found_by: 'model' } : {}),
    ...(securityGroup ? { dimension_group: 'security' } : {}),
    ...(severityExact ? { severity: severityExact } : {}),
  } as const;
}

/** The filters, read back from the URL, and how to change them. */
function useFindingFilters() {
  // THE URL IS THE STATE, not a mirror of it (W16-16). Reading it back rather
  // than keeping a copy in useState is what makes the back button and a pasted
  // link behave the same as a click. Since W20-03 that is true of the filters
  // too (UX_TODO FND-03).
  const navigate = useNavigate({ from: Route.fullPath });
  const search = Route.useSearch();
  const v = filterValuesOf(search);
  const { sortKey, sortDir, text } = v;
  // The search box's draft: the URL changes on Enter or Search, not per key.
  const [draft, setDraft] = useState(text);
  useEffect(() => setDraft(text), [text]);
  /** Press a header: the sorted column flips, another starts at its default way. */
  const sortBy = (key: FindingSortKey) => {
    const dir: SortDir =
      key === sortKey ? (sortDir === 'asc' ? 'desc' : 'asc') : SORT_DEFAULT_DIR[key];
    setFilters({
      sort: key === 'risk' ? '' : key,
      dir: dir === SORT_DEFAULT_DIR[key] ? '' : dir,
    });
  };
  /**
   * Change filters by writing the URL. Pushed, so Back undoes a filter change;
   * the other search params (window, repos, the open finding) ride along. An
   * empty value removes the param, and defaults are never written.
   */
  const setFilters = (patch: Partial<Record<keyof FindingsSearch, string | boolean>>) => {
    const next: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(patch)) {
      next[key] = value === '' || value === false ? undefined : value;
    }
    if ('status' in patch) {
      next.status =
        patch.status === ''
          ? 'any'
          : patch.status === DEFAULT_STATUS_FILTER
            ? undefined
            : patch.status;
    }
    if (patch.experimental === 'exclude') next.experimental = undefined;
    if (patch.tests === 'exclude') next.tests = undefined;
    void navigate({
      search: (prev: Record<string, unknown>) => ({ ...prev, ...next }) as never,
    });
  };
  return {
    ...v,
    navigate,
    search,
    sortBy,
    draft,
    setDraft,
    setFilters,
    filterQuery: filterQueryOf(v, search),
  };
}

type FilterState = ReturnType<typeof useFindingFilters>;

/** Opening, switching and closing a finding, and where focus goes (W16-16, W17-22). */
function useOpenFindingNav(F: FilterState) {
  const { navigate, openId } = F;
  /**
   * The row control that opened the current finding, so closing can hand
   * focus back to it (W17-22). Set on click, read once on close. Held as an
   * id rather than an element because the row may have re-rendered — or been
   * paged out — in between.
   */
  const returnFocusTo = useRef<number | null>(null);
  /**
   * Open, switch, or close — three navigations with two history behaviours.
   *
   * Opening from the list and closing back to it are PUSHED: each is a place
   * someone may want Back or Forward to return to, and a reload lands on the
   * same one. Switching row to row while one is open REPLACES: triage is a
   * queue, and pushing an entry per row would make Back walk every finding
   * someone glanced at instead of leaving the screen (W16-16).
   */
  const setOpenId = (id: number | null) => {
    if (id === openId) return;
    const switching = id !== null && openId !== null;
    void navigate({
      // The other global filters ride along — dropping them would make opening
      // a finding silently reset the window and repo pickers (DASHBOARD §1).
      search: (prev: Record<string, unknown>) => ({
        ...prev,
        ...(id === null ? { finding: undefined } : { finding: id }),
      }),
      replace: switching,
    });
  };
  const openFromRow = (id: number) => {
    returnFocusTo.current = id;
    setOpenId(id);
  };
  const close = () => {
    returnFocusTo.current = returnFocusTo.current ?? openId;
    setOpenId(null);
  };

  /**
   * Two presentations, one state (W17-22). Wide: the panel below the list.
   * Narrow: an overlay dialog over it, because a 390px column has no room for
   * both. Which one is drawn never changes what `?finding=` means.
   */
  const overlay = useOverlayLayout();

  /**
   * Scroll the detail panel into view when one opens (W16-05, F14).
   *
   * The panel renders BELOW the table, so on a laptop the actions — the note
   * field, the dismiss reason, Confirm and Dismiss — land under the fold and
   * clicking a finding looks like it did nothing. Triage is the workflow this
   * screen exists for, and it began with a click that appeared to fail.
   *
   * `block: 'nearest'` rather than 'start': when the panel is already visible,
   * moving the page anyway would yank the row the person just clicked out from
   * under the cursor.
   *
   * In overlay mode the dialog takes FOCUS instead: a keyboard user must land
   * inside the thing now covering the list, and Escape must be heard from it.
   */
  const detailRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (openId === null) {
      // Closed: hand focus back to the row that opened it, if the row is
      // still on the page. Paged away or filtered out, there is nothing
      // honest to focus and the browser's default is left alone.
      const id = returnFocusTo.current;
      returnFocusTo.current = null;
      if (id === null) return;
      document.querySelector<HTMLElement>(`[data-testid="finding-open-${id}"]`)?.focus();
      return;
    }
    if (overlay) detailRef.current?.focus();
    else detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [openId, overlay]);
  return { setOpenId, openFromRow, close, overlay, detailRef };
}

type OpenNav = ReturnType<typeof useOpenFindingNav>;

/** Filters that only arrive by link are said, and can be removed. */
function linkFiltersOf(F: FilterValues) {
  const {
    cveId,
    chainId,
    folderFilter,
    idsFilter,
    scanRunFilter,
    closedByFilter,
    passFilter,
    foundByModel,
    securityGroup,
    severityExact,
  } = F;
  const count = (list: string) => list.split(',').length;
  const linkFilters: { key: keyof FindingsSearch; label: ReactNode; testId: string }[] = [
    ...(cveId
      ? [
          {
            key: 'cve_id' as const,
            testId: 'clear-cve',
            label: (
              <>
                CVE <span className="font-mono">{cveId}</span>
              </>
            ),
          },
        ]
      : []),
    ...(chainId
      ? [{ key: 'chain_id' as const, testId: 'clear-chain', label: 'One attack chain' }]
      : []),
    ...(folderFilter
      ? [
          {
            key: 'folder' as const,
            testId: 'clear-folder',
            label: <>Folder {groupLabel('folder', folderFilter)}</>,
          },
        ]
      : []),
    ...(idsFilter
      ? [
          {
            key: 'ids' as const,
            testId: 'clear-ids',
            label: `${count(idsFilter)} chosen finding${count(idsFilter) === 1 ? '' : 's'}`,
          },
        ]
      : []),
    ...(scanRunFilter
      ? [
          {
            key: 'scan_run_id' as const,
            testId: 'clear-scan-run',
            label: `Raised by scan run ${scanRunFilter.replace(/,/g, ', ')}`,
          },
        ]
      : []),
    ...(closedByFilter
      ? [
          {
            key: 'closed_by_scan_run' as const,
            testId: 'clear-closed-by',
            label: `Closed by scan run ${closedByFilter.replace(/,/g, ', ')}`,
          },
        ]
      : []),
    ...(passFilter
      ? [
          {
            key: 'ai_pass_run_id' as const,
            testId: 'clear-ai-pass',
            label: `Raised by AI pass ${passFilter}`,
          },
        ]
      : []),
    ...(foundByModel
      ? [{ key: 'found_by' as const, testId: 'clear-found-by', label: 'Raised by a model' }]
      : []),
    ...(securityGroup
      ? [
          {
            key: 'dimension_group' as const,
            testId: 'clear-security-group',
            label: 'Security findings (every security scanner)',
          },
        ]
      : []),
    ...(severityExact
      ? [
          {
            key: 'severity' as const,
            testId: 'clear-severity',
            label: `Severity: ${SEVERITY_LABEL[Number(severityExact)] ?? severityExact} only`,
          },
        ]
      : []),
  ];
  return linkFilters;
}

/**
 * W28-04: every filter behind + Filter that is on, as a removable chip, so
 * a filter that is set is never out of sight. `text` is the plain label for
 * the remove button's accessible name.
 */
function chipsOf(F: FilterValues, scannerName: (key: string) => string) {
  const {
    dimension,
    riskBand,
    scannerKey,
    verifyStatus,
    ruleId,
    shadowMode,
    testsMode,
    confidenceMin,
    kev,
    inChain,
  } = F;
  const chip = (
    key: string,
    text: string,
    clear: Partial<Record<keyof FindingsSearch, string | boolean>>,
  ) => ({ key, text, label: text, clear });
  const chips = [
    ...(dimension
      ? [chip('dimension', `Dimension: ${dimensionLabel(dimension)}`, { dimension: '' })]
      : []),
    ...(riskBand
      ? [
          chip(
            'risk_band',
            `Risk: ${RISK_BAND_LABEL[riskBand as keyof typeof RISK_BAND_LABEL] ?? riskBand}`,
            { risk_band: '' },
          ),
        ]
      : []),
    ...(scannerKey
      ? [chip('scanner_key', `Scanner: ${scannerName(scannerKey)}`, { scanner_key: '' })]
      : []),
    ...(verifyStatus
      ? [
          chip(
            'verify_status',
            `Verification: ${VERIFY_FILTER_LABEL[verifyStatus] ?? verifyStatus}`,
            { verify_status: '' },
          ),
        ]
      : []),
    ...(ruleId ? [chip('rule_id', `Rule: ${ruleId}`, { rule_id: '' })] : []),
    ...(shadowMode !== 'exclude'
      ? [
          chip(
            'experimental',
            `Rule stage: ${SHADOW_OPTIONS.find((o) => o.value === shadowMode)?.label ?? shadowMode}`,
            { experimental: 'exclude' },
          ),
        ]
      : []),
    ...(testsMode !== 'exclude'
      ? [
          chip('tests', TESTS_OPTIONS.find((o) => o.value === testsMode)?.label ?? testsMode, {
            tests: 'exclude',
          }),
        ]
      : []),
    ...(confidenceMin
      ? [chip('confidence_min', `Confidence ${confidenceMin}/5 and above`, { confidence_min: '' })]
      : []),
    ...(kev ? [chip('kev', 'Known exploited (KEV)', { kev: false })] : []),
    ...(inChain ? [chip('in_chain', 'In an attack chain', { in_chain: false })] : []),
  ];
  return chips;
}

/** The page of findings, its paging and selection, and the facets beside it. */
function useFindingsList(F: FilterState) {
  const { filterQuery, repos, search, ruleId, folderFilter, idsFilter } = F;
  const readyFixCount = useReadyFixes(repos).data?.items?.length ?? 0;
  const activeFilterCount = Object.keys(filterQuery).filter(
    (k) => k !== 'repo_id' && k !== 'sort' && k !== 'dir',
  ).length;
  /**
   * Keyset paging (W17-22). The API has returned `next_cursor` since W6-04 and
   * the explorer showed the first fifty and no way to the fifty-first. The
   * cursors walked so far are a stack: Next pushes the page's `next_cursor`,
   * Previous pops. Held against the filters that produced them — a filter
   * change is a new list, and a cursor into the old one would be a 400.
   *
   * Deliberately NOT in the URL: a cursor is opaque and encodes a position in
   * a list that reorders as findings are triaged. The finding is what a link
   * carries; the by-id fetch below covers a selection the page no longer holds.
   */
  const filterKey = JSON.stringify(filterQuery);
  const [paging, setPaging] = useState<{ key: string; cursors: string[] }>({
    key: filterKey,
    cursors: [],
  });
  const cursors = paging.key === filterKey ? paging.cursors : [];
  const cursor = cursors[cursors.length - 1];

  const listDescriptor = {
    endpoint: '/findings',
    query: { ...filterQuery, ...(cursor ? { cursor } : {}) },
  } as const;

  const { data, isLoading, isError, error, refetch, isPlaceholderData } =
    useApiQuery<FindingPage>(listDescriptor);
  const { data: stats } = useApiQuery<FindingStats>({ endpoint: '/findings/stats' });
  // The scanner facet is driven by the REGISTRY, not a hard-coded list: a
  // scanner added in a later wave becomes filterable without touching this
  // screen (SECURITY_SUITE §5).
  const { data: scanners } = useApiQuery<{ items: { key: string; display_name: string }[] }>({
    endpoint: '/scanners',
  });
  // W18-29: rules come from what findings carry, so a fast-lane rule with no
  // registry row is filterable the day it raises its first finding.
  const { data: facets } = useApiQuery<FindingFacets>({ endpoint: '/findings/facets' });
  const scannerName = (key: string) =>
    scanners?.items.find((s) => s.key === key)?.display_name ??
    (key === 'other' ? 'Model review' : key);
  const shadowHidden = data?.shadow_hidden ?? 0;
  const testsHidden = data?.tests_hidden ?? 0;
  const items = data?.items ?? [];
  /**
   * The selection, held against the list it was made in (W20-03, UX_TODO
   * FND-12). It survived paging and filter changes, so "12 selected" could
   * count rows no longer on screen and a bulk Dismiss silently acted on them.
   * A different page or a different filter is a different list, and starts
   * with nothing selected.
   */
  const selectionKey = `${filterKey}|${cursor ?? ''}`;
  const [selection, setSelection] = useState<{ key: string; ids: number[] }>({
    key: selectionKey,
    ids: [],
  });
  const selected = selection.key === selectionKey ? selection.ids : [];
  const setSelected = (update: (ids: number[]) => number[]) =>
    setSelection({ key: selectionKey, ids: update(selected) });
  const selectedFindings = items.filter((f) => selected.includes(f.id));
  const allOnPage = items.length > 0 && items.every((f) => selected.includes(f.id));
  const someOnPage = !allOnPage && items.some((f) => selected.includes(f.id));

  /**
   * "Select all N matching" (W20-08, UX_TODO FND-12). Offered once the whole
   * page is selected and more match than the page holds. The ids come from
   * GET /findings/ids under the same filters as `total`, so the bar acts on
   * exactly the findings it names. Held against the filters like the page
   * selection; unticking any row on the page drops back to the page.
   */
  const [matching, setMatching] = useState<{
    key: string;
    ids: number[];
    truncated: boolean;
  } | null>(null);
  const [matchingState, setMatchingState] = useState<{ pending: boolean; error: unknown }>({
    pending: false,
    error: null,
  });
  const allMatching = matching && matching.key === filterKey && allOnPage ? matching : null;
  const total = data?.total ?? 0;
  // W25-14: a large list opens grouped by rule; a list already narrowed to one
  // group (or to named findings) is a list.
  const groupBy = effectiveGroupBy(
    search.group_by,
    data?.total,
    Boolean(ruleId || folderFilter || idsFilter),
  );
  const groupQuery: Record<string, string> = Object.fromEntries(
    Object.entries(filterQuery).filter(([k]) => k !== 'sort' && k !== 'dir'),
  ) as Record<string, string>;
  const selectAllMatching = async () => {
    setMatchingState({ pending: true, error: null });
    try {
      const found = await apiFetch<{ ids: number[]; truncated: boolean }>(
        buildUrl('/findings/ids', { query: filterQuery }),
      );
      setMatching({ key: filterKey, ids: found.ids, truncated: found.truncated });
      setMatchingState({ pending: false, error: null });
    } catch (error) {
      setMatchingState({ pending: false, error });
    }
  };
  return {
    readyFixCount,
    activeFilterCount,
    filterKey,
    setPaging,
    cursors,
    cursor,
    listDescriptor,
    data,
    isLoading,
    isError,
    error,
    refetch,
    isPlaceholderData,
    stats,
    scanners,
    facets,
    scannerName,
    shadowHidden,
    testsHidden,
    items,
    selectionKey,
    setSelection,
    selected,
    setSelected,
    selectedFindings,
    allOnPage,
    someOnPage,
    setMatching,
    matchingState,
    allMatching,
    total,
    groupBy,
    groupQuery,
    selectAllMatching,
  };
}

type ListState = ReturnType<typeof useFindingsList>;

/** The open finding: from the list, or fetched by id when the list does not hold it. */
function useOpenFindingDetail(F: FilterState, L: ListState, nav: OpenNav) {
  const { openId } = F;
  const { items, isLoading, listDescriptor } = L;
  const { close } = nav;
  /**
   * The open finding, fetched by id when the LIST does not hold it (W16-32).
   *
   * The filters are component state, so a link resolves against the
   * RECIPIENT'S view — a link to a dismissed finding, opened by someone whose
   * Status is the default "open", found nothing. Enabled only in that case, so
   * an ordinary click costs no extra request: the row is already in hand.
   * Since W17-22 the same fetch covers a selection on a page other than the
   * one showing.
   */
  const inList = openId !== null ? items.find((f) => f.id === openId) : undefined;
  const fetched = useApiQuery<Finding>(
    { endpoint: '/findings/{id}', path: { id: String(openId ?? '') } },
    { enabled: openId !== null && !inList && !isLoading },
  );
  // NEVER THE PREVIOUS ONE (W17-22, acceptance 4). useApiQuery keeps the last
  // answer on screen while the next loads, which is right for a chart under a
  // changing window and wrong here: #99's evidence under a URL that says #100
  // is the previous selection shown for an id this workspace may not be
  // allowed to see. Placeholder data is a loading state, not a finding.
  const fetchedNow = fetched.isPlaceholderData ? undefined : fetched.data;
  const openFinding = inList ?? (openId !== null ? fetchedNow : undefined);
  const fetchStatus = statusOf(fetched.error);
  const fetchPending =
    openId !== null &&
    openFinding === undefined &&
    !fetched.isError &&
    (isLoading || fetched.isPending || fetched.isPlaceholderData);

  const detail =
    openId === null ? null : openFinding ? (
      <FindingDetail
        // Remounted per finding (W20-03): a note typed for one finding must
        // not carry over to the next one opened.
        key={openFinding.id}
        finding={openFinding}
        onClose={close}
        invalidate={[queryKeyFor(listDescriptor), queryKeyFor({ endpoint: '/findings/stats' })]}
      />
    ) : fetchPending ? (
      <div className="text-sm text-fg-muted" data-testid="finding-loading">
        Opening finding #{openId}…
      </div>
    ) : fetchStatus === 403 ? (
      // Distinct from not-found: the finding exists and this account may not
      // read it. Nothing of it is shown, and retrying will not change that.
      <div className="panel p-3 text-sm text-fg-muted" data-testid="finding-forbidden">
        You are not permitted to view finding #{openId}. Ask a workspace admin if you think you
        should be.
      </div>
    ) : fetched.isError && fetchStatus !== 404 ? (
      <div className="panel p-3 text-sm text-fg-muted" data-testid="finding-load-failed">
        Finding #{openId} could not be loaded ({fetched.error.message}).{' '}
        <button
          type="button"
          className="text-accent underline underline-offset-2"
          onClick={() => void fetched.refetch()}
        >
          Retry
        </button>
      </div>
    ) : (
      // NOT SILENCE (W16-16), and now only for a finding that genuinely is
      // not there (W16-32). The by-id fetch covers the filters case, so
      // reaching here means the id does not exist in this workspace —
      // deleted, mistyped, or somebody else's (which the API answers with the
      // same 404, so a link cannot probe for ids).
      <div className="panel p-3 text-sm text-fg-muted" data-testid="finding-not-in-view">
        Finding #{openId} is not in this workspace. It may have been deleted, or the link may be for
        a different RepoPulse install.
      </div>
    );
  return { detail, openFinding };
}

function FindingsExplorer() {
  const F = useFindingFilters();
  const nav = useOpenFindingNav(F);
  const L = useFindingsList(F);
  const { detail, openFinding } = useOpenFindingDetail(F, L, nav);
  const { openId, setFilters, filterQuery, search } = F;
  const { items, data, total, groupBy, groupQuery, activeFilterCount } = L;
  const { setOpenId } = nav;
  const [triage, setTriage] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [showFixes, setShowFixes] = useState(false);
  const chips = chipsOf(F, L.scannerName);
  const linkFilters = linkFiltersOf(F);

  return (
    <div className="flex flex-col gap-4" data-testid="findings">
      {/* W18-28: titled after the rail entry ("Findings") that leads here, with
          the triage action beside the title instead of floating alone. */}
      <PageHeader
        title="Findings"
        description="Findings from every scanner and model review, across repositories."
        actions={
          <>
            {/* W28-04 (LW-6): one primary action up front. Sensitive changes,
                Save as view and Export are each used now and then, so they
                share one More menu instead of three buttons. */}
            <Popover label="More" testId="findings-more" panelClassName="flex w-80 flex-col gap-4">
              <Link
                to="/sensitive-changes"
                search={(prev: Record<string, unknown>) => ({ repos: prev.repos }) as never}
                className="text-sm text-accent hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                data-testid="link-sensitive-changes"
              >
                Sensitive changes →
              </Link>
              <SaveAsViewButton
                widgets={[]}
                window="30d"
                repos={undefined}
                defaultName="Findings — my filters"
                label="Save filters as view…"
                stay
                config={findingsViewConfig(search as Record<string, unknown>)}
              />
              {/* W20-18 (UX_TODO X-08): the list under its current filters, as a file. */}
              <ExportFindings inline filters={filterQuery} total={data?.total} />
            </Popover>
            {/* W20-03 (UX_TODO FND-10): the queue holds this page, at most
                fifty, and was labelled as though it were the whole queue. */}
            <button
              type="button"
              // W29-02 (HI-1): while a finding is open its Confirm is the one
              // filled button; Triage steps back to a bordered button.
              className={`rounded-md ${openId ? 'border border-border hover:border-accent' : 'btn-primary'} text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent inline-flex items-center justify-center h-10 px-3`}
              data-testid="start-triage"
              disabled={items.length === 0}
              onClick={() => setTriage(true)}
            >
              {typeof data?.total === 'number'
                ? `Triage this page (${items.length} of ${data.total.toLocaleString()})`
                : `Triage this page (${items.length})`}
            </button>
          </>
        }
      />

      {/* W20-21 (UX_TODO FND-43): on a phone the filters fold behind a
          disclosure that says how many are on. */}
      <button
        type="button"
        className="self-start rounded-md border border-border text-sm md:hidden focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent inline-flex items-center justify-center h-8 px-3"
        aria-expanded={filtersOpen}
        aria-controls="finding-filters"
        data-testid="filters-toggle"
        onClick={() => setFiltersOpen((o) => !o)}
      >
        Filters ({activeFilterCount})
      </button>
      <FindingFilters F={F} L={L} chips={chips} linkFilters={linkFilters} open={filtersOpen} />
      <FindingsNotices
        F={F}
        L={L}
        showFixes={showFixes}
        setShowFixes={setShowFixes}
        setOpenId={setOpenId}
      />
      <SelectAllMatching L={L} />
      <FindingsBulkActions F={F} L={L} />

      {groupBy !== 'none' ? (
        <FindingGroupsPanel
          by={groupBy}
          query={groupQuery}
          onShowGroup={(filter) => setFilters(filter)}
          onUngroup={() => setFilters({ group_by: total > GROUP_THRESHOLD ? 'none' : '' })}
          onOpen={(id) => setOpenId(id)}
        />
      ) : (
        <FindingsTable F={F} L={L} nav={nav} />
      )}

      <FindingsTriage L={L} triage={triage} setTriage={setTriage} />
      <FindingDetailFrame
        detail={detail}
        nav={nav}
        title={openFinding?.title ?? `Finding #${openId}`}
      />
    </div>
  );
}

type Chips = ReturnType<typeof chipsOf>;
type LinkFilters = ReturnType<typeof linkFiltersOf>;

/** Search, Status and Min severity up front; the rest behind + Filter; chips for what is on. */
function FindingFilters({
  F,
  L,
  chips,
  linkFilters,
  open: filtersOpen,
}: {
  F: FilterState;
  L: ListState;
  chips: Chips;
  linkFilters: LinkFilters;
  open: boolean;
}) {
  const { setFilters, draft, setDraft, status, severityMin } = F;
  return (
    <>
      {/* W28-04 (LW-6, choice overload): search, Status and Min severity up
          front, every other filter behind + Filter. The repository filter is
          the topbar's repository picker. A filter that is on shows as a chip
          with a remove button, so nothing set is ever hidden. Every filter is
          still a URL parameter, so links and saved views keep working. */}
      <div
        id="finding-filters"
        className={`${filtersOpen ? 'flex' : 'hidden'} flex-col gap-3 md:flex`}
        data-testid="finding-filters"
      >
        <div className="flex flex-wrap items-end gap-3">
          {/* W20-13 (UX_TODO FND-20): "find the lodash one" without paging. */}
          <form
            role="search"
            className="flex min-w-0 max-w-xl flex-1 basis-72 items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              setFilters({ q: draft.trim() });
            }}
          >
            <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-fg-muted">
              Search
              <input
                type="search"
                className="panel h-10 w-full px-3 text-sm"
                data-testid="filter-q"
                placeholder="Title, file, CVE or rule"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
              />
            </label>
            <button
              type="submit"
              className="rounded-md border border-border text-sm hover:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent inline-flex items-center justify-center h-10 px-3"
              data-testid="filter-q-submit"
            >
              Search
            </button>
          </form>
          <label className="flex w-64 min-w-0 flex-col gap-1 text-xs text-fg-muted max-sm:w-full">
            Status
            <select
              className="panel h-10 w-full px-2 text-sm"
              data-testid="filter-status"
              value={status}
              onChange={(e) => setFilters({ status: e.target.value })}
            >
              <option value="">Any</option>
              {STATUS_FILTERS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex w-48 min-w-0 flex-col gap-1 text-xs text-fg-muted max-sm:w-full">
            Min severity
            <select
              className="panel h-10 w-full px-2 text-sm"
              data-testid="filter-severity"
              value={severityMin}
              onChange={(e) => setFilters({ severity_min: e.target.value })}
            >
              <option value="">Any</option>
              {[5, 4, 3, 2].map((s) => (
                <option key={s} value={s}>
                  {SEVERITY_LABEL[s]} and above
                </option>
              ))}
            </select>
          </label>
          <MoreFilters F={F} L={L} chips={chips} />
        </div>
        <FilterChips chips={chips} linkFilters={linkFilters} setFilters={setFilters} />
      </div>
    </>
  );
}

/** + Filter: every filter not up front. */
function MoreFilters({ F, L, chips }: { F: FilterState; L: ListState; chips: Chips }) {
  const { setFilters, dimension, riskBand, scannerKey, verifyStatus, ruleId } = F;
  const { scanners, facets, scannerName } = L;
  return (
    <Popover
      label={chips.length > 0 ? `+ Filter (${chips.length})` : '+ Filter'}
      testId="filters-add"
      align="start-then-end"
      panelClassName="grid w-[44rem] grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3"
    >
      <label className="flex min-w-0 flex-col gap-1 text-xs text-fg-muted">
        Dimension
        <select
          className="panel w-full px-2 py-1 text-sm"
          data-testid="filter-dimension"
          value={dimension}
          onChange={(e) => setFilters({ dimension: e.target.value })}
        >
          <option value="">Any</option>
          {DIMENSIONS.map((d) => (
            <option key={d} value={d}>
              {/* Marked in the option itself, so the cost of choosing it is
                        visible BEFORE the click rather than as an empty table
                        afterwards (W9-14). */}
              {dimensionLabel(d)}
              {awaitingProducer(d) ? ' — not yet produced' : ''}
            </option>
          ))}
        </select>
      </label>
      <label className="flex min-w-0 flex-col gap-1 text-xs text-fg-muted">
        Risk
        <select
          className="panel w-full px-2 py-1 text-sm"
          data-testid="filter-risk-band"
          value={riskBand}
          onChange={(e) => setFilters({ risk_band: e.target.value })}
        >
          <option value="">Any</option>
          {Object.entries(RISK_BAND_LABEL).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex min-w-0 flex-col gap-1 text-xs text-fg-muted">
        Scanner
        <select
          className="panel w-full px-2 py-1 text-sm"
          data-testid="filter-scanner"
          value={scannerKey}
          onChange={(e) => setFilters({ scanner_key: e.target.value })}
        >
          <option value="">Any source</option>
          {(scanners?.items ?? []).map((s) => (
            <option key={s.key} value={s.key}>
              {s.display_name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex min-w-0 flex-col gap-1 text-xs text-fg-muted">
        Verification
        <select
          className="panel w-full px-2 py-1 text-sm"
          data-testid="filter-verify"
          value={verifyStatus}
          onChange={(e) => setFilters({ verify_status: e.target.value })}
        >
          <option value="">Any</option>
          {Object.entries(VERIFY_FILTER_LABEL).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex min-w-0 flex-col gap-1 text-xs text-fg-muted">
        Rule
        <select
          className="panel w-full px-2 py-1 text-sm"
          data-testid="filter-rule"
          value={ruleId}
          onChange={(e) => setFilters({ rule_id: e.target.value })}
        >
          <option value="">Any rule</option>
          {groupRules(facets?.rules ?? []).map(([scanner, rules]) => (
            <optgroup key={scanner} label={scannerName(scanner)}>
              {rules.map((r) => (
                <option key={r.rule_id} value={r.rule_id}>
                  {r.rule_id} ({ruleCounts(r)})
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      <MoreFilterOptions F={F} L={L} />
    </Popover>
  );
}

function MoreFilterOptions({ F, L }: { F: FilterState; L: ListState }) {
  const { setFilters, shadowMode, testsMode, confidenceMin, sort, foundByModel, kev, inChain } = F;
  const { facets, groupBy, total } = L;
  return (
    <>
      <label className="flex min-w-0 flex-col gap-1 text-xs text-fg-muted">
        Test code
        <select
          className="panel w-full px-2 py-1 text-sm"
          data-testid="filter-tests"
          value={testsMode}
          onChange={(e) => setFilters({ tests: e.target.value })}
        >
          {TESTS_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex min-w-0 flex-col gap-1 text-xs text-fg-muted">
        Rule stage
        <select
          className="panel w-full px-2 py-1 text-sm"
          data-testid="filter-shadow"
          value={shadowMode}
          onChange={(e) => setFilters({ experimental: e.target.value })}
        >
          {SHADOW_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
              {o.value === 'only' && facets ? ` (${facets.shadow_total})` : ''}
            </option>
          ))}
        </select>
      </label>
      <label className="flex min-w-0 flex-col gap-1 text-xs text-fg-muted">
        Min confidence
        <select
          className="panel w-full px-2 py-1 text-sm"
          data-testid="filter-confidence"
          value={confidenceMin}
          onChange={(e) => setFilters({ confidence_min: e.target.value })}
        >
          <option value="">Any</option>
          {[5, 4, 3, 2].map((c) => (
            <option key={c} value={c}>
              {c}/5 and above
            </option>
          ))}
        </select>
      </label>
      {/* Below md the column headers are hidden, so sorting lives here;
                from md up it lives in the headers (W26-05). */}
      <label className="flex min-w-0 flex-col gap-1 text-xs text-fg-muted md:hidden">
        Sort
        <select
          className="panel w-full px-2 py-1 text-sm"
          data-testid="filter-sort"
          value={sort ?? ''}
          onChange={(e) => setFilters({ sort: e.target.value, dir: '' })}
        >
          {SORT_COLUMNS.map((c) => (
            <option key={c.key} value={c.key === 'risk' ? '' : c.key}>
              {c.option}
            </option>
          ))}
        </select>
      </label>
      {/* W25-14: roll the list up by rule or folder. A list over
                GROUP_THRESHOLD opens grouped by rule on its own. */}
      <label className="flex min-w-0 flex-col gap-1 text-xs text-fg-muted">
        Group
        <select
          className="panel w-full px-2 py-1 text-sm"
          data-testid="group-by"
          value={groupBy}
          onChange={(e) => {
            const by = e.target.value as GroupBy;
            setFilters({ group_by: by === 'none' && total <= GROUP_THRESHOLD ? '' : by });
          }}
        >
          <option value="none">No grouping</option>
          <option value="rule">By rule</option>
          <option value="folder">By folder</option>
        </select>
      </label>
      <div className="flex flex-col justify-end gap-2">
        {/* W25-14: the model-assisted tier's own filter. When on it is a
                  chip ("Raised by a model"), in the grouped view and the list. */}
        <label className="flex items-center gap-2 text-xs text-fg-muted">
          <input
            type="checkbox"
            data-testid="filter-model-assisted"
            checked={foundByModel}
            onChange={(e) => setFilters({ found_by: e.target.checked ? 'model' : '' })}
          />
          Model-assisted only
        </label>
        <label className="flex items-center gap-2 text-xs text-fg-muted">
          <input
            type="checkbox"
            data-testid="filter-kev"
            checked={kev}
            onChange={(e) => setFilters({ kev: e.target.checked })}
          />
          Known exploited (KEV)
        </label>
        <label className="flex items-center gap-2 text-xs text-fg-muted">
          <input
            type="checkbox"
            data-testid="filter-in-chain"
            checked={inChain}
            onChange={(e) => setFilters({ in_chain: e.target.checked })}
          />
          In an attack chain
        </label>
      </div>
    </>
  );
}

function FilterChips({
  chips,
  linkFilters,
  setFilters,
}: {
  chips: Chips;
  linkFilters: LinkFilters;
  setFilters: (patch: FilterPatch) => void;
}) {
  return (
    <>
      {/* Every filter that is on, as a chip: the ones behind + Filter and
            the ones that only arrive by link. */}
      {chips.length + linkFilters.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="filter-chips">
          {chips.map((c) => (
            <span
              key={c.key}
              className="inline-flex h-8 items-center gap-1 rounded-full border border-border bg-surface-2 pr-1 pl-3"
              data-testid={`chip-${c.key}`}
            >
              {c.label}
              <button
                type="button"
                className="inline-flex size-6 items-center justify-center rounded-full text-fg-muted hover:bg-surface hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                aria-label={`Remove filter: ${c.text}`}
                data-testid={`chip-remove-${c.key}`}
                onClick={() => setFilters(c.clear)}
              >
                ×
              </button>
            </span>
          ))}
          {linkFilters.length > 0 && (
            <span className="contents" data-testid="link-filters">
              {linkFilters.map((f) => (
                <span
                  key={f.key}
                  className="inline-flex h-8 items-center gap-1 rounded-full border border-border bg-surface-2 pr-1 pl-3"
                >
                  {f.label}
                  <button
                    type="button"
                    className="rounded-full px-2 text-accent underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                    data-testid={f.testId}
                    onClick={() => setFilters({ [f.key]: '' })}
                  >
                    remove
                  </button>
                </span>
              ))}
            </span>
          )}
        </div>
      )}
    </>
  );
}

/** Analysis quality, hidden shadow findings, and fixes ready to apply. */
function FindingsNotices({
  F,
  L,
  showFixes,
  setShowFixes,
  setOpenId,
}: {
  F: FilterState;
  L: ListState;
  showFixes: boolean;
  setShowFixes: (update: (s: boolean) => boolean) => void;
  setOpenId: (id: number | null) => void;
}) {
  const { shadowMode, testsMode, setFilters, repos } = F;
  const { stats, shadowHidden, testsHidden, readyFixCount } = L;
  return (
    <>
      {/* W28-04: three notices, one quiet line. Analysis quality is ACROSS
          THE WORKSPACE and says so (W16-50): a false-positive rate over one
          repository's three findings would be noise reported as a signal. */}
      <div
        className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-fg-muted"
        data-testid="findings-notices"
      >
        <span data-testid="fp-widget">
          Analysis quality (whole workspace):{' '}
          <span className="font-medium tabular-nums text-fg">
            {/* null, not 0: nothing reviewed yet must not read as a flawless
                model (FR-INSIGHTS-1). */}
            {stats?.false_positive_rate === null || stats?.false_positive_rate === undefined
              ? '—'
              : `${Math.round(stats.false_positive_rate * 100)}%`}
          </span>{' '}
          <span data-testid="fp-basis">
            {stats?.false_positive_rate === null
              ? 'no findings triaged yet'
              : typeof stats?.triaged === 'number'
                ? // W20-13 (FND-71): of what a person judged, not of everything.
                  `dismissed as false positive, of ${stats.triaged.toLocaleString()} triaged`
                : 'dismissed as false positive'}
          </span>
          {' · '}
          <span className="font-medium tabular-nums text-fg">{stats?.total ?? 0}</span> findings
          total, all repositories
        </span>
        {/* NEVER HIDDEN SILENTLY (W18-29). The default leaves shadow findings
            out, and says so whenever that changed what the list shows. */}
        {shadowMode === 'exclude' && shadowHidden > 0 && (
          <span
            className="inline-flex flex-wrap items-center gap-2"
            data-testid="shadow-hidden-note"
            role="status"
          >
            <ShadowBadge />
            <span>
              {shadowHidden} {shadowHidden === 1 ? 'finding' : 'findings'} from rules still in
              shadow {shadowHidden === 1 ? 'matches' : 'match'} these filters and{' '}
              {shadowHidden === 1 ? 'is' : 'are'} not listed.
            </span>
            <button
              type="button"
              className="min-h-6 text-fg underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
              data-testid="shadow-show"
              onClick={() => setFilters({ experimental: 'include' })}
            >
              Show them, marked
            </button>
          </span>
        )}
        {/* W25-17: test code the same way: left out, and said. */}
        {testsMode === 'exclude' && testsHidden > 0 && (
          <span
            className="inline-flex flex-wrap items-center gap-2"
            data-testid="tests-hidden-note"
            role="status"
          >
            <TestCodeBadge />
            <span>
              {testsHidden} {testsHidden === 1 ? 'finding' : 'findings'} in test code{' '}
              {testsHidden === 1 ? 'matches' : 'match'} these filters and{' '}
              {testsHidden === 1 ? 'is' : 'are'} not listed.
            </span>
            <button
              type="button"
              className="min-h-6 text-fg underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
              data-testid="tests-show"
              onClick={() => setFilters({ tests: 'include' })}
            >
              Show them, marked
            </button>
          </span>
        )}
        {/* W28-05 (AI-1): beside the Verification column's AI verdicts. */}
        <AiAccuracyNote compact />
        {/* W22-09: verified fixes drafted after the AI judged a scan's rule hits. */}
        {readyFixCount > 0 && (
          <button
            type="button"
            className="text-fg underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
            aria-expanded={showFixes}
            aria-controls="ready-fixes-list"
            data-testid="ready-fixes-toggle"
            onClick={() => setShowFixes((s) => !s)}
          >
            {showFixes ? 'Hide' : 'Show'} {readyFixCount} {readyFixCount === 1 ? 'fix' : 'fixes'}{' '}
            ready to apply
          </button>
        )}
      </div>
      {showFixes && (
        <div id="ready-fixes-list">
          <ReadyFixes repos={repos} onOpen={(id) => setOpenId(id)} />
        </div>
      )}
    </>
  );
}

/** "Select all N matching" (W20-08), once the whole page is selected. */
function SelectAllMatching({ L }: { L: ListState }) {
  const { allOnPage, total, items, allMatching, setMatching, matchingState, selectAllMatching } = L;
  return (
    <>
      {allOnPage && total > items.length && (
        <div
          className="flex flex-wrap items-center gap-2 text-xs"
          data-testid="select-all-matching"
        >
          {allMatching ? (
            <>
              <span>
                All {allMatching.ids.length.toLocaleString()} findings matching these filters are
                selected
                {allMatching.truncated
                  ? ` (the most one action takes; ${total.toLocaleString()} match)`
                  : ''}
                .
              </span>
              <button
                type="button"
                className="text-accent underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                data-testid="select-page-only"
                onClick={() => setMatching(null)}
              >
                Select only this page
              </button>
            </>
          ) : (
            <>
              <span>All {items.length} findings on this page are selected.</span>
              <button
                type="button"
                className="text-accent underline underline-offset-2 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                data-testid="select-all-matching-button"
                disabled={matchingState.pending}
                onClick={() => void selectAllMatching()}
              >
                {matchingState.pending
                  ? 'Selecting…'
                  : `Select all ${total.toLocaleString()} matching`}
              </button>
            </>
          )}
          <ErrorNote error={matchingState.error} testId="select-all-matching-error" />
        </div>
      )}
    </>
  );
}

function FindingsBulkActions({ F, L }: { F: FilterState; L: ListState }) {
  const { navigate } = F;
  const { selectedFindings, allMatching, setSelection, selectionKey, setMatching, listDescriptor } =
    L;
  return (
    <BulkActions
      selected={selectedFindings}
      allMatching={allMatching ? { ids: allMatching.ids, truncated: allMatching.truncated } : null}
      onApplied={() => {
        setSelection({ key: selectionKey, ids: [] });
        setMatching(null);
      }}
      onShowIds={(ids) =>
        void navigate({
          search: (prev: Record<string, unknown>) =>
            ({ ...prev, ids: ids.join(','), status: 'any', finding: undefined }) as never,
        })
      }
      invalidate={[
        queryKeyFor(listDescriptor),
        queryKeyFor(LIST),
        queryKeyFor({ endpoint: '/findings/stats' }),
      ]}
    />
  );
}

/** The list as a table, one row per finding, with paging under it. */
function FindingsTable({ F, L, nav }: { F: FilterState; L: ListState; nav: OpenNav }) {
  const { shadowMode, dimension } = F;
  const { isLoading, isError, data, items, error, refetch, shadowHidden } = L;
  return (
    <WidgetFrame
      title={shadowMode === 'only' ? 'Shadow findings' : 'Findings'}
      state={frameState({
        isLoading,
        isError,
        isEmpty: data !== undefined && items.length === 0,
      })}
      {...(error ? { errorMessage: error.message, error } : {})}
      onRetry={() => void refetch()}
      // A dimension nothing writes yet is not a clean repository, and the
      // generic line ("findings appear once an analysis run completes") reads
      // as though one more run would fix it. Name the actual reason instead.
      emptyMessage={
        awaitingProducer(dimension)
          ? `Nothing writes ${dimensionLabel(dimension).toLowerCase()} findings yet, so this filter cannot return anything. ${DIMENSIONS_AWAITING_PRODUCER[dimension]}`
          : shadowMode === 'only'
            ? 'No shadow findings match these filters. Shadow findings come from rules still being measured; an admin promotes or retires them under Settings → Rules.'
            : shadowHidden > 0
              ? 'No findings from active rules match these filters. The ones that do match come from rules still in shadow (see above).'
              : 'No findings match these filters. Findings appear once an analysis run completes for a repository.'
      }
    >
      {/* W17-31: the table scrolls inside its own wrapper. Six columns of
              min-content pushed <main> 272px past a 390px viewport (and 134px
              past 768), so the whole Findings screen scrolled sideways — visible
              in the RP-01 baseline shot as a file column cut off mid-word. */}
      {/* W28-05 (DT-4): from xl the table fits, so the box lets go of
              overflow and the header can stick to the page as it scrolls. */}
      <div className="overflow-x-auto xl:overflow-visible">
        {/* W20-21 (UX_TODO FND-43): below md each row is a stacked card
                (CSS only, one markup), so a phone no longer scrolls sideways. */}
        <table className="table-plain table-roomy w-full text-sm md:min-w-[48rem]">
          <caption className="sr-only">Findings across every analysed repository</caption>
          <FindingsTableHead F={F} L={L} />
          <tbody data-testid="finding-rows">
            {items.map((f) => (
              // THE WHOLE ROW OPENS IT (W17-22). The baseline capture clicked a
              // row at 1440px and the URL did not change: the only control was
              // the title text, and on a wide table most of a row is not the
              // title. The button stays as the accessible control; the row is
              // the pointer target around it. `aria-current` marks the open one
              // so the list says which row the panel belongs to.
              <FindingRow key={f.id} f={f} F={F} L={L} nav={nav} />
            ))}
          </tbody>
        </table>
      </div>
      <FindingsPaging L={L} />
    </WidgetFrame>
  );
}

function FindingsTableHead({ F, L }: { F: FilterState; L: ListState }) {
  const { sortKey, sortDir, sortBy } = F;
  const { allOnPage, someOnPage, items, setSelected } = L;
  return (
    <thead className="max-md:sr-only">
      <tr className="text-left text-xs text-fg-muted">
        <th scope="col">
          {/* Select the page (W20-03, UX_TODO FND-12). The page only:
                        the selection never reaches past what is on screen. */}
          <input
            type="checkbox"
            aria-label="Select all findings on this page"
            data-testid="finding-select-page"
            checked={allOnPage}
            ref={(el) => {
              if (el) el.indeterminate = someOnPage;
            }}
            disabled={items.length === 0}
            onChange={(e) => setSelected(() => (e.target.checked ? items.map((f) => f.id) : []))}
          />
        </th>
        {/* W26-02/W26-05: every column but Verification sorts from its
                      header; the sorted one carries aria-sort and an arrow, and
                      pressing it again flips the direction. W20-13 (FND-19): the
                      list is sorted by risk by default, and no column showed it,
                      so the order looked random. */}
        {SORT_COLUMNS.map((c) => {
          const active = c.key === sortKey;
          // Age runs the other way from first-seen: youngest first is
          // "age ascending".
          const shown: SortDir | null = active
            ? c.invert
              ? sortDir === 'asc'
                ? 'desc'
                : 'asc'
              : sortDir
            : null;
          return (
            <th
              key={c.key}
              scope="col"
              {...(c.className ? { className: c.className } : {})}
              aria-sort={shown === null ? undefined : shown === 'asc' ? 'ascending' : 'descending'}
            >
              <SortHeader
                label={c.label}
                shown={shown}
                testId={`sort-${c.key}`}
                onSort={() => sortBy(c.key)}
              />
            </th>
          );
        })}
        <th scope="col">Verification</th>
      </tr>
    </thead>
  );
}

function FindingRow({ f, F, L, nav }: { f: Finding; F: FilterState; L: ListState; nav: OpenNav }) {
  const { openId } = F;
  const { selected, setSelected } = L;
  const { openFromRow } = nav;
  /** A row is one wide click target; only the checkbox is exempt (W17-22). */
  const onRowClick = (f: Finding) => (e: MouseEvent<HTMLTableRowElement>) => {
    if ((e.target as HTMLElement).closest('input, a, label')) return;
    openFromRow(f.id);
  };
  const onRowKey = (f: Finding) => (e: KeyboardEvent<HTMLTableRowElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    openFromRow(f.id);
  };
  return (
    <tr
      key={f.id}
      // W26-04 (UI-35): on a phone each row is a card, title
      // first, with a divider and room between records.
      className={`cursor-pointer border-t border-border max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-3 max-md:gap-y-1 max-md:py-3 [&>th]:max-md:order-first [&>th]:max-md:basis-full ${f.id === openId ? 'bg-accent/5' : ''}`}
      data-testid={`finding-${f.id}`}
      aria-current={f.id === openId ? 'true' : undefined}
      onClick={onRowClick(f)}
      onKeyDown={onRowKey(f)}
    >
      <td className="py-1">
        {/* TG-1 (W28-03): the label is the 44 px hit area on a phone. */}
        <label className="inline-flex items-center max-md:min-h-11 max-md:min-w-11">
          <input
            type="checkbox"
            aria-label={`Select finding ${f.id}`}
            data-testid={`finding-select-${f.id}`}
            checked={selected.includes(f.id)}
            onChange={(e) =>
              setSelected((s) => (e.target.checked ? [...s, f.id] : s.filter((i) => i !== f.id)))
            }
          />
        </label>
      </td>
      {/* Paired mark + word — never colour alone (UX_SPEC §7). */}
      <td className="py-1 whitespace-nowrap">
        <FindingSeverityBadge severity={f.severity} />
      </td>
      <td className="py-1 text-xs whitespace-nowrap" data-testid={`finding-risk-${f.id}`}>
        {f.risk_band ? (RISK_BAND_LABEL[f.risk_band] ?? f.risk_band) : 'Not priced'}
        {f.kev ? ' · KEV' : ''}
      </td>
      <th scope="row" className="py-1 text-left font-normal">
        <button
          type="button"
          className="text-accent hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          data-testid={`finding-open-${f.id}`}
          aria-expanded={f.id === openId}
          onClick={(e) => {
            // The row handler would open it too; one navigation.
            e.stopPropagation();
            openFromRow(f.id);
          }}
        >
          {f.title}
        </button>
        {/* Marked in the row, whatever the facet: a mixed list must
                          never leave the reader to guess which rows are proven. */}
        {f.experimental ? <ShadowBadge className="ml-2" /> : null}
        {f.in_tests ? <TestCodeBadge className="ml-2" /> : null}
        {/* W20-21 (UX_TODO AI-32): a model's finding is marked in
                          the list, not only in the panel. */}
        {f.found_by?.kind === 'model' ? (
          <span
            className="ml-2 rounded-sm border border-border px-1 text-xs text-fg-muted"
            title={`Raised by your AI model ${f.found_by.model}; a person should confirm it`}
            data-testid={`finding-ai-${f.id}`}
          >
            AI
          </span>
        ) : null}
        {/* W20-18 (UX_TODO X-08): where the work is tracked. */}
        <TicketLink
          url={f.external_ticket_url}
          testId={`finding-ticket-${f.id}`}
          className="ml-2 text-xs text-fg-muted"
        />
      </th>
      <td className="py-1 text-xs">{f.repo.name}</td>
      <td className="py-1 font-mono text-xs" data-testid={`finding-file-${f.id}`}>
        <MiddlePath text={locationOf(f)} />
      </td>
      <td className="py-1 text-xs">{statusLabel(f.status)}</td>
      <td
        className={`py-1 text-xs whitespace-nowrap tabular-nums ${AGE_CELL}`}
        title={`First seen ${f.first_seen_at.slice(0, 10)}`}
      >
        {ageOf(f.first_seen_at)}
      </td>
      <td className="py-1 text-xs whitespace-nowrap" data-testid={`finding-verify-${f.id}`}>
        {VERIFY_LABEL[f.verify_status]}
      </td>
    </tr>
  );
}

function FindingsPaging({ L }: { L: ListState }) {
  const { cursors, data, setPaging, filterKey, items } = L;
  return (
    <>
      {(cursors.length > 0 || data?.next_cursor) && (
        <div className="mt-2 flex items-center gap-2 text-xs" data-testid="findings-paging">
          <button
            type="button"
            className="rounded-md border border-border hover:border-accent disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent inline-flex items-center justify-center h-8 px-3"
            data-testid="findings-prev-page"
            disabled={cursors.length === 0}
            onClick={() => setPaging({ key: filterKey, cursors: cursors.slice(0, -1) })}
          >
            Previous page
          </button>
          {/* W20-13 (FND-21): where this page sits in the whole list. */}
          <span className="text-fg-muted" data-testid="findings-range">
            {items.length > 0 && typeof data?.total === 'number'
              ? `${(cursors.length * FINDINGS_PAGE_SIZE + 1).toLocaleString()}–${(
                  cursors.length * FINDINGS_PAGE_SIZE +
                  items.length
                ).toLocaleString()} of ${data.total.toLocaleString()} matching`
              : `Page ${cursors.length + 1}`}
          </span>
          <button
            type="button"
            className="rounded-md border border-border hover:border-accent disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent inline-flex items-center justify-center h-8 px-3"
            data-testid="findings-next-page"
            disabled={!data?.next_cursor}
            onClick={() => {
              if (data?.next_cursor) {
                setPaging({ key: filterKey, cursors: [...cursors, data.next_cursor] });
              }
            }}
          >
            Next page
          </button>
        </div>
      )}
    </>
  );
}

function FindingsTriage({
  L,
  triage,
  setTriage,
}: {
  L: ListState;
  triage: boolean;
  setTriage: (on: boolean) => void;
}) {
  const {
    data,
    isPlaceholderData,
    selectionKey,
    items,
    setPaging,
    filterKey,
    cursors,
    listDescriptor,
  } = L;
  return (
    <>
      {/* Mounted only on a settled page, and keyed by it: the queue takes its
          set when it opens, and "Continue with the next page" must open on
          the next page's findings, not on the previous page still on screen
          while the next one loads (W20-03, FND-10). */}
      {triage && data && !isPlaceholderData && (
        <TriageQueue
          key={selectionKey}
          findings={items}
          nextCursor={data.next_cursor}
          onNextPage={(next) => setPaging({ key: filterKey, cursors: [...cursors, next] })}
          onExit={() => setTriage(false)}
          invalidate={[queryKeyFor(listDescriptor), queryKeyFor({ endpoint: '/findings/stats' })]}
        />
      )}
    </>
  );
}

/** The open finding: an overlay sheet on a narrow screen, a panel below the list on a wide one. */
function FindingDetailFrame({
  detail,
  nav,
  title,
}: {
  detail: ReactNode;
  nav: OpenNav;
  title: string;
}) {
  const { overlay, detailRef, close } = nav;
  return (
    <>
      {detail !== null &&
        (overlay ? (
          <div
            ref={detailRef}
            // W29-03 (LW-2, LX-3): full-screen detail is a sheet, not a dialog
            // over the list: opaque, so no list text shows between its cards.
            className="fixed inset-0 z-40 overflow-auto bg-bg p-4"
            role="dialog"
            aria-modal="true"
            aria-label={title}
            tabIndex={-1}
            data-testid="finding-overlay"
            onKeyDown={(e) => {
              // Reaches here only from the loading / not-found / forbidden
              // states — the panel itself handles (and stops) its own Escape.
              if (e.key === 'Escape') close();
              // W20-13 (FND-42): Tab stays inside the modal dialog.
              trapTab(e);
            }}
          >
            <div className="mb-3 flex justify-start">
              <button
                type="button"
                aria-label="Back to the list of findings"
                className="inline-flex h-11 items-center gap-2 rounded-md border border-border px-4 text-base text-fg hover:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                data-testid="finding-overlay-close"
                onClick={close}
              >
                <span aria-hidden="true">←</span> Findings
              </button>
            </div>
            {detail}
          </div>
        ) : (
          <div ref={detailRef}>{detail}</div>
        ))}
    </>
  );
}

/**
 * A sortable column's header (W26-02, W26-05): the whole label is the button,
 * and the sorted column shows which way it runs.
 */
function SortHeader({
  label,
  shown,
  testId,
  onSort,
}: {
  label: string;
  /** The way the column runs when it is the sorted one; null when it is not. */
  shown: SortDir | null;
  testId: string;
  onSort: () => void;
}) {
  const name = label.toLowerCase();
  return (
    <button
      type="button"
      className={`-ml-1 inline-flex items-center gap-1 rounded-sm px-1 font-semibold whitespace-nowrap hover:bg-surface-2 hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${shown ? 'text-fg' : ''}`}
      data-testid={testId}
      aria-pressed={shown !== null}
      title={
        shown === null
          ? `Sort by ${name}`
          : `Sorted by ${name}, ${shown === 'asc' ? 'ascending' : 'descending'}. Press to reverse.`
      }
      onClick={onSort}
    >
      {label}
      <span aria-hidden="true" className={shown ? 'text-accent' : 'text-fg-faint'}>
        {shown === 'asc' ? '▲' : shown === 'desc' ? '▼' : '↕'}
      </span>
    </button>
  );
}

// W26-05: the orders GET /findings offers, in table column order.
const FINDING_SORT_KEYS = [
  'severity',
  'risk',
  'title',
  'repository',
  'file',
  'status',
  'first_seen',
] as const;
type FindingSortKey = (typeof FINDING_SORT_KEYS)[number];
type SortDir = 'asc' | 'desc';

function isSortKey(v: unknown): v is FindingSortKey {
  return typeof v === 'string' && (FINDING_SORT_KEYS as readonly string[]).includes(v);
}

/** Each column's first direction; the API uses the same defaults. */
const SORT_DEFAULT_DIR: Record<FindingSortKey, SortDir> = {
  risk: 'desc',
  severity: 'desc',
  title: 'asc',
  repository: 'asc',
  file: 'asc',
  status: 'asc',
  first_seen: 'asc',
};

/** Age hides between md and 1440 px wide (W26-04, UI-29); a phone card keeps it. */
const AGE_CELL = 'md:max-[1440px]:hidden';

/**
 * A path that keeps its file name (W26-04, UI-29): the directories truncate in
 * the middle, the name and line stay. The text content is the whole path.
 */
function MiddlePath({ text }: { text: string }) {
  const cut = text.lastIndexOf('/');
  if (cut <= 0) return <span className="break-all">{text}</span>;
  return (
    <span className="flex max-w-[16rem] min-w-0" title={text}>
      <span className="min-w-0 truncate">{text.slice(0, cut + 1)}</span>
      <span className="shrink-0">{text.slice(cut + 1)}</span>
    </span>
  );
}

const SORT_COLUMNS: {
  key: FindingSortKey;
  label: string;
  option: string;
  invert?: boolean;
  className?: string;
}[] = [
  { key: 'severity', label: 'Severity', option: 'Severity (highest first)' },
  { key: 'risk', label: 'Risk', option: 'Risk (highest first)' },
  { key: 'title', label: 'Finding', option: 'Finding (A to Z)' },
  { key: 'repository', label: 'Repository', option: 'Repository (A to Z)' },
  { key: 'file', label: 'File', option: 'File (A to Z)' },
  { key: 'status', label: 'Status', option: 'Status (open first)' },
  // W26-04 (UI-29): Age gives way first on a laptop-width table, so Status
  // stays on screen; the Sort menu still sorts by it.
  {
    key: 'first_seen',
    label: 'Age',
    option: 'Age (oldest first)',
    invert: true,
    className: AGE_CELL,
  },
];
