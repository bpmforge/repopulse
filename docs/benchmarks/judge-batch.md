# Judge batch size: 4 vs 16 hits a call (W30-08)

Model: haiku (Claude Code CLI). Ran 2026-12-02 on commit 73cb06cd (M5 Mac). 300 rule findings over 19 rules (benchmark stage suites).

Verdicts agree on **74.0%** of the 300 findings both sizes answered.

| Batch | Calls | Real | Likely false | Needs human | No verdict | Real ones dropped | False ones dropped |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 4 | 88 | 107 | 128 | 65 | 0 | 4 | 26 |
| 16 | 31 | 86 | 170 | 44 | 0 | 6 | 31 |

Where they differ (batch 4 verdict -> batch 16 verdict; tp = a real finding, fp = a false one):

| From | To | tp | fp | unlabelled |
| --- | --- | ---: | ---: | ---: |
| likely_false_positive | needs_human | 0 | 0 | 3 |
| likely_false_positive | real | 4 | 0 | 1 |
| needs_human | likely_false_positive | 2 | 0 | 20 |
| needs_human | real | 10 | 0 | 1 |
| real | likely_false_positive | 4 | 5 | 19 |
| real | needs_human | 6 | 0 | 3 |

Run: `pnpm --filter @repopulse/security bench:batch-agreement --cli haiku --max-findings 300` (9m20s). Egress audit: 119 calls attempted, 119 succeeded.
