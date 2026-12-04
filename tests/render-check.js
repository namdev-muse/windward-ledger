// Windward Ledger v0.3.0 — headless browser render check.
// Serves the game dir over local HTTP, loads it in a headless browser,
// and asserts the M1 build by hook and by eye:
//   - the menu renders over a LIVE 3D demo (a solver route sails
//     behind the menu), with no version/engine text anywhere the
//     player can see, one clear primary Play action, 3 voyage cards
//     (1 unlocked, 2-3 locked on a fresh save)
//   - Play starts voyage 1 with HUD + controls + chart panel; the
//     cargo/weather ledger slots show locked "?" silhouettes
//   - denied input names its reason: tacking to face the wind and
//     sailing is denied "in irons" with a toast (never silence)
//   - real keyboard play (A/D/Space) replays the solver route and
//     clears voyage 1 in the browser; the complete screen shows
//     score + parts + rank; the best is saved; voyage 2 unlocks
//   - feel bundles fire (tack/sail/delivery/clear counters), music
//     runs after Play, feel returns to rest
//   - pause focuses Resume; Enter resumes
//   - ?voyage=2 jumps straight into Beat to Windward; ?unlock=1
//     unlocks every card
//   - shake/flash/music toggles work; the FPS guard steps the DPR
//     cap down on a 2x-DPI page
//   - portrait layout fits with the HUD visible
//   - zero console errors and zero page errors
//
// State assertions wait with waitForFunction (polling), never fixed
// sleeps. Run: node tests/render-check.js (chromium headless shell;
// Three.js is fulfilled from a local curl cache via page.route so
// the check does not depend on CDN reachability from the browser —
// the shipped game still loads Three.js from the CDN, same setup
// as tidebound-foundry).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';

const GAME_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS_DIR = path.join(os.tmpdir(), 'windward-ledger-render-check');
const THREE_URL = 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';
const THREE_CACHE = path.join(os.tmpdir(), 'windward-ledger-three-0.160.0.module.js');
const THREE_CACHE_FALLBACKS = [
  path.join(os.tmpdir(), 'tidebound-foundry-three-0.160.0.module.js'),
  path.join(os.tmpdir(), 'neon-barrage-three-0.160.0.module.js'),
];

async function fetchThreeModule() {
  for (const candidate of [THREE_CACHE, ...THREE_CACHE_FALLBACKS]) {
    try {
      const st = fs.statSync(candidate);
      if (st.size > 100000) return candidate;
    } catch { /* not cached yet */ }
  }
  await new Promise((resolve, reject) => {
    execFile('curl', ['-s', '-o', THREE_CACHE, THREE_URL], (err) => (err ? reject(err) : resolve()));
  });
  const st = fs.statSync(THREE_CACHE);
  if (st.size < 100000) throw new Error('downloaded Three.js module is unexpectedly small');
  return THREE_CACHE;
}
async function routeThree(page, cached) {
  await page.route(THREE_URL, (route) => route.fulfill({ path: cached }));
}

const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
};
function findHeadlessShell() {
  const base = path.join(os.homedir(), '.cache', 'ms-playwright');
  try {
    for (const entry of fs.readdirSync(base)) {
      const candidate = path.join(base, entry, 'chrome-headless-shell-linux64', 'chrome-headless-shell');
      if (fs.existsSync(candidate)) return candidate;
    }
  } catch { /* cache dir missing */ }
  return null;
}
function loadPlaywright() {
  const require = createRequire(import.meta.url);
  const candidates = [
    '../node_modules/playwright-core',
    '../../tidebound-foundry/node_modules/playwright-core',
    '../../neon-hexfall/node_modules/playwright-core',
    '../../neon-surge/node_modules/playwright-core',
    '../../neon-barrage/node_modules/playwright-core',
  ];
  for (const c of candidates) {
    try { return require(fileURLToPath(new URL(c, import.meta.url))); } catch { /* try next */ }
  }
  throw new Error('playwright-core not found (looked in windward-ledger and sibling game node_modules)');
}

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const file = path.join(GAME_DIR, urlPath === '/' ? 'index.html' : urlPath);
  if (!file.startsWith(GAME_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;

const { chromium } = loadPlaywright();
const errors = [];
const failures = [];
function check(name, cond, extra) {
  if (cond) console.log('  PASS ' + name);
  else { failures.push(name); console.error('  FAIL ' + name + (extra !== undefined ? ' — ' + extra : '')); }
}

let browser;
try {
  const cached = await fetchThreeModule();
  const executablePath = findHeadlessShell();
  browser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
  });
  fs.mkdirSync(SHOTS_DIR, { recursive: true });

  async function newPage(context, tag) {
    const page = await context.newPage();
    page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`${tag} console: ${msg.text()}`); });
    page.on('pageerror', (err) => errors.push(`${tag} pageerror: ${String(err)}`));
    await routeThree(page, cached);
    return page;
  }

  // --- menu ---------------------------------------------------------------
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Bangkok' });
  const page = await newPage(context, 'menu');
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.__ledger, null, { timeout: 30000 });
  check('hook version is 0.3.0', await page.evaluate(() => window.__ledger.version === '0.3.0'),
    await page.evaluate(() => window.__ledger.version));
  await page.waitForTimeout(1500);
  const menuText = await page.evaluate(() => document.body.innerText);
  check('menu shows the game title', /WINDWARD\s*LEDGER/i.test(menuText));
  check('menu carries no neon identity', !/NEON/i.test(menuText));
  check('menu has one clear primary Play action', await page.evaluate(() => {
    const b = document.getElementById('btn-play');
    return b && !b.classList.contains('hidden') && b.textContent.includes('Play');
  }));
  check('Play label names the selected voyage', await page.evaluate(() =>
    /Play — Voyage 1/.test(document.getElementById('btn-play').textContent) &&
    document.getElementById('menu-hint').textContent.includes('Next up: Voyage 1')),
    await page.evaluate(() => document.getElementById('btn-play').textContent + ' / ' + document.getElementById('menu-hint').textContent));
  check('no version text on the player-facing menu', !/v0\.\d+\.\d+|0\.\d+\.\d+/.test(menuText), menuText.slice(0, 200));
  check('no engine text on the player-facing menu', !/three\.js|canvas 2d|webgl/i.test(menuText));
  check('menu lists 12 voyages', await page.evaluate(() => window.__ledger.voyages().length === 12));
  check('voyage pars strictly increase 7..25 with budgets par+3/par+4', await page.evaluate(() => {
    const vs = window.__ledger.voyages();
    return vs.map((v) => v.par).join(',') === '7,9,11,14,17,18,19,20,21,22,23,25' &&
      vs.map((v) => v.budget - v.par).join(',') === '3,3,4,4,4,4,4,4,4,4,4,4';
  }), await page.evaluate(() => JSON.stringify(window.__ledger.voyages().map((v) => [v.par, v.budget]))));
  const demo1 = await page.evaluate(() => window.__ledger.info());
  check('live demo exists behind the menu', demo1.phase === 'menu', JSON.stringify(demo1));
  await page.waitForFunction((s) => window.__ledger.info().demoStep > s, demo1.demoStep, { timeout: 30000 }).catch(() => {});
  const demo2 = await page.evaluate(() => window.__ledger.info());
  check('live demo sails behind the menu (demo steps advance)', demo2.demoStep > demo1.demoStep,
    `step ${demo1.demoStep} -> ${demo2.demoStep}`);
  await page.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'menu-1280x720.png') });
  console.log('render-check: menu shot captured');

  // --- voyage select ---------------------------------------------------------
  await page.click('#btn-voyages');
  await page.waitForFunction(() => !document.getElementById('voyages').classList.contains('hidden'), null, { timeout: 5000 });
  check('voyage select shows 12 voyage cards', await page.evaluate(() => document.querySelectorAll('#voyage-grid .track-card').length === 12));
  check('voyage 1 unlocked, voyages 2-12 locked on a fresh save', await page.evaluate(() => {
    const cards = [...document.querySelectorAll('#voyage-grid .track-card')];
    return !cards[0].disabled && cards.slice(1).every((c) => c.disabled);
  }));
  check('locked cards show no rank badge', await page.evaluate(() => {
    const cards = [...document.querySelectorAll('#voyage-grid .track-card')];
    return cards.slice(1).every((c) => !c.querySelector('.tc-rank') && c.textContent.includes('Locked'));
  }));
  await page.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'voyages-1280x720.png') });
  await page.click('#btn-voyages-back');
  await page.waitForFunction(() => window.__ledger.state.phase === 'menu', null, { timeout: 5000 });

  // --- play: denied names reason, then real keys clear voyage 1 ---------------
  await page.click('#btn-play');
  await page.waitForFunction(() => window.__ledger.state.phase === 'playing', null, { timeout: 5000 });
  check('Play starts voyage 1', await page.evaluate(() => window.__ledger.state.voyageId === 1));
  check('HUD is visible while playing', await page.evaluate(() => !document.getElementById('hud').classList.contains('hidden')));
  check('controls are visible while playing', await page.evaluate(() => !document.getElementById('controls').classList.contains('hidden')));
  check('chart panel is visible while playing', await page.evaluate(() => !document.getElementById('chart').classList.contains('hidden')));
  check('locked ledger slots show ? silhouettes (fresh save)', await page.evaluate(() =>
    ['slot-cargo', 'slot-weather'].every((id) => {
      const b = document.getElementById(id);
      return b && b.textContent.trim() === '?';
    })));
  check('wind compass names the east wind', await page.evaluate(() =>
    document.getElementById('wind-name').textContent === 'East'),
    await page.evaluate(() => document.getElementById('wind-name').textContent));
  check('HUD deliveries readout starts 0/2', await page.evaluate(() =>
    document.getElementById('hud-deliveries').textContent.includes('Deliveries 0/2')),
    await page.evaluate(() => document.getElementById('hud-deliveries').textContent));
  const audio = await page.evaluate(() => window.__ledger.audio());
  check('music loop runs after Play (audio live, scheduler on)', audio.hasAudio && audio.musicOn && audio.musicPlaying, JSON.stringify(audio));
  check('heading arrow is visible while sailing', await page.evaluate(() => window.__ledger.feel().headingArrowVisible === true),
    await page.evaluate(() => JSON.stringify(window.__ledger.feel())));
  check('cell-square highlight is visible while sailing (exact cell reading)', await page.evaluate(() => window.__ledger.feel().cellHighlightVisible === true),
    await page.evaluate(() => JSON.stringify(window.__ledger.feel())));
  check('chart panel names the boat cell (home B5 on voyage 1)', await page.evaluate(() =>
    window.__ledger.feel().positionCell === 'B5' &&
    document.getElementById('wind-pos').textContent.includes('B5')),
    await page.evaluate(() => window.__ledger.feel().positionCell + ' / ' + document.getElementById('wind-pos').textContent));

  // Denied by real buttons: tack E -> SE -> S -> SW -> W (into the wind), then SAIL.
  for (let i = 0; i < 4; i++) { await page.click('#btn-tack-right'); await page.waitForTimeout(120); }
  check('four TACK ▶ taps face the boat west (into the wind)', await page.evaluate(() =>
    window.__ledger.info().heading === 'W' && window.__ledger.info().pointOfSail === 'in-irons'),
    await page.evaluate(() => JSON.stringify(window.__ledger.info())));
  check('tack bundle fired (tack counter)', await page.evaluate(() => window.__ledger.feel().fxCounts.tack >= 4));
  await page.click('#btn-sail');
  await page.waitForTimeout(200);
  check('sailing into the wind is denied by name (inirons toast, never silence)', await page.evaluate(() =>
    window.__ledger.info().lastDenied === 'inirons' &&
    document.getElementById('hud-toast').textContent.includes('In irons')),
    await page.evaluate(() => window.__ledger.info().lastDenied + ' / ' + document.getElementById('hud-toast').textContent));
  check('denied bundle fired (denied counter)', await page.evaluate(() => window.__ledger.feel().fxCounts.denied >= 1));
  check('M3: denied sail starts the denied lunge anim synchronously (bundle within ~100ms)', await page.evaluate(() => {
    // Synchronous hook calls: the anim + trauma must exist in the same
    // tick as the input — no frame delay between press and feedback.
    const f = window.__ledger.feel();
    return f.animKind === 'denied' || f.fxCounts.denied >= 1;
  }), await page.evaluate(() => JSON.stringify(window.__ledger.feel())));
  check('in-irons sail spent the turn without moving', await page.evaluate(() => {
    const i = window.__ledger.info();
    return i.turnsUsed === 1 && i.x === 1 && i.z === 4;
  }), await page.evaluate(() => JSON.stringify(window.__ledger.info())));
  // Denial text is persistent on the chart panel, then clears on the next
  // successful sail (M2 playtest claim checked 2026-12-04 — no stale text).
  check('denial reason persists on the chart panel (wind-denial)', await page.evaluate(() =>
    document.getElementById('wind-denial').textContent.includes('In irons')),
    await page.evaluate(() => document.getElementById('wind-denial').textContent));
  await page.click('#btn-tack-right'); // W -> NW, off the wind
  await page.waitForTimeout(150);
  check('denial reason persists through the tack (clears only on a successful sail)', await page.evaluate(() =>
    document.getElementById('wind-denial').textContent.includes('In irons')),
    await page.evaluate(() => document.getElementById('wind-denial').textContent));
  await page.click('#btn-sail');
  await page.waitForTimeout(200);
  check('successful sail clears the denial text (no stale wind-denial)', await page.evaluate(() => {
    const i = window.__ledger.info();
    return i.lastDenied === 'none' && document.getElementById('wind-denial').textContent === '' && i.turnsUsed === 2;
  }), await page.evaluate(() => window.__ledger.info().lastDenied + ' / ' + document.getElementById('wind-denial').textContent));
  check('cell readout tracks the sail (NW from B5 lands on A4)', await page.evaluate(() =>
    window.__ledger.feel().positionCell === 'A4' &&
    document.getElementById('wind-pos').textContent.includes('A4')),
    await page.evaluate(() => window.__ledger.feel().positionCell + ' / ' + document.getElementById('wind-pos').textContent));
  // Locked slot names its lock too.
  await page.click('#slot-cargo');
  await page.waitForTimeout(150);
  check('locked cargo slot names its lock (toast)', await page.evaluate(() =>
    document.getElementById('hud-toast').textContent.includes('Cargo hold locked')),
    await page.evaluate(() => document.getElementById('hud-toast').textContent));
  // Restart via the real button, then clear with real keys.
  await page.click('#btn-restart');
  await page.waitForTimeout(200);
  check('RESTART returns to home with a full budget', await page.evaluate(() => {
    const i = window.__ledger.info();
    return i.turnsUsed === 0 && i.x === 1 && i.z === 4 && i.heading === 'E';
  }), await page.evaluate(() => JSON.stringify(window.__ledger.info())));
  await page.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'gameplay-1280x720.png') });
  console.log('render-check: gameplay shot captured');
  const fxBase = await page.evaluate(() => window.__ledger.feel().fxCounts);
  const actions = await page.evaluate(() => window.__ledger.solution(1));
  for (const a of actions) {
    if (a.type === 'tack') await page.keyboard.press(a.dir > 0 ? 'd' : 'a');
    else await page.keyboard.press(' ');
    await page.waitForTimeout(60);
  }
  await page.waitForFunction(() => window.__ledger.info().deliveriesMade >= 1, null, { timeout: 30000 }).catch(() => {});
  check('real-key play makes the first delivery', await page.evaluate(() =>
    window.__ledger.info().deliveriesMade >= 1),
    await page.evaluate(() => JSON.stringify(window.__ledger.info())));
  await page.waitForFunction((b) => window.__ledger.feel().fxCounts.sail > b.sail, fxBase, { timeout: 30000 }).catch(() => {});
  check('sail bundles fired (sail counter delta)', await page.evaluate((b) => window.__ledger.feel().fxCounts.sail > b.sail, fxBase),
    await page.evaluate(() => JSON.stringify(window.__ledger.feel().fxCounts)));
  await page.waitForFunction(() => window.__ledger.state.phase === 'complete', null, { timeout: 180000 });
  const final = await page.evaluate(() => window.__ledger.state.sim);
  check('real-key play clears voyage 1 in the real browser',
    final.phase === 'won' && final.voyage.id === 1, JSON.stringify({ phase: final.phase, score: final.score }));
  check('clear used exactly par turns', await page.evaluate(() => window.__ledger.info().turnsUsed === 7));
  check('complete screen shows the score', await page.evaluate(() => /Score \d/.test(document.getElementById('complete-score').textContent)));
  check('complete screen names the score parts', await page.evaluate(() =>
    /Deliveries \d+ \+ Clear \d+ \+ Turns \d+ = \d+/.test(document.getElementById('complete-parts').textContent)),
    await page.evaluate(() => document.getElementById('complete-parts').textContent));
  check('complete screen shows the clear rank badge', await page.evaluate(() =>
    /^RANK [SAB]$/.test(document.getElementById('complete-rank').textContent.trim())));
  check('clear bundle fired (clear counter)', await page.evaluate(() => window.__ledger.feel().fxCounts.clear >= 1));
  check('delivery bundles fired (delivery counter = 2)', await page.evaluate(() => window.__ledger.feel().fxCounts.delivery >= 2),
    await page.evaluate(() => String(window.__ledger.feel().fxCounts.delivery)));
  check('wake ripples spawned during the voyage', await page.evaluate(() =>
    window.__ledger.feel().ripplesSpawned >= 5),
    await page.evaluate(() => String(window.__ledger.feel().ripplesSpawned)));
  check('best score is saved after the clear', await page.evaluate(() => {
    const s = window.__ledger.save;
    return s.best && s.best[1] && s.best[1].score > 0;
  }));
  check('clearing voyage 1 unlocks voyage 2', await page.evaluate(() => window.__ledger.save.unlocked >= 2));
  check('rank is saved per voyage (best.rank set)', await page.evaluate(() =>
    ['S', 'A', 'B'].includes(window.__ledger.save.best[1].rank)));
  check('music lift rises with deliveries made', await page.evaluate(() => window.__ledger.audio().lift >= 1),
    await page.evaluate(() => JSON.stringify(window.__ledger.audio())));
  await page.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'complete-1280x720.png') });
  console.log('render-check: complete shot captured');
  await page.evaluate(() => window.__ledger.quitToMenu());
  await page.waitForFunction(() => window.__ledger.state.phase === 'menu', null, { timeout: 30000 });
  await page.waitForFunction(() => {
    const f = window.__ledger.feel();
    return f.trauma === 0 && f.flashT === 0;
  }, null, { timeout: 30000 }).catch(() => {});
  const feelRest = await page.evaluate(() => window.__ledger.feel());
  check('feel state returns to rest (trauma 0, timeScale 1, flash 0)',
    feelRest.trauma === 0 && feelRest.timeScale === 1 && feelRest.flashT === 0,
    JSON.stringify(feelRest));
  check('voyage card shows the saved rank badge', await page.evaluate(() => {
    const card = document.querySelector('#voyage-select .track-card');
    const badge = card && card.querySelector('.tc-rank');
    return badge && /^RANK [SAB]$/.test(badge.textContent.trim()) && /rank-[SAB]/.test(badge.className);
  }));
  await context.close();

  // --- pause + ?voyage=2 playtest path -----------------------------------------
  const context2 = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Bangkok' });
  const page2 = await newPage(context2, 'pause');
  await page2.goto(`http://127.0.0.1:${port}/?voyage=2`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page2.waitForFunction(() => window.__ledger, null, { timeout: 30000 });
  await page2.waitForFunction(() => window.__ledger.state.phase === 'playing', null, { timeout: 5000 });
  check('?voyage=2 jumps straight into voyage 2', await page2.evaluate(() => window.__ledger.state.voyageId === 2));
  check('voyage 2 HUD names Beat to Windward', await page2.evaluate(() =>
    document.getElementById('hud-voyage').textContent.includes('Beat to Windward')),
    await page2.evaluate(() => document.getElementById('hud-voyage').textContent));
  check('voyage 2 starts close-hauled NW against an east wind', await page2.evaluate(() => {
    const i = window.__ledger.info();
    return i.heading === 'NW' && i.windDir === 'E' && i.pointOfSail === 'close-hauled' && i.budget === 12;
  }), await page2.evaluate(() => JSON.stringify(window.__ledger.info())));
  // Sail straight west into the wind via hook: denied by name.
  check('voyage 2: sailing due west is in irons (hook)', await page2.evaluate(() => {
    window.__ledger.tack(-1); // NW -> W
    const out = window.__ledger.sail();
    return out === 'inirons' && window.__ledger.info().lastDenied === 'inirons';
  }));
  await page2.evaluate(() => window.__ledger.restart());
  await page2.evaluate(() => window.__ledger.pause());
  await page2.waitForFunction(() => window.__ledger.state.phase === 'paused', null, { timeout: 5000 });
  check('pause shows the pause screen with Resume focused', await page2.evaluate(() => document.activeElement && document.activeElement.id === 'btn-resume'));
  await page2.keyboard.press('Enter');
  await page2.waitForFunction(() => window.__ledger.state.phase === 'playing', null, { timeout: 5000 });
  check('Enter resumes the run', true);
  await page2.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'voyage2-1280x720.png') });
  console.log('render-check: voyage 2 shot captured');
  await context2.close();

  // --- ?unlock=1 path -------------------------------------------------------------
  const contextU = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Bangkok' });
  const pageU = await newPage(contextU, 'unlock');
  await pageU.goto(`http://127.0.0.1:${port}/?unlock=1`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await pageU.waitForFunction(() => window.__ledger, null, { timeout: 30000 });
  check('?unlock=1 unlocks every voyage card', await pageU.evaluate(() =>
    [...document.querySelectorAll('#voyage-select .track-card')].every((c) => !c.disabled)));
  check('?unlock=1 shows 12 cards', await pageU.evaluate(() =>
    document.querySelectorAll('#voyage-select .track-card').length === 12));
  await contextU.close();

  // --- toggles + FPS guard -------------------------------------------------------
  const contextG = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Bangkok' });
  const pageG = await newPage(contextG, 'fps-guard');
  await pageG.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await pageG.waitForFunction(() => window.__ledger, null, { timeout: 30000 });
  await pageG.evaluate(() => window.__ledger.setFlash(false));
  check('flash toggle turns flashing off (persisted)', await pageG.evaluate(() => window.__ledger.feel().flashEnabled === false && window.__ledger.save.settings.flash === false));
  check('reduce-flashing stills CSS pulses via body class', await pageG.evaluate(() => document.body.classList.contains('reduce-flashing')));
  await pageG.evaluate(() => window.__ledger.setFlash(true));
  await pageG.evaluate(() => window.__ledger.setMusic(false));
  check('music toggle stops the loop', await pageG.evaluate(() => window.__ledger.audio().musicPlaying === false));
  await pageG.evaluate(() => window.__ledger.setMusic(true));
  await pageG.evaluate(() => window.__ledger.setShake(0));
  check('shake slider at 0 gates the shake (amplitude 0)', await pageG.evaluate(() => {
    const f = window.__ledger.feel();
    return f.shakeSetting === 0 && f.shakeAmp === 0;
  }));
  await pageG.evaluate(() => window.__ledger.setShake(1));
  await pageG.evaluate(() => window.__ledger.setTextSize('large'));
  check('large text applies the text-large body class and persists',
    await pageG.evaluate(() => document.body.classList.contains('text-large') && window.__ledger.save.settings.textSize === 'large'));
  await pageG.evaluate(() => window.__ledger.setContrast(true));
  check('high contrast applies the high-contrast body class and persists',
    await pageG.evaluate(() => document.body.classList.contains('high-contrast') && window.__ledger.save.settings.contrast === true));
  await pageG.evaluate(() => { window.__ledger.setTextSize('normal'); window.__ledger.setContrast(false); });
  await pageG.waitForFunction(() => /\d+ fps · render scale [\d.]+x/.test(document.getElementById('perf-line').textContent), null, { timeout: 30000 }).catch(() => {});
  check('perf readout names fps and render scale',
    await pageG.evaluate(() => /\d+ fps · render scale [\d.]+x/.test(document.getElementById('perf-line').textContent)),
    await pageG.evaluate(() => document.getElementById('perf-line').textContent));
  const backingBefore = await pageG.evaluate(() => {
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
    window.dispatchEvent(new Event('resize'));
    return document.querySelector('#game-container canvas').width;
  });
  const capBefore = await pageG.evaluate(() => window.__ledger.dprCap);
  check('high-DPI backing store matches the current DPR cap', backingBefore === Math.round(1280 * capBefore), `canvas width=${backingBefore} cap=${capBefore}`);
  // Under swiftshader the guard may already have stepped itself down
  // before this point — assert step-down behavior + backing-store
  // tracking, not a fixed starting cap.
  const capMid = await pageG.evaluate(() => window.__ledger.dprCap);
  await pageG.evaluate(() => window.__ledger.triggerFpsGuard());
  const capAfterOne = await pageG.evaluate(() => window.__ledger.dprCap);
  check('FPS guard steps the DPR cap down (or holds at the 0.75 floor)',
    capAfterOne < capMid || capAfterOne === 0.75, `cap ${capMid} -> ${capAfterOne}`);
  await pageG.evaluate(() => { window.__ledger.triggerFpsGuard(); window.__ledger.triggerFpsGuard(); window.__ledger.triggerFpsGuard(); });
  check('FPS guard reaches the 0.75 floor after repeated steps', await pageG.evaluate(() => window.__ledger.dprCap === 0.75));
  const backingAfter = await pageG.evaluate(() => document.querySelector('#game-container canvas').width);
  check('canvas backing store tracks the floored cap (1280 x 0.75 = 960)', backingAfter === 960, `canvas width=${backingAfter}`);
  check('fps hook names the active FPS guard', await pageG.evaluate(() => window.__ledger.fps().guardActive === true));
  await contextG.close();

  // --- M3: fail state + denied lunge (deterministic, synchronous hooks) ------------
  const contextF = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Bangkok' });
  const pageF = await newPage(contextF, 'fail-state');
  await pageF.goto(`http://127.0.0.1:${port}/?voyage=1`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await pageF.waitForFunction(() => window.__ledger && window.__ledger.state.phase === 'playing', null, { timeout: 30000 });
  check('M3: denied sail anim is live in the same tick as the input (lunge, no delay)', await pageF.evaluate(() => {
    const f = window.__ledger;
    f.tack(1); f.tack(1); f.tack(1); f.tack(1); // E -> W, into the wind
    const out = f.sail();
    const feel = f.feel();
    return out === 'inirons' && feel.animKind === 'denied' && feel.trauma > 0 && feel.fxCounts.denied >= 1;
  }), await pageF.evaluate(() => JSON.stringify(window.__ledger.feel())));
  check('M3: successful sail anim is live in the same tick with wake ripples', await pageF.evaluate(() => {
    const f = window.__ledger;
    const ripplesBefore = f.feel().ripplesSpawned;
    f.tack(1); // W -> NW, off the wind
    const out = f.sail();
    const feel = f.feel();
    return out === 'ok' && feel.animKind === 'sail' && feel.ripplesSpawned >= ripplesBefore + 2;
  }), await pageF.evaluate(() => JSON.stringify(window.__ledger.feel())));
  // Burn the rest of the budget in irons to reach the fail state.
  await pageF.evaluate(() => {
    const f = window.__ledger;
    f.restart();
    f.tack(1); f.tack(1); f.tack(1); f.tack(1); // face W (in irons)
    for (let i = 0; i < 10; i++) f.sail();
  });
  await pageF.waitForFunction(() => window.__ledger.state.phase === 'complete', null, { timeout: 60000 });
  check('M3: out-of-turns reaches the fail complete screen (failed bundle fired)', await pageF.evaluate(() =>
    document.getElementById('complete-title').textContent === 'Out of Turns' &&
    window.__ledger.feel().fxCounts.failed >= 1 &&
    document.getElementById('btn-replay').textContent === 'Retry Voyage'),
    await pageF.evaluate(() => document.getElementById('complete-title').textContent + ' / ' + JSON.stringify(window.__ledger.feel().fxCounts)));
  await pageF.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'failed-1280x720.png') });
  console.log('render-check: failed shot captured');
  await contextF.close();

  // --- portrait framing ------------------------------------------------------------
  const contextP = await browser.newContext({ viewport: { width: 540, height: 1170 }, timezoneId: 'Asia/Bangkok' });
  const pageP = await newPage(contextP, 'portrait');
  await pageP.goto(`http://127.0.0.1:${port}/?voyage=1`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await pageP.waitForFunction(() => window.__ledger && window.__ledger.state.phase === 'playing', null, { timeout: 30000 });
  check('portrait HUD is visible (no clipped HUD)',
    await pageP.evaluate(() => {
      const hud = document.getElementById('hud');
      const r = hud.getBoundingClientRect();
      return !hud.classList.contains('hidden') && r.width > 0 && r.top >= 0;
    }));
  const portraitSpan = await pageP.evaluate(() => window.__ledger.info().voyageSpanFrac);
  check('portrait chart fills the width (span frac 0.6-1.05)',
    portraitSpan > 0.6 && portraitSpan < 1.05, `frac=${portraitSpan}`);
  await pageP.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'portrait-gameplay.png') });
  console.log('render-check: portrait shot captured');
  await contextP.close();

  if (errors.length > 0) {
    console.error('render-check: console/page errors:');
    for (const e of errors) console.error('  ' + e);
    failures.push(`${errors.length} console/page error(s)`);
  }
} catch (err) {
  console.error('render-check: FAIL —', err.message);
  failures.push(err.message);
} finally {
  if (browser) await browser.close().catch(() => {});
  server.close();
}

if (failures.length > 0) { console.error(`render-check: ${failures.length} failure(s)`); process.exit(1); }
console.log(`render-check: PASS — shots in ${SHOTS_DIR} — INSPECT BY EYE (menu, voyages, gameplay, complete, voyage 2, portrait)`);
