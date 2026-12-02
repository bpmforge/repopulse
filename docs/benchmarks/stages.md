# Staged accuracy: rules, + AI judge, + AI hunt

Model: **haiku (Claude Code CLI)**. Ran 2026-12-02T02:07:20.021Z on commit 73cb06cd (M5 Mac). **Incomplete: 3 provider error(s)**; a failed judge call kept its finding and a failed hunt call added nothing.

| Stage | TP | FP | FN | Precision | Recall |
|---|--:|--:|--:|--:|--:|
| Rules alone | 1476 | 487 | 1153 | 75.2% | 56.1% |
| Rules + AI judge | 1466 | 482 | 1163 | 75.3% | 55.8% |
| Rules + AI judge + AI hunt | 1495 | 633 | 1134 | 70.3% | 56.9% |

Judge verdicts: 216 real, 74 likely false, 42 needs a human; 3 errors. It dropped 5 false and 14 real findings.
The judge read an even sample: 335 of 4555 rule findings (unjudged ones are kept, so the judge row understates its effect). On the sample (136 real, 49 false): precision 73.5% before the judge, 73.5% after.
Hunt: 153 files read, 396 findings, 0 errors.

## By language (precision / recall)

| Language | Rules | + Judge | + Hunt |
|---|--:|--:|--:|
| java | 74.8% / 55.9% | 74.9% / 55.6% | 73.9% / 56.3% |
| javascript | 91.3% / 72.4% | 95.5% / 72.4% | 41.3% / 89.7% |
| other | — / — | — / — | — / — |
| typescript | 100.0% / 70.6% | 100.0% / 52.9% | 16.3% / 94.1% |

## Errors

The gateway's grounding check rejected three judge answers (no provider or transport errors):

- juliet-java `CWE89_SQL_Injection__URLConnection_executeQuery_02.java:182` bpm-java-sql-string-concat: ungrounded
- owasp-benchmark `BenchmarkTest00458.java:77` bpm-inj-path-java: citation_not_found (line 60 does not contain the quoted text)
- owasp-benchmark `BenchmarkTest01967.java:58` bpm-inj-sql-java: citation_not_found (line 54 does not contain the quoted text)

## Corpus

| Suite | Commit | Files | Labels |
|---|---|--:|--:|
| changes | ours | 20 | 23 |
| juice-shop | `e39a3bdb8c61` | 23 | 24 |
| juliet-java | ours | 1695 | 3785 |
| owasp-benchmark | `0a3113b7054a` | 2740 | 2740 |
| sampleco | `f3ed52573aeb` | 10 | 15 |

Run: `pnpm --filter @repopulse/security bench:stages --cli haiku --judge-max-per-suite 150 --hunt-max-per-suite 40` (29m47s). Egress audit: 797 calls attempted, 797 succeeded.
