# Windward Ledger

A 3D tacking-and-trading voyage puzzle built with Three.js, set on a parchment-chart sea of bleached canvas, tarred oak and sea-glass green. Tap **TACK ◀ / TACK ▶** to turn the bow in discrete 45° steps (8 headings), tap **SAIL** to move one cell on your heading, and make every delivery before your turns run out. The wind blows one way all voyage — sail exactly against it and you sit **in irons**. Reading the wind is the skill.

**Status: v0.3.0 — M3 feel & juice, live.** 12 hand-crafted voyages with solver-certified pars in a strictly increasing difficulty curve (7 → 25 turns), a deterministic sailing sim, the in-irons wind rule, reef/island/edge denials that always name their reason, and two depth systems **seeded but locked**: a cargo trade economy (port buy/sell prices, hold weight capacity, ledger gold) and weather (veering wind schedule + storm push) — both defined and unit-tested in `physics.js`, shown as locked "?" slots on the chart panel, and landed properly in M4. Plus: a live animated menu (demo boat sailing behind the panels), a custom parchment chart UI kit with a wind compass, Web Audio synth (sail flap, water, delivery bell, denied thud) with generative music, feedback bundles per event (every event fires sound + particles + shake + flash/pop per tier in the same tick as the input; a denied sail lunges toward the blocking square and recoils; the hull heels dynamically and the sail shivers as it fills; wake ripples mark push-off and arrival; the generative music gains a keel note as deliveries mount), accessibility toggles and an FPS guard. The chart itself is lettered **A–L** (west→east) and numbered **1–9** (north→south) on its edges, with an amber cell-square under the boat and a **Cell** readout on the chart panel, so any square can be named exactly.

![Menu](docs/screenshots/menu-1280x720.png)
![Gameplay](docs/screenshots/gameplay-1280x720.png)

## How to play

- **Tack** (TACK ◀ / TACK ▶ buttons, A / D, or ← / →): turns the bow 45°. Tacking is **free** — it never spends a turn. The brass arrow ahead of the boat shows your current heading only, never a route.
- **Sail** (SAIL button or Space): moves one cell on your heading and spends **one turn**. Visit every **delivery port** (lamp-lit docks) within the turn budget to clear the voyage.
- **Wind**: each voyage has a fixed wind direction (chart compass). Sailing with your heading **exactly opposite the wind** is *in irons* — no movement, turn spent, reason named. To travel upwind, **tack**: zigzag on the diagonals either side of the wind. The sail fills downwind and luffs head-to-wind, so the boat itself tells you your point of sail.
- **Reefs, islands, chart edge**: sailing into any of them spends the turn and names the reason — never silence.
- **Restart** (button or R) returns to the home port with a full budget; failure is cheap. There is **no route preview** and no arrival predictor.
- Score: 1000 for the clear, 500 per delivery, 100 per unused turn. Best score and rank (S/A/B) are saved per voyage; clearing unlocks the next.
- **Locked in this build**: the cargo hold and weather glass ("?" slots on the chart panel). Port prices, hold capacity, veering winds and storm push already exist in the sim and are unit-tested; trading and weather voyages arrive in M4.

## Voyages (12 voyages, M2)

| # | Voyage | Ports | Turns | Par | Wind | Identity |
|---|--------|-------|-------|-----|------|----------|
| 1 | First Crossing | 2 | 10 | 7 | East | Downwind teaching run — jog NE then SE; sail + tack taught at first contact |
| 2 | Beat to Windward | 1 | 12 | 9 | East | The port lies dead upwind — zigzag NW/SW to beat westward |
| 3 | Reef Slalom | 1 | 15 | 11 | South | Dense reef field + island; weave NE/E through the gates |
| 4 | Iron Wind | 2 | 18 | 14 | West | Due east is in irons — beat NE/SE to both eastern harbours |
| 5 | Southing | 2 | 21 | 17 | North | Due south is in irons — tack around a reef wall to the southern ports |
| 6 | Three Lamps | 3 | 22 | 18 | South | Reef wall with two gaps bars the north; thread a gap on NE/NW tacks |
| 7 | Crosswind | 3 | 23 | 19 | South-east | NW is in irons; work west around the island cross |
| 8 | Quartering Sea | 3 | 24 | 20 | North-east | SW is in irons; quarter south, then run the southern shore |
| 9 | Long Beat | 3 | 25 | 21 | South-west | NE is in irons; the long beat to the far corner decides it |
| 10 | Four Harbours | 4 | 26 | 22 | West | Every east leg is a beat; plan the harbour order first |
| 11 | Ledger Run | 5 | 27 | 23 | North-west | SE is in irons; five ports around two islands |
| 12 | Grand Ledger | 5 | 29 | 25 | South | The grand tour — four corner ports + mid-chart harbour from the southern home dock; north legs are beats |

Pars are certified by a 0-1 BFS solver over (x, z, heading, deliveredMask) — tack edges cost 0 turns, sail edges cost 1 — and replayed through the public `tack`/`sail` inputs in the bot harness. Budgets sit at par+3/par+4 so random tack/sail play cannot flail into a win (verified 0/50 random wins on all 12 voyages; straight-line never-tack play fails all 12). A pure straight-line teaching voyage was tried first and **rejected**: with free tacks, random drift cleared it 3/50 — so Voyage 1 keeps two downwind ports that still teach the verb but cannot be stumbled through. Every port carries buy/sell prices for grain, timber and spice (the M4 trading seed), and reef gates / upwind legs plant the routes that veering winds and storm timing will later reward.

## Sailing rules (documented, deterministic)

- Tacking turns the heading 45° to port (−1) or starboard (+1); it never spends a turn. Every **sail attempt** spends one turn, moved or denied.
- Heading exactly opposite the wind = **in irons**: no movement. Every other heading sails one cell.
- Reefs, islands and the chart edge block movement; the denial is always named.
- Landing on a delivery port makes that delivery. All deliveries within budget = cleared; budget spent first = failed (instant restart).
- No oracle: no route preview, no arrival predictor. The heading arrow and the sail's fill are feedback, not prediction.
- Seeded M4 rules (locked): cargo weight over hold capacity cannot sail; storm turns push the boat one cell downwind after a sail; the wind veers on a per-voyage schedule.

## Design rules

- **One verb: sail.** Discrete taps only, never holds — so tap-only playtest tooling can genuinely play it.
- **Teach at first contact**: Voyage 1 teaches sail + tack downwind, Voyage 2 teaches upwind beating, Voyage 3 teaches reef routing. One-line hint per voyage; failure is cheap.
- **Every denied input names its reason** (in irons, reef, island, edge…) — never silence.
- Deterministic sim: pure sailing rules in `physics.js`, no randomness.

## Tech

- Three.js 0.160.0 via import map (pinned CDN module), no build step, static files.
- `physics.js` is a pure, deterministic simulation core (no DOM/Three.js). `game.js` is the presentation layer (rendering, input, audio, feel, screen stack).
- Web Audio synth SFX (tack click, sail flap + water, delivery bell, denied thud, clear chime) + generative music that lifts as deliveries are made. Every event fires its feedback bundle — sound, particles, trauma shake, flash, number pop, hit-stop, plus a wake ripple per sail. Accessibility toggles: shake %, reduce flashing, text size, high contrast, plus a performance readout and an FPS guard.
- Look: bleached canvas sail with an inked compass mark, tarred-oak hull, sea-glass water over a parchment chart grid, sand-and-palm islands, foam-ringed reefs, lamp-lit docks, ACES tone mapping, a shadow-casting sun, fog for depth only. Custom parchment/ink/rope UI kit with engraved serif type. No neon glow anywhere.

## Tests

```sh
npm test            # smoke + bot gates
npm run smoke       # sim rules: tack/sail, in-irons, reef/island/edge
                    # denials, deliveries, budget fail, score/rank/save,
                    # par certification, seeded cargo economy + weather
                    # (veer/storm/overload), feedback bundles, version 0.3.0
npm run bot         # anti-slop gates: solver clears all 12 in par via
                    # public tack/sail; random tack/sail 0/50; straight-
                    # line (never tack) fails all 12; no-input never clears
npm run render-check  # headless Chromium: menu over live demo, real
                      # button/key play clears voyage 1, denied names
                      # reason, M3 same-tick bundles + fail state,
                      # ?voyage=2, FPS guard, portrait
npm run screenshots   # size sweep 1280x720 / 2560x1080 / 1080x2340
                      # + M3 motion sequence (sail tween, denied lunge)
npm run serve         # local server on port 8953
```

## Playtest path (not in the player UI)

- `?voyage=N` jumps straight into voyage N; `?unlock=1` unlocks all voyages; `?seed=N` fixes the run seed.
- `window.__ledger` exposes `version`, `state`, `voyages()`, `solution(n)`, `startVoyage(n)`, `tack(dir)`, `sail()`, `restart()`, `info()`, `feel()`, `audio()`, `fps()`, `cellScreen(x,z)` for tests and playtests.

## Known issues (v0.3.0, M3)

- **M3 is feel & juice.** Cargo trading + veering/storm weather are M4, the PEAK presentation pass is M5.
- **Cargo + weather are locked.** The economy and weather rules are sim-tested seeds only; M4 unlocks trading and veering-wind voyages. The chart panel shows them as "?" slots that name their lock when tapped.
- **No selective bloom yet.** M1 uses ACES + shadows + fog; the PEAK presentation pass (bloom, layered world, showpiece menu polish) is M5.
- **Software-rendered test browsers run slowly** under swiftshader; the FPS guard steps render scale down to compensate. Real-GPU play is unaffected.
- **Portrait framing.** On tall phone aspect ratios the 12-wide chart fits the width, leaving vertical bands above/below — a geometry limit of fitting a wide chart in a narrow viewport.

## License

MIT — see [LICENSE](LICENSE).
