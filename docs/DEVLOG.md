# Windward Ledger — Devlog

## v0.3.0 — M3 feel & juice (2026-12-04)

M3 verifies the full feedback tier per event and closes the dead-event gaps. Every event (tack, sail, delivery, denied in-irons/reef/island/edge, voyage clear, out-of-turns fail, restart) fires its bundle — sound, particles, trauma shake, flash, number pop and hit-stop per tier — in the same tick as the input, now asserted deterministically in the render check (synchronous hook calls read the live anim + trauma before any frame passes). New feel work: a denied sail lunges a quarter-cell toward the square it tried to enter and recoils (a post-action cue that shows what blocked it by motion — never an oracle, it fires only after the turn is spent); the hull heels dynamically into a sail and swings through a tack instead of leaning statically; the sail shivers as it fills during tack/sail; a wake ripple marks the push-off as well as the arrival; the score readout pulses with each delivery and the turns readout pulses as the budget runs low; the generative music gains a low keel note from the second delivery. Motion-sequence captures (sail tween + denied lunge, frame-pinned) plus a fail-state shot join the screenshot sweep. No sim changes; pars, budgets and saves untouched.

## v0.2.5 — Exact cell reading (2026-12-04)

The v0.2.4 re-playtest of Voyage 12 was still NO-GO, though its central claims (a hidden port order, diagonal slides, silent denials) were refuted against the shipped sim — deliveries are an unordered set, the sim moves exactly one cell or names the denial. The genuine residual friction was cell reading from a tilted, scaled view: the playtester read the 12×9 chart as 11×6 and miscounted rows. v0.2.5 makes cell reading exact instead of counted: the chart edges are engraved with coordinates (columns A–L west→east, rows 1–9 north→south), a faint checker shading separates adjacent squares, a flat amber 1×1 cell-square tracks the boat's logical cell (grid-aligned, never rotating with the bow, raised above dock height so it reads on port cells), and the chart panel names the current cell in text ("Cell F9"). No sim changes; pars, budgets and saves untouched.

## v0.2.4 — Cell-reading polish (2026-12-04)

The v0.2.3 re-playtest cleared Voyage 12 (attempt 2, 28/29 turns, Rank B) and confirmed the chart grid is now stable and unified — but still NO-GO on cell reading: the heading arrow overshot its target square by ~2 cells, port/island discs spanned more than one square, and the denial reason vanished from the chart panel the moment the player tacked to respond to it. v0.2.4 shortens the arrow so its tip sits ~1 cell ahead, shrinks port rings and island sand inside their squares, and keeps the denial text on the panel through tacks until the next successful sail. No sim changes.

## v0.2.3 — Chart grid alignment fix (2026-12-04)

The v0.2.2 re-playtest of Voyage 12 was still NO-GO, and this time the claims checked out against the code — twice over. First, the painted chart grid in the water texture did not align with the true sea cells: it spanned 82% of the 15.5-unit water plane, making each painted square 1.059 world units wide against true 1.0-unit cells, so gridlines drifted ±0.35 cell at the east/west edges. Second and worse, the render loop scrolled the water texture (`offset.x = (t*0.004)%1`) for a water-drift effect: within a minute the painted grid had slid ~4 world units under the fixed ports and reefs and wrapped into two partial panels — exactly the "ports offset from their discs / chart splits into two pages / boundaries shift between frames" the playtesters reported. Short voyages played quickly (V1, V7) passed because the drift was still small; the long V12 attempts ran into it at full strength. v0.2.3 aligns the texture grid exactly to the cell boundaries (west edge 1.75/15.5, cell 1/15.5; north edge 1.25/11.5, cell 1/11.5) and removes the texture scroll entirely — the chart is the player's cell reference and must never move. No sim changes; pars, budgets and saves untouched.

## v0.2.2 — M2 Voyage 12 softening (2026-12-04)

The v0.2.1 re-playtest of Voyage 12 (Grand Ledger) was still NO-GO: port cells merged with the dock visual, the northmost-row port was ambiguous under the tilted camera, and reef cul-de-sacs punished exploration. v0.2.2 rebuilds the finale chart — home moves to the southern dock, the five ports sit at the four corners plus the mid-chart harbour (no northmost-row port, no adjacent ports), and the reef teeth become four mid-chart reefs with two islands that route without trapping. Solver par 25 (budget 29), still strictly increasing over Voyage 11's 23, par score unchanged at 3900 so saves carry over. The boat's cell ring now clears the hull and floats above dock height; undelivered port rings are wider than the dock and pulse lamp-amber. A render-check assertion now proves the denial text clears on the next successful sail (no stale text).

## v0.2.1 — M2 voyage craft (2026-12-04)

Twelve voyages, one difficulty curve. M2 expands the chart from 3 voyages to **12 hand-crafted voyages** with solver-certified pars in a strictly increasing sequence — 7, 9, 11, 14, 17, 18, 19, 20, 21, 22, 23, 26 turns — so each voyage is provably a longer sail than the last, with no cliff (largest step +3). Every voyage has its own identity: layout, port count (1 → 5), wind (all eight compass directions appear), and the sailing problem it teaches — downwind run, upwind beat, reef slalom, iron-wind beat, reef-wall gaps, crosswind island work, quartering sea, long beat, harbour-order planning, and the five-port Grand Ledger finale.

**Voyage 1 retuned:** the M1 teaching run (par 13) was longer than Voyage 2 (par 9), which broke the difficulty curve. Voyage 1 now sails a shorter two-port downwind run (par 7, budget 10) — same lesson (sail + tack at first contact, never into the wind on the intended route), still impossible to fluke: random tack/sail clears 0/50, straight-line never-tack fails. Existing saves still load; best scores on Voyage 1 carry over (par score unchanged at 2300).

**M4 seeds planted:** every port on all 12 voyages carries buy/sell prices for grain, timber and spice with real spreads (buy-low/sell-high routes exist on every chart); reef gates and upwind legs mark the routes that veering winds and storm timing will later reward. Trading and weather stay locked behind the "?" chart slots until M4.

**Tests:** smoke 255/255 (incl. new gates: pars strictly increase, no voyage starts in irons); bot all gates on all 12 (solver clears at par via public tack/sail; random 0/50 everywhere; straight-line fails everywhere; no-input never clears). Headless render check + size sweep + live FUN playtest results in the milestone log.

**v0.2.1 readability fix:** the live FUN playtest cleared Voyages 1 and 7 (GO) but Voyage 12 was NO-GO — fighting the visuals, not the wind (off-by-one rows, sail edge-on on N/S headings, hint gone after ~10s). Fixes: brighter pulsing cell ring, stronger chart grid, lamp-amber mast pennant so the boat reads on every heading, taller heading arrow, persistent CHART NOTE hint on the chart panel, backdrop islands grounded. Re-playtest of Voyage 12 follows.

**Next:** M3 — feel & juice (full feedback tier per event, HUD readout, music lift).

## v0.1.1 — M1 core (local build, 2026-12-04)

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
