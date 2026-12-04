// Windward Ledger v0.3.0 — size sweep screenshots.
// Serves the game dir over local HTTP and captures the menu + gameplay
// at 1280x720, 2560x1080 and 1080x2340 (portrait), plus voyage-2,
// voyage-3 (late-game) framing and a fail-state (in irons) shot. Inspect
// every shot by eye: no clipped or overlapping elements, no cut-off
// text, HUD fits, boat/ports/reefs/wind compass legible. The 1280x720
// menu + gameplay shots are also copied to docs/screenshots/ for the
// README. Same serving + Three.js-fulfilment setup as
// tests/render-check.js.
// Run: node tests/screenshots.js
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';

const GAME_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS_DIR = path.join(os.tmpdir(), 'windward-ledger-size-sweep');
const DOCS_DIR = path.join(GAME_DIR, 'docs', 'screenshots');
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

const SIZES = [
  { name: '1280x720', width: 1280, height: 720, deviceScaleFactor: 1 },
  { name: '2560x1080', width: 2560, height: 1080, deviceScaleFactor: 0.5 },
  { name: '1080x2340', width: 1080, height: 2340, deviceScaleFactor: 0.5 },
];

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const file = path.join(GAME_DIR, urlPath === '/' ? 'index.html' : urlPath);
  if (!file.startsWith(GAME_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); res.end('not found'); return;
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;

const { chromium } = loadPlaywright();
const errors = [];
let browser;
try {
  const cached = await fetchThreeModule();
  const executablePath = findHeadlessShell();
  browser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
  });
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  for (const size of SIZES) {
    const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.deviceScaleFactor, timezoneId: 'Asia/Bangkok', hasTouch: true });
    const page = await context.newPage();
    page.on('console', (msg) => { if (msg.type() === 'error') errors.push(size.name + ' console: ' + msg.text()); });
    page.on('pageerror', (err) => errors.push(size.name + ' pageerror: ' + String(err)));
    await routeThree(page, cached);
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => window.__ledger, null, { timeout: 30000 });
    await page.waitForTimeout(2500);
    await page.screenshot({ path: path.join(SHOTS_DIR, `menu-${size.name}.png`), timeout: 120000 });
    console.log(`screenshots: menu-${size.name}.png saved`);
    await page.click('#btn-play');
    await page.waitForFunction(() => window.__ledger.state.phase === 'playing', null, { timeout: 5000 });
    await page.evaluate(() => window.__ledger.autopilot(true));
    // Wait until the boat is mid-sail for an active-play shot.
    await page.waitForFunction(() => window.__ledger.info().animating === true, null, { timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(SHOTS_DIR, `gameplay-${size.name}.png`), timeout: 120000 });
    console.log(`screenshots: gameplay-${size.name}.png saved`);
    await context.close();
  }
  // Voyage-2 framing shot (Beat to Windward — upwind start).
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Bangkok', hasTouch: true });
    const page = await context.newPage();
    page.on('console', (msg) => { if (msg.type() === 'error') errors.push('voyage2 console: ' + msg.text()); });
    page.on('pageerror', (err) => errors.push('voyage2 pageerror: ' + String(err)));
    await routeThree(page, cached);
    await page.goto(`http://127.0.0.1:${port}/?voyage=2`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => window.__ledger && window.__ledger.state.phase === 'playing', null, { timeout: 30000 });
    await page.evaluate(() => window.__ledger.autopilot(true));
    await page.waitForFunction(() => window.__ledger.info().animating === true, null, { timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(900);
    await page.screenshot({ path: path.join(SHOTS_DIR, 'voyage2-1280x720.png'), timeout: 120000 });
    console.log('screenshots: voyage2-1280x720.png saved');
    await context.close();
  }
  // Voyage-3 framing shot (Reef Slalom — late-game spread evidence).
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Bangkok', hasTouch: true });
    const page = await context.newPage();
    page.on('console', (msg) => { if (msg.type() === 'error') errors.push('voyage3 console: ' + msg.text()); });
    page.on('pageerror', (err) => errors.push('voyage3 pageerror: ' + String(err)));
    await routeThree(page, cached);
    await page.goto(`http://127.0.0.1:${port}/?voyage=3`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => window.__ledger && window.__ledger.state.phase === 'playing', null, { timeout: 30000 });
    await page.evaluate(() => window.__ledger.autopilot(true));
    await page.waitForFunction(() => window.__ledger.info().animating === true, null, { timeout: 60000 }).catch(() => {});
    await page.waitForTimeout(900);
    await page.screenshot({ path: path.join(SHOTS_DIR, 'voyage3-1280x720.png'), timeout: 120000 });
    console.log('screenshots: voyage3-1280x720.png saved');
    await context.close();
  }
  // Voyage-12 framing shot (Grand Ledger — late-game cell-reading evidence:
  // coordinate labels + cell-square highlight under the boat).
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Bangkok', hasTouch: true });
    const page = await context.newPage();
    page.on('console', (msg) => { if (msg.type() === 'error') errors.push('voyage12 console: ' + msg.text()); });
    page.on('pageerror', (err) => errors.push('voyage12 pageerror: ' + String(err)));
    await routeThree(page, cached);
    await page.goto(`http://127.0.0.1:${port}/?voyage=12&unlock=1`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => window.__ledger && window.__ledger.state.phase === 'playing', null, { timeout: 30000 });
    await page.evaluate(() => window.__ledger.autopilot(true));
    await page.waitForFunction(() => window.__ledger.info().animating === true, null, { timeout: 60000 }).catch(() => {});
    await page.waitForTimeout(900);
    await page.screenshot({ path: path.join(SHOTS_DIR, 'voyage12-1280x720.png'), timeout: 120000 });
    console.log('screenshots: voyage12-1280x720.png saved');
    await context.close();
  }
  // Fail-state shot: sailing into the wind sits in irons with the named toast.
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Bangkok', hasTouch: true });
    const page = await context.newPage();
    page.on('console', (msg) => { if (msg.type() === 'error') errors.push('fail console: ' + msg.text()); });
    page.on('pageerror', (err) => errors.push('fail pageerror: ' + String(err)));
    await routeThree(page, cached);
    await page.goto(`http://127.0.0.1:${port}/?voyage=2`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => window.__ledger && window.__ledger.state.phase === 'playing', null, { timeout: 30000 });
    await page.evaluate(() => {
      const f = window.__ledger;
      f.tack(-1); // NW -> W, dead into the wind
      f.sail();
    });
    await page.waitForFunction(() => window.__ledger.info().lastDenied === 'inirons', null, { timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SHOTS_DIR, 'fail-inirons-1280x720.png'), timeout: 120000 });
    console.log('screenshots: fail-inirons-1280x720.png saved');
    await context.close();
  }
  // M3 motion sequence: sail tween + denied lunge, frame by frame.
  // The anim clock is pinned via the exposed state so each capture
  // lands at a known anticipation -> impact -> aftermath beat even
  // under swiftshader's slow frames. Inspect by eye: the boat must
  // travel cell to cell on the sail, and surge-and-recoil (never
  // enter the blocked square) on the denied sail.
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Bangkok', hasTouch: true });
    const page = await context.newPage();
    page.on('console', (msg) => { if (msg.type() === 'error') errors.push('motion console: ' + msg.text()); });
    page.on('pageerror', (err) => errors.push('motion pageerror: ' + String(err)));
    await routeThree(page, cached);
    await page.goto(`http://127.0.0.1:${port}/?voyage=1`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => window.__ledger && window.__ledger.state.phase === 'playing', null, { timeout: 30000 });
    // Sail sequence: E from home B5 toward C5. The anim duration is
    // stretched to 10s and t pinned by fraction, so the render loop
    // cannot finish the tween during swiftshader screenshot latency
    // (first attempt: every frame landed at rest on the destination).
    await page.evaluate(() => { window.__ledger.sail(); });
    for (const [tag, frac] of [['sail-0', 0.05], ['sail-1', 0.35], ['sail-2', 0.65], ['sail-3', 0.92]]) {
      await page.evaluate((f) => {
        const a = window.__ledger.state.anim;
        if (a) { a.dur = 10; a.t = f * 10; }
      }, frac);
      await page.screenshot({ path: path.join(SHOTS_DIR, `motion-${tag}-1280x720.png`), timeout: 120000 });
      console.log(`screenshots: motion-${tag}-1280x720.png saved`);
    }
    // Denied sequence: face W (in irons), sail, capture the lunge peak.
    await page.evaluate(() => {
      const f = window.__ledger;
      f.restart();
      f.tack(1); f.tack(1); f.tack(1); f.tack(1);
      f.sail();
    });
    for (const [tag, frac] of [['denied-0', 0.08], ['denied-1', 0.5], ['denied-2', 0.9]]) {
      await page.evaluate((f) => {
        const a = window.__ledger.state.anim;
        if (a) { a.dur = 10; a.t = f * 10; }
      }, frac);
      await page.screenshot({ path: path.join(SHOTS_DIR, `motion-${tag}-1280x720.png`), timeout: 120000 });
      console.log(`screenshots: motion-${tag}-1280x720.png saved`);
    }
    await context.close();
  }
  fs.mkdirSync(DOCS_DIR, { recursive: true });
  for (const [src, dst] of [
    ['menu-1280x720.png', 'menu-1280x720.png'],
    ['gameplay-1280x720.png', 'gameplay-1280x720.png'],
  ]) {
    fs.copyFileSync(path.join(SHOTS_DIR, src), path.join(DOCS_DIR, dst));
    console.log(`screenshots: docs/screenshots/${dst} refreshed`);
  }
  if (errors.length > 0) {
    console.error('screenshots: errors seen:');
    errors.forEach((e) => console.error('  ' + e));
    process.exitCode = 1;
  } else {
    console.log(`screenshots: done — shots in ${SHOTS_DIR} (menu/gameplay copied to docs/screenshots/), zero console/page errors. INSPECT BY EYE.`);
  }
} catch (err) {
  console.error('screenshots: FAIL —', err.message);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  server.close();
}
