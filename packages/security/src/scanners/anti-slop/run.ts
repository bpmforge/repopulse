import { readFileSync } from 'node:fs';
import path from 'node:path';
import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  isGeneratedOrVendoredPath,
  isNonProductionPath,
  read,
  security,
  type Database,
  safeErrorText,
} from '@repopulse/shared';
import { attachExcerpts } from '../../excerpt.js';
import {
  persistFindings,
  writeImportGraph,
  type ImportGraphSnapshot,
  type IncomingFinding,
} from '@repopulse/insights';
import {
  validateFindings,
  FindingParseError,
  HostBusyError,
  HostUnavailableError,
  ModelNoAnswerError,
  ModelTimeoutError,
  ProviderError,
  mayBeSurfacedLoudly,
  needsVerification,
  findingVerdict,
  estimateTokens,
  PROMPT_BUDGET_TOKENS,
  type AnalysisGateway,
  type DiffFile,
  type SecondModelVerify,
} from '@repopulse/analysis';
import { loadChecklist } from '../owasp/checklist.js';
import { REPO_CONTEXT_MAX_TOKENS, repoContextForCandidates } from '../context/repo-context.js';
import {
  batchCandidates,
  buildCandidatePrompt,
  candidateFor,
  candidateHash,
  candidateHaystack,
  MAX_CANDIDATES_PER_RUN,
  selectCandidates,
  type SlopCandidate,
} from './candidates.js';
import { judgedHashes, rememberVerdicts } from './verdict-memory.js';
import { effectiveStatus, registryStatuses } from '../../rules/shadow.js';
import { docstringInflation, ldrFindings, LDR_FLOOR } from './ldr.js';
import { UNUSED_EXPORT_RULE_ID, unusedExports } from './unused-exports.js';
import { EXCEPTION_FLOW_RULE_ID, exceptionFlows } from './exception-flow.js';
import { REPOSITORY_CRUD_RULE_ID, repositoriesOverCrud } from './repository-crud.js';
import { PHANTOM_MODULE_RULE_ID, PHANTOM_SYMBOL_RULE_ID, phantomRefs } from './phantom-refs.js';
import {
  UNDECLARED_PACKAGE_RULE_ID,
  readPackageManifests,
  undeclaredPackages,
} from './undeclared-packages.js';
import { buildImportGraph, RESOLVE_EXTENSIONS } from './source-graph.js';
import { DELEGATION_WRAPPER_RULE_ID, delegationWrappers } from './delegation-wrappers.js';
import { SINGLE_IMPL_RULE_ID, singleImplInterfaces } from './single-impl.js';
import { STALE_JSDOC_RULE_ID, staleJsdocParams } from './stale-jsdoc.js';
import {
  NO_ASSERTION_RULE_ID,
  TEST_INTEGRITY_RULE_IDS,
  TAUTOLOGY_RULE_ID,
  testIntegrity,
  type TestIntegrityRuleId,
} from './test-integrity.js';
import { goPhantomRefs, goUnusedExports } from './go-graph.js';
import { pythonPhantomRefs } from './python-graph.js';
import { rustPhantomRefs, rustUnusedItems } from './rust-graph.js';
import {
  prSuppressionFinding,
  SUPPRESSION_CEILING_PER_KLOC,
  SUPPRESSION_DENSITY_RULE_ID,
  suppressionDensity,
} from './suppressions.js';
import { PLACEHOLDER_RULE_ID, placeholderValues } from './placeholder-values.js';
import { COMMENTED_CODE_RULE_ID, commentedOutCode } from './commented-out-code.js';
import {
  DEPRECATED_API_RULE_ID,
  DEPRECATED_API_TABLE_VERSION,
  deprecatedApis,
} from './deprecated-apis.js';
import { asyncSmells, SERIAL_AWAITS_RULE_ID, UNBOUNDED_RETRY_RULE_ID } from './async-smells.js';
import {
  ORPHAN_FLAG_RULE_ID,
  SPECULATIVE_PARAM_RULE_ID,
  speculativeGenerality,
} from './speculative.js';
import { DUPLICATE_PURPOSE_RULE_ID, duplicatePurposeDeps } from './duplicate-deps.js';
import { LIBRARY_REIMPLEMENTATION_RULE_ID, libraryReimplementations } from './library-reimpl.js';
import {
  editableManifest,
  readDeclaredDependencies,
  type DeclaredSet,
} from '../../validation/declared.js';
import {
  DEFAULT_SCAN_IMAGE,
  readRulepack,
  runSemgrepScan,
  type SemgrepRunResult,
} from '../semgrep/scanner.js';
import { rulepackMountDir } from '../../../sandbox/tooling.js';
import { dataStamp } from '../../framework/data-stamp.js';
import { getScanner } from '../../registry.js';
import { listTreeFiles } from '../../snapshot/index.js';
import {
  ANTI_SLOP_PACK_FILE_PREFIX,
  CODE_HEALTH_PACK_DIR,
  DEFAULT_EXCLUDED_GLOBS,
  isExcluded,
  type PackRunner,
} from '../logging/run.js';

// The anti_slop scanner (W9-03, CODE_HEALTH_SUITE.md §1/§4, FR-CH-3).
//
// TWO LAYERS THAT MUST NOT OVERLAP. The deterministic layer (the W9-01 pack
// plus the LDR arithmetic here) answers what a pattern can settle. The T2
// checklist answers only what it cannot — single-implementation interfaces,
// delegation-only wrappers, speculative generalisation. Asking a model about
// something a regex already decided would produce two findings for one problem
// and make the model the authority on the half it is worst at.
//
// Since anti-slop.v2 (W18-10) the layers meet at one seam: the fast lane
// FINDS, the model only JUDGES what it found (candidates.ts). The model never
// sees a diff; it sees each shadow candidate's rule, claim and lines.

export const ANTI_SLOP_SCANNER_KEY = 'anti_slop';

/**
 * The data stamp of a weekly anti-slop run (W23-09): the slop half of the
 * code-health rulepack (the files the run hands the engine), the scan image,
 * the workspace's rule lifecycle state, the in-process scanner version, and the
 * JUDGEMENT state — whether a model reviews the candidates and which one. The
 * last is the caller's to say (a gateway is per workspace and built in the
 * worker), so the run takes the finished stamp as `dataVersion` and the probe
 * builds the same one from the same function; a run done with AI off then does
 * not stand in for a run with a model on. Null when the pack cannot be read.
 */
export function antiSlopDataVersion(judgement: string, rules: string | null): string | null {
  try {
    const rulepack = readRulepack(rulepackMountDir(CODE_HEALTH_PACK_DIR), (file) =>
      file.startsWith(ANTI_SLOP_PACK_FILE_PREFIX),
    ).version;
    return dataStamp({
      rulepack,
      image: DEFAULT_SCAN_IMAGE,
      judgement,
      rules,
      scanner: getScanner(ANTI_SLOP_SCANNER_KEY)?.version,
    });
  } catch {
    return null;
  }
}

export interface AntiSlopDeps {
  db: Database;
  /**
   * W23-09. The data stamp to record on a succeeded run — `antiSlopDataVersion`,
   * built by the caller because the judgement state is theirs. Absent = no stamp,
   * so the run can never be skipped past.
   */
  dataVersion?: string | null;
  /**
   * Absent = deterministic layer only (W9-06).
   *
   * The weekly snapshot pass runs without a model on purpose: LDR and
   * docstring inflation are arithmetic and need no gateway, while the
   * judgement layer needs a T2 host, a budget and an initiator — which is a
   * wiring decision about LLM scheduling, not something to improvise inside a
   * cron. A run with no gateway reports judgment: 0 and says why.
   */
  gateway?: AnalysisGateway;
  workspaceId: number;
  repoId: number;
  commitSha: string;
  /**
   * The pull request's diff. Since anti-slop.v2 it is a SCOPE, not model
   * input: candidates are judged only in the files it names. Empty = the
   * snapshot pass, which judges every candidate in the tree.
   */
  files: readonly DiffFile[];
  /**
   * Whole-file sources: the fast lane reads them, and they are where every
   * candidate's evidence comes from. No sources = no candidates = no call.
   */
  sources?: readonly { path: string; source: string }[];
  /**
   * The snapshot read hit no cap and skipped no file (W18-02). Only then can a
   * missing module be called missing; absent = assume it was not complete.
   */
  sourcesComplete?: boolean;
  /**
   * The extracted snapshot, for the dependency-hygiene rules (W18-06), which
   * read the project's manifests. Absent = those rules stay silent: the stored
   * SBOM cannot tell a direct dependency from a transitive one, and guessing
   * from it would flag packages nobody in the project chose.
   */
  snapshotDir?: string;
  /**
   * The snapshot directory, for the W9-01 pack's anti-slop rules (W18-30).
   * Absent = no pack layer: a diff is not a tree, and the PR path has no
   * snapshot to point the engine at.
   */
  targetDir?: string;
  image?: string;
  /** Defaults to runSemgrepScan; see PackRunner. */
  runPack?: PackRunner;
  excludedGlobs?: readonly string[];
  trigger?: 'pr_synced' | 'schedule' | 'manual';
  pullRequestId?: number | null;
  /** Workspace override of SUPPRESSION_CEILING_PER_KLOC (W18-04). */
  suppressionCeiling?: number;
  /**
   * Runs a second, independent judgement (W21-03). Absent = nothing is
   * surfaced loudly. A refutation MARKS the finding contradicted; it is still
   * stored, open, for a person to decide.
   */
  verify?: SecondModelVerify;
  checklistDir?: string;
  /**
   * W27-02: run the judgement half WITHOUT holding the scan. Given, the run
   * saves its rule findings, closes, hands `judge` here and returns at once
   * (`judgementDeferred: true`); the caller runs it later (the worker: in the
   * background, on the background gateway, one at a time per repository).
   * `judge` never throws and never reopens the run. Absent = awaited inline,
   * still after the run is closed.
   *
   * Everything `judge` needs was cut from the snapshot before this returns, so
   * it may run after the snapshot is deleted (C1a).
   */
  deferJudgement?: (judge: () => Promise<AntiSlopJudgement>, ctx: { scanRunId: number }) => void;
}

export interface AntiSlopResult {
  status: 'succeeded' | 'failed';
  scanRunId: number | null;
  deterministic: number;
  /** Of `deterministic`, the `bpm-ch-*` pack findings (W18-30). */
  pack: number;
  /**
   * Findings dropped for their path: pack findings on test, script and fixture
   * paths, and (W27-01) any finding on a non-production path.
   */
  excluded: number;
  judgment: number;
  /** Fast-lane candidates sent to the model (anti-slop.v2). */
  candidates: number;
  /** Candidates left unjudged by the per-run cap — reported, never silent. */
  candidatesCapped: number;
  /** W27-02: candidates not sent because the model already judged them unchanged. */
  candidatesRemembered: number;
  /**
   * W27-02: the judgement was handed to `deferJudgement`; `judgment`,
   * `refuted`, `unverified` and `rejected` are then 0 here and reported by it.
   */
  judgementDeferred: boolean;
  /** Judgement findings a verifier refuted — stored, marked contradicted, and counted. */
  refuted: number;
  /** Judgement findings nobody could verify: stored, never surfaced loudly. */
  unverified: number;
  findingsCreated: number;
  rejected: number;
  error?: string;
}

/** Slopsquat findings already reported by the secrets/dependency scanners. */
async function existingSlopsquatFiles(
  db: Database,
  workspaceId: number,
  repoId: number,
): Promise<Set<string>> {
  const rows = await db
    .select({ file: read.findings.file })
    .from(read.findings)
    .where(
      and(
        eq(read.findings.workspaceId, workspaceId),
        eq(read.findings.repoId, repoId),
        inArray(read.findings.status, ['open', 'confirmed']),
        eq(read.findings.ruleId, 'slopsquat'),
      ),
    );
  return new Set(rows.map((r) => r.file).filter((f): f is string => f !== null));
}

/**
 * Where a rule sits in this workspace's lifecycle (§8.2), and so whether its
 * findings run in shadow.
 *
 * A rule that ships in code starts as a candidate: it runs on real scans with
 * its findings stamped experimental until an admin promotes it on evidence.
 * No registry row means nobody has decided yet, which is the shipped default.
 */
async function shippedRuleStatus(
  db: Database,
  workspaceId: number,
  ruleId: string,
): Promise<'candidate' | 'active' | 'deprecated'> {
  const registry = await registryStatuses(db, workspaceId, [ruleId]);
  return effectiveStatus('candidate', registry.get(ruleId));
}

const TEST_INTEGRITY_RULES: ReadonlySet<string> = new Set(TEST_INTEGRITY_RULE_IDS);

/**
 * W27-01, "pertinent code only": true for an anti-slop finding this scanner no
 * longer reports because its file is not production code (tests, fixtures,
 * generated, vendored or built code). Such a file gets no finding and no model
 * candidate.
 *
 * The one exception is the test-integrity family (W18-03): a test that tests
 * nothing is a fact ABOUT a test file, so those rules keep reading tests — but
 * not vendored or generated ones, which nobody here maintains.
 *
 * The sweep uses the same answer, so an old finding on such a file closes as
 * no longer reported instead of lingering open.
 */
export function isOutOfScopeSlop(row: { ruleId?: string | null; file?: string | null }): boolean {
  if (!row.file) return false;
  if (row.ruleId && TEST_INTEGRITY_RULES.has(row.ruleId)) {
    return isGeneratedOrVendoredPath(row.file);
  }
  return isNonProductionPath(row.file);
}

/** The pack rules this scanner stores (W18-30); the rest belong to logging. */
const PACK_RULE_PREFIX = 'bpm-ch-';

/**
 * What a snapshot pass may close (W20-08, UX_TODO FND-58).
 *
 * The anti-slop scanner saved with no reviewed files, so a slop finding never
 * closed after the code was cleaned up. A tree pass now reviews every source
 * file it read (and the files the pack read), and closes findings on files
 * that are gone. Only over a COMPLETE read with the manifests and the pack in
 * hand: the whole-tree rules (dead exports, phantom imports) say nothing over
 * a capped read, and the dependency-hygiene rules nothing without manifests,
 * so a partial pass must not read their silence as a fix. The judgement half
 * is never swept: it samples candidates and may not have run at all.
 *
 * A PARTIAL tree pass (2026-10-30) still closes the PACK's findings. The pack
 * runs over the snapshot on disk, not the capped source read, so the files it
 * scanned are a fact of this run whatever the reader skipped. Before this, a
 * large repository's read was always capped, nothing it found ever closed, and
 * a rule fix (#199, outline's 42 commented empty catches) changed nothing. The
 * close rule over a partial pass is exactly:
 *
 *   open/confirmed anti_slop finding, rule id in `packRuleIds` (the bpm-ch-*
 *   rules this run loaded), file in the pack's scanned paths less the files an
 *   engine error names, not reported again by this run => resolved, the same
 *   transition and history row a full run writes.
 *
 * Everything else stays as it is: the source-read rules, the judgement half,
 * repo-level rows, files the engine did not scan, and a rule id the pack no
 * longer has (removed or renamed: its findings wait for a complete pass, which
 * reviews every file and closes them as before; a partial pass did not run that
 * rule, so it has not observed them gone).
 */
export function antiSlopSweep(
  deps: Pick<
    AntiSlopDeps,
    'files' | 'sources' | 'sourcesComplete' | 'snapshotDir' | 'targetDir' | 'trigger'
  >,
  pack: Pick<SemgrepRunResult, 'scannedPaths' | 'erroredPaths' | 'pathlessErrors'> | null,
  packRuleIds: readonly string[] = [],
): {
  reviewedFiles?: string[];
  fullSweep?: {
    treeFiles?: readonly string[];
    keepOpen: (row: { ruleId: string | null; file?: string | null }) => boolean;
  };
} {
  // An error naming no file (a rule that failed to load) means the run cannot
  // vouch for any rule it did not report.
  const treePass =
    deps.files.length === 0 &&
    deps.trigger !== 'pr_synced' &&
    deps.targetDir !== undefined &&
    pack !== null &&
    (pack.pathlessErrors ?? 0) === 0;
  if (!treePass) return {};
  const errored = new Set(pack.erroredPaths ?? []);
  if (deps.sourcesComplete === true && deps.snapshotDir !== undefined) {
    const reviewed = new Set((deps.sources ?? []).map((s) => s.path));
    for (const p of pack.scannedPaths ?? []) reviewed.add(p);
    for (const p of errored) reviewed.delete(p);
    const tree = listTreeFiles(deps.snapshotDir);
    // W27-01: every non-production file in the tree is reviewed for the
    // path rule, read or not; on one this pass did not read, only the
    // out-of-scope rows close.
    const pathOnly = new Set(tree.filter((f) => isNonProductionPath(f) && !reviewed.has(f)));
    return {
      reviewedFiles: [...reviewed, ...pathOnly],
      fullSweep: {
        treeFiles: tree,
        // An out-of-scope row closes, a judgement included: the path alone
        // says this scanner no longer reports it.
        keepOpen: (row) =>
          !isOutOfScopeSlop(row) &&
          (row.ruleId === 'slop.judgment' || (!!row.file && pathOnly.has(row.file))),
      },
    };
  }
  // Partial: the pack's own rules over the pack's own files, nothing more.
  const ran = new Set(packRuleIds.filter((id) => id.startsWith(PACK_RULE_PREFIX)));
  if (pack.scannedPaths === undefined || ran.size === 0) return {};
  const scanned = pack.scannedPaths.filter((p) => !errored.has(p));
  // W27-01: whether a non-production file's findings are in scope does not
  // depend on how much of the tree was read, so a partial pass reviews every
  // such file in the tree and closes what sits on it (test-integrity rows on
  // tests excepted: isOutOfScopeSlop keeps them in scope).
  const offScope = listTreeFiles(deps.snapshotDir ?? deps.targetDir!).filter(isNonProductionPath);
  if (scanned.length === 0 && offScope.length === 0) return {};
  return {
    reviewedFiles: [...new Set([...scanned, ...offScope])],
    // No treeFiles and no repoLevel: a partial pass closes nothing on a file it
    // did not scan, and never a file-less row.
    fullSweep: {
      keepOpen: (row) => !isOutOfScopeSlop(row) && (row.ruleId === null || !ran.has(row.ruleId)),
    },
  };
}

// W30-15: the deterministic layers, one function each, in the order they run.
// Each reads the snapshot's sources and appends to the run's one findings
// list; runAntiSlopScan opens the run, calls them, persists and closes it.

type Source = { path: string; source: string };

/** What every deterministic layer reads and appends to. */
interface LayerContext {
  deps: AntiSlopDeps;
  /** Every source read, go.mod included. */
  all: readonly Source[];
  /** The code sources, without go.mod and files the dependency scan already flagged. */
  sources: readonly Source[];
  /** On a pull request run, the files it changed; null on a snapshot run. */
  prScope: Set<string> | null;
  /** Repo-level findings a PR run keeps although they name no file. */
  prKeep: Set<IncomingFinding>;
  findings: IncomingFinding[];
}

/** The sources the layers read, and the import graph written for the reprice. */
async function layerContext(
  deps: AntiSlopDeps,
  findings: IncomingFinding[],
): Promise<LayerContext> {
  // Files the dependency scanner already flagged as hallucinated packages
  // are SKIPPED here rather than re-reported: FR-CH-3 says cross-link, and
  // two findings for one package is two triage decisions for one problem.
  const alreadyFlagged = await existingSlopsquatFiles(deps.db, deps.workspaceId, deps.repoId);

  // go.mod rides along with the sources (W18-12) because it is the only map
  // from a Go import path to a directory; it is not code, so the per-file
  // layers never see it.
  const all = (deps.sources ?? []).filter((s) => !alreadyFlagged.has(s.path));
  const isGoMod = (p: string): boolean => p === 'go.mod' || p.endsWith('/go.mod');
  const sources = all.filter((s) => !isGoMod(s.path));

  // The import graph (W18-25), written down for the consumer that runs after
  // this snapshot is gone: the exposure reprice. Built from ALL sources, not
  // the slopsquat-filtered set: a file being flagged does not stop other
  // files importing it.
  // W21-02: a pull request's run reads the PR head's whole tree (the one
  // snapshot every PR scanner shares) but REPORTS only on the files the PR
  // changed, and it leaves the stored graph alone: that graph is the default
  // branch's, and the reprice would otherwise price main by a branch.
  const prScope =
    deps.trigger === 'pr_synced' && deps.files.length > 0
      ? new Set(deps.files.map((f) => f.path))
      : null;
  /** Repo-level findings a PR run keeps although they name no file. */
  const prKeep = new Set<IncomingFinding>();
  if (deps.sources?.length && prScope === null) {
    await writeImportGraph(deps.db, {
      workspaceId: deps.workspaceId,
      repoId: deps.repoId,
      snapshot: {
        version: 1,
        commitSha: deps.commitSha,
        complete: deps.sourcesComplete === true,
        extensions: RESOLVE_EXTENSIONS,
        ...buildImportGraph(deps.sources),
      },
    });
  }
  return { deps, all, sources, prScope, prKeep, findings };
}

/** Low logic density and docstring inflation (LDR). */
function densityLayer({ sources, findings }: LayerContext): void {
  for (const ldr of ldrFindings(sources)) {
    findings.push({
      dimension: 'slop',
      severity: 1,
      // 5: the ratio is arithmetic. What is arguable is the floor, and the
      // finding carries the counts so that is what gets argued with.
      confidence: 5,
      file: ldr.file,
      lineStart: 1,
      lineEnd: 1,
      title: `Low logic density: ${ldr.file}`,
      evidenceQuote: `LDR ${ldr.ratio} < ${LDR_FLOOR} (logic ${ldr.breakdown.logic}, overhead ${ldr.breakdown.overhead})`,
      rationale: ldr.message,
      suggestedFix: null,
      scannerKey: ANTI_SLOP_SCANNER_KEY,
      ruleId: ldr.ruleId,
      yields: null,
    });
  }

  for (const source of sources) {
    for (const inflation of docstringInflation(source.path, source.source)) {
      findings.push({
        dimension: 'slop',
        severity: 1,
        confidence: 5,
        file: inflation.file,
        lineStart: 1,
        lineEnd: 1,
        title: `Docstring inflation: ${inflation.symbol}`,
        evidenceQuote: `${inflation.docLines} doc lines over ${inflation.implLines} implementation lines`,
        rationale: inflation.message,
        suggestedFix: null,
        scannerKey: ANTI_SLOP_SCANNER_KEY,
        ruleId: inflation.ruleId,
        yields: null,
      });
    }
  }
}

async function unusedExportLayer({ deps, all, sources, findings }: LayerContext): Promise<void> {
  // Dead exports (W18-01) — whole-tree, so the snapshot pass only: a diff
  // cannot say that nothing else imports a name.
  const unusedStatus = sources.length
    ? await shippedRuleStatus(deps.db, deps.workspaceId, UNUSED_EXPORT_RULE_ID)
    : 'deprecated';
  if (unusedStatus !== 'deprecated') {
    // Rust (W18-14) and Go (W18-12) share the rule id: a dead crate-visible
    // item or an unused internal-package symbol is the same finding as a dead
    // export, and one lifecycle row governs all of them. Go: internal
    // packages only, and only over a complete read.
    const goUnused = goUnusedExports(all, { complete: deps.sourcesComplete === true });
    for (const unused of [...unusedExports(sources), ...rustUnusedItems(sources), ...goUnused]) {
      findings.push({
        dimension: 'slop',
        severity: 1,
        // 4, not 5: two independent signals agree, but a consumer outside
        // this repository is something neither of them can see.
        confidence: 4,
        file: unused.file,
        lineStart: unused.line,
        lineEnd: unused.line,
        title: `Unused export: ${unused.name}`,
        evidenceQuote: unused.declaration,
        rationale: unused.message,
        suggestedFix: null,
        scannerKey: ANTI_SLOP_SCANNER_KEY,
        ruleId: unused.ruleId,
        yields: null,
        experimental: unusedStatus !== 'active',
      });
    }
  }
}

async function phantomRefLayer({ deps, all, sources, findings }: LayerContext): Promise<void> {
  // Phantom references (W18-02): imports of names or modules the
  // repository does not have. Bugs, not taste — severity 3.
  if (sources.length) {
    const statuses = {
      [PHANTOM_SYMBOL_RULE_ID]: await shippedRuleStatus(
        deps.db,
        deps.workspaceId,
        PHANTOM_SYMBOL_RULE_ID,
      ),
      [PHANTOM_MODULE_RULE_ID]: await shippedRuleStatus(
        deps.db,
        deps.workspaceId,
        PHANTOM_MODULE_RULE_ID,
      ),
    };
    // Python (W18-11) and Rust (W18-14) under the SAME rule ids: a phantom import
    // is one defect whatever language it is written in, and one lifecycle row
    // promotes or retires them all.
    const complete = { complete: deps.sourcesComplete === true };
    for (const ref of [
      ...phantomRefs(sources, complete),
      ...pythonPhantomRefs(sources, complete),
      ...rustPhantomRefs(sources, complete),
      ...goPhantomRefs(all, complete),
    ]) {
      const status = statuses[ref.ruleId];
      if (status === 'deprecated') continue;
      findings.push({
        dimension: 'slop',
        severity: 3,
        confidence: 5,
        file: ref.file,
        lineStart: ref.line,
        lineEnd: ref.line,
        title:
          ref.name === null
            ? `Import of a missing module: ${ref.specifier}`
            : ref.file.endsWith('.go')
              ? `Reference to a name that does not exist: ${ref.name} in ${ref.specifier}`
              : `Import of a name that does not exist: ${ref.name} from ${ref.specifier}`,
        evidenceQuote: ref.statement,
        rationale: ref.message,
        suggestedFix: null,
        scannerKey: ANTI_SLOP_SCANNER_KEY,
        ruleId: ref.ruleId,
        yields: null,
        experimental: status !== 'active',
      });
    }
  }
}

async function undeclaredPackageLayer({ deps, sources, findings }: LayerContext): Promise<void> {
  // Imports of a package no package.json declares (W27-21): the bare-name
  // half of the phantom rules above, answered from the manifests on disk.
  if (sources.length && deps.snapshotDir) {
    const status = await shippedRuleStatus(deps.db, deps.workspaceId, UNDECLARED_PACKAGE_RULE_ID);
    const hits =
      status === 'deprecated'
        ? []
        : undeclaredPackages(sources, readPackageManifests(deps.snapshotDir));
    for (const hit of hits) {
      findings.push({
        dimension: 'slop',
        severity: 3,
        // 4, not 5: the manifests are certain, but a bundler alias or a
        // package provided by the host is something they cannot show.
        confidence: 4,
        file: hit.file,
        lineStart: hit.line,
        lineEnd: hit.line,
        title: `Import of a package that is not declared: ${hit.name}`,
        evidenceQuote: hit.statement,
        rationale: hit.message,
        suggestedFix: null,
        scannerKey: ANTI_SLOP_SCANNER_KEY,
        ruleId: hit.ruleId,
        yields: null,
        experimental: status !== 'active',
      });
    }
  }
}

async function testIntegrityLayer({ deps, sources, findings }: LayerContext): Promise<void> {
  // Tests that test nothing (W18-03). Stored under test_coverage, not slop:
  // what they cost is coverage that is not there, and that is the facet a
  // reader looks under. Severity stays at or below 2 — a hollow test hides
  // a bug, it is not one.
  if (sources.length) {
    const statuses = new Map<TestIntegrityRuleId, 'candidate' | 'active' | 'deprecated'>();
    for (const ruleId of TEST_INTEGRITY_RULE_IDS) {
      statuses.set(ruleId, await shippedRuleStatus(deps.db, deps.workspaceId, ruleId));
    }
    const live = TEST_INTEGRITY_RULE_IDS.filter((r) => statuses.get(r) !== 'deprecated');
    for (const t of live.length ? testIntegrity(sources) : []) {
      const status = statuses.get(t.ruleId);
      if (status === 'deprecated') continue;
      findings.push({
        dimension: 'test_coverage',
        // A test with no assertion may be a deliberate smoke test the title
        // does not admit to; the other three are wrong whatever was meant.
        severity: t.ruleId === NO_ASSERTION_RULE_ID ? 1 : 2,
        // A literal compared with itself is arithmetic; the rest read intent
        // off a file and can miss a helper the snapshot did not contain.
        confidence: t.ruleId === TAUTOLOGY_RULE_ID ? 5 : 4,
        file: t.file,
        lineStart: t.line,
        lineEnd: t.line,
        title: t.title,
        evidenceQuote: t.evidence,
        rationale: t.message,
        suggestedFix: null,
        scannerKey: ANTI_SLOP_SCANNER_KEY,
        ruleId: t.ruleId,
        yields: null,
        experimental: status !== 'active',
      });
    }
  }
}

async function asyncSmellLayer({ deps, sources, findings }: LayerContext): Promise<void> {
  // Async smells and speculative generality (W18-08). Whole files, so the
  // snapshot pass only; the speculative pair also needs every caller and
  // every read, which only the whole tree has. All four are medium-noise
  // shapes (mechanical-checks plan, batch 2): candidates until promoted.
  if (sources.length) {
    const ids = [
      SERIAL_AWAITS_RULE_ID,
      UNBOUNDED_RETRY_RULE_ID,
      SPECULATIVE_PARAM_RULE_ID,
      ORPHAN_FLAG_RULE_ID,
    ] as const;
    const statuses = new Map(
      await Promise.all(
        ids.map(
          async (id) => [id, await shippedRuleStatus(deps.db, deps.workspaceId, id)] as const,
        ),
      ),
    );
    for (const smell of asyncSmells(sources)) {
      const status = statuses.get(smell.ruleId);
      if (status === 'deprecated') continue;
      const serial = smell.ruleId === SERIAL_AWAITS_RULE_ID;
      findings.push({
        // Serial awaits cost latency, not readability: they belong in the
        // performance facet beside the await-in-loop rule.
        dimension: serial ? 'performance' : 'slop',
        // A retry with no bound turns an outage into a tight loop against
        // the thing that is down — worse than taste, so one step up.
        severity: serial ? 1 : 2,
        // 3: the shape is matched exactly, but whether the reads may run
        // together, or the loop can really spin, depends on code the rule
        // did not read.
        confidence: 3,
        file: smell.file,
        lineStart: smell.line,
        lineEnd: smell.lineEnd,
        title: serial
          ? `Independent awaits run one after another (${smell.evidence.split('\n').length})`
          : 'Retry with no attempt limit or backoff',
        evidenceQuote: smell.evidence,
        rationale: smell.message,
        suggestedFix: null,
        scannerKey: ANTI_SLOP_SCANNER_KEY,
        ruleId: smell.ruleId,
        yields: null,
        experimental: status !== 'active',
      });
    }
    for (const knob of speculativeGenerality(sources)) {
      const status = statuses.get(knob.ruleId);
      if (status === 'deprecated') continue;
      findings.push({
        dimension: 'slop',
        severity: 1,
        confidence: 3,
        file: knob.file,
        lineStart: knob.line,
        lineEnd: knob.line,
        title:
          knob.ruleId === ORPHAN_FLAG_RULE_ID
            ? `Hard-coded flag read once: ${knob.name}`
            : `Default no caller overrides: ${knob.name}`,
        // Named, because two parameters of one signature share its line and
        // would otherwise collapse into one finding under the dedup key.
        evidenceQuote: `${knob.name}: ${knob.evidence}`,
        rationale: knob.message,
        suggestedFix: null,
        scannerKey: ANTI_SLOP_SCANNER_KEY,
        ruleId: knob.ruleId,
        yields: null,
        experimental: status !== 'active',
      });
    }
  }
}

async function suppressionLayer({
  deps,
  sources,
  prScope,
  prKeep,
  findings,
}: LayerContext): Promise<void> {
  // Suppression density (W18-04): a RATE, so one finding for the tree, one
  // per outlier file, and on a pull request one for what the diff adds.
  // Severity 1: silencing a checker hides defects without being one.
  const prMode = deps.trigger === 'pr_synced' && deps.files.length > 0;
  const suppressionStatus =
    sources.length || prMode
      ? await shippedRuleStatus(deps.db, deps.workspaceId, SUPPRESSION_DENSITY_RULE_ID)
      : 'deprecated';
  if (suppressionStatus !== 'deprecated') {
    const ceiling = deps.suppressionCeiling ?? SUPPRESSION_CEILING_PER_KLOC;
    // On a pull request the repository-wide rate is not about the change;
    // the per-file outliers are, where the PR touched the file.
    const density = sources.length
      ? suppressionDensity(sources, ceiling).findings.filter(
          (d) => prScope === null || d.file !== null,
        )
      : [];
    for (const found of density) {
      findings.push({
        dimension: 'slop',
        severity: 1,
        // 4, not 5: the arithmetic is exact, but deciding what is a
        // directive is a lexer's call, and lexers have edge cases.
        confidence: 4,
        file: found.file,
        // Line 1, not the first hit: the finding is about the file's rate,
        // and a key that moved with its first suppression would re-open it.
        lineStart: found.file === null ? null : 1,
        lineEnd: found.file === null ? null : 1,
        title:
          found.file === null
            ? `Checker suppressions at ${found.perKloc} per KLOC across the repository`
            : `Checker suppressions concentrated in ${found.file}`,
        // Digits are stripped from the dedup key, so the row survives the
        // density moving; the counts live in the rationale. Always one
        // decimal: the normaliser keeps the `.`, and `99.5` against `100`
        // would otherwise be two keys for one finding.
        evidenceQuote:
          found.file === null
            ? `suppression density ${found.perKloc.toFixed(1)}/KLOC over the ceiling (repository)`
            : `suppression density ${found.perKloc.toFixed(1)}/KLOC in ${found.file}`,
        rationale: found.message,
        suggestedFix: null,
        scannerKey: ANTI_SLOP_SCANNER_KEY,
        ruleId: found.ruleId,
        yields: null,
        experimental: suppressionStatus !== 'active',
      });
    }
    const added = prMode ? prSuppressionFinding(deps.files, ceiling) : null;
    if (added) {
      const addedFinding: IncomingFinding = {
        dimension: 'slop',
        severity: 1,
        confidence: 4,
        file: null,
        lineStart: null,
        lineEnd: null,
        title: `This change adds ${added.hits} checker suppressions`,
        // `pr-<id>` keeps its digits through the key normaliser (a token with
        // a letter is an identifier), so two pull requests stay two findings.
        evidenceQuote: `suppressions added in pr-${deps.pullRequestId ?? 'unknown'}: ${added.perKloc.toFixed(1)}/KLOC of added code`,
        rationale: added.message,
        suggestedFix: null,
        scannerKey: ANTI_SLOP_SCANNER_KEY,
        ruleId: added.ruleId,
        yields: null,
        experimental: suppressionStatus !== 'active',
      };
      prKeep.add(addedFinding);
      findings.push(addedFinding);
    }
  }
}

async function controlFlowLayer({ deps, sources, findings }: LayerContext): Promise<void> {
  // Exception control flow and repository-over-CRUD (W18-09): structural
  // smells, not bugs — severity 1, and in shadow until promoted on evidence.
  // Both are per-file shapes, so they need sources but not a complete read.
  if (sources.length) {
    const flowStatus = await shippedRuleStatus(deps.db, deps.workspaceId, EXCEPTION_FLOW_RULE_ID);
    if (flowStatus !== 'deprecated') {
      for (const flow of exceptionFlows(sources)) {
        findings.push({
          dimension: 'slop',
          severity: 1,
          // 4: that the throw is caught locally is read from the structure;
          // whether the branch should be an if is the arguable half.
          confidence: 4,
          file: flow.file,
          lineStart: flow.line,
          lineEnd: flow.line,
          title: `Exception used as control flow (caught on line ${flow.handlerLine})`,
          evidenceQuote: flow.statement,
          rationale: flow.message,
          suggestedFix: null,
          scannerKey: ANTI_SLOP_SCANNER_KEY,
          ruleId: flow.ruleId,
          yields: null,
          experimental: flowStatus !== 'active',
        });
      }
    }
    const crudStatus = await shippedRuleStatus(deps.db, deps.workspaceId, REPOSITORY_CRUD_RULE_ID);
    if (crudStatus !== 'deprecated') {
      for (const repo of repositoriesOverCrud(sources)) {
        findings.push({
          dimension: 'slop',
          severity: 1,
          // 3: every method forwarding is a fact; whether the layer is
          // pulling its weight elsewhere (a test seam, a port) is not.
          confidence: 3,
          file: repo.file,
          lineStart: repo.line,
          lineEnd: repo.line,
          title: `Repository over CRUD: ${repo.className}`,
          evidenceQuote: repo.declaration,
          rationale: repo.message,
          suggestedFix: null,
          scannerKey: ANTI_SLOP_SCANNER_KEY,
          ruleId: repo.ruleId,
          yields: null,
          experimental: crudStatus !== 'active',
        });
      }
    }
  }
}

async function leftoverLayer({ deps, sources, findings }: LayerContext): Promise<void> {
  // Leftover content (W18-07): placeholder values, commented-out code and
  // deprecated APIs. Per-file reads, so they need no complete snapshot, but
  // they read whole files, so the snapshot pass only. All three land as
  // candidates — the measured precision is in the W18-07 plan note.
  if (sources.length) {
    const leftoverStatus = async (ruleId: string) =>
      shippedRuleStatus(deps.db, deps.workspaceId, ruleId);
    const placeholderStatus = await leftoverStatus(PLACEHOLDER_RULE_ID);
    if (placeholderStatus !== 'deprecated') {
      for (const p of placeholderValues(sources)) {
        findings.push({
          dimension: 'slop',
          // 2: a value nobody replaced fails at the first real request, or —
          // a guessable password — works when it should not.
          severity: 2,
          confidence: 4,
          file: p.file,
          lineStart: p.line,
          lineEnd: p.line,
          title: `Placeholder value in shipped code: ${p.literal.slice(0, 80)}`,
          evidenceQuote: p.literal,
          rationale: p.message,
          suggestedFix: null,
          scannerKey: ANTI_SLOP_SCANNER_KEY,
          ruleId: p.ruleId,
          yields: null,
          experimental: placeholderStatus !== 'active',
        });
      }
    }
    const commentedStatus = await leftoverStatus(COMMENTED_CODE_RULE_ID);
    if (commentedStatus !== 'deprecated') {
      for (const c of commentedOutCode(sources)) {
        findings.push({
          dimension: 'slop',
          severity: 1,
          confidence: 4,
          file: c.file,
          lineStart: c.line,
          lineEnd: c.lineEnd,
          title: `Commented-out code: ${c.codeLines} lines`,
          evidenceQuote: c.firstLine,
          rationale: c.message,
          suggestedFix: null,
          scannerKey: ANTI_SLOP_SCANNER_KEY,
          ruleId: c.ruleId,
          yields: null,
          experimental: commentedStatus !== 'active',
        });
      }
    }
    const deprecatedStatus = await leftoverStatus(DEPRECATED_API_RULE_ID);
    if (deprecatedStatus !== 'deprecated') {
      for (const d of deprecatedApis(sources)) {
        findings.push({
          dimension: 'slop',
          severity: 2,
          // 5 from the table; 4 where the deprecation depends on runtime
          // state the text only approximates (a running event loop).
          confidence: d.entry.judge ? 4 : 5,
          file: d.file,
          lineStart: d.line,
          lineEnd: d.line,
          title: `Deprecated API: ${d.entry.id}`,
          evidenceQuote: d.statement,
          rationale: `${d.message} (${DEPRECATED_API_TABLE_VERSION})`,
          suggestedFix: `Use ${d.entry.replacement}.`,
          scannerKey: ANTI_SLOP_SCANNER_KEY,
          ruleId: d.ruleId,
          yields: null,
          experimental: deprecatedStatus !== 'active',
        });
      }
    }
  }
}

async function structuralLayer({ deps, sources, findings }: LayerContext): Promise<void> {
  // Structural slop (W18-05): delegation-only wrappers, single-implementation
  // interfaces, stale JSDoc parameters — shapes the T2 checklist used to be
  // asked about. Whole-file and, for the interface count, whole-tree, so the
  // snapshot pass only; the interface rule also needs a complete read, since
  // the second implementation could be in a file the reader skipped.
  if (sources.length) {
    const structural: (Omit<IncomingFinding, 'experimental'> & { ruleId: string })[] = [];
    for (const w of delegationWrappers(sources)) {
      structural.push({
        dimension: 'slop',
        severity: 1,
        confidence: 5,
        file: w.file,
        lineStart: w.line,
        lineEnd: w.line,
        title: `Delegation-only wrapper: ${w.name}`,
        evidenceQuote: w.declaration,
        rationale: w.message,
        suggestedFix: `Call ${w.callee} directly.`,
        scannerKey: ANTI_SLOP_SCANNER_KEY,
        ruleId: w.ruleId,
        yields: null,
      });
    }
    for (const single of singleImplInterfaces(sources, {
      complete: deps.sourcesComplete === true,
    })) {
      structural.push({
        dimension: 'slop',
        severity: 1,
        // 4: the count is exact over this repository; an implementation in
        // a consumer's repository is the one thing it cannot see.
        confidence: 4,
        file: single.file,
        lineStart: single.line,
        lineEnd: single.line,
        title: `Single-implementation ${single.kind}: ${single.name}`,
        evidenceQuote: single.declaration,
        rationale: single.message,
        suggestedFix: null,
        scannerKey: ANTI_SLOP_SCANNER_KEY,
        ruleId: single.ruleId,
        yields: null,
      });
    }
    for (const d of staleJsdocParams(sources)) {
      structural.push({
        dimension: 'slop',
        // 2, not 1: a wrong doc is believed, which makes it worse than a
        // missing one — but it is still documentation, not behaviour.
        severity: 2,
        confidence: 5,
        file: d.file,
        lineStart: d.line,
        lineEnd: d.line,
        title: `Stale JSDoc @param: ${d.stale.join(', ')}${d.name ? ` on ${d.name}` : ''}`,
        evidenceQuote: d.tag,
        rationale: d.message,
        suggestedFix: null,
        scannerKey: ANTI_SLOP_SCANNER_KEY,
        ruleId: d.ruleId,
        yields: null,
      });
    }
    const statuses = new Map<string, Awaited<ReturnType<typeof shippedRuleStatus>>>();
    for (const ruleId of [DELEGATION_WRAPPER_RULE_ID, SINGLE_IMPL_RULE_ID, STALE_JSDOC_RULE_ID]) {
      statuses.set(ruleId, await shippedRuleStatus(deps.db, deps.workspaceId, ruleId));
    }
    for (const finding of structural) {
      const status = statuses.get(finding.ruleId);
      if (status === 'deprecated') continue;
      findings.push({ ...finding, experimental: status !== 'active' });
    }
  }
}

/** What the anti-slop pack run left for the sweep and the run row. */
interface PackOutcome {
  pack: number;
  excluded: number;
  toolVersions: Record<string, string> | null;
  /** The pack run, kept for the stale sweep (W20-08). */
  packRun: SemgrepRunResult | null;
  /** The rule ids that pack run loaded: what a partial pass may close. */
  packRuleIds: string[];
}

async function packLayer({ deps, findings }: LayerContext): Promise<PackOutcome> {
  let pack = 0;
  let excluded = 0;
  let toolVersions: Record<string, string> | null = null;
  let packRun: SemgrepRunResult | null = null;
  let packRuleIds: string[] = [];
  // ---- The W9-01 pack, anti-slop rules only (W18-30) -------------------
  // Eight rules that were loaded on every weekly run — by the LOGGING
  // scanner, which dropped them by id — and stored by nobody, while the
  // Code Health tab filtered on `bpm-ch-` waiting for them. They belong here:
  // their dimension is `slop`, and under this scanner key only this
  // scanner's runs can ever own or sweep them.
  if (deps.targetDir) {
    const globs = deps.excludedGlobs ?? DEFAULT_EXCLUDED_GLOBS;
    const rulepackFiles = (file: string): boolean => file.startsWith(ANTI_SLOP_PACK_FILE_PREFIX);
    const result = await (deps.runPack ?? runSemgrepScan)({
      targetDir: deps.targetDir,
      rulepackDir: CODE_HEALTH_PACK_DIR,
      rulepackFiles,
      budget: { wallClockMs: 10 * 60 * 1000 },
      ...(deps.image ? { image: deps.image } : {}),
    });
    // Failing the run rather than carrying on with LDR alone: a run that
    // reports `succeeded` with no pack findings is indistinguishable from a
    // repository with no empty catches, and that is the lie W18-30 fixes.
    if (result.status !== 'succeeded') {
      throw new Error(`anti-slop pack run failed: ${result.error ?? result.status}`);
    }
    toolVersions = result.toolVersions;
    packRun = result;
    // The same files the engine was handed, read the same way it reads them.
    packRuleIds = readRulepack(CODE_HEALTH_PACK_DIR, rulepackFiles).ruleIds;

    for (const finding of result.findings) {
      if (!finding.ruleId.startsWith(PACK_RULE_PREFIX)) continue;
      if (isExcluded(finding.file, globs) || isOutOfScopeSlop(finding)) {
        excluded += 1;
        continue;
      }
      pack += 1;
      findings.push({
        dimension: 'slop',
        // The pack tops out at WARNING on purpose; the cap is here so a
        // later rule cannot outrank a vulnerability by mis-tagging itself.
        severity: Math.min(3, finding.severity),
        // 4, not 5: the shape is matched exactly, but several of these
        // rules (try/catch in a loop, what-comments) name their own
        // legitimate exceptions, and the finding cannot see the intent.
        confidence: 4,
        file: finding.file,
        lineStart: finding.lineStart,
        lineEnd: finding.lineEnd,
        title: finding.title,
        evidenceQuote: `${finding.file}:${finding.lineStart} — ${finding.ruleId}`,
        rationale: finding.message,
        suggestedFix: null,
        scannerKey: ANTI_SLOP_SCANNER_KEY,
        ruleId: finding.ruleId,
        yields: null,
      });
    }
  }
  return { pack, excluded, toolVersions, packRun, packRuleIds };
}

/** Narrows the findings to the PR's files and production code; returns the count left out. */
function narrowToScope({ prScope, prKeep, findings }: LayerContext): number {
  if (prScope !== null) {
    // In place: `findings` is the one list every layer below appends to.
    const kept = findings.filter((f) => prKeep.has(f) || (f.file !== null && prScope.has(f.file)));
    findings.length = 0;
    findings.push(...kept);
  }
  // W27-01: nothing on tests, fixtures, generated, vendored or built code,
  // and so no model candidate either (candidates are drawn from this list).
  // After every layer, not before: the whole-tree rules still read those
  // files, so an export used only by a test is not called unused.
  const kept = findings.filter((f) => !isOutOfScopeSlop(f));
  const dropped = findings.length - kept.length;
  findings.length = 0;
  findings.push(...kept);
  return dropped;
}

async function persistAntiSlop(
  deps: AntiSlopDeps,
  runId: number,
  findings: IncomingFinding[],
  outcome: PackOutcome,
): ReturnType<typeof persistFindings> {
  return await persistFindings(deps.db, {
    workspaceId: deps.workspaceId,
    repoId: deps.repoId,
    scanRunId: runId,
    pullRequestId: deps.pullRequestId ?? null,
    // Tier 2 even for the deterministic half of this run: the RUN used a
    // model, and a reader sorting by tier is asking "was a model involved",
    // not "which line of this scanner produced it".
    tier: 2,
    findings: await attachExcerpts(deps.targetDir, findings),
    sweepScannerKey: ANTI_SLOP_SCANNER_KEY,
    ...antiSlopSweep(deps, outcome.packRun, outcome.packRuleIds),
    // W27-30: a pull request run closes the PACK findings that pull request
    // introduced and no longer has (an empty catch fixed by the next push).
    // Only the pack's own rules, and only when the engine reported no
    // error; judgements and the in-process rules stay as they are.
    ...(deps.trigger === 'pr_synced' &&
    deps.pullRequestId != null &&
    outcome.packRun !== null &&
    (outcome.packRun.toolErrors ?? []).length === 0
      ? {
          prSweep: {
            keepOpen: (row: { ruleId: string | null }) =>
              row.ruleId === null ||
              !row.ruleId.startsWith(PACK_RULE_PREFIX) ||
              !outcome.packRuleIds.includes(row.ruleId),
          },
        }
      : {}),
  });
}

export async function runAntiSlopScan(deps: AntiSlopDeps): Promise<AntiSlopResult> {
  const checklist = loadChecklist('anti_slop', deps.checklistDir);
  const [run] = await deps.db
    .insert(security.scanRuns)
    .values({
      workspaceId: deps.workspaceId,
      repoId: deps.repoId,
      scannerKey: ANTI_SLOP_SCANNER_KEY,
      scannerVersion: checklist.version,
      commitSha: deps.commitSha,
      trigger: deps.trigger ?? 'manual',
      status: 'running',
    })
    .returning();
  const runId = run!.id;

  const findings: IncomingFinding[] = [];
  let excluded = 0;

  try {
    // ---- Deterministic layer -------------------------------------------
    const ctx = await layerContext(deps, findings);
    const { sources } = ctx;
    densityLayer(ctx);
    await unusedExportLayer(ctx);
    await phantomRefLayer(ctx);
    await undeclaredPackageLayer(ctx);
    await testIntegrityLayer(ctx);
    await asyncSmellLayer(ctx);
    await suppressionLayer(ctx);
    await controlFlowLayer(ctx);
    await leftoverLayer(ctx);
    await structuralLayer(ctx);
    // Dependency hygiene (W18-06): the project's declared dependencies,
    // read once for both rules.
    if (deps.snapshotDir) {
      const declared = readDeclaredDependencies(deps.snapshotDir);
      findings.push(...(await dependencyHygieneFindings(deps, declared, sources)));
    }
    const outcome = await packLayer(ctx);
    excluded += outcome.excluded;
    excluded += narrowToScope(ctx);
    const deterministic = findings.length;

    // ---- Judgement layer (anti-slop.v2, W18-10; W27-02) -------------------
    // The model judges the fast lane's shadow candidates, each with its
    // evidence, and nothing else. Everything the calls need is cut from the
    // snapshot HERE, while it exists; the calls themselves run after the run
    // is closed (below), so they never hold the scan.
    const prepared = deps.gateway
      ? await prepareJudgement(deps, checklist, findings, sources)
      : null;

    const persisted = await persistAntiSlop(deps, runId, findings, outcome);

    await deps.db
      .update(security.scanRuns)
      .set({
        status: 'succeeded',
        findingCount: findings.length,
        finishedAt: new Date(),
        ...(deps.dataVersion ? { dataVersion: deps.dataVersion } : {}),
        ...(outcome.toolVersions ? { toolVersions: outcome.toolVersions } : {}),
      })
      .where(eq(security.scanRuns.id, runId));

    const result: AntiSlopResult = {
      status: 'succeeded',
      scanRunId: runId,
      deterministic,
      pack: outcome.pack,
      excluded,
      judgment: 0,
      candidates: prepared?.candidates.length ?? 0,
      candidatesCapped: prepared?.capped ?? 0,
      candidatesRemembered: prepared?.remembered ?? 0,
      judgementDeferred: false,
      refuted: 0,
      unverified: 0,
      findingsCreated: persisted.created,
      rejected: 0,
    };
    if (!prepared || prepared.batches.length === 0) return result;

    // W27-02: the judgement runs AFTER the run is closed. With `deferJudgement`
    // (the scheduled scan job) it is handed off and this returns at once;
    // without it (a direct caller, the tests) it is awaited here.
    const judge = (): Promise<AntiSlopJudgement> =>
      judgeCandidates(deps, deps.gateway!, runId, checklist, prepared);
    if (deps.deferJudgement) {
      deps.deferJudgement(judge, { scanRunId: runId });
      return { ...result, judgementDeferred: true };
    }
    const judged = await judge();
    return {
      ...result,
      judgment: judged.judgment,
      refuted: judged.refuted,
      unverified: judged.unverified,
      rejected: judged.rejected,
      findingsCreated: result.findingsCreated + judged.findingsCreated,
    };
  } catch (err) {
    await deps.db
      .update(security.scanRuns)
      .set({
        status: 'failed',
        error: safeErrorText(err).slice(0, 500),
        finishedAt: new Date(),
      })
      .where(eq(security.scanRuns.id, runId));
    return {
      status: 'failed',
      scanRunId: runId,
      deterministic: 0,
      pack: 0,
      excluded,
      judgment: 0,
      candidates: 0,
      candidatesCapped: 0,
      candidatesRemembered: 0,
      judgementDeferred: false,
      refuted: 0,
      unverified: 0,
      findingsCreated: 0,
      rejected: 0,
      error: safeErrorText(err),
    };
  }
}

/** What the judgement half needs once the snapshot is gone (W27-02). */
export interface PreparedJudgement {
  /** Candidates to send: not judged before, within the per-run cap. */
  candidates: SlopCandidate[];
  batches: SlopCandidate[][];
  /** Candidate id -> verdict-memory hash. */
  hashes: Map<string, string>;
  /** Candidate id -> the excerpt (and packet) a judgement finding on it stores. */
  contexts: Map<string, Pick<IncomingFinding, 'context' | 'contextPacket'>>;
  graph: ImportGraphSnapshot | null;
  /** Eligible candidates left out because the model already judged them unchanged. */
  remembered: number;
  /** New candidates left out by MAX_CANDIDATES_PER_RUN, for a later run. */
  capped: number;
}

/**
 * Picks this run's candidates and cuts everything their calls need while the
 * snapshot is on disk: the excerpts the model reads, the context a finding
 * stores, the import graph. No whole file is kept, only what a prompt holds.
 *
 * VERDICT MEMORY (W27-02). A candidate whose hash (rule, file, excerpt) the
 * model has already answered for is not sent again: before this, every new
 * commit re-judged every candidate. Memory is applied BEFORE the cap, so a
 * repository with more than MAX_CANDIDATES_PER_RUN candidates works through
 * them over successive scans instead of re-sending the same first 200.
 */
async function prepareJudgement(
  deps: AntiSlopDeps,
  checklist: ReturnType<typeof loadChecklist>,
  findings: readonly IncomingFinding[],
  sources: readonly { path: string; source: string }[],
): Promise<PreparedJudgement> {
  // A pull-request run scopes them to the files its diff touched; the
  // snapshot pass judges the whole tree's candidates.
  const diffPaths = deps.files.length ? new Set(deps.files.map((f) => f.path)) : undefined;
  const all = selectCandidates(findings, sources, {
    ...(diffPaths ? { diffPaths } : {}),
    limit: Number.POSITIVE_INFINITY,
  }).candidates;
  const hashOf = new Map(all.map((c) => [c.id, candidateHash(checklist.version, c)]));
  const known = await judgedHashes(deps.db, deps.workspaceId, deps.repoId, [
    ...new Set(hashOf.values()),
  ]);
  const fresh = all.filter((c) => !known.has(hashOf.get(c.id)!));
  // Renumbered so a prompt's ids read c1, c2… whatever was left out.
  const candidates = fresh
    .slice(0, MAX_CANDIDATES_PER_RUN)
    .map((c, i) => ({ ...c, id: `c${i + 1}` }));
  const hashes = new Map(
    candidates.map((c, i) => [c.id, hashOf.get(fresh[i]!.id)!] as [string, string]),
  );

  // The same import graph the reprice reads, handed to the judge: a flagged
  // function that nothing imports is a different finding from one six files
  // call. The context is reserved out of the batch budget, not added to it.
  const graph: ImportGraphSnapshot | null = deps.sources?.length
    ? {
        version: 1,
        commitSha: deps.commitSha,
        complete: deps.sourcesComplete === true,
        extensions: RESOLVE_EXTENSIONS,
        ...buildImportGraph(deps.sources),
      }
    : null;
  const batches = batchCandidates(
    checklist,
    candidates,
    graph ? PROMPT_BUDGET_TOKENS - REPO_CONTEXT_MAX_TOKENS : PROMPT_BUDGET_TOKENS,
  );

  // The stored excerpt for a finding on each candidate, read now: the
  // snapshot is deleted before a deferred judgement returns.
  const located = await attachExcerpts(
    deps.targetDir,
    candidates.map((c): IncomingFinding => ({
      dimension: c.dimension,
      severity: 1,
      confidence: 1,
      file: c.file,
      lineStart: c.line,
      lineEnd: c.lineEnd,
      title: c.rule,
      evidenceQuote: c.evidence,
      rationale: c.claim,
      suggestedFix: null,
      scannerKey: ANTI_SLOP_SCANNER_KEY,
      ruleId: 'slop.judgment',
      yields: null,
    })),
  );
  const contexts = new Map(
    candidates.map((c, i) => {
      const f = located[i]!;
      return [
        c.id,
        {
          ...(f.context !== undefined ? { context: f.context } : {}),
          ...(f.contextPacket !== undefined ? { contextPacket: f.contextPacket } : {}),
        },
      ] as [string, Pick<IncomingFinding, 'context' | 'contextPacket'>];
    }),
  );

  return {
    candidates,
    batches,
    hashes,
    contexts,
    graph,
    remembered: all.length - fresh.length,
    capped: Math.max(0, fresh.length - MAX_CANDIDATES_PER_RUN),
  };
}

export interface AntiSlopJudgement {
  calls: number;
  judgment: number;
  refuted: number;
  unverified: number;
  rejected: number;
  findingsCreated: number;
  /** Candidates answered, and so remembered (W27-02). */
  remembered: number;
  /** Candidates another judgement of this repository answered meanwhile. */
  skipped: number;
  /** Why the judgement stopped early; also written to the run's note. */
  note?: string;
}

/**
 * The model half of an anti-slop run (W27-02), after the run is closed.
 *
 * It NEVER fails or reopens the run (W25-20: a model failure keeps the rule
 * findings). A busy model, a failed call or anything unexpected stops the
 * judgement, marks the run partial (so a later scan is not skipped past it,
 * W23-09) and says why in the run's note; the status stays `succeeded`.
 *
 * Each answered batch is saved before the next call: its findings are
 * persisted and its candidates remembered together, so a worker that stops
 * mid-way loses only the unanswered batches, which the next scan sends again.
 */
async function judgeCandidates(
  deps: AntiSlopDeps,
  gateway: AnalysisGateway,
  runId: number,
  checklist: ReturnType<typeof loadChecklist>,
  prepared: PreparedJudgement,
): Promise<AntiSlopJudgement> {
  const out: AntiSlopJudgement = {
    calls: 0,
    judgment: 0,
    refuted: 0,
    unverified: 0,
    rejected: 0,
    findingsCreated: 0,
    remembered: 0,
    skipped: 0,
  };
  const hashOf = (c: SlopCandidate): string => prepared.hashes.get(c.id)!;
  let note: string | null = null;
  try {
    for (const planned of prepared.batches) {
      // A judgement of this repository that ran before this one (the worker
      // runs them one at a time per repository) may have answered some.
      const known = await judgedHashes(deps.db, deps.workspaceId, deps.repoId, planned.map(hashOf));
      const batch = planned.filter((c) => !known.has(hashOf(c)));
      out.skipped += planned.length - batch.length;
      if (batch.length === 0) continue;

      const bare = buildCandidatePrompt(checklist, batch);
      const context = repoContextForCandidates(prepared.graph, batch, estimateTokens(bare)).text;
      let result;
      try {
        out.calls += 1;
        // Reasoning stays ON (W25-19 is for short verdicts): each confirmed
        // candidate comes back as a finding with its own title, rationale and
        // suggested fix, which is written prose, not a yes/no.
        result = await gateway.complete(buildCandidatePrompt(checklist, batch, context), {
          tier: 'T2',
          maxTokens: 45_000,
          expectJson: true,
          meta: {
            repoId: String(deps.repoId),
            prNumber: 0,
            // NOT 'slop' (W9-16). This is the GATEWAY's dimension — which Tier-2
            // checklist family the model is being asked to apply — and its union
            // is the four review dimensions, not the finding taxonomy. The
            // findings this call produces are stored as `slop`; the checklist
            // driving it is the code-health one.
            dimension: 'code_health',
            checklistVersion: checklist.version,
            initiator: `scanner:${ANTI_SLOP_SCANNER_KEY}`,
          },
        });
      } catch (err) {
        // W25-02: the gateway WAITS for a busy host, so a busy error is
        // reached only after the whole queue timeout, or with no host.
        if (err instanceof HostUnavailableError || err instanceof HostBusyError) {
          note =
            'The model was busy, so the AI review of slop candidates was skipped this run; the rule-based findings were saved.';
          break;
        }
        // W25-20: the model was reached but this call failed.
        if (
          err instanceof ModelTimeoutError ||
          err instanceof ModelNoAnswerError ||
          err instanceof ProviderError
        ) {
          note = `The AI review of slop candidates stopped because a model call failed (${err.message.slice(0, 200)}); the rule-based findings were saved.`;
          break;
        }
        throw err;
      }

      let parsed;
      try {
        parsed = validateFindings(JSON.parse(result.text), candidateHaystack(batch));
      } catch (err) {
        if (err instanceof FindingParseError || err instanceof SyntaxError) {
          // Unanswered, so not remembered: the next scan asks again.
          out.rejected += 1;
          continue;
        }
        throw err;
      }
      out.rejected += parsed.rejected.length;

      const answered = new Set<string>();
      const judged: IncomingFinding[] = [];
      for (const finding of parsed.findings) {
        // A finding about anything but a listed candidate is the model
        // searching again, and a second finding for one candidate is one
        // problem counted twice: both are rejected, and counted.
        const candidate = candidateFor(finding, batch, answered);
        if (!candidate) {
          out.rejected += 1;
          continue;
        }
        answered.add(candidate.id);

        // THE VERIFY GATE (FR-ANALYSIS-9). A judgement finding is a second
        // model's opinion away from being an accusation about someone's code,
        // so it does not reach the store until an independent verifier has had
        // the chance to refute it.
        //
        // W21-03: a refuted finding is STORED, marked contradicted, never
        // dropped: a model may not dismiss what another model raised. The
        // contradiction lowers its price and keeps it off every loud surface
        // (mayBeSurfacedLoudly); a person decides.
        let verdict: ReturnType<typeof findingVerdict> | undefined;
        if (deps.verify && needsVerification(finding.severity)) {
          verdict = findingVerdict(
            await deps.verify({
              title: finding.title,
              evidenceQuote: finding.evidence_quote,
              file: finding.file,
              severity: finding.severity,
              dimension: candidate.dimension,
              rationale: finding.rationale,
              excerpt: candidate.excerpt.text,
              finder: { providerId: result.route?.providerId ?? null, model: result.model },
            }),
          );
        }
        if (verdict?.status === 'contradicted') out.refuted += 1;
        if (!verdict || verdict.status === 'unverified') out.unverified += 1;

        out.judgment += 1;
        judged.push({
          // The candidate's facet, not always `slop`: a confirmed serial-await
          // candidate is still a latency problem.
          dimension: candidate.dimension,
          // Capped at 3 regardless of what the model said. Structural slop is
          // not exploitable, and a severity-4 wrapper would outrank a real
          // vulnerability in every list that sorts by severity.
          severity: Math.min(3, finding.severity),
          confidence: finding.confidence,
          file: finding.file,
          lineStart: finding.line_range[0],
          lineEnd: finding.line_range[1],
          title: finding.title,
          evidenceQuote: finding.evidence_quote,
          rationale: finding.rationale,
          suggestedFix: finding.suggested_fix,
          scannerKey: ANTI_SLOP_SCANNER_KEY,
          ruleId: 'slop.judgment',
          yields: null,
          ...prepared.contexts.get(candidate.id),
          ...(verdict ? { verify: verdict } : {}),
        });
      }

      if (judged.length > 0) {
        // No sweep: the judgement half samples candidates and is never swept.
        const saved = await persistFindings(deps.db, {
          workspaceId: deps.workspaceId,
          repoId: deps.repoId,
          scanRunId: runId,
          pullRequestId: deps.pullRequestId ?? null,
          tier: 2,
          findings: judged,
        });
        out.findingsCreated += saved.created;
        await deps.db
          .update(security.scanRuns)
          .set({ findingCount: sql`${security.scanRuns.findingCount} + ${judged.length}` })
          .where(eq(security.scanRuns.id, runId));
      }
      await rememberVerdicts(
        deps.db,
        deps.workspaceId,
        deps.repoId,
        runId,
        batch.map((c) => ({
          hash: hashOf(c),
          ruleId: c.rule,
          file: c.file,
          outcome: answered.has(c.id) ? 'confirmed' : 'silent',
        })),
      );
      out.remembered += batch.length;
    }
  } catch (err) {
    note = `The AI review of slop candidates stopped (${safeErrorText(err).slice(0, 200)}); the rule-based findings were saved.`;
  }

  if (note) {
    out.note = note;
    try {
      // The run stays `succeeded`: partial (so it is not skipped past) and why.
      await deps.db
        .update(security.scanRuns)
        .set({ partial: true, error: note })
        .where(eq(security.scanRuns.id, runId));
    } catch {
      // The note is best effort; the caller logs `out.note` as well.
    }
  }
  return out;
}

async function dependencyHygieneFindings(
  deps: AntiSlopDeps,
  declared: DeclaredSet,
  sources: readonly { path: string; source: string }[],
): Promise<IncomingFinding[]> {
  const out: IncomingFinding[] = [];
  const duplicateStatus = await shippedRuleStatus(
    deps.db,
    deps.workspaceId,
    DUPLICATE_PURPOSE_RULE_ID,
  );
  if (duplicateStatus !== 'deprecated') {
    for (const dup of duplicatePurposeDeps(declared.dependencies)) {
      const file = editableManifest(deps.snapshotDir!, dup.manifest);
      const line = declarationLine(deps.snapshotDir!, file, dup.packages[dup.packages.length - 1]!);
      out.push({
        dimension: 'slop',
        severity: 1,
        // 4: the manifest facts are certain; that two members of a row
        // overlap is the table's claim, and the finding cites the table.
        confidence: 4,
        file,
        lineStart: line,
        lineEnd: line,
        title: `Two libraries for one job (${dup.purpose}): ${dup.packages.join(', ')}`,
        evidenceQuote: `${dup.packages.join(', ')} — direct runtime dependencies in ${file}`,
        rationale: dup.message,
        suggestedFix: null,
        scannerKey: ANTI_SLOP_SCANNER_KEY,
        ruleId: dup.ruleId,
        yields: null,
        experimental: duplicateStatus !== 'active',
      });
    }
  }

  const reimplStatus = sources.length
    ? await shippedRuleStatus(deps.db, deps.workspaceId, LIBRARY_REIMPLEMENTATION_RULE_ID)
    : 'deprecated';
  if (reimplStatus !== 'deprecated') {
    for (const hit of libraryReimplementations(sources, declared.dependencies)) {
      out.push({
        dimension: 'slop',
        severity: 1,
        // 3: the name, the dependency and the mechanism agree, but whether the
        // library's version would do here is a judgement about the call site.
        confidence: 3,
        file: hit.file,
        lineStart: hit.line,
        lineEnd: hit.line,
        title: `Re-implements ${hit.api} from ${hit.dependency}: ${hit.name}`,
        evidenceQuote: hit.declaration,
        rationale: hit.message,
        suggestedFix: null,
        scannerKey: ANTI_SLOP_SCANNER_KEY,
        ruleId: hit.ruleId,
        yields: null,
        experimental: reimplStatus !== 'active',
      });
    }
  }
  return out;
}

/** First manifest line naming the package, for the finding's anchor; 1 if none. */
function declarationLine(snapshotDir: string, manifest: string, name: string): number {
  let text: string;
  try {
    text = readFileSync(path.join(snapshotDir, manifest), 'utf8');
  } catch {
    return 1;
  }
  // Maven's `group:artifact` is written as two tags; the artifact is the
  // distinctive half.
  const needle = name.includes(':') ? name.split(':').pop()! : name;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  const pattern = new RegExp(`(^|[^\\w@/.-])${escaped}([^\\w/.-]|$)`);
  const index = text.split('\n').findIndex((line) => pattern.test(line));
  return index === -1 ? 1 : index + 1;
}

/** Worst-LDR files first — what the weekly snapshot pass samples. */
export function worstByLdr(
  sources: readonly { path: string; source: string }[],
  limit: number,
): string[] {
  return ldrFindings(sources, 1)
    .sort((a, b) => a.ratio - b.ratio)
    .slice(0, limit)
    .map((f) => f.file);
}

/** Re-export so a caller can ask whether a finding may be shown loudly. */
export { mayBeSurfacedLoudly };
