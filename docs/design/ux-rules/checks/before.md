# UI rule check — before (2026-11-30)

Routes: 13 × widths 1440/768/390 on the demo stack. Rules: docs/design/ux-rules/ui-rules-measured.md.

| Rule | Check | Result | Measured | Target |
|---|---|---|---|---|
| SP-1 | Spacing on the 4-px scale | **FAIL** | 7 off-scale values: 6px×1992, 9.6px×1452, 2px×785, 14px×183, 10px×44, 1px×22, 5px×6 | 0 off-scale values |
| TY-1 | One type scale, 4–6 sizes per screen | **FAIL** | 11 sizes in the app (10, 12, 13, 14, 15, 16, 18, 20, 24, 28, 30); up to 8 on one screen; 7 pairs ≤2 px apart | ≤6 per screen, none ≤2 px apart |
| TY-2 | Paragraph text ≥16 px | **FAIL** | 166 of 166 paragraphs under 16 px | 0 |
| IN-2 | Inputs 16 px text, ≥40 px tall (phone) | **FAIL** | 31 of 31 inputs too small at 390 | 0 |
| TG-1 | Tap targets 44 px (phone), never under 24 | **FAIL** | 335 of 375 under 44 px, 146 under 24 px at 390 | 0 under 44 |
| GL-10 | Tap targets ≥8 px apart (phone) | **FAIL** | 77 neighbouring pairs closer than 8 px at 390 | 0 |
| RS-1 | No horizontal overflow | PASS | none | none |
| LW-6 | Few controls before the first table row; row above the fold | **FAIL** | /findings: 18 controls, row at y 576; /repos/:repo/findings: 4 controls, row at y 388; /pull-requests: 5 controls, row at y 342 | ≤8 controls, first row y ≤900 at 1440×900 |
| DT-4 | Sticky header on long tables | **FAIL** | /repos/:repo/security: 19 rows, not sticky; /pull-requests: 15 rows, not sticky; /admin/setup: 15 rows, not sticky | sticky when >10 rows |

1 of 9 pass.
