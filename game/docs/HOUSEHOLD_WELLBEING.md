# Household wellbeing

**Status:** implemented on the `3.110.0-dev` line; focused tests and the deterministic 25-year campaign pass.
**Scope:** the realm-level reading of the five persistent personal needs, its bounded effects on building output and morale, its PEOPLE/Statistics presentation and its additive save field.

## Purpose

Every named resident already carries five needs: food, rest, safety, belonging
and purpose. Before 3.110.0 those values chose goals and appeared in the
population register, but they did not change what the realm could produce or
how it felt. Household wellbeing closes that loop without adding a second
population model, a per-frame scan or a new random stream.

One annual pass — the existing `updatePersonalAgency()` pass that updates
resident needs — publishes a single realm snapshot. The economy and morale
systems read that snapshot in O(1). The player sees the same number in PEOPLE
and Statistics, so the causal chain is legible: unmet needs → lower wellbeing →
slower building output and a darker mood.

A comfortable average cannot hide a hungry or threatened resident. The snapshot
also counts personal crises. Any need below 15 marks a resident in crisis; food
or safety at that level is a **survival crisis** and reaches the ledger and
morale even when the realm average is high. A purpose or belonging crisis is
shown to the player but does not change building output.

## Score

`householdWellbeingScore(person)` is the weighted mean of the five needs,
clamped to 0–100:

| Need | Weight |
|---|---:|
| Food | 0.26 |
| Safety | 0.22 |
| Belonging | 0.18 |
| Purpose | 0.18 |
| Rest | 0.16 |

The weights sum to 1.0. Food and safety carry the most because they are the
needs a hungry or threatened resident cannot postpone; rest carries the least
because it recovers fastest. The score is a mean rather than a minimum, so one
unmet need visibly lowers the realm average without erasing the other four.

The annual snapshot aggregates every living entity with a person profile:
residents, soldiers and the sovereign. It stores:

| Field | Meaning |
|---|---|
| `score` | Realm average, 0–100 |
| `sample` | Number of resident profiles included |
| `needs` | Per-need realm averages, one decimal |
| `lowest` | `{ key, value }` of the weakest average; ties follow the need order above |
| `worst` | `{ key, value }` of the single worst need held by any resident |
| `crisis` | Residents with any need below 15 |
| `survivalCrisis` | Residents with food or safety below 15 |
| `crisisShare`, `survivalShare` | Crisis counts divided by `sample` (derived on load, never trusted from disk) |
| `survivalWorst` | Lowest food-or-safety value held by any resident; `100` when nobody is in a survival crisis |
| `workFactor` | Derived bounded building-efficiency multiplier |
| `moraleDrift` | Derived bounded morale change per 45-tick morale update |
| `band` | `strained` (< 55 or a survival crisis), `steady` (55–90) or `content` (> 90 with no crisis) |
| `year` | Publication year |

## Effects

Both effects are re-derived from the stored score and survival-crisis fields on
every read, so changing the tuning constants cannot leave a save with
inconsistent effects.

- **Building efficiency:** a piecewise bounded multiplier on the existing
  `getBuildingEfficiency()` result. It therefore reaches every output that
  seam already serves — production buildings, the civic morale and gold from
  taverns and temples, mine yield and construction — not just workshops. Direct
  morale effects are separate and unchanged. Scores from 55 to 90 are neutral
  (×1.00). Below 55, the factor falls linearly to ×0.94 at 0. Above 90, it rises
  linearly to ×1.03 at 100.
- **Morale:** a piecewise drift added to the existing 45-tick morale delta.
  Scores from 55 to 90 add nothing. Below 55, the drift falls linearly to −0.5
  at 0. Above 90, it rises linearly to +0.25 at 100. The direct terms of that
  45-tick delta — taverns, temples, enemies, overcrowding, hunger, endeavours
  and hazards — remain unchanged. The building-efficiency seam is separate, so
  tavern and temple building output does see the multiplier as well.

A **survival crisis** overrides the average's bonus. Its severity is 1 at a
need of 0 and falls to 0 at 15. The work factor is at most
`1 − max(0.01, survivalShare × 0.1) × severity`. The `max(0.01, …)` term is a
minimum *weight*, not a minimum whole percentage: a single resident at need 14
with a small share costs roughly 0.07% output, while a widespread crisis at
need 0 reaches the −6% floor. The morale drift becomes at most
`−min(0.5, max(0.05, survivalShare × 0.6)) × severity`, then the whole drift is
clamped to −0.5, so a crisis always weighs on the mood instead of leaving a
contentment bonus in place. A crisis in purpose or
belonging is counted and displayed but does not change these two effects.

The wide neutral band is intentional. A mature realm should not carry a
permanent modifier just because its households are ordinary; the needs reach
the ledger when they are genuinely strained or exceptional, not as constant
modifier stacking.

A band change writes one realm log entry naming the new band and the weakest
survival need, the weakest average or the two effects. Repeating the same band
every year does not fill the log.

## Where the player sees it

- **PEOPLE overview:** a `WELLBEING` tile beside citizens, households, loyalty
  and happiness. Before the first annual wellbeing survey it shows `—`, not a
  fabricated score.
- **PEOPLE register:** a note with the score, work spirit, morale drift, the
  weakest average, the single worst need, the number of residents in crisis and
  a one-line interpretation (`strained`, `steady`, `content`). Before the first
  wellbeing survey the note says so instead of showing a value.
- **Statistics → Population:** `HOUSEHOLD WELLBEING` and `HOUSEHOLD NEEDS ·
  ANNUAL` groups, including work spirit as a percentage of neutral, morale drift
  per morale check, the weakest average, the worst single need and crisis
  counts. The live `AVERAGES` rows remain separate and are labelled as live.

## Save contract

`state.economy.householdWellbeing` is additive. There is no schema bump:
`restoreEconomyCycleState()` spreads the saved economy object, so the field
survives an ordinary save/load, and a save written before 3.110.0 simply has no
field. Missing or malformed data reads as the empty neutral state:

- score 60
- all five needs 60
- work factor 1.0
- morale drift 0
- band `steady`
- sample 0, year 0, no crisis, `survivalWorst` 100

A snapshot is measured only when `sample > 0`, every one of the five needs is a
finite number, any stored crisis counts are integers within `0..sample` with
`survivalCrisis <= crisis`, and a claimed survival crisis has a
`survivalWorst` between 0 and 14. A stored score with `sample: 0`, missing or
partial `needs`, impossible counts, or a survival crisis without a genuine
below-15 worst value is ignored by the panel, the ledger and the morale tick,
because there is no complete resident measurement to score. When no survival
crisis exists, the published `survivalWorst` is always the sentinel 100. A `null`, empty,
array or non-numeric score is treated as missing rather than as 0, so one
malformed field cannot put the realm at maximum strain. Crisis shares are always
rebuilt from `crisis`/`survivalCrisis` and `sample`, the counts and the claimed
`worst` need are validated together, and a snapshot with impossible counts or a
crisis that does not name a below-15 worst need is rejected as a whole. The
published effects use the same rounded share as the hot readers, so a save
cannot claim a crisis share without the residents or display a crisis without
the matching worst need. The first
annual agency pass after the load republishes the real values.

## Determinism and cost

- The snapshot uses the same resident list, order and stored needs as the
  existing agency pass. It consumes no random numbers.
- The extra work is one additional pass over the bounded resident list once per
  year. The hot paths (`householdWorkFactor()`, `householdMoraleDrift()`) read a
  few stored numbers and do scalar arithmetic; they allocate nothing.
- No per-frame work, no new timer and no new DOM id were added. The panel note
  is rendered with the existing panel string builders.

## Verification

- `node --test tests/systems/household-wellbeing.test.js` covers the weighted
  score, neutral and malformed fallbacks, exact bounds, the 90 boundary,
  survival and non-survival crises, annual aggregation, within-year idempotence,
  the real needs → agency → building efficiency/morale chain, the save contract,
  the population snapshot and the rendered PEOPLE note in both the empty and
  crisis states.
- `node scripts/check-syntax.js` covers syntax, relative imports and UI ids.
- `npm test` is the batch gate.
- `node scripts/long-campaign.mjs` is the deterministic 25-year campaign for
  simulation/economy changes.

## Limits

- The snapshot is annual, matching the existing needs cadence; it is not a
  live per-tick mood meter.
- The score treats every living person equally. Household size, wealth and
  office do not weight the average; those systems already have their own
  effects. The separate crisis count is what keeps a single resident from being
  averaged away.
- The effects are deliberately small. Wellbeing is a connective layer, not a
  replacement for food supply, housing, safety or morale buildings.
