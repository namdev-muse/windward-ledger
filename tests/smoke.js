// Windward Ledger v0.3.0 — smoke tests for the pure sim (physics.js).
// Run: node tests/smoke.js
import {
  VERSION, GRID_W, GRID_D, CELL, HEADINGS, HEADING_VEC,
  tackHeading, oppositeHeading, windAngleSteps, pointOfSail, isInIrons, cellKey, isBlockedCell,
  SCORE, GOODS, GOOD_TYPES, HOLD_CAPACITY, emptyCargo, cargoWeight,
  VOYAGES, voyageById, cellAt,
  windAtTurn, isStormTurn, stormPushTarget, solveVoyage,
  createSim, startVoyage, deliveriesMade, turnsLeft, liveScore, currentPointOfSail,
  tack, sail, restartVoyage, step, rankFor,
  marketAt, buyCargo, sellCargo,
  defaultSave, serializeSave, parseSave, recordBest, isVoyageUnlocked,
  FEEDBACK, FEEDBACK_TIERS, FEEDBACK_LAYERS,
} from '../physics.js';

let passed = 0;
let failed = 0;
function check(name, cond, extra) {
  if (cond) { passed++; console.log('  PASS ' + name); }
  else { failed++; console.error('  FAIL ' + name + (extra !== undefined ? ' — ' + extra : '')); }
}

console.log('smoke: Windward Ledger ' + VERSION);
check('version is 0.3.0', VERSION === '0.3.0', VERSION);
check('12 voyages defined (M2)', VOYAGES.length === 12);
check('voyage ids run 1..12 in order', VOYAGES.every((v, i) => v.id === i + 1),
  VOYAGES.map((v) => v.id).join(','));
check('voyage names are distinct', new Set(VOYAGES.map((v) => v.name)).size === VOYAGES.length);
check('grid is 12x9', GRID_W === 12 && GRID_D === 9);
check('budgets sit at par+3/par+4 (random play cannot flail into a win)',
  VOYAGES.every((v) => v.budget === v.par + 3 || v.budget === v.par + 4),
  VOYAGES.map((v) => `${v.budget} vs par ${v.par}`).join(' '));
check('every par is > 1 (no one-sail voyage)', VOYAGES.every((v) => v.par > 1));
check('voyage 1 has 2 delivery ports, voyages 2-3 have 1 (two-port teaching run resists random drift)',
  VOYAGES[0].deliveries.length === 2 && VOYAGES[1].deliveries.length === 1 && VOYAGES[2].deliveries.length === 1);
check('voyage 1 has no reefs or islands (teaching voyage)',
  !VOYAGES[0].grid.join('').includes(CELL.REEF) && !VOYAGES[0].grid.join('').includes(CELL.ISLAND));
check('voyage 3 has a reef field + an island',
  VOYAGES[2].grid.join('').includes(CELL.REEF) && VOYAGES[2].grid.join('').includes(CELL.ISLAND));
check('voyage 2 delivery lies upwind (west of home, wind toward E)',
  VOYAGES[1].windDir === 'E' && VOYAGES[1].deliveries[0].x < VOYAGES[1].home.x);
check('parScore = clear + deliveries + unused-turn bonus at par',
  VOYAGES.every((v) => v.parScore === SCORE.clear + v.deliveries.length * SCORE.delivery + (v.budget - v.par) * SCORE.turnBonus),
  VOYAGES.map((v) => v.parScore).join(','));
check('solver pars strictly increase across the 12 voyages (M2 difficulty curve)',
  VOYAGES.every((v, i) => i === 0 || v.par > VOYAGES[i - 1].par),
  VOYAGES.map((v) => v.par).join(','));
check('no voyage starts in irons (first sail always works)',
  VOYAGES.every((v) => !isInIrons(v.startHeading, v.windDir)),
  VOYAGES.map((v) => `${v.startHeading}/${v.windDir}`).join(' '));

for (const v of VOYAGES) {
  check(`voyage ${v.id} ${v.name}: grid rows are ${GRID_D} x ${GRID_W}`,
    v.grid.length === GRID_D && v.grid.every((row) => row.length === GRID_W),
    v.grid.map((r) => r.length).join(','));
  check(`voyage ${v.id}: exactly one home port`,
    v.grid.join('').split('').filter((ch) => ch === CELL.HOME).length === 1 && v.home !== null);
  check(`voyage ${v.id}: only known cell chars`,
    v.grid.join('').split('').every((ch) => Object.values(CELL).includes(ch)));
  check(`voyage ${v.id}: deliveries parsed with indices`,
    v.deliveries.every((d, i) => d.index === i && cellAt(v, d.x, d.z) === CELL.DELIVERY));
  check(`voyage ${v.id}: home parsed, start heading + wind are valid headings`,
    cellAt(v, v.home.x, v.home.z) === CELL.HOME && HEADINGS.includes(v.startHeading) && HEADINGS.includes(v.windDir));
  const sim = createSim(v, 1);
  check(`voyage ${v.id}: starting state is sailing at home, NOT won (no-input loses)`,
    sim.phase === 'sailing' && sim.x === v.home.x && sim.z === v.home.z &&
    deliveriesMade(sim) === 0 && sim.turnsUsed === 0);
  check(`voyage ${v.id}: boat starts on the start heading, wind from the schedule`,
    sim.heading === v.startHeading && sim.windDir === v.windDir);
  const sol = solveVoyage(v);
  check(`voyage ${v.id}: solver clears in exactly par (${v.par}) turns`,
    sol.cleared && sol.turns === v.par, `turns=${sol.turns} cleared=${sol.cleared}`);
  check(`voyage ${v.id}: solver actions are tack/sail only, sails == par`,
    sol.actions.every((a) => a.type === 'tack' || a.type === 'sail') &&
    sol.actions.filter((a) => a.type === 'sail').length === v.par);
  check(`voyage ${v.id}: solver route fits the budget`, sol.turns <= v.budget);
  check(`voyage ${v.id}: markets cover home + every delivery port (M4 seed)`,
    !!marketAt(v, v.home.x, v.home.z) && v.deliveries.every((d) => !!marketAt(v, d.x, d.z)));
  check(`voyage ${v.id}: fixed wind schedule, no storms yet (M4 lands veering/storms)`,
    v.weather.schedule.length === 1 && v.weather.storms.length === 0 &&
    windAtTurn(v, 0) === v.windDir && windAtTurn(v, 99) === v.windDir && !isStormTurn(v, 3));
}
check('voyageById finds voyage 2', voyageById(2) && voyageById(2).id === 2);
check('voyageById returns null for a bad id', voyageById(99) === null);
check('startVoyage rejects unknown voyage', startVoyage(999) === null);
check('cellAt is null out of bounds', cellAt(VOYAGES[0], -1, 0) === null && cellAt(VOYAGES[0], 12, 0) === null);
check('reefs and islands are blocked, water/ports are not',
  isBlockedCell(CELL.REEF) && isBlockedCell(CELL.ISLAND) &&
  !isBlockedCell(CELL.WATER) && !isBlockedCell(CELL.HOME) && !isBlockedCell(CELL.DELIVERY));

// --- headings, tacking, wind -------------------------------------------------------
check('8 headings in clockwise order N..NW', HEADINGS.join(',') === 'N,NE,E,SE,S,SW,W,NW');
check('heading vectors are unit/diagonal steps',
  HEADINGS.every((h) => Math.abs(HEADING_VEC[h].x) <= 1 && Math.abs(HEADING_VEC[h].z) <= 1 &&
    (HEADING_VEC[h].x !== 0 || HEADING_VEC[h].z !== 0)));
check('tack +1 turns 45° clockwise (starboard)', tackHeading('N', 1) === 'NE' && tackHeading('E', 1) === 'SE' && tackHeading('NW', 1) === 'N');
check('tack -1 turns 45° counter-clockwise (port)', tackHeading('N', -1) === 'NW' && tackHeading('E', -1) === 'NE');
check('8 tacks in one direction return to the same heading', (() => {
  let h = 'E';
  for (let i = 0; i < 8; i++) h = tackHeading(h, 1);
  return h === 'E';
})());
check('opposite heading is 180° away', oppositeHeading('E') === 'W' && oppositeHeading('NE') === 'SW' && oppositeHeading('S') === 'N');
check('wind angle steps: 0 downwind, 4 head-to-wind',
  windAngleSteps('E', 'E') === 0 && windAngleSteps('W', 'E') === 4 && windAngleSteps('N', 'E') === 2);
check('points of sail are named', pointOfSail('E', 'E') === 'running' && pointOfSail('W', 'E') === 'in-irons' &&
  pointOfSail('NW', 'E') === 'close-hauled' && pointOfSail('N', 'E') === 'beam-reach' && pointOfSail('NE', 'E') === 'broad-reach');
check('in irons only exactly opposite the wind',
  isInIrons('W', 'E') && !isInIrons('NW', 'E') && !isInIrons('SW', 'E') && !isInIrons('E', 'E'));

// --- tack / sail rules + named denials ----------------------------------------------
{
  const sim = startVoyage(1, 1);
  check('tack turns the bow and spends no turn',
    tack(sim, 1) === 'ok' && sim.heading === 'SE' && sim.turnsUsed === 0);
  check('tack pushes a tack event', sim.events.some((e) => e.type === 'tack'));
  check('tack back restores the heading', tack(sim, -1) === 'ok' && sim.heading === 'E');
  check('tack with a bad direction is denied by name (baddir)',
    tack(sim, 0) === 'baddir' && sim.lastDenied === 'baddir' && sim.heading === 'E');
  check('denials push denied events', sim.events.some((e) => e.type === 'denied'));
  check('sail downwind moves one cell and spends one turn',
    sail(sim) === 'ok' && sim.x === 2 && sim.z === 4 && sim.turnsUsed === 1);
  check('sail pushes a moved sail event',
    sim.events.some((e) => e.type === 'sail' && e.moved === true));
  check('turnsLeft tracks the budget', turnsLeft(sim) === sim.voyage.budget - 1);
}
{
  // In irons: voyage 2, wind toward E, heading W must not move.
  const sim = startVoyage(2, 1);
  sim.heading = 'W';
  const x0 = sim.x;
  check('sailing into the wind is denied by name (inirons)',
    sail(sim) === 'inirons' && sim.lastDenied === 'inirons');
  check('in irons: boat stays, turn is spent', sim.x === x0 && sim.turnsUsed === 1 && sim.phase === 'sailing');
  check('in irons pushes a denied sail event',
    sim.events.some((e) => e.type === 'sail' && e.moved === false && e.reason === 'inirons'));
  // One tack off the wind and the boat sails again.
  tack(sim, 1); // W -> NW
  check('tacking off the wind lets the boat sail (NW close-hauled)',
    sim.heading === 'NW' && sail(sim) === 'ok' && sim.x === x0 - 1);
  check('currentPointOfSail reads close-hauled', currentPointOfSail(sim) === 'close-hauled');
}
{
  // Reef + island + edge denials on voyage 3.
  const sim = startVoyage(3, 1);
  // Home (1,7) heading NE targets (2,6) which is a reef.
  check('sailing onto a reef is denied by name (reef)',
    sim.heading === 'NE' && sail(sim) === 'reef' && sim.x === 1 && sim.z === 7 && sim.turnsUsed === 1);
  // Island at (6,4): stand west of it heading E.
  sim.x = 5; sim.z = 4; sim.heading = 'E';
  check('sailing onto an island is denied by name (island)',
    sail(sim) === 'island' && sim.x === 5 && sim.z === 4);
  // Edge: stand at the east edge heading E.
  sim.x = 11; sim.z = 4; sim.heading = 'E';
  check('sailing off the chart is denied by name (edge)',
    sail(sim) === 'edge' && sim.x === 11 && sim.z === 4);
  check('every blocked sail spent its turn', sim.turnsUsed === 3);
}
{
  // Deliveries + clear + score on voyage 1 (solver route via public inputs).
  const sim = startVoyage(1, 1);
  const sol = solveVoyage(sim.voyage);
  const play = (a) => { if (a.type === 'tack') tack(sim, a.dir); else sail(sim); };
  // Play up to just before the final sail: one port made, still sailing.
  let sailsSeen = 0;
  for (const a of sol.actions) {
    if (a.type === 'sail') sailsSeen++;
    if (a.type === 'sail' && sailsSeen === sol.turns) break;
    play(a);
  }
  check('one delivery made before the final sail, still sailing',
    deliveriesMade(sim) === 1 && sim.phase === 'sailing');
  const lastSail = sol.actions[sol.actions.length - 1];
  play(lastSail);
  check('the final sail lands on the second port and clears',
    sim.phase === 'won' && deliveriesMade(sim) === 2);
  check('delivery events name the tally (1/2 then 2/2)',
    sim.events.some((e) => e.type === 'delivery' && e.made === 1 && e.total === 2) &&
    sim.events.some((e) => e.type === 'delivery' && e.made === 2 && e.total === 2));
  check('clear names its score parts', sim.scoreParts && sim.scoreParts.clear === SCORE.clear);
  check('score parts sum to the score',
    sim.scoreParts.play + sim.scoreParts.clear + sim.scoreParts.turns === sim.score,
    JSON.stringify(sim.scoreParts) + ' vs ' + sim.score);
  check('delivery points banked in play score', sim.scoreParts.play === 2 * SCORE.delivery);
  check('unused turns pay the turn bonus',
    sim.scoreParts.turns === turnsLeft(sim) * SCORE.turnBonus);
  check('a par clear ranks S', rankFor(sim) === 'S', `score=${sim.score} parScore=${sim.voyage.parScore} turns=${sim.turnsUsed}`);
  check('inputs after the win are denied by name (over)',
    sail(sim) === 'over' && tack(sim, 1) === 'over');
  check('liveScore mirrors the sim score', liveScore(sim) === sim.score && liveScore(null) === 0);
}
{
  // Budget exhaustion fails the voyage; restart is instant and free.
  const sim = startVoyage(1, 1);
  sim.heading = 'W'; // in irons every sail (wind toward E) — burns turns in place
  for (let i = 0; i < sim.voyage.budget; i++) sail(sim);
  check('spending the whole budget without deliveries fails the voyage',
    sim.phase === 'failed' && deliveriesMade(sim) === 0);
  check('failed event names the tally',
    sim.events.some((e) => e.type === 'failed' && e.made === 0 && e.total === 2));
  check('sailing after failure is denied by name (over)', sail(sim) === 'over');
  check('restart returns to home, full budget, sailing',
    restartVoyage(sim) === 'ok' && sim.phase === 'sailing' && sim.turnsUsed === 0 &&
    sim.x === sim.voyage.home.x && sim.heading === sim.voyage.startHeading && deliveriesMade(sim) === 0);
  check('restart pushes a restart event', sim.events.some((e) => e.type === 'restart'));
  check('rank is null when not won', rankFor(sim) === null);
}
{
  const mk = (used, score) => {
    const s = startVoyage(1, 1);
    s.phase = 'won';
    s.turnsUsed = used;
    s.score = score;
    return s;
  };
  check('rank S needs par turns + par score', rankFor(mk(7, 2300)) === 'S');
  check('rank A at par+2 turns', rankFor(mk(9, 2300)) === 'A');
  check('rank B beyond par+2 turns', rankFor(mk(10, 2300)) === 'B');
  check('rank A (not S) at par turns but under par score', rankFor(mk(7, 1000)) === 'A');
}
{
  // Clock runs only while sailing.
  const sim = startVoyage(1, 1);
  step(sim, 0.5); step(sim, 0.5);
  check('sailing clock advances', sim.time > 0.4 && sim.time <= 1.0, `time=${sim.time}`);
  for (const a of solveVoyage(sim.voyage).actions) { if (a.type === 'tack') tack(sim, a.dir); else sail(sim); }
  const t0 = sim.time;
  step(sim, 0.5);
  check('clock stops after the win', sim.time === t0);
}
{
  // Determinism: identical inputs -> identical events.
  const run = () => {
    const sim = startVoyage(3, 7);
    const sol = solveVoyage(sim.voyage);
    for (const a of sol.actions) { if (a.type === 'tack') tack(sim, a.dir); else sail(sim); }
    return JSON.stringify(sim.events) + '|' + sim.score + '|' + sim.phase;
  };
  check('sailing sim is deterministic for identical inputs', run() === run());
  check('solver replay wins voyage 3 through public inputs', run().endsWith('|won'));
}

// --- save round-trip + unlock bookkeeping --------------------------------------------
{
  const save = defaultSave();
  check('default save unlocks voyage 1 only', isVoyageUnlocked(save, 1) && !isVoyageUnlocked(save, 2));
  check('default save shape is {version:1, best:{}, unlocked:1, gold:0, settings}',
    save.version === 1 && typeof save.best === 'object' && save.unlocked === 1 && save.gold === 0 && save.settings.volume === 60);
  recordBest(save, 1, { won: true, score: 1800, time: 60, rank: 'S' });
  check('recordBest banks the best score + rank', save.best[1].score === 1800 && save.best[1].rank === 'S');
  check('recordBest unlocks voyage 2 on a clear', isVoyageUnlocked(save, 2));
  recordBest(save, 1, { won: false, score: 100, time: 10, rank: null });
  check('a worse score never erases the best', save.best[1].score === 1800);
  const rt = parseSave(serializeSave(save));
  check('save round-trips through JSON', rt.best[1].score === 1800 && rt.unlocked === 2 && rt.best[1].rank === 'S');
  check('parseSave survives garbage', parseSave('not json').unlocked === 1);
  check('parseSave tolerates a missing settings block', parseSave('{"unlocked":2}').settings.volume === 60);
  check('parseSave clamps unlocked to the voyage count', parseSave('{"unlocked":99}').unlocked === 12);
  check('parseSave migrates a save without gold (M4 seed)', parseSave('{"unlocked":2}').gold === 0);
}

// --- M4 seed: cargo trade economy (locked in M1) -------------------------------------
{
  check('goods have names + weights, hold capacity is 10',
    GOOD_TYPES.length === 3 && GOODS.grain.weight === 1 && GOODS.timber.weight === 2 && HOLD_CAPACITY === 10);
  check('empty cargo weighs nothing', cargoWeight(emptyCargo()) === 0);
  check('cargo weight sums qty x weight', cargoWeight({ grain: 2, timber: 3, spice: 1 }) === 2 + 6 + 1);
  // Locked by default: every trade names its denial.
  const locked = startVoyage(1, 1, { gold: 100 });
  check('M4 seed: buying while locked is denied by name (locked)', buyCargo(locked, 'grain') === 'locked');
  check('M4 seed: selling while locked is denied by name (locked)', sellCargo(locked, 'grain') === 'locked');
  check('M4 seed: locked trades move no gold or cargo', locked.gold === 100 && cargoWeight(locked.cargo) === 0);
  // Unlocked for tests: real trade at the home port market.
  const sim = startVoyage(1, 1, { allowEconomy: true, gold: 100 });
  check('M4 seed: boat starts at a market port', !!marketAt(sim.voyage, sim.x, sim.z));
  check('M4 seed: buying spends gold and loads the hold',
    buyCargo(sim, 'grain', 3) === 'ok' && sim.cargo.grain === 3 && sim.gold === 100 - 3 * 4);
  check('M4 seed: buying a bad good is denied by name (badgood)', buyCargo(sim, 'silk') === 'badgood');
  check('M4 seed: buying a bad quantity is denied by name (badqty)', buyCargo(sim, 'grain', 0) === 'badqty');
  check('M4 seed: buying beyond gold is denied by name (poor)', buyCargo(sim, 'spice', 5) === 'poor');
  check('M4 seed: buying beyond hold weight is denied by name (full)', (() => {
    // Hold has 3 grain (weight 3); 4 timber = weight 8 -> 11 > 10.
    return buyCargo(sim, 'timber', 4) === 'full';
  })());
  check('M4 seed: selling cargo you do not carry is denied by name (nocargo)', sellCargo(sim, 'timber') === 'nocargo');
  check('M4 seed: selling pays the port sell price',
    sellCargo(sim, 'grain', 2) === 'ok' && sim.cargo.grain === 1 && sim.gold === 100 - 12 + 2 * 3);
  // Away from a port, trade is denied by name.
  sail(sim); // now at (2,4), open water, no market
  check('M4 seed: trading away from a port is denied by name (noport)', buyCargo(sim, 'grain') === 'noport');
  // Arbitrage exists: grain bought at home (4) sells higher at the north port (6).
  const homePrice = marketAt(VOYAGES[0], 1, 4).grain;
  const farPrice = marketAt(VOYAGES[0], 5, 3).grain;
  check('M4 seed: a buy-low/sell-high route exists (grain 4 -> 6)',
    homePrice.buy < farPrice.sell, `${homePrice.buy} -> ${farPrice.sell}`);
  // Overload rule: weight over capacity cannot sail (test-forced cargo).
  const heavy = startVoyage(1, 1, { cargo: { grain: 11 } });
  check('M4 seed: an overloaded boat cannot sail (overloaded, turn spent)',
    sail(heavy) === 'overloaded' && heavy.x === heavy.voyage.home.x && heavy.turnsUsed === 1);
}

// --- M4 seed: weather — veering schedule + storm push (locked in M1) -----------------
{
  const veering = {
    ...VOYAGES[0],
    weather: { schedule: [{ turn: 0, windDir: 'E' }, { turn: 3, windDir: 'S' }], storms: [{ turn: 2 }] },
  };
  check('M4 seed: wind veers on schedule (E before turn 3, S from turn 3)',
    windAtTurn(veering, 0) === 'E' && windAtTurn(veering, 2) === 'E' && windAtTurn(veering, 3) === 'S' && windAtTurn(veering, 9) === 'S');
  check('M4 seed: storm turns are named by the schedule',
    isStormTurn(veering, 2) && !isStormTurn(veering, 1) && !isStormTurn(veering, 3));
  check('M4 seed: storm push target is one cell downwind when sailable',
    (() => { const t = stormPushTarget(VOYAGES[0], 5, 4, 'E'); return t && t.x === 6 && t.z === 4; })());
  check('M4 seed: storm push into a reef or off the chart goes nowhere',
    stormPushTarget(VOYAGES[2], 1, 7, 'NE') === null && stormPushTarget(VOYAGES[0], 11, 4, 'E') === null);
  // Veering wind changes what "in irons" means mid-voyage.
  const sim = createSim(veering, 1, { allowWeather: true });
  sim.heading = 'N'; // legal while wind is E
  sail(sim); // turn 1: sails north
  check('M4 seed: heading N sails while the wind is E', sim.z === 3 && sim.windDir === 'E');
  sail(sim); // turn 2: storm turn — sails north, then pushed east (downwind)
  check('M4 seed: storm turn pushes the boat downwind after the sail',
    sim.events.some((e) => e.type === 'storm' && e.to !== null) && sim.x === 2 && sim.z === 2,
    `at ${sim.x},${sim.z}`);
  sail(sim); // turn 3: wind veers to S — heading N is now in irons
  check('M4 seed: after the veer, heading N is in irons (wind S)',
    sim.windDir === 'S' && sim.lastDenied === 'inirons' && sim.x === 2 && sim.z === 2);
  // Locked weather: M1 voyages never storm-push (no storm turns anyway).
  const m1 = startVoyage(1, 1);
  sail(m1);
  check('M4 seed: M1 play has no storm events (weather locked + no storms)',
    !m1.events.some((e) => e.type === 'storm') && m1.weatherLocked === true);
}

// --- feedback bundles ------------------------------------------------------------------
{
  const EVENTS = ['tack', 'sail', 'delivery', 'denied', 'restart', 'clear', 'failed', 'buy', 'sell', 'storm'];
  check('feedback bundles cover every event (incl. M4 buy/sell/storm)', EVENTS.every((k) => FEEDBACK[k]));
  check('feedback tiers are ordered small<medium<large',
    FEEDBACK_TIERS.small.trauma[1] < FEEDBACK_TIERS.medium.trauma[0] &&
    FEEDBACK_TIERS.medium.trauma[1] < FEEDBACK_TIERS.large.trauma[0]);
  check('feedback layers named', FEEDBACK_LAYERS.length >= 5);
  check('every feedback bundle names a tier, sfx, trauma, hitStop, particles, flash',
    EVENTS.every((k) => FEEDBACK[k] && FEEDBACK_TIERS[FEEDBACK[k].tier] &&
      typeof FEEDBACK[k].sfx === 'string' && FEEDBACK[k].sfx.length > 0 &&
      typeof FEEDBACK[k].trauma === 'number' && typeof FEEDBACK[k].hitStop === 'number' &&
      typeof FEEDBACK[k].particles === 'number' && typeof FEEDBACK[k].flash === 'number'));
  check('every bundle trauma sits inside its tier range',
    EVENTS.every((k) => {
      const t = FEEDBACK_TIERS[FEEDBACK[k].tier].trauma;
      return FEEDBACK[k].trauma >= t[0] && FEEDBACK[k].trauma <= t[1];
    }),
    EVENTS.map((k) => `${k}:${FEEDBACK[k].trauma}`).join(' '));
  check('hit-stop follows the tiers (small 0, medium ~0.05, large >= 0.08)',
    EVENTS.every((k) => {
      const f = FEEDBACK[k];
      if (f.tier === 'small') return f.hitStop === 0;
      if (f.tier === 'medium') return f.hitStop >= 0.04 && f.hitStop <= 0.06;
      return f.hitStop >= 0.08;
    }));
  check('delivery/clear bundles spawn real particles',
    ['delivery', 'clear'].every((k) => FEEDBACK[k].particles >= 20));
  check('M3: no dead event — tack/sail/denied/restart/failed all spawn particles + sound',
    ['tack', 'sail', 'denied', 'restart', 'failed'].every((k) => FEEDBACK[k].particles > 0 && FEEDBACK[k].sfx.length > 0));
}

console.log(`smoke: ${passed}/${passed + failed} passed`);
if (failed > 0) process.exit(1);
