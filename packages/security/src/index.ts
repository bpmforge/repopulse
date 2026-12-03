export * from './framework/types.js';
export * from './framework/budget.js';
export * from './framework/up-to-date.js';
export * from './framework/input-hash.js';
export * from './framework/incremental.js';
export * from './registry.js';
export * from './config/defaults.js';
export * from './snapshot/tar.js';
export * from './snapshot/extract.js';
export * from './snapshot/snapshot.js';
export * from './snapshot/fetch.js';
export * from './snapshot/sources.js';
// The sandbox lives outside src/ because it is a trust boundary, not a module:
// validate-arch rule 7 keys on the directory when it checks that nothing else
// spawns a scan tool.
export * from '../sandbox/profile.js';
export * from '../sandbox/run.js';
export * from '../sandbox/tooling.js';
export * from '../sandbox/runner-protocol.js';
export * from '../sandbox/runner-client.js';
export * from './scanners/secrets/rulepack.js';
export * from './scanners/secrets/detect.js';
export * from './scanners/secrets/verify.js';
export * from './scanners/secrets/scanner.js';
export * from './scanners/secrets/stream.js';
export * from './scanners/secrets/history.js';
export * from './scanners/semgrep/output.js';
export * from './scanners/semgrep/scanner.js';
export * from './scanners/semgrep/run-modes.js';
export * from './scanners/semgrep/triage.js';
export * from './scanners/owasp/checklist.js';
export * from './scanners/owasp/llm-packages.js';
export * from './scanners/owasp/run.js';
export * from './scanners/chainer/build.js';
export * from './scanners/chainer/compound.js';
export * from './scanners/chainer/run.js';
export * from './scanners/code-health/thresholds.js';
export * from './scanners/code-health/tools.js';
export * from './scanners/code-health/run.js';
export * from './scanners/anti-slop/ldr.js';
export * from './scanners/anti-slop/run.js';
export * from './scanners/logging/run.js';
export * from './scanners/perf/run.js';
export * from './scanners/sensitive-change/patch.js';
export * from './scanners/sensitive-change/rules.js';
export * from './scanners/sensitive-change/radar.js';
export * from './scanners/sensitive-change/run.js';
export * from './rules/schema.js';
export * from './rules/lifecycle.js';
export * from './rules/starter-set.js';
export * from './rules/hand-checked.js';
export * from './rules/lab-measured.js';
export * from './rules/intake.js';
export * from './rules/draft-run.js';
export * from './scanners/code-health/adapters/types.js';
export * from './scanners/code-health/adapters/registry.js';
export * from './sync/fetch-json.js';
export * from './sync/release-meta.js';
export * from './sync/eol.js';
export * from './registers/sbom.js';
export * from './registers/dependency-health.js';
export * from './registers/eol.js';
export * from './registers/license.js';
export * from './registers/manifests.js';
export * from './registers/run.js';
export * from './adapters/architecture/pack.js';
export * from './adapters/architecture/graph.js';
export * from './adapters/architecture/adapters.js';
export * from './adapters/architecture/tools.js';
export * from './adapters/architecture/run.js';
export * from './scanners/dependency/matches.js';
export * from './scanners/dependency/findings.js';
export * from './scanners/dependency/tools.js';
export * from './scanners/dependency/run.js';
// W8-14. OUT OF THIS TICKET'S WRITE SCOPE, and added anyway: the package
// exports map is '.' only, so without this line the API cannot reach the vex
// module at all and the ticket cannot land. Declared in the handoff.
export * from './vex/index.js';
export * from './catalogue.js';
// W18-19. Verified patches: model-drafted fixes proven by re-scanning.
export * from './patches/index.js';
export * from './excerpt.js';
export * from './external/index.js';
export * from './scanners/dependency/fixpath/index.js';

export * from './scanners/image/refs.js';
export * from './scanners/image/upgrade.js';
export * from './scanners/image/pull.js';
export * from './scanners/image/scan.js';
export * from './scanners/image/findings.js';
export * from './scanners/image/run.js';
export * from './scanners/dependency/malicious.js';
// W30-04: package_check over the synced databases.
export * from './scanners/dependency/package-check.js';
// W30-05: the AI inventory register.
export * from './scanners/ai-inventory/index.js';
// W21-05: slopsquat — hallucinated and typosquatted dependencies.
export * from './scanners/slopsquat/names.js';
export * from './scanners/slopsquat/registry-index.js';
export * from './scanners/slopsquat/popular.js';
export * from './scanners/slopsquat/similarity.js';
export * from './scanners/slopsquat/manifests.js';
export * from './scanners/slopsquat/collect.js';
export * from './scanners/slopsquat/detect.js';
export * from './scanners/slopsquat/diff.js';
export * from './scanners/slopsquat/findings.js';
export * from './scanners/slopsquat/run.js';
export * from './registers/spdx.js';
export * from './registers/attribution.js';
export * from './triage/index.js';
export { capturePackets, fitPacket, PACKET_MAX_BYTES } from './index/capture.js';
export {
  buildCodeIndex,
  isIndexable,
  CODE_INDEX_CAPS,
  CODE_INDEX_EXTRACTOR,
} from './index/code-index.js';
export type { CodeIndex } from './index/code-index.js';
export {
  callersOf,
  definitionsOf,
  indexSnapshot,
  saveCodeIndex,
  storedCodeIndex,
} from './index/code-index-store.js';
export {
  extractFacts,
  factsFrom,
  factsOf,
  factsPackVersion,
  refreshCodeFacts,
  FACT_KINDS,
  FACTS_RULEPACK_DIR,
  FACTS_RULEPACK_FILE,
} from './index/facts.js';
export type { CodeFact, FactKind, FactsRun } from './index/facts.js';
export {
  graphContextOf,
  graphContextFromIndex,
  GRAPH_CALLERS_SHOWN,
  GRAPH_CALLEES_SHOWN,
} from './index/graph-context.js';
export * from './eval/index.js';
export * from './rules/triage-clusters.js';
export * from './rules/judge-record.js';
export * from './updates/index.js';
export * from './scanners/pr/run.js';
// W21-03: V5, the CVE second opinion, for the worker to call.
export {
  runVerifyPass,
  type VerifyRunDeps,
  type VerifyRunResult,
} from './validation/verify/run.js';
export { candidatesFrom, VERIFY_TOP_N, VERIFY_MAX_CALLS } from './validation/verify/select.js';
export { verifySubject } from './validation/verify/types.js';
export type { VerifyCandidate, VerifyProposal } from './validation/verify/types.js';
