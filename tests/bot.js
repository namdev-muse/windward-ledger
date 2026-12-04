// Windward Ledger v0.2.5 — bot harness (anti-slop gates).
// Run: node tests/bot.js
//
// Gates:
//  - Solver (0-1 BFS over x/z/heading/deliveredMask) clears all 12
//    voyages in exactly par turns, replayed through the public
//    tack/sail inputs — reading the wind is provably the skill.
//  - Random tack/sail bot (flails: random tacks and sails until the
//    budget is spent, 50 seeds per voyage) clears 0/50 on every
//    voyage: flailing is not sailing. Budgets sit at par+3/par+4.
//  - Straight-line bot (never tacks, sails the start heading until
//    the voyage ends) FAILS all 12 voyages: voyage 1's two ports sit
//    off the start row (tacks required — a pure straight teaching
//    line was provably fluke-winnable by random drift, 3/50, so the
//    teaching run keeps two downwind ports instead), voyage 2 needs
//    upwind tacking, voyage 3 needs reef routing. One heading
//    cannot sail any of them.
//  - No-input bot (never sails / tacks forever) never clears.
import {
  VOYAGES, startVoyage, solveVoyage, tack, sail,
  deliveriesMade, mulberry32,
} from '../physics.js';

let failed = 0;
function check(name, cond, extra) {
  if (cond) console.log('  PASS ' + name);
  else { failed++; console.error('  FAIL ' + name + (extra !== undefined ? ' — ' + extra : '')); }
}

// Replay solver actions through the public inputs.
function playActions(sim, actions) {
  for (const a of actions) {
    const out = a.type === 'tack' ? tack(sim, a.dir) : sail(sim);
    if (a.type === 'tack' && out !== 'ok') return out;
    if (a.type === 'sail' && out !== 'ok') return out;
    if (sim.phase !== 'sailing') break;
  }
  sim.events.length = 0;
  return 'ok';
}

// ---------------------------------------------------------------- solver gate
for (const voyage of VOYAGES) {
  const t0 = Date.now();
  const sol = solveVoyage(voyage);
  check(`voyage ${voyage.id} ${voyage.name}: solver certifies par ${voyage.par}`,
    sol.cleared && sol.turns === voyage.par,
    `turns=${sol.turns} cleared=${sol.cleared}`);
  const sim = startVoyage(voyage.id, 1);
  const out = playActions(sim, sol.actions);
  check(`voyage ${voyage.id}: solver route replayed via public tack/sail clears the voyage`,
    out === 'ok' && sim.phase === 'won',
    `out=${out} phase=${sim.phase} delivered=${deliveriesMade(sim)}/${voyage.deliveries.length}`);
  check(`voyage ${voyage.id}: replay uses exactly par turns`,
    sim.turnsUsed === voyage.par, `used=${sim.turnsUsed}`);
  console.log(`    (solver ${Date.now() - t0}ms, score ${sim.score}, route ${sol.actions.map((a) => a.type === 'tack' ? ('T' + (a.dir > 0 ? '+' : '-')) : 'S').join(' ')})`);
}

// ---------------------------------------------------------------- no-input
for (const voyage of VOYAGES) {
  const idle = startVoyage(voyage.id, 1);
  check(`voyage ${voyage.id}: no-input bot (never sails) never clears`,
    idle.phase === 'sailing' && deliveriesMade(idle) === 0);
  const spinner = startVoyage(voyage.id, 1);
  for (let i = 0; i < 40; i++) tack(spinner, i % 2 === 0 ? 1 : -1);
  check(`voyage ${voyage.id}: tack-only bot (never sails) never clears`,
    spinner.phase === 'sailing' && deliveriesMade(spinner) === 0 && spinner.turnsUsed === 0);
}

// ---------------------------------------------------------------- random tack/sail
for (const voyage of VOYAGES) {
  let wins = 0;
  const SEEDS = 50;
  for (let s = 0; s < SEEDS; s++) {
    const rng = mulberry32(41000 + s * 197 + voyage.id * 23);
    const sim = startVoyage(voyage.id, 1);
    let guard = 0;
    while (sim.phase === 'sailing' && guard++ < 600) {
      if (rng() < 0.5) tack(sim, rng() < 0.5 ? -1 : 1);
      else sail(sim);
    }
    if (sim.phase === 'won') wins++;
  }
  check(`voyage ${voyage.id}: random tack/sail bot clears 0/${SEEDS}`, wins === 0, `wins=${wins}`);
}

// ---------------------------------------------------------------- straight-line (never tack)
for (const voyage of VOYAGES) {
  const sim = startVoyage(voyage.id, 1);
  let guard = 0;
  while (sim.phase === 'sailing' && guard++ < 100) sail(sim);
  check(`voyage ${voyage.id}: straight-line (never-tack) bot FAILS`,
    sim.phase !== 'won', `phase=${sim.phase} delivered=${deliveriesMade(sim)}/${voyage.deliveries.length} at ${sim.x},${sim.z}`);
}

if (failed > 0) { console.error(`bot: ${failed} failure(s)`); process.exit(1); }
console.log('bot: all gates pass');
