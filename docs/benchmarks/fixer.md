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

Second check: sonnet (Claude Code CLI). Engine: opengrep 1.25.0. Prompt verified_patch.v3. Measured 2026-12-04 at 698d2bc6.

| | Cases | Drafted | Rule no longer matches | Second check agrees | Test shipped |
|---|---:|---:|---:|---:|---:|
| **All** | 73 | 83.6% | 58.9% | 50.7% | 26.0% |
| java | 50 | 78.0% | 48.0% | 46.0% | 0.0% |
| javascript | 15 | 100.0% | 93.3% | 80.0% | 93.3% |
| python | 7 | 85.7% | 57.1% | 28.6% | 57.1% |
| typescript | 1 | 100.0% | 100.0% | 0.0% | 100.0% |

| Suite | Cases | Drafted | Rule no longer matches | Second check agrees | Test shipped |
|---|---:|---:|---:|---:|---:|
| changes | 15 | 100.0% | 93.3% | 80.0% | 93.3% |
| fix-pairs | 8 | 87.5% | 62.5% | 25.0% | 62.5% |
| juliet-java | 25 | 60.0% | 44.0% | 40.0% | 0.0% |
| owasp-benchmark | 25 | 96.0% | 52.0% | 52.0% | 0.0% |

Where the rest ended: no_draft 0, no_safe_fix 11, diff_rejected 1, rejected 18, failed 0.
