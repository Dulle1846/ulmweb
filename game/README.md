# Kings & Cards

**Release version:** 3.119.0 (the live `/version.json` is authoritative for the deployed commit)
**Next development line:** 3.119.0-dev
**Production branch:** `ulmweb-branch`  
**Production URL:** https://kings-and-cards.pages.dev/

## Start here

1. [Version history and release changelog](CHANGELOG.md) — canonical versions, merges, verification and known release limits.
2. [Long-term playability audit](LONG_TERM_PLAYABILITY_AUDIT.md) — verified current systems, multi-year test plan, risks and release gates.
3. [Technical documentation index](docs/README.md) — architecture and engineering documentation.
4. [Roadmap 3.3–4.0](docs/ROADMAP_3.3-4.0.md) — shipped and planned feature phases.
5. [AI review playbook](docs/AI_REVIEW_PLAYBOOK.md) — safe external review and delegation instructions.
6. [Broadleaf forests 1.2.1](docs/FOREST_ECOLOGY.md) — shared forest ecology, species, fifteen broadleaf formations and the 60-point audit.
7. [Conifer forests 1.2.2](docs/CONIFER_FORESTS.md) — five conifer species, twelve conifer formations, seasonal larch needles, conifer products, fauna and disturbance ecology.
8. [Mixed forests 1.2.3](docs/MIXED_FORESTS.md) — twenty forest species, twelve mixed formations, mixture ratios, group patterns, canopy layers, phenology, silviculture and the full 1.2.3.1–35 audit.
9. [Named garrison and public health](docs/MILITARY_AND_PUBLIC_HEALTH.md) — named recruits, timed drill, warhorses and payroll, sanitation, outbreaks, healers, medicine and mortality.
10. [Faith, culture and justice](docs/FAITH_AND_JUSTICE.md) — named clergy and judges, shrines, courts and prisons, festivals, pilgrimages, heresy, emergent crime, trials, legal codes and corruption.
11. [Eternal deeds](docs/ETERNAL_DEEDS.md) — the repeatable post-ambition chronicle, its goals, rewards, stall protection and save compatibility.
12. [Crown Endeavours](docs/CROWN_ENDEAVOURS.md) — five post-ambition paths, fifteen repeatable works, five one-time Crown Legacies, the Eternal Crown, funding, named overseers, permanent realm modifiers and the 100-year player journeys.
13. [War front and white peace](docs/WAR_FRONT_AND_WHITE_PEACE.md) — bounded annual war fronts, named-garrison battles and white peace at war exhaustion 35.
14. [Crown supply](docs/CROWN_SUPPLY.md) — grain contracts including the war granary, seasonal deliveries, commissary barter, paid waterworks, stone-house density, farm subsistence and garrison pay in kind, with the v3.13.1 journey measurements.
15. [Deep playtest 3.13.4](docs/DEEP_PLAYTEST_3.13.4.md) — shared-simulation performance: four 100-year seeds, the full 4 × 3 matrix, exact caches, measured tick costs and remaining limits.
16. [Deep playtest 3.13.3](docs/DEEP_PLAYTEST_3.13.3.md) — the previous seed-robust living-realm pass, four seeds × three playstyles over 25 years and the mature-realm immigration/relief record.
17. [AI Living Chronicle](docs/AI_CHRONICLE.md) — optional Atelier books, artifacts, conversations and contacts; server-side Z.ai proxy, deterministic offline fallback, schema-11 saves and verification limits.
18. [Living events and the chronicle timeline](docs/MICRO_EVENTS.md) — 50 weighted procedural micro-events, existing world-event bridge, 2,400-page time scrubber, centre notices, bounded effects and schema-11 migration.
19. [Tundra 1.2.9](docs/TUNDRA.md) — dedicated cold climate, permafrost, ten formations, the 48-point audit and sparse scrub timber.
20. [Savanna 1.2.10](docs/SAVANNA.md) — fire- and grazing-shaped wet/dry climate, ten formations, sparse woodland, pastoral/grain economy, hazards and the four-season reference.
21. [The Endless Realm](docs/ENDLESS_REALM.md) — terminal-defeat removal, recoverable collapses, the held keep, 25-year endless ages, save compatibility and the 250-year proof.
22. [Fantastic & Rare Biomes 1.2.16](docs/SPECIAL_BIOMES.md) — nine rare families, the 100-point atlas manifest, seeded regions, rare goods, discovery, blight, attunement, terrain tint, cross-system quests/combat/diplomacy/city couplings, save compatibility and the Explore survey.
23. [Transition Biomes 1.2.17](docs/TRANSITION_BIOMES.md) — fifteen named ecotones, ten landscapes, organic widths, mixed vegetation, dynamic climate/fire/logging/grazing response, farm/forest/forage/settlement/route gameplay coupling and the fifty-point audit.
24. [Feudal campaigns](docs/FEUDAL_CAMPAIGNS.md) — war aims, theatre contracts, staged commitments, bounded annual settlement, noble-house consequences and the Military/Nobility/World Map presentation.
25. [Regional forest economy 1.2.23.1.151–180](docs/FOREST_INDUSTRIES.md) — eighteen regional timbers, eight quality classes, five saw profiles, the 17-path Forest Works, twenty finished goods, regional furniture styles, the atlas exchange, the complete thirty-point player guide and the 3.76.0 living guild, workshop mastery and clinic medicine loops, now extended in 3.77.0 with certified style/quality orders, deterministic guild caravans, sixteen individual patron pacts, the shipyard and paper mill grand consumers, and masterwork provenance in the dynasty archive.
26. [Forest culture, religion, society and knowledge 1.2.23.1.181–210](docs/FOREST_CULTURE.md) — sixty regional tree spirits, protected sacred groves with vitality, traits and yearly tending, druids, foresters, charcoal communities, forest farmers, transhumant herders, herb-wives, six kinds of regional lore, calendars, three seasonal festivals, three offerings, taboos, wood-rights, conflicts, hermit omens, forest schools, remedies, regional naming, a real nature-philosophy doctrine and the five-technique Woodland research branch, with grove protection wired into harvest, hunting and firebreak paths (v3.80.1).
27. [Envoy missions](docs/ENVOY_MISSIONS.md) — bounded Send → Negotiate → Report → Ratify mandates for the four neighbouring courts, deterministic Chancellor/foreign-desk negotiation, real treaty effects, save-compatible nested DTOs and the 3.79.0 browser proof.

28. [Expedition follow-up chains](docs/EXPEDITIONS.md) — 3.81.0 blight study/quarantine field orders on the eight existing landmarks, RUMOUR → SURVEYED → FOLLOW-UP READY → CHAIN CLOSED, two fixed reward pairs, bounded site notes, save-compatible state and the Explore panel proof.
29. [Royal education](docs/ROYAL_EDUCATION.md) — one Tutor, three authored curricula for royal children, bounded annual tutelage, coming-of-age audiences with political effects and named offices, save-compatible nested DTO, Decisions panel, NEXT MOVE/FIRST SESSION continuation and browser proof.
30. [Forest war, diplomacy, borders and strategy 1.2.23.1.211–240](docs/FOREST_WARFARE.md) — four regional forest fronts with seasonal roads, border posts and watches, scouts and ambushes, sight/movement/cavalry battle modifiers, siege and ship timber, war elephants, abatis and partisans, war fire and slash-and-burn, deportation and refugees, timber quotas, embargoes, forest routes, customs and smuggling, war maps and border treaties, joint preserves and indigenous rights, settler pressure and colonisation, resistance and rebel camps, military colonies and decades-long ecological war scars — all wired into the real world map, diplomacy, army, forest succession and sacred-grove guard (v3.83.1).

31. [Presentation, audio, UI and accessibility 1.2.23.1.241–270](docs/FOREST_PRESENTATION.md) — sixty regional presentation profiles, nine crown silhouettes, layered canopy parallax, regional colours, staggered autumn, snow loads, eight ground weaves, fog and light, wet weather, species stiffness, deadwood, understory, blossom/fruit, fauna, insects, procedural regional ambience with wooden instruments, modal scales, motifs and silence, a four-season phenology calendar, three-layer canopy depth, per-type field marks, eight previewable sound cues, sound subtitles, map icons and filterable legends, tooltips and filters, colour-blind patterns, canopy contrast, forest text scale, reduced motion, performance mode, reduced particles and a symbolic map view, and the card list ahead of the reference guide so the sixty woodlands appear in under a second (v3.87.1).
32. [Noble arbitration and atlas follow-ups](docs/NOBLE_FEUD_CHAIN.md) — 3.85.0 grievance → arbitration → compensation/charter settlement, shared penalty tiers, blood-feud escalation, bounded annual relapse, six authored quest follow-ups in Explore with real ledgers, save compatibility and browser proofs.
33. [Keyboard-only play](docs/KEYBOARD_ACCESSIBILITY.md) - pause from any focused control, real tablists with arrow/Home/End navigation across the information tabs and the 29-panel management deck, focus restoration after Buildings/Bulk-Repair and Market actions, high-contrast-safe focus rings and a Chromium keyboard-only proof (v3.87.0).
34. [Provincial charters](docs/PROVINCIAL_CHARTERS.md) — three autonomy tiers, yearly crown levy, loyalty-driven petitions, grant/refuse/revoke actions, deterministic 25-year campaign evidence and the 390×844 browser proof (v3.88.0).
35. [Long-term systems, events, modding and QA 1.2.23.1.271–300](docs/FOREST_LEGACY.md) — ten province woods on one annual pass: centuries of succession, climate migration and local extinction, six regional hazards, conservation law and reserves, seed/gene banks, nursery, forest museum and citizen science, reintroduction, natural monuments and tree-ring memory, validated forest data packs and community scenarios, achievements, codex, ten reference seeds, a 300-year soak and the 390×844, 820×1180 and 1440×900 player proofs (v3.89.3).
36. [Water, hydrology and aquatic land 1.5](docs/WATER.md) — rivers, lakes, groundwater, wetlands, floods, coastal storm surge, ice, drinking water and water economy on one shared hydrology grid; 3.109.2 keeps that drainage tree and finishes removing its cold-build overhead with fused map passes, a Manhattan distance transform, span-filled seas, sparse hierarchy state and a zero-copy cold cache, measuring 184.3 ms median / 213.7 ms max on a quiet colossal session with the generated world proven exactly unchanged against 3.109.0.
37. [Frontier-Biome 1.2.23.2–16](docs/BIOME_FRONTIERS.md) — fifteen extra ecosystems beyond the province woods: savanna and dry woodland, mangrove, coral coast, alpine grassland, subarctic shrub, ice desert, underground lakes, magic primeval forest, cursed wasteland, fungal and crystal ground, magically transfigured biomes, rare endemic communities, historic landforms, climate-shifted ecotones and catastrophe belts. Every site now carries thirty cohorts, fifteen rare species, fifteen named hazards, ten goods, fifteen relict layers, twenty-four field notes in six tiers, four recurring cycles and three rotating six-year field commissions and, from 3.95.0, five linked fieldwork notes, two three-step field orders and two identity cycles per family; one bounded annual pass drives succession, magic, corruption, shifting climate analogues and the harvest/regeneration windows, while survey, deep survey, conservation, restoration, revival, harvest, stabilisation and sale spend real resources. The six tiers SURVEY, STEWARDSHIP, CHARTER, DEEP TIME, LEGACY and APEX open only after the previous four notes; T4–T6 read sales, fulfilled commissions and cycle work and pay prestige as well as resources. A commission is issued only after survey, counts only work done after issue, pays exactly once and expires with its period. Save-compatible additive ledger, fifteen-point field guide, 300-year soak, desktop save/reload proof and smartphone/landscape proofs at 360×640, 390×844, 414×896, 640×360, 844×390 and 896×414 covering every action, the 1→2 chain and all fifteen guide points. 3.95.0 (1.2.23.2–16) closes the three unchanged content classes: every family now carries **75 linked field notes, 30 three-step field orders and 30 identity cycles** (225 new named entries), with 435 total field-note rows, 90 total cycles and 75 total commissions. The fieldwork chain reads real survey depth, signature stage, relic, form, successor, heritage or climate state; the orders spend resources and pay per step and on completion; the two cycles use a short five-year rhythm and an escalating thirteen-year rhythm without inflating the four core cycle targets. 3.94.0 adds a second, mechanical identity layer with 519 named entries: three keystones, two identity specialists with ability bonuses, two signature disturbances, two raw and two processed goods, two magical forms, two climate successors, two catastrophe successors and three identity relics per site, plus four-step signature processes and six reconstruction works on the historic landscape. Signature work permanently unlocks relics and rewards; processing consumes raw stock into crafted goods; magic rewrites the palette/community and can be reverted; climate successors appear as named states; catastrophes leave successor biomes that can be recovered; historic layers are reconstructed one work at a time (v3.94.0).

37. [Low-end panel audit](docs/LOW_END_PANEL_AUDIT.md) — bounded timing history for every panel, staged mounting and part-generated markup for all heavy decks, a real 4x-throttled Chromium proof across all 29 panels and a deterministic 25-year campaign inside the unchanged CPU budget; the Lexicon folds its long tail but keeps crafted records visible, store and biome cards stay skip-contained, and in-place biome actions reuse the same bounded producers (v3.92.1).
38. [Save/load derived-view roundtrip](docs/SAVE_LOAD_DERIVED_VIEWS.md) — one bounded post-load invalidation for every module-level memo, survey, catalog and route cache, a visible management-panel refresh after the real load, additive save fields and nested DTOs without a schema bump, and a real browser proof that the loaded realm replaces stale derived views (v3.92.2).
39. [Household wellbeing](docs/HOUSEHOLD_WELLBEING.md) — the five persistent needs become one bounded annual realm reading: a weighted 0–100 score, weakest need, a 0.94–1.03× building-output factor, −0.5 to +0.25 morale drift per morale check at the extremes and a survival-crisis override, exposed in PEOPLE and Statistics and read O(1) by the existing ledger and morale tick (v3.110.0).
40. [Grove Atelier](docs/GROVE_ATELIER.md) — deterministic seed-grown branch topology and leaf clusters composited from the owned Aseprite sheets, bark texture, animated companions at a smaller presentation budget, 4x-throttled open bounds and a save-compatible named grove ledger shared with Explore → Woodland (v3.112.1).
41. [Optical quality 1.6](docs/OPTICAL_QUALITY.md) — a real daily solar arc driving projected rooftop hulls, turning tree pools, bodies, districts and the ground shader, dawn/dusk/night light, seeded fog banks that wrap offscreen, forest understory and canopy-leaf wind, rotating live hydrology ripples, seasonal motes, roof-anchored night windows, aerial perspective, continuous zoom budgets, continuous entity LOD handoffs at every tier boundary, camera pacing that cannot skip a handoff window, cached shadow styles with one caster-height owner and a full-viewport low-coverage terrain underlay, with the 60-frame Canvas2D proof, the restored 0.52-0.58 forest tier and a six-time WebGL2 player comparison (v3.113.22).

## Development rules

- Make changes on a feature branch, never directly on the production branch.
- Keep `game/` as the canonical game root.
- Run `npm test` from this directory.
- Browser E2E setup, dependencies, fonts and the reproduction commands are documented in [tests/browser/README.md](tests/browser/README.md).
- Settlement stock, the central goods audit, local household supply and the abstract carrier model are documented in [docs/LOGISTICS_ARCHITECTURE.md](docs/LOGISTICS_ARCHITECTURE.md).
- Required browser E2E must pass on the exact PR head.
- Do not treat a green CI run as proof of a Pages deployment.
- Do not merge old feature branches mechanically; preserve and review unique work first.
- Keep local saves backward compatible or provide a tested migration.

## Crown Legacy save/load roundtrips

The five Crown Legacy paths are covered by the real browser journey harness
[`tests/browser/player-journeys.mjs`](tests/browser/player-journeys.mjs). Each
run founds a realm, plays 120 simulated years through the shipped UI, completes
the path's fifteen works and its one legacy, saves through the HUD, reloads the
whole page, presses Continue, and compares the canonical save snapshot. The
run fails unless the expected legacy exists before saving, survives loading,
the snapshot matches exactly, homes and anchors do not gain mismatches, and
there are no page or console errors.

```bash
cd game
python3 -m http.server 3000 --bind 127.0.0.1 &
E2E_BASE_URL=http://127.0.0.1:3000 \
JOURNEY=warlord JOURNEY_YEARS=120 JOURNEY_SAVE_LOAD=1 \
JOURNEY_ENDEAVOUR_FUNDING=2 \
node tests/browser/player-journeys.mjs
```

Repeat with `JOURNEY=builder`, `warlord`, `diplomat`, `merchant` or `scholar`.
The expected legacy is path-specific: **The Living City** (builder), **The
Unbroken Watch** (warlord), **The Concord of Crowns** (diplomat), **The Crown
Treasury** (merchant) and **The Eternal Library** (scholar). Each run writes
its measurements and the before/after comparison to
`artifacts/journeys/<journey>.json`. Browser dependencies and the platform
libraries are documented in [tests/browser/README.md](tests/browser/README.md).
