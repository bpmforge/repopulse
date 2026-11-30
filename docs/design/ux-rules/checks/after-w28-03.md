# UI rule check — after-w28-03 (2026-11-30)

Routes: 13 × widths 1440/768/390 on the demo stack. Rules: docs/design/ux-rules/ui-rules-measured.md.

| Rule | Check | Result | Measured | Target |
|---|---|---|---|---|
| SP-1 | Spacing on the 4-px scale | PASS | all on scale | 0 off-scale values |
| TY-1 | One type scale, 4–6 sizes per screen | PASS | 6 sizes in the app (12, 14, 16, 20, 25, 31); up to 5 on one screen; 0 pairs 1 px apart | ≤6 per screen, none 1 px apart (12/14/16 allowed, see TY-1 note) |
| TY-2 | Paragraph text ≥16 px (help notes ≥14, see TY-2 note) | PASS | 0 of 133 paragraphs under 14 px; 90 at 14 (help notes) | 0 under 14 |
| IN-2 | Inputs 16 px text, ≥40 px tall (phone) | PASS | 0 of 24 inputs too small at 390 | 0 |
| TG-1 | Tap targets 44 px (phone), never under 24 | PASS | 0 of 310 under 44 px, 0 under 24 px at 390 | 0 under 44 |
| GL-10 | Tap targets ≥8 px apart (phone) | PASS | 0 neighbouring pairs closer than 8 px at 390 | 0 |
| RS-1 | No horizontal overflow | PASS | none | none |
| LW-6 | Few controls before the first table row; row above the fold | **FAIL** | /findings: 15 controls, row at y 616; /repos/:repo/findings: 4 controls, row at y 430; /pull-requests: 5 controls, row at y 375 | ≤8 controls, first row y ≤900 at 1440×900 |
| DT-4 | Sticky header on long tables | **FAIL** | /repos/:repo/security: 19 rows, not sticky; /pull-requests: 15 rows, not sticky; /admin/setup: 15 rows, not sticky | sticky when >10 rows |

7 of 9 pass.
