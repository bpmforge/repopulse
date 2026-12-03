import {
  COMPOUND_SECURITY_DIMENSIONS,
  RISK_MODEL_V5,
  RISK_MODEL_VERSION,
  bandFor,
  type RepoExposure,
  type RiskBand,
  type RiskModelConstants,
} from './model.js';
import { exposureWhy, type ImportExposure } from './import-graph.js';

// The pricing function (W9-09, RISK_MODEL.md §2, FR-RISK-1/2/3).
//
// PURE, and deliberately so: the same finding must price the same way in the
// API, in the nightly reprice job and in a test. It is also the reason the
// decomposition can be served — the UI popover shows the arithmetic, and
// "recompute from what you were served" reproduces the stored number exactly.
//
// NO MODEL IS INVOLVED ANYWHERE IN PRICING. A score a model produced could not
// be reproduced, defended, or argued with, and this number decides what a team
// works on next.

export type FindingDimension =
  | 'security'
  | 'secrets'
  | 'dependency'
  // Non-CVE supply-chain health (W10-02). It prices on the CONFIDENCE branch
  // like every other finder — there is no EPSS for "this package is
  // abandoned" — but its EXPOSURE reuses the dependency scope factors,
  // because a dev-only abandoned package is exactly as much less exposed as a
  // dev-only CVE is.
  | 'dependency_health'
  | 'sast'
  | 'iac'
  | 'chain'
  | 'compound'
  | 'code_health'
  | 'logging'
  | 'performance'
  | 'test_coverage'
  // W10-04. Prices on the confidence branch with file exposure: a test gap in
  // a hot file matters more than the same gap in a cold one, which is exactly
  // what the hotspot percentile already expresses.
  | 'test_gap';

export type VerifyStatus = 'confirmed' | 'unverified' | 'contradicted';
export type Reachability = 'symbol_reachable' | 'imported' | 'manifest_only' | 'proven_unreachable';

export interface PricingInput {
  dimension: FindingDimension;
  /** 1-5, the canonical scale (ANALYSIS_TIERS §4). */
  severity: number;
  /** 1-5. */
  confidence: number;
  verifyStatus?: VerifyStatus | null;
  /** From the rule's lifecycle stats (W9-07). null = no stats yet. */
  ruleFpRate?: number | null;

  // --- dependency inputs. Absent is NOT zero: see likelihoodFor. ---
  epss?: number | null;
  kev?: boolean;
  depScope?: { kind: 'prod-direct' | 'prod-transitive' | 'dev'; depth?: number } | null;
  reachability?: Reachability | null;

  // --- exposure inputs for file-bound findings ---
  /** Repo-relative hotspot percentile of the file, 0-1. null = unknown. */
  hotspotPercentile?: number | null;
  /** True for findings with no file at all (policy, repo-level). */
  repoScoped?: boolean;
  /**
   * Where the file sits in the repo's import graph (W18-25). Absent = not
   * looked up, which prices exactly as v1 did.
   */
  importGraph?: ImportExposure | null;
  /**
   * The repository's exposure tag (W30-18, repos.exposure). Absent or null =
   * not tagged, which prices exactly as v4 did.
   */
  repoExposure?: RepoExposure | null;

  // --- overrides ---
  verifiedSecret?: boolean;
  /** An OpenSSF malicious-package hit: installing it is the compromise. */
  maliciousPackage?: boolean;
  /**
   * For a compound cluster: the member dimensions (the chainer's
   * `yields.dimensions`). Absent = unknown, which keeps the override.
   */
  compoundDimensions?: readonly string[] | null;
}

export interface RiskFactors {
  H: number;
  L: number;
  X: number;
  inputs: Record<string, unknown>;
  model_version: string;
}

export interface PricedFinding {
  effectiveRisk: number;
  band: RiskBand;
  riskFactors: RiskFactors;
}

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

/** H — how bad if it bites. */
export function hazardFor(severity: number): number {
  return clamp01(severity / 5);
}

/**
 * L — will it bite.
 *
 * The dependency branch and everything else are genuinely different questions.
 * For a CVE we have an exploit-prediction score and a known-exploited list; for
 * everything else the honest inputs are how sure the finder was, whether a
 * second opinion agreed, and how often this rule has been wrong before.
 */
export function likelihoodFor(
  input: PricingInput,
  constants: RiskModelConstants = RISK_MODEL_V5,
): number {
  // Overrides. Each is a case where the argument is already settled: a CVE on
  // the known-exploited list IS being exploited, a verified credential IS live,
  // and a chain or compound finding is an argument about findings that have
  // each been priced already.
  if (input.kev || input.verifiedSecret || input.maliciousPackage) return 1;
  if (input.dimension === 'chain' || compoundOverrides(input, constants)) return 1;

  if (input.dimension === 'dependency') {
    // No EPSS and no KEV means we do not KNOW it is exploited — which is the
    // floor, not zero and not a guess. When the EPSS feed lands (W8-13), this
    // line starts returning a real number without anything else changing.
    const epss = input.epss ?? 0;
    const floor = Math.max(epss, constants.dependencyLikelihoodFloor);
    if (!constants.dependencyLikelihoodFromEvidence) return floor;
    // v3: the match is evidence like any rule hit, priced with the same prior.
    const verify = constants.verifyMultiplier[input.verifyStatus ?? 'unverified'];
    return clamp01(
      Math.max(floor, (input.confidence / 5) * verify * constants.precisionWithoutStats),
    );
  }

  const verify = constants.verifyMultiplier[input.verifyStatus ?? 'unverified'];
  // A rule with no lifecycle stats is priced at 0.7, not 1.0: unmeasured is not
  // perfect, and pricing it as perfect would float every new rule to the top.
  const precision =
    input.ruleFpRate === null || input.ruleFpRate === undefined
      ? constants.precisionWithoutStats
      : Math.max(constants.precisionFloor, 1 - input.ruleFpRate);

  return clamp01((input.confidence / 5) * verify * precision);
}

/**
 * Whether a compound cluster takes the override. Under v4 only a cluster with
 * a security member does; unknown members keep it, because an unread cluster
 * must not be quietly discounted.
 */
export function compoundOverrides(
  input: PricingInput,
  constants: RiskModelConstants = RISK_MODEL_V5,
): boolean {
  if (input.dimension !== 'compound') return false;
  if (!constants.compoundOverrideNeedsSecurity) return true;
  if (!input.compoundDimensions) return true;
  return input.compoundDimensions.some((d) => COMPOUND_SECURITY_DIMENSIONS.includes(d));
}

/** X — does it sit where the code actually lives, in code that runs where. */
export function exposureFor(
  input: PricingInput,
  constants: RiskModelConstants = RISK_MODEL_V5,
): number {
  return clamp01(
    fileExposure(input, constants) * repoExposureMultiplier(input.repoExposure, constants),
  );
}

/**
 * The repository tag's multiplier on X (W30-18): 1 when the model has no tag
 * factor or the repository is not tagged, so an untagged repository prices
 * exactly as before. Applies to every finding in the repository, dependency
 * ones included: a vulnerable package in code that is not deployed is as much
 * less exposed as a SQL injection there.
 */
export function repoExposureMultiplier(
  tag: RepoExposure | null | undefined,
  constants: RiskModelConstants = RISK_MODEL_V5,
): number {
  if (!tag || !constants.repoExposure) return 1;
  return constants.repoExposure[tag] ?? 1;
}

function fileExposure(input: PricingInput, constants: RiskModelConstants): number {
  if (input.dimension === 'dependency' || input.dimension === 'dependency_health') {
    const scope = input.depScope;
    let scopeMultiplier = constants.depScope.prodDirect;
    if (scope?.kind === 'dev') scopeMultiplier = constants.depScope.dev;
    else if (scope?.kind === 'prod-transitive') {
      scopeMultiplier = Math.max(
        constants.depScope.prodTransitiveFloor,
        constants.depScope.prodTransitiveBase -
          constants.depScope.prodTransitiveStep * Math.max(0, (scope.depth ?? 1) - 1),
      );
    }
    const reach = input.reachability
      ? constants.reachability[input.reachability]
      : // Unknown reachability is treated as manifest_only — we know it is in
        // the manifest, and claiming more than that would price an unproven
        // path as a proven one.
        constants.reachability.manifest_only;
    return clamp01(scopeMultiplier * reach);
  }

  // A repo-scoped finding has no file to be cold or hot; it applies to the
  // whole repository, so exposure is 1 rather than an averaged guess.
  if (
    input.repoScoped ||
    input.hotspotPercentile === null ||
    input.hotspotPercentile === undefined
  ) {
    return input.repoScoped
      ? 1
      : withImportGraph(constants.exposureFileRange.max, input, constants);
  }

  const { min, max } = constants.exposureFileRange;
  // Floor at 0.25 so a critical finding in a cold file never disappears — it
  // ranks below the same finding in a hot one, which is the intent, and it
  // stays on the list, which is the honesty rule.
  return withImportGraph(
    clamp01(min + (max - min) * clamp01(input.hotspotPercentile)),
    input,
    constants,
  );
}

/**
 * The import-graph multiplier on X (W18-25): below 1 for a file nothing
 * imports, above 1 for one many modules import, exactly 1 whenever the graph
 * cannot say — a capped snapshot, a language without an index, a file the
 * graph has not seen. Unknown is neutral, never a discount.
 */
export function importGraphMultiplier(
  exposure: ImportExposure | null | undefined,
  constants: RiskModelConstants = RISK_MODEL_V5,
): number {
  const g = constants.importGraph;
  if (!g || !exposure) return 1;
  if (exposure.state === 'orphan') return g.orphanMultiplier;
  if (exposure.state !== 'imported' || exposure.fanIn === null) return 1;
  if (exposure.fanIn <= g.neutralFanIn) return 1;
  // Log-scaled: the step from 2 importers to 8 says more about how much code
  // runs through a file than the step from 40 to 46.
  const t = Math.log(exposure.fanIn / g.neutralFanIn) / Math.log(g.saturateFanIn / g.neutralFanIn);
  return 1 + (g.maxMultiplier - 1) * clamp01(t);
}

function withImportGraph(base: number, input: PricingInput, constants: RiskModelConstants): number {
  const multiplier = importGraphMultiplier(input.importGraph, constants);
  if (multiplier === 1) return base;
  // Floored at the cold-file minimum: an orphan can sit where a cold file
  // already sits, and no lower.
  return Math.min(1, Math.max(constants.exposureFileRange.min, base * multiplier));
}

/** Price one finding. Deterministic, and reproducible from its own factors. */
export function priceFinding(
  input: PricingInput,
  constants: RiskModelConstants = RISK_MODEL_V5,
): PricedFinding {
  const H = hazardFor(input.severity);
  const L = likelihoodFor(input, constants);
  const X = exposureFor(input, constants);
  const effectiveRisk = Math.round(100 * H * L * X * 100) / 100;

  return {
    effectiveRisk,
    band: bandFor(
      effectiveRisk,
      {
        ...(input.kev !== undefined ? { kev: input.kev } : {}),
        ...(input.verifiedSecret !== undefined ? { verifiedSecret: input.verifiedSecret } : {}),
        ...(input.maliciousPackage ? { maliciousPackage: true } : {}),
        chain: input.dimension === 'chain',
        compound: compoundOverrides(input, constants),
      },
      constants,
    ),
    riskFactors: {
      H,
      L,
      X,
      // The inputs travel with the score so the popover can show its working
      // and a reader can disagree with an input rather than with the number.
      inputs: {
        dimension: input.dimension,
        severity: input.severity,
        confidence: input.confidence,
        verify_status: input.verifyStatus ?? 'unverified',
        rule_fp_rate: input.ruleFpRate ?? null,
        epss: input.epss ?? null,
        kev: input.kev ?? false,
        dep_scope: input.depScope ?? null,
        reachability: input.reachability ?? null,
        hotspot_percentile: input.hotspotPercentile ?? null,
        repo_scoped: input.repoScoped ?? false,
        verified_secret: input.verifiedSecret ?? false,
        // Flat scalars on purpose: the popover prints each input as one row,
        // and exposure_why is the sentence a reader argues with.
        ...importGraphInputs(input, constants),
        // Only when tagged and priced with it: an untagged finding's factors
        // read exactly as they did before the tag existed.
        ...(input.repoExposure && constants.repoExposure
          ? {
              repo_exposure: input.repoExposure,
              repo_exposure_multiplier: repoExposureMultiplier(input.repoExposure, constants),
            }
          : {}),
      },
      model_version: constants.version ?? RISK_MODEL_VERSION,
    },
  };
}

/** The import-graph rows of risk_factors.inputs, null where they do not apply. */
function importGraphInputs(
  input: PricingInput,
  constants: RiskModelConstants,
): Record<string, string | number | null> {
  const applies =
    !!constants.importGraph &&
    !!input.importGraph &&
    !input.repoScoped &&
    input.dimension !== 'dependency' &&
    input.dimension !== 'dependency_health';
  if (!applies || !input.importGraph) {
    return { import_graph: null, import_fan_in: null, import_multiplier: null, exposure_why: null };
  }
  return {
    import_graph: input.importGraph.state,
    import_fan_in: input.importGraph.fanIn,
    import_multiplier:
      Math.round(importGraphMultiplier(input.importGraph, constants) * 1000) / 1000,
    exposure_why: exposureWhy(input.importGraph),
  };
}

/**
 * Recompute a score from served factors.
 *
 * The honesty check the API's popover rests on: if this does not reproduce the
 * stored number, the decomposition shown to a user is not the arithmetic that
 * produced their score.
 */
export function recomputeFromFactors(factors: RiskFactors): number {
  return Math.round(100 * factors.H * factors.L * factors.X * 100) / 100;
}
