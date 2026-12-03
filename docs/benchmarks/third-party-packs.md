# What the imported rule packs add (W22-07, 2026-12-03)

The imported Opengrep packs (0xdea, elttam, GitLab sast-rules MIT/Apache folders,
bpm-rulepacks; ledger in `packages/security/rulepacks/third-party/LEDGER.json`) ship shadow
and off (`SCAN_THIRD_PARTY_RULES`). This is a first look at what they would add on the
labelled corpus, before anything is promoted.

```sh
pnpm --filter @repopulse/security bench --no-adapters --third-party --out <dir outside docs>
```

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

Next: the same run with opengrep on the Mac including Juliet and OWASP, then the per-rule
promotion bar (20 findings, 30 days, under 20% false) through the Rule Lab (W30-29).
