// Windward Ledger v0.2.3 — pure simulation core (no DOM, no Three.js).
//
// A 3D tacking-and-trading voyage puzzle: a small sailing boat on a
// 12x9 sea of open water, reefs, islands, a home port and delivery
// ports. The player taps TACK ◀ / TACK ▶ to turn the bow in discrete
// 45° steps (8 headings) and taps SAIL to move one cell in the
// current heading. Every delivery port must be visited within the
// turn budget to clear the voyage. Reading the wind is the skill.
//
// Sailing rules (documented, deterministic — no randomness anywhere):
//  - TACK turns the heading 45° to port (left, -1) or starboard
//    (right, +1). Tacking is FREE: it never spends a turn. Only SAIL
//    spends a turn (one per attempt, moved or denied).
//  - Wind: each voyage has a fixed wind direction in M1 (the
//    direction the wind blows TOWARD). Sailing with the heading
//    exactly opposite the wind is "in irons": the boat does not
//    move, the turn is spent, and the denial is named
//    ("In irons — tack off the wind"). Every other heading sails.
//  - Reefs, islands and the chart edge block movement: the boat
//    stays, the turn is spent, the reason is named. Never silence.
//  - Visiting a delivery port cell (landing on it after a sail)
//    makes that delivery. All deliveries made = voyage cleared.
//    Running out of turns first = voyage failed; restart is instant.
//  - NO oracle: nothing here predicts a route or an arrival. The
//    heading arrow shows the current heading only; the sail
//    animation and the wake are the feedback (Orbit lesson).
//
// Depth systems SEEDED at M1 (defined + unit-tested here, locked in
// the UI; M4 lands them):
//  (a) Cargo trade economy — ports carry buy/sell prices per good,
//      the hold has a capacity in weight, buying/selling moves
//      ledger gold. An overloaded boat (weight over capacity)
//      cannot sail. M1 holds sail empty; the UI shows locked slots.
//  (b) Weather — a veering wind schedule (wind direction by turn)
//      plus storm turns that push the boat one cell downwind after
//      a sail. M1 voyages use a fixed schedule and no storms, so
//      M1 play is unchanged; the rules are live for M4 voyages.
//
// Every input is a discrete tap (tack / sail / restart), never a
// hold, so tap-only playtest tooling can genuinely play it
// (Tide/Cycle lessons). Every denied input names its reason.
//
// Coordinates: grid cells, x = 0..11 (west..east), z = 0..8
// (north..south; north is -z). Headings (clockwise from north):
// N, NE, E, SE, S, SW, W, NW. Wind direction uses the same names
// and means "blowing toward" that heading.

export const VERSION = '0.2.3';

// ---------------------------------------------------------------- helpers
export function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- grid + headings
export const GRID_W = 12;
export const GRID_D = 9;
export const CELL = { WATER: '.', REEF: 'r', ISLAND: '#', HOME: 'H', DELIVERY: 'D' };
export const HEADINGS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export const HEADING_VEC = {
  N: { x: 0, z: -1 },
  NE: { x: 1, z: -1 },
  E: { x: 1, z: 0 },
  SE: { x: 1, z: 1 },
  S: { x: 0, z: 1 },
  SW: { x: -1, z: 1 },
  W: { x: -1, z: 0 },
  NW: { x: -1, z: -1 },
};
export function headingIndex(heading) { return HEADINGS.indexOf(heading); }
export function tackHeading(heading, dir) {
  const i = headingIndex(heading);
  if (i < 0) return 'E';
  const step = dir < 0 ? -1 : 1;
  return HEADINGS[(i + step + 8) % 8];
}
export function oppositeHeading(heading) {
  const i = headingIndex(heading);
  if (i < 0) return 'W';
  return HEADINGS[(i + 4) % 8];
}
// Smallest angle (in 45° steps, 0..4) between heading and wind.
// 0 = running dead downwind, 4 = head-to-wind (in irons).
export function windAngleSteps(heading, windDir) {
  const a = headingIndex(heading);
  const b = headingIndex(windDir);
  if (a < 0 || b < 0) return 0;
  const d = Math.abs(a - b) % 8;
  return Math.min(d, 8 - d);
}
export function pointOfSail(heading, windDir) {
  const steps = windAngleSteps(heading, windDir);
  if (steps === 4) return 'in-irons';
  if (steps === 3) return 'close-hauled';
  if (steps === 2) return 'beam-reach';
  if (steps === 1) return 'broad-reach';
  return 'running';
}
export function isInIrons(heading, windDir) { return heading === oppositeHeading(windDir); }
export function cellKey(x, z) { return x + ',' + z; }
export function isBlockedCell(cell) { return cell === CELL.REEF || cell === CELL.ISLAND; }

export const SCORE = {
  clear: 1000,
  delivery: 500,
  turnBonus: 100, // per unused turn in the budget at clear
};

// ---------------------------------------------------------------- cargo economy (M4 seed)
// Ports quote buy/sell prices per good; the hold is limited by
// weight. Prices differ per port so a buy-low/sell-high route
// exists on every voyage (the M4 trading decision). Locked in M1.
export const GOODS = {
  grain: { name: 'Grain', weight: 1 },
  timber: { name: 'Timber', weight: 2 },
  spice: { name: 'Spice', weight: 1 },
};
export const GOOD_TYPES = Object.keys(GOODS);
export const HOLD_CAPACITY = 10; // total cargo weight
export function emptyCargo() { return { grain: 0, timber: 0, spice: 0 }; }
export function cargoWeight(cargo) {
  let w = 0;
  for (const g of GOOD_TYPES) w += (cargo[g] || 0) * GOODS[g].weight;
  return w;
}

// ---------------------------------------------------------------- voyages
function parseVoyage(def) {
  const deliveries = [];
  let home = null;
  const rows = def.grid;
  for (let z = 0; z < rows.length; z++) {
    for (let x = 0; x < rows[z].length; x++) {
      const c = rows[z][x];
      if (c === CELL.DELIVERY) deliveries.push({ x, z, index: deliveries.length });
      if (c === CELL.HOME) home = { x, z };
    }
  }
  return { ...def, deliveries, home };
}

// Markets are keyed by cell "x,z" (home + delivery ports). M1 data
// only — the trade UI is locked until M4.
export const VOYAGES = [
  parseVoyage({
    id: 1,
    name: 'First Crossing',
    hint: 'Wind astern — run east: jog north-east to the first port, then south-east to the second. TACK turns the bow 45°; every sail spends one turn.',
    accent: '#3f7d6b',
    par: 7, // certified by solveVoyage (see tests)
    budget: 10, // par+3, generous teaching budget
    parTime: 150,
    parScore: 2300, // 2x500 deliveries + 1000 clear + 3 unused turns x 100
    windDir: 'E', // blowing toward the east (astern on this run)
    startHeading: 'E',
    weather: { schedule: [{ turn: 0, windDir: 'E' }], storms: [] },
    markets: {
      '1,4': { grain: { buy: 4, sell: 3 }, timber: { buy: 9, sell: 7 }, spice: { buy: 22, sell: 18 } },
      '5,3': { grain: { buy: 7, sell: 6 }, timber: { buy: 6, sell: 5 }, spice: { buy: 15, sell: 12 } },
      '8,5': { grain: { buy: 6, sell: 5 }, timber: { buy: 11, sell: 9 }, spice: { buy: 19, sell: 15 } },
    },
    grid: [
      '............',
      '............',
      '............',
      '.....D......',
      '.H..........',
      '........D...',
      '............',
      '............',
      '............',
    ],
  }),
  parseVoyage({
    id: 2,
    name: 'Beat to Windward',
    hint: 'The port lies dead upwind — sailing straight into the wind leaves you in irons. Tack: zigzag NW and SW to beat westward.',
    accent: '#8a6d3b',
    par: 9, // certified by solveVoyage (see tests)
    budget: 12, // par+3
    parTime: 180,
    parScore: 1800,
    windDir: 'E', // blowing toward the east; west is upwind
    startHeading: 'NW',
    weather: { schedule: [{ turn: 0, windDir: 'E' }], storms: [] },
    markets: {
      '10,4': { grain: { buy: 5, sell: 4 }, timber: { buy: 12, sell: 10 }, spice: { buy: 18, sell: 14 } },
      '1,3': { grain: { buy: 9, sell: 8 }, timber: { buy: 7, sell: 6 }, spice: { buy: 26, sell: 21 } },
    },
    grid: [
      '............',
      '............',
      '............',
      '.D..........',
      '..........H.',
      '............',
      '............',
      '............',
      '............',
    ],
  }),
  parseVoyage({
    id: 3,
    name: 'Reef Slalom',
    hint: 'Reefs bar the direct line and the wind blows from the north — sailing due north is in irons. Weave NE and E through the reef field.',
    accent: '#2e5f74',
    par: 11, // certified by solveVoyage (see tests)
    budget: 15, // par+4
    parTime: 240,
    parScore: 1900, // 500 + 1000 + 4 unused turns x 100
    windDir: 'S', // blowing toward the south; north is upwind
    startHeading: 'NE',
    weather: { schedule: [{ turn: 0, windDir: 'S' }], storms: [] },
    markets: {
      '1,7': { grain: { buy: 3, sell: 2 }, timber: { buy: 10, sell: 8 }, spice: { buy: 24, sell: 19 } },
      '10,1': { grain: { buy: 8, sell: 7 }, timber: { buy: 5, sell: 4 }, spice: { buy: 16, sell: 13 } },
    },
    grid: [
      '............',
      '..........D.',
      '...r..r.....',
      '..r..r..r...',
      '...r..#.....',
      '....r..r....',
      '..r..r..r...',
      '.H..........',
      '............',
    ],
  }),
  parseVoyage({
    id: 4,
    name: 'Iron Wind',
    hint: 'The wind blows west, so due east is in irons. Beat east in NE and SE tacks to both harbours; mind the mid-chart reef.',
    accent: '#7a4a2e',
    par: 14, // certified by solveVoyage (see tests)
    budget: 18, // par+4
    parTime: 270,
    parScore: 2400,
    windDir: 'W', // blowing toward the west; east is upwind
    startHeading: 'NE',
    weather: { schedule: [{ turn: 0, windDir: 'W' }], storms: [] },
    markets: {
      '1,4': { grain: { buy: 4, sell: 3 }, timber: { buy: 8, sell: 6 }, spice: { buy: 20, sell: 16 } },
      '10,2': { grain: { buy: 9, sell: 8 }, timber: { buy: 6, sell: 5 }, spice: { buy: 14, sell: 11 } },
      '10,6': { grain: { buy: 6, sell: 5 }, timber: { buy: 13, sell: 11 }, spice: { buy: 18, sell: 14 } },
    },
    grid: [
      '............',
      '............',
      '..........D.',
      '............',
      '.H...r......',
      '............',
      '..........D.',
      '............',
      '............',
    ],
  }),
  parseVoyage({
    id: 5,
    name: 'Southing',
    hint: 'Wind toward the north — due south is in irons. Tack SE and SW around the reef wall to the two southern ports.',
    accent: '#2e6b7a',
    par: 17, // certified by solveVoyage (see tests)
    budget: 21, // par+4
    parTime: 300,
    parScore: 2400,
    windDir: 'N', // blowing toward the north; south is upwind
    startHeading: 'SE',
    weather: { schedule: [{ turn: 0, windDir: 'N' }], storms: [] },
    markets: {
      '5,0': { grain: { buy: 5, sell: 4 }, timber: { buy: 11, sell: 9 }, spice: { buy: 17, sell: 13 } },
      '1,8': { grain: { buy: 3, sell: 2 }, timber: { buy: 7, sell: 6 }, spice: { buy: 25, sell: 20 } },
      '10,8': { grain: { buy: 8, sell: 7 }, timber: { buy: 5, sell: 4 }, spice: { buy: 15, sell: 12 } },
    },
    grid: [
      '.....H......',
      '............',
      '............',
      '............',
      '...rr#rr....',
      '............',
      '............',
      '............',
      '.D........D.',
    ],
  }),
  parseVoyage({
    id: 6,
    name: 'Three Lamps',
    hint: 'A reef wall bars the north with two gaps. Wind toward the south makes due north in irons — thread a gap on NE and NW tacks.',
    accent: '#5d7a3f',
    par: 18, // certified by solveVoyage (see tests)
    budget: 22, // par+4
    parTime: 330,
    parScore: 2900,
    windDir: 'S',
    startHeading: 'NE',
    weather: { schedule: [{ turn: 0, windDir: 'S' }], storms: [] },
    markets: {
      '5,8': { grain: { buy: 4, sell: 3 }, timber: { buy: 10, sell: 8 }, spice: { buy: 21, sell: 17 } },
      '1,0': { grain: { buy: 9, sell: 8 }, timber: { buy: 6, sell: 5 }, spice: { buy: 16, sell: 13 } },
      '5,0': { grain: { buy: 6, sell: 5 }, timber: { buy: 12, sell: 10 }, spice: { buy: 14, sell: 11 } },
      '10,0': { grain: { buy: 7, sell: 6 }, timber: { buy: 8, sell: 6 }, spice: { buy: 24, sell: 19 } },
    },
    grid: [
      '.D...D....D.',
      '............',
      '............',
      '............',
      'rr.rrrrrr.rr',
      '.....#......',
      '............',
      '............',
      '.....H......',
    ],
  }),
  parseVoyage({
    id: 7,
    name: 'Crosswind',
    hint: 'Wind toward the south-east — north-west is in irons. Work west around the island cross; the far ports both want a beat.',
    accent: '#6b5a8a',
    par: 19, // certified by solveVoyage (see tests)
    budget: 23, // par+4
    parTime: 360,
    parScore: 2900,
    windDir: 'SE',
    startHeading: 'N',
    weather: { schedule: [{ turn: 0, windDir: 'SE' }], storms: [] },
    markets: {
      '11,4': { grain: { buy: 5, sell: 4 }, timber: { buy: 9, sell: 7 }, spice: { buy: 18, sell: 14 } },
      '1,1': { grain: { buy: 3, sell: 2 }, timber: { buy: 13, sell: 11 }, spice: { buy: 15, sell: 12 } },
      '1,7': { grain: { buy: 8, sell: 7 }, timber: { buy: 6, sell: 5 }, spice: { buy: 23, sell: 18 } },
      '10,1': { grain: { buy: 6, sell: 5 }, timber: { buy: 7, sell: 6 }, spice: { buy: 20, sell: 16 } },
    },
    grid: [
      '............',
      '.D........D.',
      '............',
      '.....r......',
      '....r#r....H',
      '.....r......',
      '............',
      '.D..........',
      '............',
    ],
  }),
  parseVoyage({
    id: 8,
    name: 'Quartering Sea',
    hint: 'Wind toward the north-east — south-west is in irons. Quarter south on S and W tacks, then run the southern shore.',
    accent: '#3f6b8a',
    par: 20, // certified by solveVoyage (see tests)
    budget: 24, // par+4
    parTime: 390,
    parScore: 2900,
    windDir: 'NE',
    startHeading: 'S',
    weather: { schedule: [{ turn: 0, windDir: 'NE' }], storms: [] },
    markets: {
      '5,0': { grain: { buy: 4, sell: 3 }, timber: { buy: 12, sell: 10 }, spice: { buy: 16, sell: 13 } },
      '1,1': { grain: { buy: 7, sell: 6 }, timber: { buy: 5, sell: 4 }, spice: { buy: 22, sell: 18 } },
      '1,7': { grain: { buy: 9, sell: 8 }, timber: { buy: 8, sell: 6 }, spice: { buy: 14, sell: 11 } },
      '10,7': { grain: { buy: 3, sell: 2 }, timber: { buy: 10, sell: 8 }, spice: { buy: 19, sell: 15 } },
    },
    grid: [
      '.....H......',
      '.D..........',
      '........r...',
      '....r.......',
      '.....#......',
      '......r.....',
      '...r........',
      '.D........D.',
      '............',
    ],
  }),
  parseVoyage({
    id: 9,
    name: 'Long Beat',
    hint: 'Wind toward the south-west — north-east is in irons. The long beat to the far corner decides this voyage; order matters.',
    accent: '#8a3f4a',
    par: 21, // certified by solveVoyage (see tests)
    budget: 25, // par+4
    parTime: 420,
    parScore: 2900,
    windDir: 'SW',
    startHeading: 'E',
    weather: { schedule: [{ turn: 0, windDir: 'SW' }], storms: [] },
    markets: {
      '1,7': { grain: { buy: 5, sell: 4 }, timber: { buy: 8, sell: 6 }, spice: { buy: 21, sell: 17 } },
      '1,1': { grain: { buy: 3, sell: 2 }, timber: { buy: 11, sell: 9 }, spice: { buy: 17, sell: 13 } },
      '10,1': { grain: { buy: 9, sell: 8 }, timber: { buy: 6, sell: 5 }, spice: { buy: 15, sell: 12 } },
      '10,7': { grain: { buy: 6, sell: 5 }, timber: { buy: 13, sell: 11 }, spice: { buy: 24, sell: 19 } },
    },
    grid: [
      '............',
      '.D........D.',
      '.....#......',
      '...r........',
      '....r..r....',
      '........r...',
      '......#.....',
      '.H........D.',
      '............',
    ],
  }),
  parseVoyage({
    id: 10,
    name: 'Four Harbours',
    hint: 'Wind toward the west — every east leg is a beat. Four harbours, one island mid-chart: plan the order before you sail.',
    accent: '#4a7a5d',
    par: 22, // certified by solveVoyage (see tests)
    budget: 26, // par+4
    parTime: 450,
    parScore: 3400,
    windDir: 'W',
    startHeading: 'NE',
    weather: { schedule: [{ turn: 0, windDir: 'W' }], storms: [] },
    markets: {
      '1,4': { grain: { buy: 4, sell: 3 }, timber: { buy: 10, sell: 8 }, spice: { buy: 19, sell: 15 } },
      '5,1': { grain: { buy: 8, sell: 7 }, timber: { buy: 5, sell: 4 }, spice: { buy: 16, sell: 13 } },
      '10,1': { grain: { buy: 6, sell: 5 }, timber: { buy: 12, sell: 10 }, spice: { buy: 14, sell: 11 } },
      '5,7': { grain: { buy: 9, sell: 8 }, timber: { buy: 7, sell: 6 }, spice: { buy: 22, sell: 18 } },
      '10,7': { grain: { buy: 3, sell: 2 }, timber: { buy: 9, sell: 7 }, spice: { buy: 18, sell: 14 } },
    },
    grid: [
      '............',
      '.....D....D.',
      '..r...r.....',
      '............',
      '.H.r.#.r....',
      '............',
      '....r...r...',
      '.....D....D.',
      '............',
    ],
  }),
  parseVoyage({
    id: 11,
    name: 'Ledger Run',
    hint: 'Wind toward the north-west — south-east is in irons. Five ledger ports around two islands; the corner port punishes a lazy order.',
    accent: '#7a6b3f',
    par: 23, // certified by solveVoyage (see tests)
    budget: 27, // par+4
    parTime: 480,
    parScore: 3900,
    windDir: 'NW',
    startHeading: 'E',
    weather: { schedule: [{ turn: 0, windDir: 'NW' }], storms: [] },
    markets: {
      '1,1': { grain: { buy: 5, sell: 4 }, timber: { buy: 9, sell: 7 }, spice: { buy: 20, sell: 16 } },
      '10,1': { grain: { buy: 3, sell: 2 }, timber: { buy: 12, sell: 10 }, spice: { buy: 15, sell: 12 } },
      '5,4': { grain: { buy: 7, sell: 6 }, timber: { buy: 6, sell: 5 }, spice: { buy: 23, sell: 18 } },
      '1,7': { grain: { buy: 9, sell: 8 }, timber: { buy: 8, sell: 6 }, spice: { buy: 16, sell: 13 } },
      '10,7': { grain: { buy: 6, sell: 5 }, timber: { buy: 5, sell: 4 }, spice: { buy: 18, sell: 14 } },
      '0,8': { grain: { buy: 8, sell: 7 }, timber: { buy: 13, sell: 11 }, spice: { buy: 14, sell: 11 } },
    },
    grid: [
      '............',
      '.H........D.',
      '.....r......',
      '...#....r...',
      '.....D......',
      '..r....#....',
      '.....r......',
      '.D........D.',
      'D...........',
    ],
  }),
  parseVoyage({
    id: 12,
    name: 'Grand Ledger',
    hint: 'The grand tour: five ports — four corners and the mid-chart harbour — from the southern home dock. Wind toward the south, so north legs are beats; work south-to-north and mind the mid-chart reefs.',
    accent: '#5d4a7a',
    par: 25, // certified by solveVoyage (see tests); softened in v0.2.2 (M2 playtest: reef cul-de-sacs + northmost-row port removed, home moved to the southern dock for a clean south-to-north tour)
    budget: 29, // par+4
    parTime: 540,
    parScore: 3900,
    windDir: 'S',
    startHeading: 'NE',
    weather: { schedule: [{ turn: 0, windDir: 'S' }], storms: [] },
    markets: {
      '5,8': { grain: { buy: 4, sell: 3 }, timber: { buy: 11, sell: 9 }, spice: { buy: 18, sell: 14 } },
      '1,1': { grain: { buy: 3, sell: 2 }, timber: { buy: 13, sell: 11 }, spice: { buy: 21, sell: 17 } },
      '10,1': { grain: { buy: 7, sell: 6 }, timber: { buy: 8, sell: 6 }, spice: { buy: 16, sell: 13 } },
      '5,4': { grain: { buy: 9, sell: 8 }, timber: { buy: 6, sell: 5 }, spice: { buy: 15, sell: 12 } },
      '1,7': { grain: { buy: 6, sell: 5 }, timber: { buy: 5, sell: 4 }, spice: { buy: 24, sell: 19 } },
      '10,7': { grain: { buy: 8, sell: 7 }, timber: { buy: 10, sell: 8 }, spice: { buy: 14, sell: 11 } },
    },
    grid: [
      '............',
      '.D........D.',
      '...r.#..r...',
      '............',
      '.....D......',
      '............',
      '...r.#..r...',
      '.D........D.',
      '.....H......',
    ],
  }),
];

export function voyageById(id) {
  return VOYAGES.find((v) => v.id === id) || null;
}

export function cellAt(voyage, x, z) {
  if (x < 0 || x >= GRID_W || z < 0 || z >= GRID_D) return null;
  return voyage.grid[z][x];
}

// ---------------------------------------------------------------- weather (M4 seed)
// Veering schedule: the wind direction in force at a given turn is
// the last schedule entry whose turn has been reached. M1 voyages
// carry a single fixed entry, so this always returns voyage.windDir.
export function windAtTurn(voyage, turn) {
  const schedule = (voyage.weather && voyage.weather.schedule) || [{ turn: 0, windDir: voyage.windDir }];
  let current = schedule[0] ? schedule[0].windDir : voyage.windDir;
  for (const entry of schedule) {
    if (turn >= entry.turn) current = entry.windDir;
  }
  return current;
}
export function isStormTurn(voyage, turn) {
  const storms = (voyage.weather && voyage.weather.storms) || [];
  return storms.some((s) => s.turn === turn);
}
// Storm push: after a sail on a storm turn, the wind shoves the
// boat one cell downwind if that cell is sailable. Returns true if
// the boat moved. Pure board logic; sail() calls it only when
// weather is unlocked (M4) — M1 voyages have no storm turns.
export function stormPushTarget(voyage, x, z, windDir) {
  const v = HEADING_VEC[windDir];
  if (!v) return null;
  const nx = x + v.x;
  const nz = z + v.z;
  const cell = cellAt(voyage, nx, nz);
  if (cell === null || isBlockedCell(cell)) return null;
  return { x: nx, z: nz };
}

// ---------------------------------------------------------------- solver
// Minimum-turns solver: 0-1 BFS over (x, z, heading, deliveredMask).
// Tack edges cost 0 turns, successful sail edges cost 1 turn.
// Denied sails (in irons / reef / island / edge) are never solver
// moves — par counts only turns that make progress. Certifies par;
// the bot replays the actions through the public tack/sail inputs.
export function solveVoyage(voyage) {
  const deliveryAt = new Map(voyage.deliveries.map((d) => [cellKey(d.x, d.z), d.index]));
  const fullMask = (1 << voyage.deliveries.length) - 1;
  const start = { x: voyage.home.x, z: voyage.home.z, heading: voyage.startHeading, mask: 0 };
  const keyOf = (s) => `${s.x},${s.z},${s.heading},${s.mask}`;
  const dist = new Map();
  const prev = new Map(); // stateKey -> {fromKey, action}
  const deque = [];
  function push(state, cost, front) {
    const k = keyOf(state);
    if (dist.has(k) && dist.get(k) <= cost) return;
    dist.set(k, cost);
    if (front) deque.unshift({ state, cost }); else deque.push({ state, cost });
  }
  push(start, 0, false);
  let goalKey = null;
  let goalCost = Infinity;
  while (deque.length > 0) {
    const { state: s, cost } = deque.shift();
    if (dist.get(keyOf(s)) !== cost) continue;
    if (cost > goalCost) break;
    if (s.mask === fullMask && cost < goalCost) { goalKey = keyOf(s); goalCost = cost; }
    const wind = windAtTurn(voyage, cost);
    // Tack port / starboard (free).
    for (const dir of [-1, 1]) {
      const next = { x: s.x, z: s.z, heading: tackHeading(s.heading, dir), mask: s.mask };
      const nk = keyOf(next);
      if (!dist.has(nk) || dist.get(nk) > cost) {
        prev.set(nk, { fromKey: keyOf(s), action: { type: 'tack', dir } });
        push(next, cost, true);
      }
    }
    // Sail (1 turn) — only when the sail would actually move.
    if (!isInIrons(s.heading, wind)) {
      const v = HEADING_VEC[s.heading];
      const nx = s.x + v.x;
      const nz = s.z + v.z;
      const cell = cellAt(voyage, nx, nz);
      if (cell !== null && !isBlockedCell(cell)) {
        let mask = s.mask;
        const di = deliveryAt.get(cellKey(nx, nz));
        if (di !== undefined) mask |= (1 << di);
        const next = { x: nx, z: nz, heading: s.heading, mask };
        const nk = keyOf(next);
        if (!dist.has(nk) || dist.get(nk) > cost + 1) {
          prev.set(nk, { fromKey: keyOf(s), action: { type: 'sail' } });
          push(next, cost + 1, false);
        }
      }
    }
  }
  if (goalKey === null) return { actions: [], turns: 0, cleared: false };
  const actions = [];
  let k = goalKey;
  const guard = new Set();
  while (prev.has(k) && !guard.has(k)) {
    guard.add(k);
    const p = prev.get(k);
    actions.unshift(p.action);
    k = p.fromKey;
  }
  return { actions, turns: actions.filter((a) => a.type === 'sail').length, cleared: true };
}

// ---------------------------------------------------------------- run state
export function createSim(voyage, seed = 1, opts = {}) {
  return {
    voyage,
    phase: 'sailing', // 'sailing' | 'won' | 'failed'
    x: voyage.home.x,
    z: voyage.home.z,
    heading: voyage.startHeading,
    windDir: windAtTurn(voyage, 0),
    turnsUsed: 0,
    delivered: new Set(),
    score: 0,
    scoreParts: null,
    time: 0,
    lastDenied: 'none',
    events: [],
    // M4 seeds: locked in M1 play; tests may unlock via opts.
    economyLocked: !opts.allowEconomy,
    weatherLocked: !opts.allowWeather,
    allowEconomy: !!opts.allowEconomy,
    allowWeather: !!opts.allowWeather,
    cargo: opts.cargo ? { ...emptyCargo(), ...opts.cargo } : emptyCargo(),
    gold: typeof opts.gold === 'number' ? opts.gold : 0,
    seed: seed >>> 0,
  };
}

export function startVoyage(id, seed = 1, opts = {}) {
  const voyage = voyageById(id);
  if (!voyage) return null;
  return createSim(voyage, seed, opts);
}

export function deliveriesMade(sim) { return sim ? sim.delivered.size : 0; }
export function turnsLeft(sim) { return sim ? Math.max(0, sim.voyage.budget - sim.turnsUsed) : 0; }
export function liveScore(sim) { return sim ? sim.score : 0; }
export function currentPointOfSail(sim) { return sim ? pointOfSail(sim.heading, sim.windDir) : 'running'; }

function pushEvent(sim, type, extra = {}) {
  sim.events.push({ type, x: sim.x, z: sim.z, heading: sim.heading, ...extra });
}
function deny(sim, reason) {
  sim.lastDenied = reason;
  pushEvent(sim, 'denied', { reason });
  return reason;
}
function checkDelivery(sim) {
  const idx = sim.voyage.deliveries.findIndex((d) => d.x === sim.x && d.z === sim.z);
  if (idx >= 0 && !sim.delivered.has(idx)) {
    sim.delivered.add(idx);
    sim.score = sim.delivered.size * SCORE.delivery;
    pushEvent(sim, 'delivery', { index: idx, made: sim.delivered.size, total: sim.voyage.deliveries.length });
    return idx;
  }
  return -1;
}
function settleTurn(sim) {
  if (sim.delivered.size === sim.voyage.deliveries.length) {
    sim.phase = 'won';
    sim.scoreParts = {
      play: sim.delivered.size * SCORE.delivery,
      clear: SCORE.clear,
      turns: turnsLeft(sim) * SCORE.turnBonus,
    };
    sim.score = sim.scoreParts.play + sim.scoreParts.clear + sim.scoreParts.turns;
    pushEvent(sim, 'clear', { score: sim.score });
    return 'won';
  }
  if (sim.turnsUsed >= sim.voyage.budget) {
    sim.phase = 'failed';
    pushEvent(sim, 'failed', { made: sim.delivered.size, total: sim.voyage.deliveries.length });
    return 'failed';
  }
  return 'sailing';
}

// ---------------------------------------------------------------- inputs
// Every input either acts or names its denial — never silence.
export function tack(sim, dir) {
  if (!sim) return 'over';
  if (sim.phase !== 'sailing') return deny(sim, 'over');
  if (dir !== -1 && dir !== 1) return deny(sim, 'baddir');
  sim.heading = tackHeading(sim.heading, dir);
  sim.lastDenied = 'none';
  pushEvent(sim, 'tack', { dir });
  return 'ok';
}

export function sail(sim) {
  if (!sim) return 'over';
  if (sim.phase !== 'sailing') return deny(sim, 'over');
  // The turn is spent by every sail attempt, moved or denied.
  sim.turnsUsed += 1;
  sim.windDir = windAtTurn(sim.voyage, sim.turnsUsed);
  const from = { x: sim.x, z: sim.z };
  // M4 rule (seeded): an overloaded hold cannot sail.
  if (cargoWeight(sim.cargo) > HOLD_CAPACITY) {
    pushEvent(sim, 'sail', { moved: false, from, to: { x: sim.x, z: sim.z }, reason: 'overloaded' });
    deny(sim, 'overloaded');
    settleTurn(sim);
    return 'overloaded';
  }
  if (isInIrons(sim.heading, sim.windDir)) {
    pushEvent(sim, 'sail', { moved: false, from, to: { x: sim.x, z: sim.z }, reason: 'inirons' });
    deny(sim, 'inirons');
    settleTurn(sim);
    return 'inirons';
  }
  const v = HEADING_VEC[sim.heading];
  const nx = sim.x + v.x;
  const nz = sim.z + v.z;
  const cell = cellAt(sim.voyage, nx, nz);
  if (cell === null) {
    pushEvent(sim, 'sail', { moved: false, from, to: { x: sim.x, z: sim.z }, reason: 'edge' });
    deny(sim, 'edge');
    settleTurn(sim);
    return 'edge';
  }
  if (cell === CELL.REEF || cell === CELL.ISLAND) {
    const reason = cell === CELL.REEF ? 'reef' : 'island';
    pushEvent(sim, 'sail', { moved: false, from, to: { x: sim.x, z: sim.z }, reason });
    deny(sim, reason);
    settleTurn(sim);
    return reason;
  }
  sim.x = nx;
  sim.z = nz;
  sim.lastDenied = 'none';
  pushEvent(sim, 'sail', { moved: true, from, to: { x: nx, z: nz } });
  checkDelivery(sim);
  // M4 weather (seeded, locked in M1): storm turns push downwind.
  if (!sim.weatherLocked && isStormTurn(sim.voyage, sim.turnsUsed)) {
    const target = stormPushTarget(sim.voyage, sim.x, sim.z, sim.windDir);
    if (target) {
      sim.x = target.x;
      sim.z = target.z;
      pushEvent(sim, 'storm', { to: { x: target.x, z: target.z } });
      checkDelivery(sim);
    } else {
      pushEvent(sim, 'storm', { to: null });
    }
  }
  settleTurn(sim);
  return 'ok';
}

export function restartVoyage(sim) {
  if (!sim) return 'over';
  sim.x = sim.voyage.home.x;
  sim.z = sim.voyage.home.z;
  sim.heading = sim.voyage.startHeading;
  sim.windDir = windAtTurn(sim.voyage, 0);
  sim.turnsUsed = 0;
  sim.delivered = new Set();
  sim.score = 0;
  sim.scoreParts = null;
  sim.time = 0;
  sim.phase = 'sailing';
  sim.lastDenied = 'none';
  pushEvent(sim, 'restart', {});
  return 'ok';
}

// Clock: runs while sailing (the time bonus is about thinking time).
export function step(sim, dt) {
  if (!sim) return;
  if (sim.phase === 'sailing') sim.time += Math.min(dt, 0.25);
}

export function rankFor(sim) {
  if (!sim || sim.phase !== 'won') return null;
  if (sim.turnsUsed <= sim.voyage.par && sim.score >= sim.voyage.parScore) return 'S';
  if (sim.turnsUsed <= sim.voyage.par + 2) return 'A';
  return 'B';
}

// ---------------------------------------------------------------- trade (M4 seed)
export function marketAt(voyage, x, z) {
  return (voyage.markets && voyage.markets[cellKey(x, z)]) || null;
}
export function buyCargo(sim, good, qty = 1) {
  if (!sim) return 'over';
  if (sim.economyLocked && !sim.allowEconomy) return deny(sim, 'locked');
  if (!GOODS[good]) return deny(sim, 'badgood');
  if (!Number.isInteger(qty) || qty <= 0) return deny(sim, 'badqty');
  const market = marketAt(sim.voyage, sim.x, sim.z);
  if (!market || !market[good]) return deny(sim, 'noport');
  const cost = market[good].buy * qty;
  if (sim.gold < cost) return deny(sim, 'poor');
  if (cargoWeight(sim.cargo) + GOODS[good].weight * qty > HOLD_CAPACITY) return deny(sim, 'full');
  sim.gold -= cost;
  sim.cargo[good] += qty;
  sim.lastDenied = 'none';
  pushEvent(sim, 'buy', { good, qty, cost });
  return 'ok';
}
export function sellCargo(sim, good, qty = 1) {
  if (!sim) return 'over';
  if (sim.economyLocked && !sim.allowEconomy) return deny(sim, 'locked');
  if (!GOODS[good]) return deny(sim, 'badgood');
  if (!Number.isInteger(qty) || qty <= 0) return deny(sim, 'badqty');
  const market = marketAt(sim.voyage, sim.x, sim.z);
  if (!market || !market[good]) return deny(sim, 'noport');
  if ((sim.cargo[good] || 0) < qty) return deny(sim, 'nocargo');
  const gain = market[good].sell * qty;
  sim.gold += gain;
  sim.cargo[good] -= qty;
  sim.lastDenied = 'none';
  pushEvent(sim, 'sell', { good, qty, gain });
  return 'ok';
}

// ---------------------------------------------------------------- save
export function defaultSave() {
  return {
    version: 1,
    unlocked: 1,
    gold: 0, // M4 ledger balance (seeded; locked in M1)
    best: {},
    settings: {
      volume: 60,
      shake: 100,
      music: true,
      sfx: true,
      muted: false,
      flash: true,
      textSize: 'normal',
      contrast: false,
    },
  };
}

export function serializeSave(save) {
  return JSON.stringify(save);
}

export function parseSave(text) {
  const base = defaultSave();
  try {
    const data = JSON.parse(text);
    if (!data || typeof data !== 'object') return base;
    if (typeof data.unlocked === 'number') base.unlocked = clamp(Math.floor(data.unlocked), 1, VOYAGES.length);
    if (typeof data.gold === 'number') base.gold = Math.max(0, Math.floor(data.gold));
    if (data.best && typeof data.best === 'object') {
      for (const [k, v] of Object.entries(data.best)) {
        if (v && typeof v.score === 'number') {
          base.best[k] = { score: v.score, time: typeof v.time === 'number' ? v.time : 0, rank: ['S', 'A', 'B'].includes(v.rank) ? v.rank : null };
        }
      }
    }
    if (data.settings && typeof data.settings === 'object') {
      Object.assign(base.settings, data.settings);
    }
    return base;
  } catch {
    return base;
  }
}

export function recordBest(save, voyageId, result) {
  const prev = save.best[voyageId];
  if (!prev || result.score > prev.score) {
    save.best[voyageId] = { score: result.score, time: result.time || 0, rank: result.rank || null };
  }
  if (result.won) {
    save.unlocked = Math.max(save.unlocked, Math.min(VOYAGES.length, voyageId + 1));
  }
  return save;
}

export function isVoyageUnlocked(save, voyageId) {
  return voyageId <= (save.unlocked || 1);
}

// ---------------------------------------------------------------- feedback tiers
export const FEEDBACK_TIERS = {
  small: { trauma: [0.10, 0.20], hitStop: 0 },
  medium: { trauma: [0.30, 0.50], hitStop: 0.05 },
  large: { trauma: [0.70, 1.00], hitStop: 0.12 },
};
export const FEEDBACK_LAYERS = ['sound', 'particles', 'shake', 'flash', 'pop', 'hitstop'];
export const FEEDBACK = {
  tack: { tier: 'small', trauma: 0.11, hitStop: 0, sfx: 'tack', particles: 4, flash: 0 },
  sail: { tier: 'small', trauma: 0.14, hitStop: 0, sfx: 'sail', particles: 10, flash: 0 },
  delivery: { tier: 'medium', trauma: 0.42, hitStop: 0.05, sfx: 'bell', particles: 30, flash: 0.28 },
  denied: { tier: 'small', trauma: 0.16, hitStop: 0, sfx: 'denied', particles: 6, flash: 0 },
  restart: { tier: 'small', trauma: 0.12, hitStop: 0, sfx: 'ui', particles: 8, flash: 0 },
  clear: { tier: 'large', trauma: 0.9, hitStop: 0.12, sfx: 'clear', particles: 80, flash: 0.55 },
  failed: { tier: 'medium', trauma: 0.38, hitStop: 0.05, sfx: 'lost', particles: 12, flash: 0.08 },
  buy: { tier: 'small', trauma: 0.12, hitStop: 0, sfx: 'buy', particles: 10, flash: 0 },
  sell: { tier: 'small', trauma: 0.12, hitStop: 0, sfx: 'buy', particles: 10, flash: 0 },
  storm: { tier: 'medium', trauma: 0.35, hitStop: 0.05, sfx: 'storm', particles: 24, flash: 0.1 },
};
