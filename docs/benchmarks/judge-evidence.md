# The AI judge with and without the evidence packer (W22-02)

Model: **haiku (Claude Code CLI)**. Ran 2026-12-02 on the M5 Mac at commit aa60239, Node 22.23.2,
`bench:stages --judge-max-per-suite 100 --hunt-max-per-suite 0`, once with the file alone and once
with `--evidence` (the scan-time packet, the code map built from the suite tree, and the fact pack).
Same sample both times: 235 of 4,555 rule findings (105 real, 32 false among those with a label).
The hunt was off. This run was before the taint trace (slice 3) existed.

| Judge given | Real | Likely false | Needs a human | Errors | Sample precision after the judge | Real dropped | False dropped |
|---|--:|--:|--:|--:|--:|--:|--:|
| The file alone | 135 | 68 | 30 | 2 | 78.6% | 17 | 8 |
| Packet + code map + facts | 133 | 83 | 18 | 1 | 79.6% | 23 | 11 |

Sample precision before the judge is 76.6% in both runs. The errors are the gateway's grounding
check refusing an ungrounded VEX `inline_mitigation` claim (bpm-inj-xss-java on owasp-benchmark),
not provider failures.

**Verdict changes** (235 findings, same keys in both runs): 154 unchanged; real -> likely false 27;
likely false -> real 19; to needs a human 10; from needs a human 22 (12 to likely false, 10 to
real); 3 involve an error.

## What it says

- With the evidence the judge decides more often: "needs a human" falls from 30 to 18.
- Precision on the sample rises one point (78.6% -> 79.6%), but the judge also calls more real
  findings false (23 against 17) to drop three more false ones (11 against 8). On this corpus the
  packer is not a clear win.
- Under Brad's 2026-12-02 decision ("label only") the judge never drops or discounts a finding, so
  the cost of a wrong "likely false" is a label, not a hidden finding.
- The corpus is mostly Juliet and the OWASP Benchmark: single-file test cases with few real callers,
  so the code map adds little there. Measuring on the walkthrough repos needs their labels.

## Rerun

```
pnpm --filter @repopulse/security bench:stages --cli haiku --judge-max-per-suite 100 --hunt-max-per-suite 0 --out <dir>/before
pnpm --filter @repopulse/security bench:stages --cli haiku --judge-max-per-suite 100 --hunt-max-per-suite 0 --evidence --out <dir>/after
```

Compare `judge.byFinding` in the two `stages.json` files finding by finding. Building the evidence
cost about 2 s per suite tree (mostly starting the fact pack's container) and 7 to 8 s for Juliet and
the OWASP Benchmark (1,775 and 2,740 files): 60 s of the 433 s run.
