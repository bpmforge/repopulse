# Fixer benchmark (W30-26)

How often the fixer reaches each level of proof on code with a known weakness,
per drafting model. Each case is a true positive a shipped rule finds on the
corpus; the fixer drafts, the patch goes through the same shape gate, guards,
re-scan and second check a scan uses. Shares are of all cases.

- **Drafted**: a diff that applied to the file and went to the re-scan.
- **Rule no longer matches**: kept, at `rule_cleared` or better.
- **Second check agrees**: other rules of the same weakness class and a model that
  did not draft both find it gone (`second_check`).
- **Test shipped**: a kept fix came with a test for your CI. `ci_tests` is not
  measured here: Repo Pulse runs no tests; your CI reports that level.

## haiku (Claude Code CLI)

Second check: sonnet (Claude Code CLI). Engine: opengrep 1.25.0. Prompt verified_patch.v3. Measured 2026-12-04 at 1f90af05.

| | Cases | Drafted | Rule no longer matches | Second check agrees | Test shipped |
|---|---:|---:|---:|---:|---:|
| **All** | 73 | 93.2% | 63.0% | 50.7% | 39.7% |
| java | 50 | 96.0% | 60.0% | 50.0% | 26.0% |
| javascript | 15 | 100.0% | 80.0% | 66.7% | 80.0% |
| python | 7 | 57.1% | 42.9% | 28.6% | 42.9% |
| typescript | 1 | 100.0% | 100.0% | 0.0% | 100.0% |

| Suite | Cases | Drafted | Rule no longer matches | Second check agrees | Test shipped |
|---|---:|---:|---:|---:|---:|
| changes | 15 | 100.0% | 80.0% | 66.7% | 80.0% |
| fix-pairs | 8 | 62.5% | 50.0% | 25.0% | 50.0% |
| juliet-java | 25 | 92.0% | 56.0% | 40.0% | 24.0% |
| owasp-benchmark | 25 | 100.0% | 64.0% | 60.0% | 28.0% |

Where the rest ended: no_draft 0, no_safe_fix 5, diff_rejected 0, rejected 22, failed 0.
