# Windward Ledger — Devlog

## v0.1.0 — M1 core (local build, 2026-12-04)

Game #25 in the sprint chain, chained by the Tidebound Foundry finale. A 3D tacking-and-trading voyage puzzle with Three.js: one readable verb — **sail**. Tack the bow in discrete 45° taps (8 headings, free), sail one cell per turn, read the fixed wind, and make every delivery before the turn budget runs out. Sailing exactly into the wind is *in irons*: no movement, turn spent, reason named. Reefs, islands and the chart edge deny by name too. No route preview, no arrival oracle — the heading arrow and the sail's fill are feedback, not prediction.

**Identity (custom-authored, zero neon):** bleached canvas, tarred oak, sea-glass green, parchment charts, ink. Parchment plates with ink double-rule borders, rope rules, engraved serif type, a wind compass on the chart panel, an inked compass star on the sail. Nothing that could be pasted into another game unchanged.

**Voyages (solver-certified pars, budgets at par+3/par+4):**
- Voyage 1 "First Crossing" — par 13, budget 16, wind East. Downwind teaching run to two ports (jog NE, then S).
- Voyage 2 "Beat to Windward" — par 9, budget 12, wind East. Port dead upwind; zigzag NW/SW or sit in irons.
- Voyage 3 "Reef Slalom" — par 11, budget 15, wind South. Dense reef field; due north is in irons.

**Design note — the rejected straight line:** Voyage 1 began as a pure downwind straight (one port dead east, par 9). The bot harness killed it: with free tacks, a random tack/sail bot cleared it **3/50** by drifting east. Single-port variants (corner ports, reef jogs, pockets, max distance) all fluked 8–22/500. Only spread two-port layouts held at 0/500. Voyage 1 therefore teaches with two downwind ports — still never sailing into the wind on the intended route, still taught at first contact, but impossible to stumble through. The anti-slop gate outranks the adjective "straight".

**Depth systems seeded (M4 lands them):** cargo trade economy (per-port buy/sell prices for grain/timber/spice, 10-weight hold, ledger gold, overloaded boats cannot sail) and weather (veering wind schedule + storm push downwind) are defined and unit-tested in `physics.js` but locked in the UI as "?" chart slots that name their lock. M1 voyages sail empty under a fixed wind.

**Tests:** smoke 145/145 (sailing rules, in-irons/reef/island/edge denials, deliveries, budget fail, score/rank/save, par certification, seeded economy + weather, feedback bundles); bot all gates (solver clears all 3 in par via public tack/sail; random 0/50 per voyage, 0/500 spot-checked; straight-line fails all 3; no-input never clears). Headless render check + size sweep results in the milestone log.

**Next:** M2 — 12 voyages, strictly increasing solver par, seeds of the M4 systems (ports that will want cargo, winds that will veer).
