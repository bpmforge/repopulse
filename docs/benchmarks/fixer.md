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

Second check: sonnet (Claude Code CLI). Engine: semgrep 1.187.0. Prompt verified_patch.v3. Measured 2026-12-02 at d7e70051.

| | Cases | Drafted | Rule no longer matches | Second check agrees | Test shipped |
|---|---:|---:|---:|---:|---:|
| **All** | 15 | 100.0% | 73.3% | 60.0% | 73.3% |
| javascript | 15 | 100.0% | 73.3% | 60.0% | 73.3% |

| Suite | Cases | Drafted | Rule no longer matches | Second check agrees | Test shipped |
|---|---:|---:|---:|---:|---:|
| changes | 15 | 100.0% | 73.3% | 60.0% | 73.3% |

Where the rest ended: no_draft 0, no_safe_fix 0, diff_rejected 0, rejected 4, failed 0.
