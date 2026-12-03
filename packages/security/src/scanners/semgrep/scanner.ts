import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { IncomingFinding } from '@repopulse/insights';
import { SCAN_MOUNT_PATH } from '../../../sandbox/profile.js';
import { runInSandbox, stderrTail } from '../../../sandbox/run.js';
import { rulepackMountDir } from '../../../sandbox/tooling.js';
import type { ScanBudget } from '../../framework/types.js';
import { dataStamp } from '../../framework/data-stamp.js';
import { getScanner } from '../../registry.js';
import { parseOpengrepOutput, type SemgrepFinding } from './output.js';
import {
  THIRD_PARTY_MOUNT_PATH,
  THIRD_PARTY_RULEPACK_DIR,
  isThirdPartySkipPath,
  readThirdPartyPack,
} from '../../rules/third-party.js';

// The semgrep scanner (W8-07, SECURITY_SUITE.md §3.3, FR-SEC-6).
//
// The engine is OPENGREP (LGPL), and the rules are OURS. Semgrep's registry
// packs (`p/*`, `--config auto`) are barred for service use by licence
// (CPU_FIRST_OFFLOAD 2026-07-16 §4/§6) — so this scanner never accepts a
// registry config, and refuses one loudly rather than quietly ignoring it: a
// silently dropped `--config auto` would mean a customer thinks they are
// running a 2,000-rule pack and is running six.

export const SEMGREP_SCANNER_KEY = 'semgrep';

/** Where the tool writes inside the sandbox — see Containerfile.scan. */
export const OPENGREP_WRITABLE_PATHS = ['/opt/opengrep/.opengrep'];

/** The semgrep pack dir. Named apart from the secrets pack's own constant. */
export const SEMGREP_RULEPACK_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../rulepacks/semgrep',
);

/** Mount point of the rulepack inside the sandbox. */
export const RULES_MOUNT_PATH = '/rules';

export class RegistryRulesRefusedError extends Error {
  constructor(config: string) {
    super(
      `refusing rulepack config "${config}": Semgrep registry rules are licence-barred for ` +
        'service use (SECURITY_SUITE §3.3). Point this at an in-house pack.',
    );
    this.name = 'RegistryRulesRefusedError';
  }
}

/** `p/...`, `r/...` and `auto` are Semgrep registry references. */
export function assertNotRegistryConfig(config: string): void {
  if (/^(p|r)\//.test(config) || config === 'auto' || config.includes('semgrep.dev')) {
    throw new RegistryRulesRefusedError(config);
  }
}

export interface RulepackInfo {
  dir: string;
  files: string[];
  ruleIds: string[];
  /** Stamped onto every scan_run: a finding is only reproducible with it. */
  version: string;
}

/**
 * Reads the shipped pack's rule ids straight out of the YAML.
 *
 * A line-level read rather than a YAML parse, deliberately: the ids are only
 * needed to un-prefix Opengrep's check_ids, and adding a YAML dependency to
 * do it would put a parser between us and a file the ENGINE is the real reader
 * of. If a rule id here is missed, the id falls back to the last dot-segment —
 * degraded, not wrong.
 */
export function readRulepack(
  dir: string = SEMGREP_RULEPACK_DIR,
  keepFile: (file: string) => boolean = () => true,
): RulepackInfo {
  const files = readdirSync(dir)
    .filter((f) => (f.endsWith('.yaml') || f.endsWith('.yml')) && keepFile(f))
    .sort();
  const ruleIds: string[] = [];
  for (const file of files) {
    for (const line of readFileSync(path.join(dir, file), 'utf8').split('\n')) {
      // Quoted ids are legal YAML (`id: "java_rule-X"`); the quotes are not the id.
      const match = /^\s*-?\s*id:\s*["']?([^"'\s]+)["']?\s*$/.exec(line);
      if (match?.[1]) ruleIds.push(match[1]);
    }
  }
  // The version is the pack's file names, not a hand-maintained number: a
  // number gets forgotten on the edit that matters.
  return { dir, files, ruleIds, version: files.join(',') };
}

export interface SemgrepRunArgs {
  /** Directory to scan — a W8-03 snapshot, or a scratch dir of changed files. */
  targetDir: string;
  budget: Pick<ScanBudget, 'wallClockMs'> & Partial<ScanBudget>;
  image?: string;
  rulepackDir?: string;
  /**
   * Keeps only the pack files this predicate accepts (W18-30).
   *
   * `rulepacks/code-health/` holds two scanners' rules side by side. Without
   * this, each scanner pointed at that directory evaluates the other's rules
   * and has to drop them by id — which is how the anti-slop half came to be
   * evaluated on every run and stored by nobody.
   */
  rulepackFiles?: (file: string) => boolean;
  /** Repo-configured pack reference, validated against the licence rule. */
  configRef?: string;
  /**
   * W22-07: whether a default security run also runs the third-party pack.
   * Absent = SCAN_THIRD_PARTY_RULES, off until the pack is checked live.
   */
  thirdParty?: boolean;
  runtime?: string;
}

export interface SemgrepRunResult {
  status: 'succeeded' | 'failed' | 'timed_out' | 'invalid_output';
  findings: SemgrepFinding[];
  toolErrors: string[];
  /**
   * Snapshot-relative files the engine read (W20-08). Present only on a
   * succeeded run; a full run passes it as its reviewed files.
   */
  scannedPaths?: string[];
  /** Files an engine error names, and errors naming none (W20-08). */
  erroredPaths?: string[];
  pathlessErrors?: number;
  durationMs: number;
  error?: string;
  /** Stamped into scan_runs.tool_versions. */
  toolVersions: Record<string, string>;
}

export const DEFAULT_SCAN_IMAGE = process.env.SCAN_IMAGE ?? 'localhost/repopulse/scan:dev';

/** Opengrep's own version, read from the image rather than assumed. */
export function imageToolVersion(image: string, runtime = 'podman'): string {
  try {
    return execFileSync(
      runtime,
      ['run', '--rm', '--network=none', image, 'opengrep', '--version'],
      {
        stdio: 'pipe',
      },
    )
      .toString()
      .trim();
  } catch {
    // Unknown is honest; a hard-coded fallback would stamp a version onto
    // findings that were produced by a different binary.
    return 'unknown';
  }
}

/**
 * The data stamp of a default full run (W23-09): what this scanner's answer
 * stands on besides the commit. That is the rulepack; the scan image (the engine
 * version is a function of the image, which is why the probe can reuse the one
 * the last run read instead of starting podman to ask again); the third-party
 * pack when it is on; the workspace's rule lifecycle state (shadow vs active
 * changes what the same tree stores); and the registry's scanner version for the
 * in-process code. The run stamps it on its row and the probe recomputes it,
 * both through this one function.
 *
 * Null when an input that applies cannot be read: the caller then runs.
 */
export function semgrepDataVersion(
  env: NodeJS.ProcessEnv | undefined,
  image: string | undefined,
  /** The workspace's rule lifecycle state (`ruleStateStamp`); null = unreadable. */
  rules: string | null,
): string | null {
  try {
    env ??= process.env;
    const rulepack = readRulepack(rulepackMountDir(SEMGREP_RULEPACK_DIR)).version;
    // Mirrors runSemgrepScan: the pack rides along only when the flag is on,
    // and a missing ledger means the run used none (and stamped none).
    const thirdParty =
      env['SCAN_THIRD_PARTY_RULES'] === 'on'
        ? readThirdPartyPack(rulepackMountDir(THIRD_PARTY_RULEPACK_DIR))?.version
        : undefined;
    return dataStamp({
      rulepack,
      image: image ?? DEFAULT_SCAN_IMAGE,
      ...(thirdParty ? { thirdParty } : {}),
      rules,
      scanner: getScanner(SEMGREP_SCANNER_KEY)?.version,
    });
  } catch {
    return null;
  }
}

/**
 * Runs Opengrep over `targetDir` inside the §2.2 sandbox.
 *
 * The rulepack is a SECOND read-only mount rather than something the container
 * fetches: the container has `--network=none`, which is the whole point, so
 * anything it needs arrives as a mount (deploy/scan-db-sync.sh does the same
 * job in production).
 */
export async function runSemgrepScan(args: SemgrepRunArgs): Promise<SemgrepRunResult> {
  if (args.configRef) assertNotRegistryConfig(args.configRef);

  // Read from and mounted from the directory the RUNTIME can reach: the
  // checkout on a dev machine, the synced copy under SCAN_RULES_DIR behind a
  // scan-runner (W17-27, sandbox/tooling.ts). The code-health packs come
  // through here too (logging, perf), so one resolution covers all three.
  const rulepack = readRulepack(
    rulepackMountDir(args.rulepackDir ?? SEMGREP_RULEPACK_DIR),
    args.rulepackFiles,
  );
  const image = args.image ?? DEFAULT_SCAN_IMAGE;
  const started = Date.now();
  // The third-party pack rides along with OUR security pack only, and only
  // when nothing narrowed it: a perf or slop run, or a single-file selection,
  // asked for something specific.
  const thirdParty =
    path.resolve(args.rulepackDir ?? SEMGREP_RULEPACK_DIR) === SEMGREP_RULEPACK_DIR &&
    args.rulepackFiles === undefined &&
    (args.thirdParty ?? process.env['SCAN_THIRD_PARTY_RULES'] === 'on')
      ? readThirdPartyPack(rulepackMountDir(THIRD_PARTY_RULEPACK_DIR))
      : null;

  // An empty selection is refused rather than run: with no `--config` the
  // engine falls back to its own defaults, which is a pack we did not write
  // and may not be licensed to use — and "zero findings" from it would read
  // as a clean repository.
  if (rulepack.files.length === 0) {
    return {
      status: 'failed',
      findings: [],
      toolErrors: [],
      durationMs: 0,
      error: `no rule files selected in ${rulepack.dir}`,
      toolVersions: { rulepack: '' },
    };
  }

  const result = await runInSandbox({
    image,
    snapshotDir: args.targetDir,
    ...(args.runtime ? { runtime: args.runtime } : {}),
    extraMounts: [
      { hostPath: rulepack.dir, containerPath: RULES_MOUNT_PATH },
      ...(thirdParty ? [{ hostPath: thirdParty.dir, containerPath: THIRD_PARTY_MOUNT_PATH }] : []),
    ],
    writablePaths: OPENGREP_WRITABLE_PATHS,
    budget: args.budget,
    // Opengrep speaks its own JSON, so the sandbox hands the bytes back and
    // output.ts validates them — the schema check still happens, one layer out.
    parseOutput: false,
    command: [
      'opengrep',
      'scan',
      '--json',
      '--quiet',
      // A taint rule follows a value through a helper defined in the SAME file
      // (the request value goes into `clean(x)`, which returns a constant).
      // Without this the helper's result is assumed tainted whenever its
      // argument is, which is the largest single source of false positives on
      // the public benchmarks (see docs/BENCHMARKS.md, W18-49).
      '--taint-intrafile',
      // W22-02 slice 3: the source -> variables -> sink path of each taint
      // match, for the AI judge (output.ts traceOf). Checked on opengrep 1.25.0
      // and 1.27.1: accepted, and every taint result on the injection fixtures
      // carried one.
      '--dataflow-traces',
      // Every pack file by name. `--config /rules` would also work today and
      // would silently pick up anything a future mount put there.
      ...rulepack.files.flatMap((f) => ['--config', `${RULES_MOUNT_PATH}/${f}`]),
      ...(thirdParty?.files ?? []).flatMap((f) => ['--config', `${THIRD_PARTY_MOUNT_PATH}/${f}`]),
      SCAN_MOUNT_PATH,
    ],
  });

  const toolVersions: Record<string, string> = {
    opengrep: imageToolVersion(image, args.runtime ?? 'podman'),
    rulepack: rulepack.version,
    ...(thirdParty ? { thirdParty: thirdParty.version } : {}),
  };

  if (result.status !== 'succeeded' && result.rawStdout === undefined) {
    return {
      status: result.status === 'timed_out' ? 'timed_out' : 'failed',
      findings: [],
      toolErrors: [],
      durationMs: Date.now() - started,
      ...(result.error ? { error: result.error } : {}),
      toolVersions,
    };
  }

  const parsed = parseOpengrepOutput({
    stdout: result.rawStdout ?? '',
    knownRuleIds: [...rulepack.ruleIds, ...(thirdParty?.ruleIds ?? [])],
    rootDir: SCAN_MOUNT_PATH,
  });

  if (!parsed.ok) {
    // THE RUNTIME'S OWN WORDS, when there are any (W16-37).
    //
    // "opengrep produced no output" is what a reader saw when the SCAN IMAGE
    // was missing — accurate, and it describes the symptom rather than the
    // cause, which podman had already written to stderr. Opengrep itself
    // reports its errors inside the JSON (`errors[]`, carried as toolErrors),
    // so this appends only for the case where nothing ran at all.
    //
    // Read from the END and capped: a runtime that logged before failing
    // buries its reason at the bottom, and this lands in a row a screen shows.
    const detail = stderrTail(result.stderr);
    return {
      status: 'invalid_output',
      findings: [],
      toolErrors: [],
      durationMs: Date.now() - started,
      error: detail === '' ? parsed.error : `${parsed.error}: ${detail}`,
      toolVersions,
    };
  }

  // A third-party rule cannot carry our per-rule `paths: exclude`, so its
  // findings on test and fixture paths are dropped here instead.
  const thirdPartyIds = new Set(thirdParty?.ruleIds ?? []);
  const findings = parsed.findings.filter(
    (f) => !(thirdPartyIds.has(f.ruleId) && isThirdPartySkipPath(f.file)),
  );

  return {
    status: 'succeeded',
    findings,
    toolErrors: parsed.toolErrors,
    scannedPaths: parsed.scannedPaths,
    erroredPaths: parsed.erroredPaths,
    pathlessErrors: parsed.pathlessErrors,
    durationMs: Date.now() - started,
    toolVersions,
  };
}

/**
 * What a FULL run over a whole tree may close (W20-08, UX_TODO FND-48/58).
 *
 * The full runs passed only the files that still had findings as "reviewed",
 * so a fix that removed the last finding from a file left it open for good,
 * and a run with no findings swept nothing at all. Reviewed is now every file
 * the engine read, less the files an error names; the tree list lets the
 * store close findings on files that no longer exist. An error naming no file
 * (a rule that failed to load) means the run cannot vouch for anything it
 * did not report, so only the old, narrow sweep applies.
 */
export function fullRunSweep(
  scan: Pick<SemgrepRunResult, 'scannedPaths' | 'erroredPaths' | 'pathlessErrors'>,
  findingFiles: readonly (string | null)[],
  treeFiles: readonly string[],
): { reviewedFiles: string[]; fullSweep?: { treeFiles: readonly string[] } } {
  const fromFindings = findingFiles.filter((f): f is string => !!f);
  if ((scan.pathlessErrors ?? 0) > 0 || scan.scannedPaths === undefined) {
    return { reviewedFiles: [...new Set(fromFindings)] };
  }
  const errored = new Set(scan.erroredPaths ?? []);
  const reviewed = new Set(scan.scannedPaths.filter((p) => !errored.has(p)));
  for (const f of fromFindings) reviewed.add(f);
  // A file that errored is still in the tree, so it is neither reviewed nor
  // "gone": its findings stay as they are.
  return { reviewedFiles: [...reviewed], fullSweep: { treeFiles } };
}

/**
 * Turns tool output into storable findings (FR-INSIGHTS-1 lifecycle).
 *
 * `experimental` is whatever rules/shadow.ts stamped on the finding, and is
 * left out when it stamped nothing — see `applyShadow` for why absent and
 * false are different statements.
 */
export function toIncomingFindings(
  findings: ReadonlyArray<SemgrepFinding & { experimental?: boolean }>,
): IncomingFinding[] {
  return findings.map((f) => ({
    dimension: 'sast',
    severity: f.severity,
    // 3, not 5: a pattern match is a shape, and the reviewer's REAL/FP call is
    // what moves it. Claiming high confidence for an unreviewed static match is
    // how a triage queue becomes something people stop reading.
    confidence: 3,
    file: f.file,
    lineStart: f.lineStart,
    lineEnd: f.lineEnd,
    title: f.title,
    evidenceQuote: `${f.file}:${f.lineStart} — ${f.ruleId}`,
    rationale: f.message,
    suggestedFix: null,
    scannerKey: SEMGREP_SCANNER_KEY,
    ruleId: f.ruleId,
    yields: f.yields.length > 0 ? Object.fromEntries(f.yields.map((y) => [y, true])) : null,
    ...(f.experimental !== undefined ? { experimental: f.experimental } : {}),
    ...(f.dataflow ? { dataflow: f.dataflow } : {}),
  }));
}

/** Files a diff-scoped run should scan, filtered to what the pack can read. */
export function scannableFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current)) {
      const full = path.join(current, entry);
      if (statSync(full).isDirectory()) {
        walk(full);
        continue;
      }
      if (
        /\.(js|jsx|ts|tsx|mjs|cjs|c|cc|cpp|cxx|h|hh|hpp|hxx|go|py|rs|java|kt|kts|cs|php|rb)$/.test(
          entry,
        )
      )
        out.push(full);
    }
  };
  walk(dir);
  return out.sort();
}
