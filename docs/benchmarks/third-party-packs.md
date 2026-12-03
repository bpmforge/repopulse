# What the imported rule packs add (W22-07, 2026-12-03)

The imported Opengrep packs (0xdea, elttam, GitLab sast-rules MIT/Apache folders,
bpm-rulepacks; ledger in `packages/security/rulepacks/third-party/LEDGER.json`) ship shadow
and off (`SCAN_THIRD_PARTY_RULES`). This is a first look at what they would add on the
labelled corpus, before anything is promoted.

```sh
pnpm --filter @repopulse/security bench --no-adapters --third-party --out <dir outside docs>
```

## Engine of record: opengrep on the Mac (2026-12-03)

Commit a3695a73, M5 Mac, opengrep 1.25.0, every suite prepared (Juliet and the OWASP
Benchmark included), 131 fast-lane rules and 984 YAML rules (360 ours, 624 imported).

| Scope | Our packs | + imported packs |
|---|--:|--:|
| All suites | 1694 TP / 487 FP / 1194 FN, 77.7% / 58.7% | 1895 / 1658 / 993, 53.3% / 65.6% |
| juliet-java | 56.0% / 26.9% | 33.0% / 29.5% |
| owasp-benchmark | 82.6% / 79.8% | 62.1% / 91.2% |
| webgoat | 100% / 69.2% | 95.2% / 76.9% |
| dvcp | 100% / 30.8% | 83.3% / 76.9% |
| dvia-v2, insecureshop, rust-ctf | unchanged | unchanged |

The imported packs add 201 true and 1,171 false findings. By source (TP / FP, duplicates
not counted): GitLab 298 / 1,045 (27 of 270 rules fire); bpm-rulepacks 3 / 76; elttam
1 / 48; 0xdea 7 / 2. Only 16 imported rules ever score a true positive.

- **Clean enough to consider:** GitLab `java_cookie_rule-CookieInsecure` (36 / 0),
  `java_crypto_rule-CipherDESedeInsecure` (33 / 0), `java_password_rule-ConstantDBPassword`
  (2 / 0) and the 0xdea C rules (`raptor-integer-wraparound`, `-double-free`,
  `-use-after-free`, `-integer-truncation`, `-interesting-api-calls`).
- **About 1,000 false findings come from seven GitLab Java rules:**
  `java_xss_rule-XSSReqParamToServletWriter` (134 / 414), `java_inject_rule-SpotbugsPathTraversalAbsolute`
  (24 / 206), `java_inject_rule-CommandInjection` (62 / 102), the three `java_crypto_rule-Cipher*`
  mode rules (0 / 240) and `java_inject_rule-LDAPInjection` (7 / 50).
- **elttam's route rules are entry-point markers,** not findings (`express-app-router-handler`,
  `flask-app-route-handler`, `rest-PutMapping`).
- **The bpm-rulepacks import earns little here:** 232 rules, 3 true, 76 false.

Everything stays shadow. A rule is promoted only on the standing bar (20 findings, 30 days,
under 20% false), through the Rule Lab (W30-29).

## The LGPL Kotlin and Swift packs (decision 3, 2026-12-03)

Brad chose to bundle LGPL rule files unmodified as separately licensed packs. Two sources,
Kotlin and Swift files only, each in its own directory with the LGPL-3.0 text, shadow and
off like every import:

- `gitlab-lgpl`: GitLab `rules/lgpl` (63 files, LGPL-3.0-only). Its Kotlin rules turned out
  to be server-side find-sec-bugs ports (Spring, servlets, JDBC) plus five iOS rules. On the
  two mobile apps they fire on nothing.
- `mobsfscan`: MobSF's own Semgrep rules for Android Kotlin and iOS Swift (13 files, 70
  rules, LGPL-3.0-or-later), the mobile volume the decision was about.

Cloud semgrep 1.187, labelled issues found, rules alone then with the LGPL packs:

| App | Before | After | False hits from the LGPL packs |
|---|--:|--:|--:|
| InsecureShop (Kotlin) | 2 of 11 | 5 of 11 | 0 |
| DVIA-v2 (Swift) | 1 of 9 | 3 of 9 | 0 |

New catches: intent redirection, a deep-link URL loaded in a web view and a password in
logcat (InsecureShop); HTML injection into a web view and a password sent to os_log
(DVIA-v2). No LGPL rule fired on any other suite. The benchmark now scores an imported
logging rule as logging, so it can meet a logging label.

## First look in the cloud

Measured in the cloud with semgrep 1.187 (not the opengrep of record), commit after
ed698ed, so Juliet and the OWASP Benchmark were not prepared and are not in the table.
semgrep cannot load the imported `vb` rules, so those files were left out of this run;
opengrep loads them. TP / FP / FN, precision / recall:

| Suite | Our packs | + imported packs |
|---|--:|--:|
| dvcp (C) | 4/0/9, 100% / 30.8% | 10/2/3, 83.3% / 76.9% |
| webgoat (Java) | 13/0/13, 100% / 50.0% | 15/1/11, 93.8% / 57.7% |
| dvia-v2 (Swift) | 1/0/8, 100% / 11.1% | 1/0/8, 100% / 11.1% |
| insecureshop (Kotlin) | 2/0/9, 100% / 18.2% | 2/0/9, 100% / 18.2% |
| rust-ctf (Rust) | 0/0/7 | 0/0/7 |
| juice-shop | 7/0/4, 100% / 63.6% | 7/13/4, 35.0% / 63.6% |
| sampleco | 5/1/7, 83.3% / 41.7% | 6/11/6, 35.3% / 50.0% |
| changes | 21/1/2, 95.5% / 91.3% | 21/11/2, 65.6% / 91.3% |
| rule-fixtures | 193/1/0 | 193/136/0 |

What it says:

- **0xdea's C rules are the one clear gain.** They find six more of DVCP's 13 labelled
  defects: integer wraparound into malloc (twice), double free, use after free, an
  out-of-bounds read and heap exhaustion (`raptor-integer-wraparound`,
  `raptor-double-free`, `raptor-use-after-free`, `raptor-integer-truncation`). The cost on
  this suite: `raptor-use-of-source-size-in-copy` fired on two guarded copies in the
  patched file.
- **WebGoat gains two:** insecure deserialization (bpm-rulepacks) and the IDOR edit
  (GitLab's `rest-PutMapping`, which marks every PUT handler, so it is an inventory rule,
  not a finding). One false hit on a signature-checking JWT parse (a logging rule).
- **Nothing for Swift, Kotlin or Rust.** The permissive packs have no real volume there.
  The only sizeable Kotlin and Swift sets are LGPL (GitLab `rules/lgpl`, from njsscan and
  mobsfscan): decision 3 in `docs/design/CLOSE_THE_LOOP.md`, still open.
- **The noise is where we expected it:** route-inventory rules (`express-app-router-handler`
  24, `flask-app-route-handler` 22) and broad string-concat SQL rules on our own fixtures
  and the JS suites. These are why the packs stay shadow.

