# One rule for non-production paths (W30-14)

Every scanner that leaves code out, because it is a test, a fixture, or
vendored, built or generated, takes that rule from one place:
`packages/shared/src/code-kind.ts`. Before 2026-12-01, 19 scanners kept their
own regex for this. They drifted apart: one knew `test-data/`, another
`__mocks__/`, and a third knew neither.

## The kinds

| Kind | What it matches |
|---|---|
| `test` | `TEST_PATH_PATTERN`: test directories (`test/`, `tests/`, `__tests__/`, `spec/`, `e2e/`, `testing/`, `mocks/`, fixtures) and test file names in every language. |
| `fixture` | Fixture and test-data trees only (`fixtures/`, `__fixtures__/`, `testdata/`, `test-data/`, `test_data/`, `test-fixtures/`, `tests/data/`). This is a subset of `test`. |
| `mock` | `__mocks__/`, `mocks/`, `stubs/`, `fakes/`. |
| `generated` | `GENERATED_OR_VENDORED_PATH_PATTERN`: vendored and installed code, build output, generated code, snapshots and lockfiles. |
| `example` | `examples/`, `samples/`, `demos/`, `tutorials/`, and `*.example.*` / `*.sample.*` files. |
| `docs` | `docs/`, `documentation/`. |
| `benchmark` | `benchmarks/`, `benches/`, `*.bench.*`. |
| `stories` | `stories/`, `*.stories.*`, `*.story.*`. |

A scanner names the kinds it skips:
`pathRule(['test', 'generated'])`. Where it has its own reason to skip a path
that is not one of these kinds, such as `compat/` in deprecated-apis, it
passes that pattern as an extra argument. `test` and `generated` stay in a
dialect that Postgres reads the same way, because the judge applies them in
SQL. `src/scanners/path-rule.test.ts` fails if a scanner grows its own copy
again.

There are two allowed exceptions, and neither is a skip rule.
`test-integrity` keeps its own patterns for which files hold test cases and
which hold test helpers, because those are what it reports on.
`placeholder-values` adds `unit_tests/`, seeds and templates on top of the
shared kinds.

## What changed in scan results

**Benchmark corpus:** We ran every scanner's old rule and new rule over all
166 files of `packages/security/fixtures/benchmark`. No result changed at any
of the 24 sites.

**Wider corpus:** We also ran them over 22,741 real paths: this repository,
40,000 files sampled from the installed npm packages, and the Python standard
library. Every difference makes a scanner leave out more files. None makes a
scanner read a path it used to skip. By kind:

- **`generated` now applies everywhere a scanner skipped some vendored code.**
  This covers suppressions, commented-out code, deprecated APIs, code shape,
  test integrity, library reimplementation, the first look, and the opengrep
  exclude globs for logging, perf and anti-slop. These scanners now also skip
  `dist/`, `build/`, `out/`, `target/`, `coverage/`, `.venv/`, `__pycache__/`,
  `generated/`, `.d.ts`, `.min.js` and lockfiles. These are build output or
  installed code, and code health and the judge already skipped them.
  - *Side effect:* suppressions now leaves a hand-written `.d.ts` out entirely.
    Before, it read the file and counted zero hits.
  - *Shared list grew:* `third-party/`, `_vendor/`, `vendored/`,
    `site-packages/`, `.venv/`, `venv/`, `__pycache__/`, `coverage/`, `.next/`
    and `generated/` were added. Some scanners already had these, and the
    shared list did not.
- **`test` replaces the narrower JS-only and Python-only test rules.** This
  covers exception flow, repository CRUD, Python source, repo context, phantom
  refs, the Python graph and the PR planner in `packages/analysis`. They now
  also treat `spec/`, `specs/`, `mocks/`, `testing/`, `testutils/`, fixtures
  and the Go, Rust, Java, Kotlin, Swift and C# test file names as tests.
  - *One false exclusion seen:* a production folder named `spec/`, for example
    `lib/spec/openapi/utils.js` in an npm package. The shared rule has treated
    `spec/` as tests since W25-16. That is the cost of one rule, and it now
    applies the same way in every scanner.
- **Case:** Five rules used to ignore case: duplicate-deps, commented-out
  code, deprecated APIs, the third-party rule filter and the PR planner. The
  shared kinds are case-sensitive, as they have been since W25-16, so
  `latest.go` and `Testimonial.tsx` are not tests. A folder named `Examples/`
  or `Tests/` with a capital letter is now read by those five.
- **`fixture` gained `test_data/`, `test-fixtures/` and `tests/data/`** in the
  Go, Rust, JS graph and slopsquat rules. On this repository's own tree, one
  path was affected (`test/samples/10k` in an npm package).
