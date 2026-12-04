# CI integration: your pipeline pulls, RepoPulse never writes

Traces to: FOUNDING_BRIEF D16 ("Verified + CI pull"), D9a, N-3, N-9 · W18-18 ·
API_DESIGN.md "CI pull" · SECURITY_CONTROLS.md SC-31.

RepoPulse scans every pull request it ingests (section 2 lists exactly what runs on
each push). To get those results in front of
the developer at PR time, **your CI asks RepoPulse what is new on the PR**, and then
your pipeline decides what to do with the answer: fail the build, upload SARIF to
code scanning, or post a comment. Anything posted is posted by your pipeline, with
your forge token.

RepoPulse itself never writes to your repository. It posts no status check and no
comment, opens no branch, has no gate bot, and asks your forge for no write scope
(D9a, N-3). It produces no grades or scores (N-9). The only credential this adds is
a **read-only RepoPulse token**: it can read PR findings for the repositories it
names, and nothing else.

```
 your CI ──GET /api/v1/repos/{id}/pulls/{n}/findings (RepoPulse CI token)──▶ RepoPulse
    │                                                                        (read-only)
    ├─ repopulse check → exit code (your thresholds)
    ├─ SARIF  ──▶ your code-scanning upload (your forge token)
    └─ markdown ──▶ your PR comment (your forge token)
```

## 1. Mint a CI token (admin)

Tokens are minted by a workspace admin. Each one names the RepoPulse repository ids
it may read (the ids in RepoPulse URLs, `/repos/<id>`), lasts at most 365 days, and
is shown **once**:

```bash
# Signed in to RepoPulse as an admin, with your session cookie in $SID:
curl -sS -X POST "$REPOPULSE_SERVER/api/v1/admin/ci-tokens" \
  -H 'Content-Type: application/json' -H 'X-Requested-With: repopulse' \
  -b "repopulse_sid=$SID" \
  -d '{"name":"payments-api CI","repo_ids":[7],"expires_in_days":180}'
# → {"id":3,"token":"rpci_…","prefix":"rpci_AbCd1234","scope":"pr_findings:read",…}
```

Store `token` as a CI secret named `REPOPULSE_TOKEN`. RepoPulse keeps only a hash, so
a lost token cannot be shown again: revoke it and mint a new one.

```bash
curl -sS "$REPOPULSE_SERVER/api/v1/admin/ci-tokens" -b "repopulse_sid=$SID"   # list (prefix only)
curl -sS -X DELETE "$REPOPULSE_SERVER/api/v1/admin/ci-tokens/3" \
  -H 'X-Requested-With: repopulse' -b "repopulse_sid=$SID"                     # revoke
```

Minting and revoking are written to the audit log (`ci_token.created`,
`ci_token.revoked`). `last_used_at` shows whether a pipeline still uses a token.

What the token can do: `GET /api/v1/repos/{id}/pulls/{n}/findings` for its
repositories, and `GET /api/v1/cli/repopulse.mjs`. Any other endpoint answers 403,
any write answers 403, and another repository answers 404.

Your runner must be able to reach your RepoPulse server. For a server on a private
network, use a self-hosted runner on that network.

## 2. The `repopulse check` CLI

One JavaScript file with no dependencies, served by your RepoPulse server to the
token, so the CLI always matches the server version:

```bash
curl -fsS -H "Authorization: Bearer $REPOPULSE_TOKEN" \
  "$REPOPULSE_SERVER/api/v1/cli/repopulse.mjs" -o repopulse.mjs
node repopulse.mjs check --repo 7 --pr 42 --sha "$HEAD_SHA" --wait 600 \
  --fail-on high --sarif repopulse.sarif --markdown repopulse.md
```

It needs Node 20 or later. The source is `tools/repopulse-cli/repopulse.mjs` in the
RepoPulse distribution.

| Option | Meaning |
|---|---|
| `--server URL` | RepoPulse base URL (or `REPOPULSE_SERVER`) |
| `--repo ID` / `--pr N` | RepoPulse repository id; PR number (GitLab: the MR **iid**) |
| `--fail-on LEVEL` | fail when a new finding is at or above `critical`, `high` (default), `medium`, `low`, `info`; `none` disables |
| `--max-new N` | fail when more than N new findings remain |
| `--include-experimental` | also count findings from rules still in shadow mode (excluded by default; when some are left out, the summary says how many and the worst, and the exit code is unchanged) |
| `--include-unconfirmed-ai` | also count findings an AI review raised that no second model has confirmed (excluded by default; the pull request page lists them, labelled) |
| `--sha SHA` | the PR head commit this pipeline tests; RepoPulse must have scanned exactly this commit. A unique prefix of 7 or more hex characters (`git rev-parse --short`) is enough; a mismatch prints both full ids |
| `--wait SECONDS` | poll (every 15 s at most) until every PR scanner has finished on that commit — and, on a PR's first pipeline, until RepoPulse has ingested the PR at all |
| `--allow-unscanned` | do not fail when the head has not been scanned yet |
| `--sarif PATH` / `--markdown PATH` / `--json PATH` | write SARIF 2.1.0, a markdown summary, the raw findings |

The token is read only from `REPOPULSE_TOKEN`. It is never accepted on the command
line, because arguments end up in process lists and CI logs.

| Exit code | Meaning |
|---|---|
| 0 | passed |
| 1 | a threshold was breached (`--fail-on` / `--max-new`) |
| 2 | usage error |
| 3 | RepoPulse refused or could not be reached (bad token, a token that does not name the repository) |
| 4 | not ready: RepoPulse has not ingested the PR yet, has not finished scanning its head, or holds a different head than `--sha` |

### What runs on each PR push (W21-02)

When the forge's webhook tells RepoPulse a PR was opened or pushed, these run on the
new head, each one only if it is switched on for the repository (Repository →
Security → Scanners; the defaults are in the table):

| Scanner | Runs on a PR push | Reads | Default |
|---|---|---|---|
| `secrets` | always | the PR's patches | on |
| `sensitive_change` | always (rides the secrets scan) | the PR's patches | on |
| `semgrep` | always | the files the PR changed (Opengrep, the shipped packs) | on |
| `anti_slop` | always | the head's tree; reports only on files the PR changed. Rule layer only: no model is called on a push | on |
| `logging_hygiene` | always | the files the PR changed (the logging pack) | on |
| `performance` | always | the files the PR changed (the performance pack) | on |
| `dependency_cve` | only when the PR changes a manifest or lockfile | the whole head (syft + grype), because a lockfile is read whole | on |
| `container_image` | only when switched on, and the PR changes a Dockerfile, compose file or manifest that names an image | the images those changed files name | **off** |

Not on a PR push: code health (complexity, duplication), the registers, the attack
chainer, the OWASP checklists and every model-backed (AI) pass. Those are weekly,
nightly or started by hand. A PR run never closes a finding: only a scan of the
default branch can say a finding is gone.

**Forge cost per push.** For each new head: the PR's file list (one call per 100
changed files) and **one** source archive, shared by every scanner above; the
secrets scan reads the file list once more for the patches. A head that has
already been scanned is not fetched again, so a replayed webhook, a label or a
review on the same head costs nothing. At most three PR heads are queued per
webhook delivery (newest first); the rest are picked up by the next one. All of it
goes through the budgeted forge client on the scan lane. If that budget is spent,
the head's scanners finish as `budget_exceeded` (listed in `head.failed`) and are
retried on the next PR event. An operator can switch the pattern scanners off for
PR pushes with `PR_SCANS=off` on both the worker and the API; PR pushes then run the
secrets scan and the radar only.

The head counts as scanned only once **every** scanner that runs on a PR push for
that repository has finished a run on it, succeeded or failed (W20-15). For
`dependency_cve` and `container_image` that means: when the change gave them
something to read. A PR that changes no manifest does not wait for a dependency
scan that will not run. The answer
names the ones still running (`head.pending`) and the ones that failed there
(`head.failed`), and the markdown summary repeats both. A PR the forge's webhook
has not reached RepoPulse with yet answers 404 with the problem type
`urn:repopulse:problem:pr-not-synced`; `--wait` keeps polling through it.

The reports are written for codes 0, 1 and 4, so a comment step can run after a
failed check.

**What "new" means.** A finding counts as new when RepoPulse first saw it on this PR
and it is still on the PR head. Findings on the base branch are excluded, and so are
findings fixed by a later push and findings someone dismissed or resolved. "New" is
relative to what RepoPulse has scanned. If a scanner has never scanned your base
branch, a pre-existing problem in a file the PR touches can look new. The response's
`head.scanners` lists which scanners actually ran on the head commit. For the full
rule, see API_DESIGN.md "CI pull".

## 3. GitHub Actions

Repository variables: `REPOPULSE_SERVER`, `REPOPULSE_REPO_ID`. Secret:
`REPOPULSE_TOKEN`. The comment and the SARIF upload use the workflow's own
`GITHUB_TOKEN`. On pull requests from forks, that token is read-only and the comment
step is skipped.

```yaml
# .github/workflows/repopulse.yml
name: RepoPulse
on:
  pull_request:

permissions:
  contents: read
  pull-requests: write # only for the comment step: posted by THIS workflow, not RepoPulse
  security-events: write # only for the SARIF upload

jobs:
  repopulse:
    runs-on: ubuntu-latest # or a self-hosted runner that can reach RepoPulse
    env:
      REPOPULSE_SERVER: ${{ vars.REPOPULSE_SERVER }}
      REPOPULSE_TOKEN: ${{ secrets.REPOPULSE_TOKEN }}
    steps:
      - name: Fetch the RepoPulse CLI
        run: |
          curl -fsS -H "Authorization: Bearer $REPOPULSE_TOKEN" \
            "$REPOPULSE_SERVER/api/v1/cli/repopulse.mjs" -o repopulse.mjs

      - name: RepoPulse check
        run: |
          node repopulse.mjs check \
            --repo "${{ vars.REPOPULSE_REPO_ID }}" \
            --pr "${{ github.event.pull_request.number }}" \
            --sha "${{ github.event.pull_request.head.sha }}" \
            --wait 600 --fail-on high \
            --sarif repopulse.sarif --markdown repopulse.md

      - name: Upload SARIF to code scanning
        if: ${{ !cancelled() && hashFiles('repopulse.sarif') != '' }}
        uses: github/codeql-action/upload-sarif@v3
        with:
          sarif_file: repopulse.sarif
          category: repopulse

      - name: Comment on the PR (with this workflow's token)
        if: ${{ !cancelled() && hashFiles('repopulse.md') != '' && github.event.pull_request.head.repo.full_name == github.repository }}
        env:
          GH_TOKEN: ${{ github.token }}
        run: |
          gh pr comment "${{ github.event.pull_request.number }}" --repo "${{ github.repository }}" \
            --body-file repopulse.md --edit-last \
          || gh pr comment "${{ github.event.pull_request.number }}" --repo "${{ github.repository }}" \
            --body-file repopulse.md
```

## 4. GitLab CI

CI/CD variables: `REPOPULSE_SERVER`, `REPOPULSE_REPO_ID`, `REPOPULSE_TOKEN` (masked).
To post a note, add `GITLAB_NOTE_TOKEN`: a project access token with the `api` scope,
masked. It belongs to your project, not to RepoPulse. GitLab does not ingest SARIF
into its security dashboard, so the SARIF file is kept as a job artifact.

```yaml
# .gitlab-ci.yml
repopulse:
  stage: test
  image: node:22-alpine
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
  script:
    - wget -q --header "Authorization: Bearer $REPOPULSE_TOKEN"
      -O repopulse.mjs "$REPOPULSE_SERVER/api/v1/cli/repopulse.mjs"
    - node repopulse.mjs check
      --repo "$REPOPULSE_REPO_ID"
      --pr "$CI_MERGE_REQUEST_IID"
      --sha "${CI_MERGE_REQUEST_SOURCE_BRANCH_SHA:-$CI_COMMIT_SHA}"
      --wait 600 --fail-on high
      --sarif repopulse.sarif --markdown repopulse.md
  after_script:
    # Posted by YOUR pipeline with YOUR token. Skipped when no token is configured.
    - |
      if [ -n "$GITLAB_NOTE_TOKEN" ] && [ -f repopulse.md ]; then
        node -e 'process.stdout.write(JSON.stringify({body: require("fs").readFileSync("repopulse.md","utf8")}))' > note.json
        wget -q -O /dev/null --header "PRIVATE-TOKEN: $GITLAB_NOTE_TOKEN" \
          --header "Content-Type: application/json" --post-file note.json \
          "$CI_API_V4_URL/projects/$CI_PROJECT_ID/merge_requests/$CI_MERGE_REQUEST_IID/notes"
      fi
  artifacts:
    when: always
    paths: [repopulse.sarif, repopulse.md]
```

## 5. Gitea Actions

Gitea Actions uses GitHub-compatible workflow syntax. Repository variables:
`REPOPULSE_SERVER`, `REPOPULSE_REPO_ID`. Secrets: `REPOPULSE_TOKEN`, and
`GITEA_COMMENT_TOKEN`, a Gitea access token with `write:issue` that belongs to your
bot account, not to RepoPulse. Gitea has no SARIF ingestion, so upload the file as an
artifact if you want to keep it.

```yaml
# .gitea/workflows/repopulse.yml
name: RepoPulse
on:
  pull_request:

jobs:
  repopulse:
    runs-on: ubuntu-latest
    env:
      REPOPULSE_SERVER: ${{ vars.REPOPULSE_SERVER }}
      REPOPULSE_TOKEN: ${{ secrets.REPOPULSE_TOKEN }}
    steps:
      - name: RepoPulse check
        run: |
          curl -fsS -H "Authorization: Bearer $REPOPULSE_TOKEN" \
            "$REPOPULSE_SERVER/api/v1/cli/repopulse.mjs" -o repopulse.mjs
          node repopulse.mjs check \
            --repo "${{ vars.REPOPULSE_REPO_ID }}" \
            --pr "${{ github.event.pull_request.number }}" \
            --sha "${{ github.event.pull_request.head.sha }}" \
            --wait 600 --fail-on high \
            --sarif repopulse.sarif --markdown repopulse.md

      - name: Comment on the PR (with your token)
        if: ${{ !cancelled() }}
        env:
          GITEA_TOKEN: ${{ secrets.GITEA_COMMENT_TOKEN }}
        run: |
          [ -f repopulse.md ] || exit 0
          node -e 'process.stdout.write(JSON.stringify({body: require("fs").readFileSync("repopulse.md","utf8")}))' > comment.json
          curl -fsS -X POST \
            -H "Authorization: token $GITEA_TOKEN" -H "Content-Type: application/json" \
            --data @comment.json \
            "${{ github.server_url }}/api/v1/repos/${{ github.repository }}/issues/${{ github.event.pull_request.number }}/comments"
```

## 6. Calling the API directly

```bash
curl -fsS -H "Authorization: Bearer $REPOPULSE_TOKEN" \
  "$REPOPULSE_SERVER/api/v1/repos/7/pulls/42/findings?new=true&limit=100"
```

The response is `{pull, head, items, next_cursor, shadow_uncounted}`. Each item carries `severity`
(1–5) and `severity_label`, `confidence`, `dimension`, `rule_id`, `file`,
`line_start`/`line_end`, `title`, `evidence`, `suggested_fix`, `experimental`,
`introduced_by_pr` and `seen_at_head`. Follow `next_cursor` until it is `null`. Add
`include_experimental=true` to include shadow-mode rules. Without it,
`shadow_uncounted` is `{count, highest_severity, highest_severity_label}` for the
shadow-rule findings left out (across every page); with it, `null`. With `new=false`, the
response also includes pre-existing findings in files the PR touches. The full
contract is in API_DESIGN.md "CI pull", and the live schema is served at
`/api/v1/openapi.json`.

## 7. Coding agents over MCP (W30-01)

A coding agent can ask Repo Pulse the same questions a person asks the app: what
is open in this file, pull request or commit; is there a proven fix for this
finding; what does this repository enforce; how risky is this file to change.
It is a pull API, like `repopulse check`: Repo Pulse reads its own database and
answers. Nothing here writes to a repository, posts a comment or sets a status.

1. In **Settings → CI tokens**, create a token, choose **A coding agent**, and
   tick the repositories it may read. An `mcp:read` token can call the MCP
   endpoint and nothing else; it cannot read the CI pull route either.
2. Point the agent at `https://<your Repo Pulse>/api/v1/mcp` with the token as a
   bearer header. For Claude Code:

   ```bash
   claude mcp add --transport http repopulse https://repopulse.example.com/api/v1/mcp \
     --header "Authorization: Bearer $REPOPULSE_MCP_TOKEN"
   ```

   Any MCP client that speaks Streamable HTTP works the same way.

The tools:

| Tool | Arguments | Answers |
|---|---|---|
| `findings` | `repo` ("org/name"), and one of `file`, `pull_request`, `commit` (or none for the riskiest open findings) | Open findings with evidence, how to fix, and a ready fix named by its level of proof |
| `verified_patch` | `finding_id` | The proven fix as a diff, its level of proof in words, and the commit it was made against. You apply it with `git apply`; Repo Pulse never does |
| `repo_rules` | `repo` | The scanners that run, and the rules holding findings open, each with an example and how to fix it |
| `risk_context` | `repo`, `file` | Churn over 90 days, owners, open findings by severity, and findings fixed or dismissed there before |
| `check_diff` (W30-02) | `repo`, `diff` (unified, up to 256 KB), `base_commit` (optional) | The findings the change would **add**, from the mechanical rules only (no model), with the matched line. The change is applied to the last commit Repo Pulse scanned on the default branch unless `base_commit` is given. A file it cannot apply to is listed with the reason, never called clean. The worker reads the touched files at that commit, scans before and after in its sandbox, and deletes the submitted code when the check ends |
| `verify_fix` (W30-03) | `finding_id`, `diff` (unified, up to 256 KB) | Re-scans a fix the agent wrote, the same way Repo Pulse proves its own: the patch is applied to the file at the commit the finding was seen at, and the rules are re-run before and after. Answers `proven` (the finding clears and nothing new fires, with the level of proof and the diff as applied), `not_proven` or `new_findings_introduced`, with the reason. The attempt is recorded on the finding as **submitted by a coding agent**, beside (never over) Repo Pulse's own; the finding's drawer and the ready-fixes list say so. Nothing is applied to any repository |
| `package_check` (W30-04) | `ecosystem` (npm, pypi, go, cargo, rubygems, maven), `name` (Maven as `group:artifact`), `version` (optional) | Before adding a dependency: whether the registry lists the name and whether it looks like a popular package's typo; whether OpenSSF lists it as malware; and its known vulnerabilities at that version with CISA KEV and EPSS, worst first, plus plain-sentence `concerns`. Answered on the worker from the databases `deploy/scan-db-sync.sh` synced (package-name index, malicious-package index, grype database in the `--network=none` sandbox); nothing is fetched at request time. `status: incomplete` lists each check that could not run in `not_checked`; `unsupported` means the ecosystem cannot be read. Neither is a clean answer |

Run end to end on 2026-12-02 with Claude Code 2.1.334 against the demo stack:
the agent listed the three open findings in `acme/payments`, then called
`risk_context`, `repo_rules` and `verified_patch` and summarised each answer.

**How long `check_diff` takes (W30-02).** Measured on 2026-12-04 on an M5 Max
install from main 7630a0b with the real scan image, against SampleCo on a local
Gitea: 10 calls in a row, each adding a 5-line route that builds SQL by
concatenation. Every answer was `complete` with that one new finding
(`bpm-js-sql-string-concat`). **Median 20.7 s** (`duration_ms` 20,590 to 20,736;
the client saw about 55 ms more). Nearly all of it is sandbox start-up: each
check ran about 8 sandboxed Opengrep runs one after another (five rule sets,
before and after), 2.6 s each on average. Fewer, larger sandbox runs would cut
this; that is W30-35. The same run found a fault, fixed with this measurement:
with no `base_commit`, a freshly scanned repository answered "not scanned yet",
because the scan's last rows (the registers) record no commit.

## 8. Applying a proven fix: `repopulse fix apply` (W30-31)

Repo Pulse proves fixes but never applies them, commits them or opens a pull
request (D9a). `repopulse fix apply` closes that gap with **your** hands and
**your** credentials: it reads the proven fix with the same read-only
`pr_findings:read` token as `repopulse check` (`GET /api/v1/findings/:id/fix`),
prints its level of proof and the diff, and applies it to the git checkout you
run it in. It refuses (exit 5) when:

- the commit the fix was proven at is not in your checkout (`git fetch` it);
- the file differs from that commit in any way, committed or not;
- the patch would write any file but the finding's; or
- `git apply --check` fails.

It never runs `git commit` or `git push` and opens no pull request. `--dry-run`
prints and checks without changing anything.

### Developer flow

```sh
export REPOPULSE_SERVER=https://repopulse.internal
export REPOPULSE_TOKEN=rpci_…            # read-only CI token for this repository
curl -fsS -H "Authorization: Bearer $REPOPULSE_TOKEN" \
  "$REPOPULSE_SERVER/api/v1/cli/repopulse.mjs" -o repopulse.mjs

git switch -c fix/finding-42 <the commit Repo Pulse scanned>   # or your up-to-date main
node repopulse.mjs fix apply 42          # prints the proof and the diff, then applies
npm test                                 # the proof is "rule no longer matches": run your tests
git commit -am "Fix finding 42 (proven by Repo Pulse)"
git push -u origin fix/finding-42        # your credentials
gh pr create --fill                      # your credentials
```

### CI flow (GitHub Actions, your workflow's own token opens the pull request)

```yaml
# .github/workflows/repopulse-fix.yml: run by hand with a finding id
name: Apply a Repo Pulse fix
on:
  workflow_dispatch:
    inputs:
      finding:
        description: Repo Pulse finding id
        required: true

permissions:
  contents: write        # THIS workflow pushes the branch, not Repo Pulse
  pull-requests: write   # THIS workflow opens the pull request

jobs:
  fix:
    runs-on: ubuntu-latest
    env:
      REPOPULSE_SERVER: ${{ vars.REPOPULSE_SERVER }}
      REPOPULSE_TOKEN: ${{ secrets.REPOPULSE_TOKEN }}
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0   # so the commit the fix was proven at is present
      - name: Apply the proven fix
        run: |
          curl -fsS -H "Authorization: Bearer $REPOPULSE_TOKEN" \
            "$REPOPULSE_SERVER/api/v1/cli/repopulse.mjs" -o repopulse.mjs
          git switch -c "repopulse/fix-${{ inputs.finding }}"
          node repopulse.mjs fix apply "${{ inputs.finding }}"
      - name: Test
        run: npm ci && npm test
      - name: Open the pull request with this workflow's token
        env:
          GH_TOKEN: ${{ github.token }}
        run: |
          git config user.name "github-actions[bot]"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
          git commit -am "Fix Repo Pulse finding ${{ inputs.finding }}"
          git push -u origin HEAD
          gh pr create --fill --body "Proven by Repo Pulse's re-scan (rule no longer matches); tests ran in this workflow."
```

Repo Pulse's server still holds no write scope: the token it hands out is
read-only, the route is a GET, and the forge is never called
(`apps/api/test/security/no-forge-write-scope.test.ts`).

## 9. The test that ships with a fix: `repopulse fix report` (W30-25)

For JavaScript, TypeScript, Python, Go, Java and Kotlin files, Repo Pulse asks
the model that drafts a fix for one small test, at a fixed new path
(`src/db.repopulse-fix.test.ts`, `app/test_views_repopulse_fix.py`,
`cmd/main_repopulse_fix_test.go`). A Java or Kotlin file under
`src/main/java/` or `src/main/kotlin/` gets a JUnit 5 test at the mirrored
`src/test/...` path, in the same package, so Maven and Gradle compile it
(`src/test/java/com/acme/LoginRepopulseFixTest.java`); anywhere else the test
sits beside the file. A JUnit test is kept only if it declares that class and
at least one `@Test`. The test should fail on the original code
and pass with the fix. **Repo Pulse never runs it** (N-2: it runs no customer
code), and writes nothing to your repository (D9a).

`repopulse fix apply` adds the test as a new file beside the fix (never over
an existing file). Run it in your own CI twice, without the fix and with it,
then report the two results:

```bash
node repopulse.mjs fix report 1234 --before fail --after pass --sha "$(git rev-parse HEAD)"
```

`--before` and `--after` take `pass` or `fail`; `--sha` is the commit you ran
it on. Fails before and passes after raises the fix to the top level of proof,
**Tests pass in your CI**, recorded with the token that reported it and the
commit. Any other pair is recorded with why it does not count (a test that
passes without the fix does not show the problem), and a later report that does
not count takes the level back down. This is the one request the CLI makes that
records anything, and it records only in Repo Pulse: `POST
/api/v1/findings/:id/fix/test-result` with `{before, after, commit_sha}`,
callable with the same `pr_findings:read` token.

A coding agent reports the same through MCP: `verify_fix` with
`test_result: {before, after, commit_sha}` instead of a diff.
