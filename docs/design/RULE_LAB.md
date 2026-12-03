# Rule Lab

The Rule Lab is how Repo Pulse grows and checks its rules on real code, not only on the
labelled benchmark corpus. It runs on a bpmforge install of the product, over public
projects, and publishes rule-level numbers only. Tickets: W30-27 (the runner), W30-28
(drafting rules from fix commits), W30-29 (measuring rules wide), W30-30 (disclosure).

## The loop

1. **Find.** Public advisories that link to a fix commit name a real weakness, the code
   before it was fixed and the code after.
2. **Draft.** A candidate rule is written for the weakness (W30-28): a model may draft it,
   a person reads it.
3. **Test on pairs.** The rule is kept only if it fires on the vulnerable side and is
   silent on the fixed side, and it enters as a **shadow** rule with its source advisory
   recorded. Nothing in the Lab promotes a rule or changes an existing one.
4. **Measure wide.** The Lab scans its list of public repositories (this runner) and every
   shadow rule's hits are judged; its precision is recorded with the hit count (W30-29).
5. **Publish.** Each rulepack release lists every rule with its measured precision. A Lab
   figure sets a rule's starting state on a new install only; each install's own promotion
   rule (20 findings, 30 days, under 20% false) can still demote it (Brad, 2026-12-01).

## The runner (W30-27)

`tools/rule-lab/rule-lab.mjs` is one file with no dependencies, like the CI script. It
drives an install over the install's own API, as an admin would from the screens:

- signs in with a local admin account (`RULE_LAB_EMAIL`, `RULE_LAB_PASSWORD`);
- adds each listed repository by owner/name to a connection
  (`POST /connections/{id}/repos` with `repo_full_names`), when it is not tracked yet;
- presses Run scans (`POST /repos/{id}/scan`), and waits on `GET /repos/{id}/scan-runs`
  until every scanner it started has finished, pressing again while the first backfill
  is not ready (409) until its deadline;
- reads the findings rolled up by rule (`GET /findings/groups?by=rule`), once for the
  rules that are on and once for the shadow rules;
- writes `results.json` (default `~/.repopulse-rule-lab/`): per repository the licence,
  the pinned commit, the commit each scanner read, whether they differ, and the count per
  rule; then the totals per rule across repositories.

**The runner makes no forge call (C1, Law 7).** Every request to GitHub is made by the
install: the repository lookup, the backfill, and the API tarball each scan reads into an
ephemeral sandbox and deletes (C1a). All of it goes through the install's budgeted client
and its rate budget, which pauses work on a spent budget. The runner adds its own pacing:
one repository at a time, and `--max-repos` to cap a run. A test fails if the runner ever
calls a path that is not the install's own.

**Commits.** A scan reads the repository's head; the product has no "scan this old commit"
button. So the list's commit is the one the published figures were measured at, and every
result records the commit each scanner actually read. A result whose commit differs from
the pinned one is marked `drift`. `--pin` writes the scanned commit back into the list after
a run, so the list and the figures move together, in a diff.

**The list** (`tools/rule-lab/repos.json`) holds public projects only, each with its
licence (read from its LICENSE file) and its commit. It is seeded with the three public
projects whose licence and commit the benchmark corpus already records (OWASP Juice Shop,
OWASP Benchmark Java, our slop-scorecard). Real-world projects are added the same way:
owner/name and licence checked on the project's page, commit written by `--pin`, never
typed from memory.

## Drafting from fix commits (W30-28)

1. `pnpm --filter @repopulse/security rule-lab:pairs-from-osv <osv json or dir>` reads OSV
   advisories (GitHub Advisory Database format). It keeps those with exactly one CWE and one
   GitHub fix commit, asks GitHub's public API for the commit's parent, changed files and
   the repository's licence, and adds one pair per changed source file (never tests,
   fixtures or generated code) to `fixtures/benchmark/fix-pairs/pairs.json`, unpinned.
2. `bench:prepare-fix-pairs --pin` fetches both sides and records their hashes.
3. `rule-lab:draft --cli <model>` shows a model each pair and asks for one Opengrep rule.
   The draft is checked for shape (a `bpm-lab-` id no pack ships, allowed keys only, no
   `fix:`) and run by the engine on both sides. It is **kept** only if it fires on the
   vulnerable file and is silent on the fixed one; every other draft is thrown out with
   the reason. `--write` appends kept rules to `rulepacks/semgrep/bpm-lab.v1.yaml` with
   `metadata.lifecycle: candidate` (forced, whatever the model wrote) and the advisory,
   repository and fix commit recorded. The batch report (pairs tried, kept, thrown out)
   goes to `docs/benchmarks/rule-lab-draft.md`.

Nothing in this path promotes a rule or changes an existing one: the writer refuses any id
already shipped in any pack, including the Lab pack, and refuses anything that is not a Lab
candidate (tested). A person reads the kept rules in the pull request that adds them.

`rule-lab:draft --changes` runs the same machinery on our own change suite as a dry run
(it never writes: those weaknesses already have rules). First dry run, 2026-12-02, Haiku:
7 pairs tried, 7 rules kept, 0 thrown out
([`docs/benchmarks/rule-lab-draft-changes.md`](../benchmarks/rule-lab-draft-changes.md)).
Seven hand-written pairs whose weakness is plain are an easy test; the real first batch
is on public CVE pairs, picked and fetched on the Mac.

First real batch, 2026-12-03, Haiku on the Mac: 15 GitHub advisories with a fix commit gave
19 pairs (3 commits touched no source file). 19 tried, 11 kept, 8 thrown out (7 times the
model wrote no rule, saying the change did not show a matchable shape; once the rule was
silent on the vulnerable file). Hand review then took 4 of the 11 out before commit, as
overfit to one project's own names or too broad; 7 shipped as candidates
([`docs/benchmarks/rule-lab-draft.md`](../benchmarks/rule-lab-draft.md)). The GitHub
Advisory export types fix commits as `WEB` links, never `FIX`, so `pairs-from-osv` reads a
single `WEB` commit link when no `FIX` one exists.

## Measuring wide (W30-29)

`rule-lab:measure --server <lab install> --results <runner results.json> --cli <model>`
reads every shadow hit the Lab install holds for the repositories a runner pass scanned
(`GET /findings?experimental=only`, per rule and repository) and puts each to the
product's AI judge, one hit per call, up to `--max-per-rule` (default 30, an even spread).
The hit's code is the context the install stored at scan time; nothing is fetched from a
forge. Real, false and unsure are counted per rule, with the judge's calls and tokens.

It writes three files:

- `packages/security/src/rules/lab-measured.data.ts`: the judged counts. A rule with at
  least 20 hits judged real or false, under 20% false (the install's own promotion bar),
  **starts live on a new install** (shadow.ts, as the starter set does); every other rule
  starts in shadow.
- `docs/benchmarks/rule-lab.md`: the table, with calls and tokens.
- `docs/benchmarks/rule-precision.md`: every rule the packs ship with its benchmark
  precision and its Lab precision side by side, never blended, or "not measured".
  Published with each rulepack release (`rule-lab:measure --render-only` regenerates it
  from the committed data after `bench`).

**A Lab result decides the starting state only** (Brad, 2026-12-01). After that the install
decides: an admin's registry row wins, and a rule live by Lab evidence is flagged for
demotion on that install once it has 20 findings there with 20% or more marked false, the
same gate it was let in by (a tighter line than the 50% for any other live rule).

## The install

A bpmforge install that holds no customer data: its own workspace, its own read-only
forge token, and no repository but the Lab's. Nothing the Lab does writes to a scanned
repository (D9a): the product holds no write scope. Model calls made while judging (W30-29)
go through the analysis gateway like any other, with the egress audit.

## What is published, and what is not

Only rule-level numbers leave the Lab: hits and measured precision per rule, and which
projects (by name and commit) they were measured on. A finding in a third-party project,
with its file and line, is never published: a real weakness found there is reported to
its maintainers privately and is never made public by us before they act. The runner's
output carries counts only for that reason. The full policy is `docs/DISCLOSURE.md`
(W30-30).

## Running it

```sh
node tools/rule-lab/rule-lab.mjs check                  # validate the list
RULE_LAB_EMAIL=... RULE_LAB_PASSWORD=... \
  node tools/rule-lab/rule-lab.mjs scan --server https://<lab install> --connection <id> \
  [--only owner/name] [--max-repos N] [--timeout-minutes 90] [--out DIR] [--pin]
```

Exit 0 when every repository was scanned, 1 when any was not (the reason is in its
result), 2 for a bad list or missing flags, 3 for anything else.
