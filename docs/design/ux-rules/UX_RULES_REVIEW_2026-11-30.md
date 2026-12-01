# Repo Pulse against the UX-laws videos (2026-11-30)

Source: Brad's two videos. The videos have no voice track to transcribe. The rules come from the on-screen text in frames taken every 3 s.

## The rules in the videos

**Video 1, "Six more laws" (@motion_ui_interface, UX laws part 4)**
1. Closure: a card cut off at the edge says "swipe". Let the next card peek (about 48 px).
2. Figure-ground: dim what is behind the focus (a 70% backdrop).
3. Banner blindness: don't make important things look like ads. Bright boxes at the top get skipped.
4. Parkinson's law: shrink the task. Fill in what you already know (postcode lookup, 30 keys down to 7).
5. Connectedness: a line joins the steps of a flow into one group and shows the order.
6. Choice overload: show fewer options up front (24 jams vs 6).

**Video 2, "Your spacing looks cheap"**
1. One scale (4, 8, 16, 24, 32, 48), not 13/15/19/22.
2. Group with space: small gaps inside a group (8), big gaps between groups (32).
3. Three values: tight 8, default 16, section 32.
4. Padding follows type: a big title needs a bigger gap under it (32, not 8).
5. Check on the grid: every edge lands on a multiple of 8.
(It ends with an ad for a paid Claude Code plugin. Not needed here.)

## Findings, highest value first

| # | Rule | Where | Today | Proposed | Size |
|---|------|-------|-------|----------|------|
| 1 | Choice overload | Findings page (all repos and per repo) | 17 controls and 3 info cards before the first row. With More filters open, row 1 starts around y 870 at 1440 wide | Search, 3 chips (Status, Severity, Repository) and "+ Filter" for the other 9. Sort goes into the headers. 3 secondary buttons go under "More". The notices become one line. Row 1 starts around y 300 | M |
| 2 | One scale / three values | Whole web app | Code uses 15 spacing values (2 to 96 px). 203 uses of 6 px, 319 of 12 px, 15 of 10 px. Widget header is 14/4/8. Three button sizes | Spacing tokens 8 / 16 / 32 (plus 4 and 24), a lint rule against off-grid steps, two button sizes, page sections 32 apart | M (mostly mechanical) |
| 3 | Banner blindness | Token-expiry, forge-link and demo strips | Each one is the same thin yellow strip above the page | The demo keeps the strip. Account problems become the first Next-actions card with a real button, plus a dot on Settings and an Inbox item | S |
| 4 | Connectedness | Models wizard steps, Finish-setting-up list, PR stage timeline | The steps are loose text labels | A connected stepper or track | S |
| 5 | Figure-ground | Overlays | 4 different backdrops: none (sign in again), 60% (drawer), 80% + blur (palette), 95% (triage, filter sheet; the page vanishes) | One backdrop token at about 70% | S |
| 6 | Padding follows type | Page titles (28 px) | Subtitle and first card sit 8 to 12 px under a 28 px title | 8 px to the subtitle, then 32 px to the content | S, part of #2 |
| 7 | Closure | Phone: KPI rows, repo tabs, Security summary tiles (34 overflow-x rows) | The rows fit or wrap, so nothing shows there is more to scroll | Size phone carousels so the next card peeks | S |
| 8 | Parkinson's law | Model setup, connect forge | Already good: the model list comes from /v1/models and there are base-URL presets | Optional: try localhost:1234 and :11434 first and pre-select what answers | S |

## Side bugs found while looking (not covered by the rules)

- Phone finding detail (security-09-phone): the file path runs past the card edge, and the "critical" dot is grey instead of red.
- Security Coverage table: the State and Runs columns wrap to 8 to 10 lines per row. That is the same choice-overload problem inside a table.

## Recommendation

Do **#2 (spacing scale) and #1 (Findings filters) together as one W28 UI wave**. They are the biggest visible gain. They touch the shared shell, so later fixes land on the new scale. #3 to #5 are small and can go in the same wave. Tour screenshots would need a retake afterwards.

Mockups: 01 to 05 PNGs in the project files (ux-laws/). They are drawn mockups, not the live app. The "today" sides are built from the 0.3.0 tour screenshots and from the code.

---

# Round 2: all 11 videos, with voice, checked against the measured rules

Transcripts were made on the Mac with mlx-whisper small.en. They are in `~/tmp/Background UI/transcripts/`. 8 videos have speech. The touch-target and spacing-by-feel videos have no audio, and the UX Engine one is music only. The new rule set is `attest-proposal/references/ui-rules-measured.md` (rule IDs below).

Correction to round 1: I wrote that the videos had no voice track. That was wrong. I hadn't checked the audio. The speech adds the rules in the round 2 table (type, inputs, touch targets, states, the dashboard tells). It doesn't change round 1.

## New findings (rules the first two videos didn't cover)

| Rule | Repo Pulse today | Fix | Severity |
|---|---|---|---|
| TY-1 one type ratio | 12 font sizes in use: 10, 11, 12, 13, 14, 15, 16, 18, 20, 24, 28, 30 px. Six of them are 1 px apart. | 5 sizes on a 1.25 ratio: 12 (labels), 14 (dense table text), 16 (body), 20, 25/31 (titles) | Medium |
| TY-2 body 16 px | `text-xs` (12 px) appears 1,067 times and `text-sm` (14 px) 411 times. Paragraph text like "What to do" and the help text is 12 to 14 px. | Paragraphs and help text at 16. Tables can stay at 14, which is an accepted density exception for a data tool. | Medium |
| IN-2 inputs 44 px / 16 px | Inputs and selects are about 30 px tall with 14 px text. On iPhone, Safari zooms the whole page when you tap the Findings search. | 16 px text on inputs at all sizes (or at least under 640 px), 40 to 44 px tall | High on phone |
| TG-1 touch targets | Small buttons use `px-2 py-1 text-xs` (232 places) and are about 22 to 24 px tall. The widget info button is 24 × 24. | Expand the hit area to 44 at phone width (padding or a ::after inset), and keep the visual size | Medium |
| HI-2 one primary metric | Overview Delivery KPIs and the Security summary are rows of 5 identical tiles | One lead number (for example open security findings) large, the rest small | Medium |
| RS-1 holds under 640 | The phone finding detail has a file path running past the card | `min-w-0` + middle ellipsis (already a utility) | High |
| IN-3, IN-4, TY-5, HI-3 | Pass: 2 px accent focus ring with offset, tabular figures on numbers (138 places), no decorative gradients | none | n/a |
| ST-1, ST-2 states | Loading skeletons exist in 9 places, and the W26 wave added empty states. Not audited per widget this round. | Audit each widget's loading, empty and error states in the build wave | n/a |

## Updated recommendation

The W28 wave should cover spacing scale + type scale + Findings filter bar + phone inputs and targets. All four are token and shared-component changes, and together they fix most of the failing rules. Round 1 items 3 to 5 stay as small follow-ups.

## Round 2b: Vercel Web Interface Guidelines (WG-1..WG-13)

Repo Pulse already passes most of these: filters and tabs live in the URL (28 routes use search params), no `transition: all`, 171 uses of the … character and none of "...", `color-scheme` is set, reduced motion is honoured, a skip link exists, and unsaved-changes guards exist. Gaps found in code:
- WG-9: no `<meta name="theme-color">` in index.html.
- WG-10: no `touch-action: manipulation` anywhere.
- WG-11: only 4 `aria-live` regions. Live counts and inline validation need checking.
- WG-6: the model setup wizard has a generic "Continue" button. It should name the step, for example "Test connection".
All of these are small and can ride in the W28 wave.

## Round 3: research loop (design skills and laws online), 91 rules total

Rounds: (1) the local frontend-design skill plus Taste Skill plus Vercel's skill added GL-1..10 and CK-1..3; (2) Laws of UX added LX-1..10; (3) table and dark-theme practice added DT-1..7 and DK-1..5; (4) Microsoft's Human-AI guidelines added AI-1..6; (5) Nielsen's heuristics added only NN-1..2. The loop stopped there because round 5 added just two rules.

Repo Pulse against the new sections, from the code:
- **Passes:** GL-2 (3 uppercase labels in total), GL-6 (no scroll or entrance animation), DT-1 (numbers right-aligned, tabular), AI-2/AI-5 (evidence on findings, egress text on model setup, local-only switch), NN-2 ("Data as of" lines), DK-3 (contrast is enforced by `contrast.test.ts`).
- **DT-4:** the Findings table (50 rows) has no sticky header. Only 2 sticky headers exist in the app. Medium.
- **GL-5:** there are three button sizes and several card variants. This folds into the spacing and type token work.
- **GL-4:** there are 192 "A · B · C" meta strings. This is house style, so it's only a nit. It's worth thinning on dense rows such as the scanner coverage table.
- **AI-1:** published accuracy (P 77.9% R 60.1% in 0.3.0) isn't shown next to AI findings. The Analysis quality card shows "—" until triage. Medium.
- **CK-1:** the biggest process gain. A Playwright rule checker run over the tour routes would turn this review into a repeatable gate.
