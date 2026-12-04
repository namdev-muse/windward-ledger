// Windward Ledger v0.3.0 — presentation layer: Three.js rendering,
// input, audio, game feel and the screen stack. All rules live in
// physics.js (pure sim); this file only shows them. Identity:
// bleached canvas, tarred oak, sea-glass green, parchment charts,
// ink. Zero neon. Every input is a discrete tap, never a hold.
import * as THREE from 'three';
import {
  VERSION, GRID_W, GRID_D, CELL, HEADINGS, HEADING_VEC,
  VOYAGES, voyageById, cellAt, solveVoyage, startVoyage as simStartVoyage,
  tack as simTack, sail as simSail, restartVoyage as simRestart, step as simStep,
  deliveriesMade, turnsLeft, pointOfSail,
  defaultSave, parseSave, serializeSave, recordBest, isVoyageUnlocked, rankFor,
  FEEDBACK, clamp, mulberry32, SCORE,
} from './physics.js';

const SAVE_KEY = 'windward-ledger-save-v1';
const $ = (id) => document.getElementById(id);

// ------------------------------------------------------------------ save + URL
let save = defaultSave();
try { save = parseSave(localStorage.getItem(SAVE_KEY) || ''); } catch { /* private mode */ }
function persistSave() {
  try { localStorage.setItem(SAVE_KEY, serializeSave(save)); } catch { /* private mode */ }
}
const urlParams = new URLSearchParams(location.search);
const urlVoyage = parseInt(urlParams.get('voyage') || '', 10);
const urlSeed = parseInt(urlParams.get('seed') || '', 10);
const unlockAll = urlParams.get('unlock') === '1';

// ------------------------------------------------------------------ state
const state = {
  phase: 'menu', // 'menu' | 'playing' | 'paused' | 'complete'
  screenStack: ['menu'],
  selectedVoyageId: 1,
  voyageId: 1,
  sim: null,
  demoSim: null,
  demoStep: 0,
  demoTimer: 0,
  demoIndex: 0,
  demoActions: [],
  demoWait: 0,
  seedCounter: 0,
  trauma: 0,
  hitStopUntil: 0,
  flashT: 0,
  lastDenied: 'none',
  lastToast: '',
  anim: null, // {kind, t, dur, from:{x,z,yaw}, to:{x,z,yaw}}
  animating: false,
  fxCounts: { tack: 0, sail: 0, delivery: 0, denied: 0, restart: 0, clear: 0, failed: 0 },
  ripplesSpawned: 0,
  autopilot: false,
  autopilotTimer: 0,
  autopilotIndex: 0,
  autopilotActions: [],
  completeTimer: -1,
  toastUntil: 0,
  fpsEma: 16,
  guardCooldownUntil: 0,
  guardSteps: 0,
  startTime: performance.now(),
};
function nextSeed() {
  state.seedCounter += 1;
  return (urlSeed > 0 ? urlSeed : 1000 + state.seedCounter * 37) >>> 0;
}
function activeSim() {
  return state.phase === 'menu' ? state.demoSim : state.sim;
}
function voyageUnlocked(id) {
  return unlockAll || isVoyageUnlocked(save, id);
}

// World mapping: grid x west->east, z north->south. Camera sits
// south of the chart looking north, so east reads right.
function wx(gx) { return gx - (GRID_W - 1) / 2; }
function wz(gz) { return gz - (GRID_D - 1) / 2; }
function headingYaw(heading) {
  const v = HEADING_VEC[heading] || { x: 1, z: 0 };
  return Math.atan2(v.x, v.z);
}

// ------------------------------------------------------------------ audio
let audioCtx = null;
let masterGain = null;
let musicTimer = null;
let musicStep = 0;
function ensureAudio() {
  if (audioCtx) { if (audioCtx.state === 'suspended') audioCtx.resume(); return; }
  try {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    masterGain = audioCtx.createGain();
    masterGain.gain.value = (save.settings.muted ? 0 : (save.settings.volume ?? 60) / 100) * 0.9;
    masterGain.connect(audioCtx.destination);
  } catch { audioCtx = null; }
}
function tone(freq, dur, type = 'sine', gain = 0.2, slideTo = null, delay = 0) {
  if (!audioCtx || !masterGain) return;
  const t0 = audioCtx.currentTime + delay;
  const osc = audioCtx.createOscillator();
  const g = audioCtx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  osc.connect(g); g.connect(masterGain);
  osc.start(t0); osc.stop(t0 + dur + 0.05);
}
function noiseBurst(dur, gain = 0.25, delay = 0, cutoff = 900) {
  if (!audioCtx || !masterGain) return;
  const t0 = audioCtx.currentTime + delay;
  const len = Math.max(1, Math.floor(audioCtx.sampleRate * dur));
  const buffer = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = audioCtx.createBufferSource();
  src.buffer = buffer;
  const filter = audioCtx.createBiquadFilter();
  filter.type = 'lowpass'; filter.frequency.value = cutoff;
  const g = audioCtx.createGain();
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  src.connect(filter); filter.connect(g); g.connect(masterGain);
  src.start(t0);
}
function playSfx(name) {
  if (!audioCtx || save.settings.sfx === false || save.settings.muted) return;
  if (name === 'tack') { tone(520, 0.07, 'triangle', 0.16); noiseBurst(0.06, 0.08, 0, 2400); }
  else if (name === 'sail') { noiseBurst(0.32, 0.22, 0, 1100); tone(196, 0.22, 'sine', 0.07, 147); }
  else if (name === 'bell') { tone(880, 0.7, 'sine', 0.22); tone(1318, 0.5, 'sine', 0.1); tone(1760, 0.35, 'sine', 0.05); }
  else if (name === 'denied') { tone(120, 0.18, 'square', 0.12, 70); noiseBurst(0.1, 0.1, 0, 500); }
  else if (name === 'clear') { [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.5, 'triangle', 0.16, null, i * 0.1)); }
  else if (name === 'lost') { tone(392, 0.4, 'triangle', 0.14, 262); tone(262, 0.5, 'triangle', 0.12, 196, 0.18); }
  else if (name === 'ui') { tone(700, 0.05, 'triangle', 0.07); }
  else if (name === 'buy') { tone(990, 0.12, 'triangle', 0.12); tone(1320, 0.16, 'triangle', 0.1, null, 0.07); }
  else if (name === 'storm') { noiseBurst(0.6, 0.3, 0, 700); }
}
function musicLift() {
  const sim = activeSim();
  return sim ? deliveriesMade(sim) : 0;
}
const MUSIC_SCALE = [0, 2, 4, 7, 9];
function scheduleMusic() {
  if (!audioCtx || !masterGain || save.settings.music === false || save.settings.muted) return;
  const lift = musicLift();
  const root = 196; // G3
  const stepIdx = musicStep % 16;
  if (stepIdx % 8 === 0) {
    const chord = [0, 4, 7][Math.floor(musicStep / 8) % 3];
    tone(root * Math.pow(2, chord / 12), 3.2, 'sine', 0.05);
    tone(root * 2 * Math.pow(2, chord / 12), 3.2, 'sine', 0.025);
  }
  if (stepIdx % 4 === 2) {
    const n = MUSIC_SCALE[(musicStep * 7) % MUSIC_SCALE.length];
    tone(root * 2 * Math.pow(2, n / 12), 0.8, 'triangle', 0.045 + lift * 0.012);
  }
  if (lift >= 1 && stepIdx % 2 === 1) {
    const n = MUSIC_SCALE[(musicStep * 3 + 2) % MUSIC_SCALE.length];
    tone(root * 4 * Math.pow(2, n / 12), 0.4, 'sine', 0.02 + lift * 0.008);
  }
  // Deeper lift (M3): from the second delivery a low keel note
  // grounds the tune, so progress is heard as well as counted.
  if (lift >= 2 && stepIdx % 4 === 0) {
    tone(root / 2, 1.6, 'sine', 0.05);
  }
  musicStep++;
}
function startMusic() {
  ensureAudio();
  if (musicTimer) return;
  musicTimer = setInterval(scheduleMusic, 420);
}
function stopMusic() {
  if (musicTimer) { clearInterval(musicTimer); musicTimer = null; }
}
function audioInfo() {
  return {
    hasAudio: !!audioCtx,
    musicOn: save.settings.music !== false,
    musicPlaying: !!musicTimer && save.settings.music !== false && !save.settings.muted,
    lift: musicLift(),
  };
}
function applyVolume() {
  if (masterGain) masterGain.gain.value = (save.settings.muted ? 0 : (save.settings.volume ?? 60) / 100) * 0.9;
  const label = save.settings.muted ? 'Sound: Off' : 'Sound: On';
  for (const id of ['btn-mute-hud', 'btn-mute-menu', 'btn-mute-pause']) {
    const el = $(id);
    if (el) el.textContent = label;
  }
}
function toggleMute() {
  save.settings.muted = !save.settings.muted;
  persistSave();
  applyVolume();
  if (!save.settings.muted) { ensureAudio(); startMusic(); }
}

// ------------------------------------------------------------------ three setup
let renderer = null;
let scene = null;
let camera = null;
let dprCap = 2;
let boatGroup = null;
let sailMesh = null;
let headingArrow = null;
let cellHighlight = null;
let waterMesh = null;
let waterTexture = null;
let portMeshes = []; // {x,z,index,lampMat,ring}
let sceneGroup = null;
let particlePoints = null;
let particleData = null;
let ripples = [];
let camShake = { x: 0, y: 0 };
let shakeSetting = (save.settings.shake ?? 100) / 100;

function initThree() {
  const container = $('game-container');
  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.appendChild(renderer.domElement);
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0xbfd9d2);
  scene.fog = new THREE.Fog(0xbfd9d2, 26, 62);
  camera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.1, 140);
  // Lights: hemisphere sky/sea + shadow-casting sun.
  const hemi = new THREE.HemisphereLight(0xeaf4ee, 0x2e5f74, 0.85);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff1d6, 1.9);
  sun.position.set(9, 16, 6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -11; sun.shadow.camera.right = 11;
  sun.shadow.camera.top = 10; sun.shadow.camera.bottom = -10;
  sun.shadow.camera.near = 2; sun.shadow.camera.far = 45;
  sun.shadow.bias = -0.0004;
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0x9fc4b8, 0.35);
  fill.position.set(-8, 6, -6);
  scene.add(fill);
  renderer.domElement.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    if (state.phase === 'playing') pauseGame();
  });
  window.addEventListener('resize', onResize);
  frameCamera();
}
function onResize() {
  if (!renderer || !camera) return;
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
  renderer.setSize(window.innerWidth, window.innerHeight);
  frameCamera();
}
function frameCamera() {
  if (!camera) return;
  const aspect = window.innerWidth / window.innerHeight;
  const portrait = aspect < 1;
  const fovRad = (camera.fov * Math.PI) / 180;
  // Fit the 12-wide chart with margin; portrait fits by width.
  const halfW = GRID_W / 2 + 1.6;
  const distW = halfW / (Math.tan(fovRad / 2) * aspect);
  const halfD = GRID_D / 2 + 2.2;
  const distD = halfD / Math.tan(fovRad / 2);
  const dist = Math.max(distW, distD) * 1.12;
  const tilt = portrait ? 0.62 : 0.55;
  const cx = state.phase === 'menu' && !portrait ? -2.3 : 0;
  camera.position.set(cx, dist * tilt, dist * 0.82);
  camera.lookAt(cx, 0, -0.4);
}
function voyageSpanFrac() {
  if (!camera) return 0;
  const a = worldToScreen(wx(0), 0, wz(4));
  const b = worldToScreen(wx(GRID_W - 1), 0, wz(4));
  if (!a || !b) return 0;
  return Math.abs(b.x - a.x) / window.innerWidth;
}
function worldToScreen(x, y, z) {
  if (!camera) return null;
  const v = new THREE.Vector3(x, y, z).project(camera);
  return { x: ((v.x + 1) / 2) * window.innerWidth, y: ((-v.y + 1) / 2) * window.innerHeight };
}
function cellScreen(gx, gz) {
  return worldToScreen(wx(gx), 0.2, wz(gz));
}

// ------------------------------------------------------------------ textures
function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
function makeWaterTexture() {
  return canvasTexture(1024, 768, (g, w, h) => {
    g.fillStyle = '#2e6b7a';
    g.fillRect(0, 0, w, h);
    const rng = mulberry32(1234);
    for (let i = 0; i < 260; i++) {
      const x = rng() * w; const y = rng() * h; const r = 18 + rng() * 70;
      const grad = g.createRadialGradient(x, y, 0, x, y, r);
      const pale = rng() > 0.5;
      grad.addColorStop(0, pale ? 'rgba(159,196,184,0.16)' : 'rgba(22,48,62,0.18)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grad;
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    }
    // Chart grid: one square per sea cell, aligned EXACTLY to the true
    // cells. The water plane is 15.5 x 11.5 world units centred on the
    // origin; cell (0,0) spans x -6..-5, z -4.5..-3.5 (wx/wz spacing 1).
    // In canvas fractions: west edge of cell 0 at 1.75/15.5, cell width
    // 1/15.5; north edge of row 0 at 1.25/11.5, cell height 1/11.5
    // (canvas top = north after the plane's -90° X rotation, flipY on).
    // v0.2.3 fix: the old 9%/10% margins made texture cells 1.059 world
    // units wide, drifting gridlines ±0.35 cell from true boundaries at
    // the east/west edges — players counting squares landed off-cell.
    const marginX = w * (1.75 / 15.5); const marginY = h * (1.25 / 11.5);
    const cw = w / 15.5;
    const ch = h / 11.5;
    // Faint checker shading so adjacent squares read apart when counting
    // cells from a tilted, scaled view (v0.2.5 M2 playtest fix).
    for (let z = 0; z < GRID_D; z++) {
      for (let x = 0; x < GRID_W; x++) {
        g.fillStyle = (x + z) % 2 === 0 ? 'rgba(244,232,200,0.045)' : 'rgba(10,26,34,0.045)';
        g.fillRect(marginX + x * cw, marginY + z * ch, cw, ch);
      }
    }
    g.strokeStyle = 'rgba(232,217,176,0.45)';
    g.lineWidth = 1.4;
    for (let i = 0; i <= GRID_W; i++) {
      g.beginPath(); g.moveTo(marginX + i * cw, marginY); g.lineTo(marginX + i * cw, h - marginY); g.stroke();
    }
    for (let i = 0; i <= GRID_D; i++) {
      g.beginPath(); g.moveTo(marginX, marginY + i * ch); g.lineTo(w - marginX, marginY + i * ch); g.stroke();
    }
    g.strokeStyle = 'rgba(232,217,176,0.7)';
    g.lineWidth = 3;
    g.strokeRect(marginX, marginY, w - marginX * 2, h - marginY * 2);
    // Engraved chart coordinates (v0.2.5 M2 playtest fix): columns A–L
    // west→east along the north/south edges, rows 1–9 north→south along
    // the west/east edges, so any cell can be named exactly ("F9")
    // instead of counted from a screenshot. Canvas top = north (row 1).
    g.fillStyle = 'rgba(232,217,176,0.88)';
    g.font = 'bold 20px Georgia, "Times New Roman", serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (let x = 0; x < GRID_W; x++) {
      const letter = String.fromCharCode(65 + x);
      const cxp = marginX + (x + 0.5) * cw;
      g.fillText(letter, cxp, marginY - 22);
      g.fillText(letter, cxp, h - marginY + 22);
    }
    for (let z = 0; z < GRID_D; z++) {
      const num = String(z + 1);
      const czp = marginY + (z + 0.5) * ch;
      g.fillText(num, marginX - 24, czp);
      g.fillText(num, w - marginX + 24, czp);
    }
    // Compass rose watermark, south-west corner of the chart.
    const cx = marginX + cw * 1.1; const cy = h - marginY - ch * 0.9;
    g.save(); g.translate(cx, cy);
    g.strokeStyle = 'rgba(232,217,176,0.4)'; g.lineWidth = 1.5;
    g.beginPath(); g.arc(0, 0, 26, 0, Math.PI * 2); g.stroke();
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.sin(a) * 24, -Math.cos(a) * 24); g.stroke();
    }
    g.restore();
  });
}
function makeSailTexture() {
  return canvasTexture(256, 256, (g, w, h) => {
    g.fillStyle = '#efe3c2';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(138,109,59,0.55)';
    g.lineWidth = 2;
    for (let i = 1; i < 5; i++) {
      g.beginPath(); g.moveTo(0, (h / 5) * i); g.lineTo(w, (h / 5) * i); g.stroke();
    }
    g.strokeStyle = 'rgba(42,33,24,0.7)';
    g.lineWidth = 5;
    g.strokeRect(4, 4, w - 8, h - 8);
    // Ledger mark: inked compass star.
    g.save(); g.translate(w / 2, h / 2);
    g.fillStyle = '#2e5f74';
    for (let i = 0; i < 4; i++) {
      g.rotate(Math.PI / 2);
      g.beginPath(); g.moveTo(0, -52); g.lineTo(11, 0); g.lineTo(-11, 0); g.closePath(); g.fill();
    }
    g.fillStyle = '#8a6d3b';
    g.beginPath(); g.arc(0, 0, 9, 0, Math.PI * 2); g.fill();
    g.restore();
  });
}
function makeWoodTexture() {
  return canvasTexture(256, 128, (g, w, h) => {
    g.fillStyle = '#4a3624';
    g.fillRect(0, 0, w, h);
    const rng = mulberry32(77);
    for (let i = 0; i < 46; i++) {
      g.strokeStyle = `rgba(${20 + rng() * 40},${14 + rng() * 26},${8 + rng() * 16},0.5)`;
      g.lineWidth = 1 + rng() * 2;
      const y = rng() * h;
      g.beginPath(); g.moveTo(0, y);
      g.bezierCurveTo(w * 0.3, y + rng() * 6 - 3, w * 0.7, y + rng() * 6 - 3, w, y);
      g.stroke();
    }
  });
}

// ------------------------------------------------------------------ world build
const MATS = {};
function initMaterials() {
  MATS.hull = new THREE.MeshStandardMaterial({ map: makeWoodTexture(), roughness: 0.85, metalness: 0.05 });
  MATS.deck = new THREE.MeshStandardMaterial({ color: 0x8a6d3b, roughness: 0.9 });
  MATS.sail = new THREE.MeshStandardMaterial({ map: makeSailTexture(), side: THREE.DoubleSide, roughness: 0.9 });
  MATS.mast = new THREE.MeshStandardMaterial({ color: 0x3a2a1c, roughness: 0.85 });
  MATS.sand = new THREE.MeshStandardMaterial({ color: 0xd9c48f, roughness: 1 });
  MATS.leaf = new THREE.MeshStandardMaterial({ color: 0x3f7d6b, roughness: 0.95 });
  MATS.trunk = new THREE.MeshStandardMaterial({ color: 0x5a4230, roughness: 0.95 });
  MATS.rock = new THREE.MeshStandardMaterial({ color: 0x4a4a52, roughness: 1, flatShading: true });
  MATS.dock = new THREE.MeshStandardMaterial({ color: 0x6b4f30, roughness: 0.9 });
  MATS.lampPost = new THREE.MeshStandardMaterial({ color: 0x2a2118, roughness: 0.7, metalness: 0.3 });
  MATS.arrow = new THREE.MeshStandardMaterial({ color: 0x8a6d3b, roughness: 0.5, metalness: 0.55, emissive: 0x2a1e08 });
  MATS.foam = new THREE.MeshBasicMaterial({ color: 0xeaf4ee, transparent: true, opacity: 0.5 });
}
function makeBoat() {
  const group = new THREE.Group();
  const hull = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.24, 1.05), MATS.hull);
  hull.position.y = 0.14; hull.castShadow = true;
  group.add(hull);
  const bow = new THREE.Mesh(new THREE.ConeGeometry(0.27, 0.55, 4), MATS.hull);
  bow.rotation.x = Math.PI / 2; bow.rotation.y = Math.PI / 4;
  bow.scale.set(1, 1, 0.45);
  bow.position.set(0, 0.14, 0.72); bow.castShadow = true;
  group.add(bow);
  const deck = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.05, 0.92), MATS.deck);
  deck.position.y = 0.28;
  group.add(deck);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 1.25, 8), MATS.mast);
  mast.position.set(0, 0.9, 0.08); mast.castShadow = true;
  group.add(mast);
  const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.78, 6), MATS.mast);
  boom.rotation.x = Math.PI / 2;
  boom.position.set(0, 0.42, 0.08);
  group.add(boom);
  // Fore-aft sail (plane in the YZ plane) so the canvas reads broad
  // from the south camera on east/west headings.
  sailMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.74, 0.92, 6, 1), MATS.sail);
  sailMesh.rotation.y = Math.PI / 2;
  sailMesh.position.set(0, 0.9, 0.08);
  sailMesh.castShadow = true;
  group.add(sailMesh);
  const lantern = new THREE.Mesh(
    new THREE.SphereGeometry(0.07, 10, 8),
    new THREE.MeshStandardMaterial({ color: 0xe0a458, emissive: 0xcc7a2a, emissiveIntensity: 1.4 }),
  );
  lantern.position.set(0, 0.42, -0.5);
  group.add(lantern);
  // Heading arrow: shows current heading only (never a route). Tip sits
  // ~1 cell ahead so it points at the next square, not beyond it
  // (v0.2.4: the old tip at ~1.8 cells overshot the target square and
  // misled cell reading in the M2 playtest).
  headingArrow = new THREE.Group();
  const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.06, 0.42), MATS.arrow);
  shaft.position.z = 0.6;
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.4, 4), MATS.arrow);
  head.rotation.x = Math.PI / 2;
  head.position.z = 0.95;
  headingArrow.add(shaft, head);
  headingArrow.position.y = 0.22;
  group.add(headingArrow);
  // Cell ring: marks the boat's current chart cell (feedback, not a route).
  // Outer radius clears the hull so the ring peeks out on dock cells, and
  // it floats above dock height (dock top ~0.16) — v0.2.2 M2 playtest fix:
  // at 0.53/y0.06 the ring hid under the hull and inside the dock box.
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.54, 0.68, 32),
    new THREE.MeshBasicMaterial({ color: 0xffc46b, transparent: true, opacity: 0.95, side: THREE.DoubleSide }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.2;
  group.add(ring);
  group.userData.cellRing = ring;
  // Mast pennant: lamp-amber flag so the boat reads on every heading,
  // including N/S where the fore-aft sail is edge-on (M2 playtest fix).
  const pennant = new THREE.Mesh(
    new THREE.PlaneGeometry(0.34, 0.15),
    new THREE.MeshStandardMaterial({ color: 0xe0a458, side: THREE.DoubleSide, roughness: 0.8 }),
  );
  pennant.position.set(0.19, 1.48, 0.08);
  group.add(pennant);
  return group;
}
// Cell-square highlight: a flat 1×1 parchment-amber square marking the
// boat's exact chart cell (v0.2.5 M2 playtest fix). It lives OUTSIDE the
// rotating boat group so it always stays aligned to the grid squares —
// on diagonal headings a child of the boat would turn diamond and stop
// naming the cell. Positioned from the sim cell every frame.
function makeCellHighlight() {
  const tex = canvasTexture(128, 128, (g, w, h) => {
    g.fillStyle = 'rgba(255,196,107,0.20)';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(255,196,107,0.95)';
    g.lineWidth = 9;
    g.strokeRect(4.5, 4.5, w - 9, h - 9);
    g.strokeStyle = 'rgba(42,33,24,0.55)';
    g.lineWidth = 2;
    g.strokeRect(10, 10, w - 20, h - 20);
  });
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }),
  );
  mesh.rotation.x = -Math.PI / 2;
  // Above dock-top height (~0.16) so the square still reads on port
  // cells, where a water-level square would hide inside the dock box.
  mesh.position.y = 0.19;
  mesh.renderOrder = 2;
  return mesh;
}
// Chart coordinate name for a cell: columns A–L (west→east), rows 1–9
// (north→south). Matches the engraved labels on the chart edges.
function cellName(x, z) {
  return String.fromCharCode(65 + x) + String(z + 1);
}
function makeIsland(x, z, seed) {
  const rng = mulberry32(seed);
  const group = new THREE.Group();
  const sand = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.48, 0.16, 10), MATS.sand);
  sand.position.y = 0.05; sand.receiveShadow = true; sand.castShadow = true;
  group.add(sand);
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.55, 6), MATS.trunk);
  trunk.position.set(0.05, 0.36, 0); trunk.rotation.z = 0.14; trunk.castShadow = true;
  group.add(trunk);
  for (let i = 0; i < 3; i++) {
    const puff = new THREE.Mesh(new THREE.SphereGeometry(0.24 - i * 0.04, 8, 6), MATS.leaf);
    puff.position.set(0.12 + (rng() - 0.5) * 0.22, 0.68 + i * 0.1, (rng() - 0.5) * 0.22);
    puff.castShadow = true;
    group.add(puff);
  }
  group.position.set(wx(x), 0, wz(z));
  return group;
}
function makeReef(x, z, seed) {
  const rng = mulberry32(seed);
  const group = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(0.16 + rng() * 0.12, 0), MATS.rock);
    rock.position.set((rng() - 0.5) * 0.4, 0.05 + rng() * 0.08, (rng() - 0.5) * 0.4);
    rock.rotation.set(rng() * 3, rng() * 3, rng() * 3);
    rock.castShadow = true;
    group.add(rock);
  }
  const foam = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.44, 18), MATS.foam);
  foam.rotation.x = -Math.PI / 2;
  foam.position.y = 0.03;
  group.add(foam);
  group.position.set(wx(x), 0, wz(z));
  return group;
}
function makePort(x, z, isHome, index) {
  const group = new THREE.Group();
  const dock = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.12, 0.86), MATS.dock);
  dock.position.y = 0.1; dock.castShadow = true; dock.receiveShadow = true;
  group.add(dock);
  for (const [px, pz] of [[-0.36, -0.36], [0.36, -0.36], [-0.36, 0.36], [0.36, 0.36]]) {
    const pile = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.3, 6), MATS.trunk);
    pile.position.set(px, 0.02, pz);
    group.add(pile);
  }
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, isHome ? 0.95 : 0.8, 8), MATS.lampPost);
  post.position.set(0.28, 0.55, -0.28); post.castShadow = true;
  group.add(post);
  const lampMat = new THREE.MeshStandardMaterial({
    color: isHome ? 0x9fc4b8 : 0xe0a458,
    emissive: isHome ? 0x3f7d6b : 0xcc7a2a,
    emissiveIntensity: isHome ? 0.9 : 1.1,
  });
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 10), lampMat);
  lamp.position.set(0.28, isHome ? 1.08 : 1.0, -0.28);
  group.add(lamp);
  if (isHome) {
    const flag = new THREE.Mesh(
      new THREE.PlaneGeometry(0.34, 0.2),
      new THREE.MeshStandardMaterial({ color: 0x2e5f74, side: THREE.DoubleSide, roughness: 0.9 }),
    );
    flag.position.set(0.46, 0.95, -0.28);
    group.add(flag);
  }
  // Port ring: above the dock top (~0.16) so it reads from the tilted
  // camera, but inside the cell square (outer 0.52) so it never overlaps
  // neighbouring squares — v0.2.4 (the v0.2.2 0.62 ring spanned 1.24
  // squares and blurred cell reading in the M2 playtest).
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.44, 0.52, 24),
    new THREE.MeshBasicMaterial({ color: 0xffc46b, transparent: true, opacity: 0.8 }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.18;
  group.add(ring);
  group.position.set(wx(x), 0, wz(z));
  if (!isHome) portMeshes.push({ x, z, index, lampMat, ring });
  return group;
}
function disposeGroup(group) {
  group.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
  });
}
function buildVoyageScene(voyage) {
  if (sceneGroup) { scene.remove(sceneGroup); disposeGroup(sceneGroup); }
  sceneGroup = new THREE.Group();
  portMeshes = [];
  // Water: chart-textured sea, larger than the play grid.
  waterTexture = makeWaterTexture();
  waterTexture.wrapS = THREE.RepeatWrapping;
  waterTexture.wrapT = THREE.RepeatWrapping;
  const waterMat = new THREE.MeshStandardMaterial({ map: waterTexture, roughness: 0.55, metalness: 0.1 });
  waterMesh = new THREE.Mesh(new THREE.PlaneGeometry(15.5, 11.5), waterMat);
  waterMesh.rotation.x = -Math.PI / 2;
  waterMesh.receiveShadow = true;
  sceneGroup.add(waterMesh);
  // Horizon sea so the chart never ends in a floating rectangle.
  const horizon = new THREE.Mesh(
    new THREE.PlaneGeometry(170, 170),
    new THREE.MeshStandardMaterial({ color: 0x2e6b7a, roughness: 0.7, metalness: 0.05 }),
  );
  horizon.rotation.x = -Math.PI / 2;
  horizon.position.y = -0.04;
  sceneGroup.add(horizon);
  // Distant backdrop islands + clouds (depth only, sitting on the sea).
  const rng = mulberry32(9000 + voyage.id);
  for (let i = 0; i < 4; i++) {
    const isleH = 1.5 + rng() * 1.1;
    const isle = new THREE.Mesh(
      new THREE.ConeGeometry(3.2 + rng() * 2.2, isleH, 7),
      new THREE.MeshStandardMaterial({ color: 0x5d8a7d, roughness: 1, flatShading: true }),
    );
    isle.position.set(-16 + i * 10 + rng() * 3, isleH / 2 - 0.15, -19 - rng() * 5);
    sceneGroup.add(isle);
  }
  for (let i = 0; i < 5; i++) {
    const cloud = new THREE.Mesh(
      new THREE.SphereGeometry(1.1 + rng() * 0.9, 8, 6),
      new THREE.MeshStandardMaterial({ color: 0xf4f8f2, roughness: 1, transparent: true, opacity: 0.7 }),
    );
    cloud.scale.y = 0.38;
    cloud.position.set(-13 + rng() * 26, 7.5 + rng() * 2, -13 + rng() * 8);
    sceneGroup.add(cloud);
  }
  // Grid contents.
  for (let z = 0; z < GRID_D; z++) {
    for (let x = 0; x < GRID_W; x++) {
      const cell = cellAt(voyage, x, z);
      if (cell === CELL.ISLAND) sceneGroup.add(makeIsland(x, z, 100 + x * 13 + z * 7));
      else if (cell === CELL.REEF) sceneGroup.add(makeReef(x, z, 300 + x * 17 + z * 11));
      else if (cell === CELL.HOME) sceneGroup.add(makePort(x, z, true, -1));
      else if (cell === CELL.DELIVERY) {
        const idx = voyage.deliveries.findIndex((d) => d.x === x && d.z === z);
        sceneGroup.add(makePort(x, z, false, idx));
      }
    }
  }
  cellHighlight = makeCellHighlight();
  sceneGroup.add(cellHighlight);
  boatGroup = makeBoat();
  sceneGroup.add(boatGroup);
  scene.add(sceneGroup);
  syncBoatVisual(0, true);
}

// ------------------------------------------------------------------ particles + ripples
function initParticles() {
  const N = 240;
  const positions = new Float32Array(N * 3);
  const velocities = new Float32Array(N * 3);
  const life = new Float32Array(N);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.PointsMaterial({ color: 0xf4e8c8, size: 0.11, transparent: true, opacity: 0.9, depthWrite: false });
  particlePoints = new THREE.Points(geo, mat);
  particlePoints.frustumCulled = false;
  particleData = { positions, velocities, life, cursor: 0 };
  scene.add(particlePoints);
  for (let i = 0; i < N; i++) positions[i * 3 + 1] = -10;
}
function spawnParticles(x, y, z, n, spread = 1.4, up = 2.2) {
  if (!particleData) return;
  const { positions, velocities, life } = particleData;
  const N = life.length;
  for (let k = 0; k < n; k++) {
    const i = particleData.cursor;
    particleData.cursor = (particleData.cursor + 1) % N;
    positions[i * 3] = x; positions[i * 3 + 1] = y; positions[i * 3 + 2] = z;
    velocities[i * 3] = (Math.random() - 0.5) * spread;
    velocities[i * 3 + 1] = Math.random() * up;
    velocities[i * 3 + 2] = (Math.random() - 0.5) * spread;
    life[i] = 0.5 + Math.random() * 0.5;
  }
}
function updateParticles(dt) {
  if (!particleData) return;
  const { positions, velocities, life } = particleData;
  for (let i = 0; i < life.length; i++) {
    if (life[i] <= 0) continue;
    life[i] -= dt;
    if (life[i] <= 0) { positions[i * 3 + 1] = -10; continue; }
    velocities[i * 3 + 1] -= 5.5 * dt;
    positions[i * 3] += velocities[i * 3] * dt;
    positions[i * 3 + 1] += velocities[i * 3 + 1] * dt;
    positions[i * 3 + 2] += velocities[i * 3 + 2] * dt;
    if (positions[i * 3 + 1] < 0.02) positions[i * 3 + 1] = 0.02;
  }
  particlePoints.geometry.attributes.position.needsUpdate = true;
}
function initRipples() {
  ripples = [];
  for (let i = 0; i < 16; i++) {
    const mesh = new THREE.Mesh(
      new THREE.RingGeometry(0.32, 0.4, 22),
      new THREE.MeshBasicMaterial({ color: 0xeaf4ee, transparent: true, opacity: 0, depthWrite: false }),
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = 0.03;
    mesh.visible = false;
    scene.add(mesh);
    ripples.push({ mesh, t: 1, dur: 0.7 });
  }
}
function spawnRipple(x, z) {
  const r = ripples.find((q) => q.t >= q.dur) || ripples[0];
  if (!r) return;
  r.t = 0;
  r.mesh.visible = true;
  r.mesh.position.x = x;
  r.mesh.position.z = z;
  r.mesh.scale.set(1, 1, 1);
  r.mesh.material.opacity = 0.65;
  state.ripplesSpawned++;
}
function updateRipples(dt) {
  for (const r of ripples) {
    if (r.t >= r.dur) { r.mesh.visible = false; continue; }
    r.t += dt;
    const k = clamp(r.t / r.dur, 0, 1);
    const s = 1 + k * 2.4;
    r.mesh.scale.set(s, s, 1);
    r.mesh.material.opacity = 0.65 * (1 - k);
  }
}

// ------------------------------------------------------------------ feel
function addTrauma(amount) { state.trauma = clamp(state.trauma + amount, 0, 1); }
function hitStop(dur) {
  if (dur > 0) state.hitStopUntil = performance.now() + dur * 1000;
}
function flashScreen(strength) {
  if (save.settings.flash === false) return;
  state.flashT = Math.max(state.flashT, strength);
}
function scorePop(text, screenX, screenY) {
  const el = document.createElement('div');
  el.className = 'pop';
  el.textContent = text;
  el.style.left = clamp(screenX, 80, Math.max(80, window.innerWidth - 80)) + 'px';
  el.style.top = clamp(screenY, 70, Math.max(70, window.innerHeight - 70)) + 'px';
  $('pops').appendChild(el);
  setTimeout(() => el.remove(), 1150);
}
function toast(msg, seconds = 2.4) {
  state.lastToast = msg;
  const el = $('hud-toast');
  el.textContent = msg;
  el.classList.add('show');
  state.toastUntil = performance.now() + seconds * 1000;
  $('sr-status').textContent = msg;
}
function pulseEl(el) {
  if (!el) return;
  el.classList.remove('pulse');
  void el.offsetWidth;
  el.classList.add('pulse');
}
function feedback(event, worldPos = null, popText = null) {
  const tier = FEEDBACK[event] || FEEDBACK.denied;
  if (state.fxCounts[event] !== undefined) state.fxCounts[event]++;
  playSfx(tier.sfx);
  addTrauma(tier.trauma);
  hitStop(tier.hitStop);
  flashScreen(tier.flash);
  if (worldPos) {
    spawnParticles(worldPos.x, worldPos.y ?? 0.4, worldPos.z, tier.particles);
    if (popText) {
      const s = worldToScreen(worldPos.x, (worldPos.y ?? 0.4) + 0.5, worldPos.z);
      if (s) scorePop(popText, s.x, s.y);
    }
  }
}
function feelInfo() {
  const sim = activeSim();
  return {
    trauma: state.trauma,
    shakeAmp: state.trauma * state.trauma * shakeSetting,
    shakeSetting,
    timeScale: performance.now() < state.hitStopUntil ? 0.05 : 1,
    flashT: state.flashT,
    flashEnabled: save.settings.flash !== false,
    fxCounts: { ...state.fxCounts },
    ripplesSpawned: state.ripplesSpawned,
    headingArrowVisible: !!(headingArrow && headingArrow.visible),
    animKind: state.anim ? state.anim.kind : '',
    animK: state.anim ? clamp(state.anim.t / state.anim.dur, 0, 1) : -1,
    cellHighlightVisible: !!(cellHighlight && cellHighlight.visible),
    positionCell: sim ? cellName(sim.x, sim.z) : '',
    sailFill: sailMesh ? sailMesh.scale.x : 0,
    pointOfSail: sim ? pointOfSail(sim.heading, sim.windDir) : 'running',
    portsVisible: portMeshes.length,
    portsDeliveredVisible: sim ? portMeshes.filter((p) => sim.delivered.has(p.index)).length : 0,
    waterVisible: waterMesh ? 1 : 0,
  };
}

// ------------------------------------------------------------------ boat sync + animation
function sailFillFor(point) {
  if (point === 'running') return 1.18;
  if (point === 'broad-reach') return 1.06;
  if (point === 'beam-reach') return 0.95;
  if (point === 'close-hauled') return 0.8;
  return 0.62; // in-irons: slack, luffing
}
function heelFor(point) {
  if (point === 'close-hauled') return 0.16;
  if (point === 'beam-reach') return 0.11;
  if (point === 'broad-reach') return 0.06;
  if (point === 'in-irons') return 0.02;
  return 0.03;
}
function syncBoatVisual(t, snap = false) {
  const sim = activeSim();
  if (!sim || !boatGroup) return;
  let bx = wx(sim.x);
  let bz = wz(sim.z);
  let yaw = headingYaw(sim.heading);
  let animK = -1;
  let animKind = '';
  let tackSwing = 0;
  if (state.anim && !snap) {
    const a = state.anim;
    const k = clamp(a.t / a.dur, 0, 1);
    animK = k;
    animKind = a.kind;
    const ease = 1 - Math.pow(1 - k, 3);
    bx = a.from.x + (a.to.x - a.from.x) * ease;
    bz = a.from.z + (a.to.z - a.from.z) * ease;
    let dy = a.to.yaw - a.from.yaw;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    yaw = a.from.yaw + dy * ease;
    tackSwing = Math.sign(dy) || 0;
    if (a.kind === 'denied') {
      // Denied-sail lunge (M3): the boat surges a quarter-cell toward
      // the square it tried to enter, then recoils — a post-action
      // cue that names what blocked it by motion, never an oracle
      // (it fires only after the turn is spent). In irons the same
      // surge reads as a stall: effort, no way made.
      const fx = Math.sin(yaw);
      const fz = Math.cos(yaw);
      const lunge = Math.sin(k * Math.PI) * 0.22;
      bx += fx * lunge;
      bz += fz * lunge;
      bx += Math.sin(k * Math.PI * 5) * 0.03 * (1 - k);
    }
  }
  const bob = Math.sin(t * 1.7) * 0.03;
  boatGroup.position.set(bx, bob, bz);
  boatGroup.rotation.y = yaw;
  const point = pointOfSail(sim.heading, sim.windDir);
  // Dynamic heel (M3): the hull heels into a sail and swings through
  // a tack, then settles — motion, not a static lean.
  let dynHeel = 0;
  if (animK >= 0 && animKind === 'sail') dynHeel = Math.sin(animK * Math.PI) * 0.09;
  else if (animK >= 0 && animKind === 'tack') dynHeel = Math.sin(animK * Math.PI) * 0.13 * tackSwing;
  else if (animK >= 0 && animKind === 'denied') dynHeel = Math.sin(animK * Math.PI) * 0.05;
  boatGroup.rotation.z = heelFor(point) + dynHeel + Math.sin(t * 1.3) * 0.015;
  if (sailMesh) {
    sailMesh.scale.x = sailFillFor(point);
    // Sail flutter burst while the boat is working (tack/sail anim):
    // canvas shivers as it fills, then steadies (M3 feel).
    const working = animK >= 0 && (animKind === 'tack' || animKind === 'sail')
      ? Math.sin(t * 18) * 0.12 * (1 - animK)
      : 0;
    sailMesh.rotation.y = Math.PI / 2 + (point === 'in-irons' ? Math.sin(t * 14) * 0.22 : Math.sin(t * 2.1) * 0.04) + working;
  }
  if (headingArrow) headingArrow.visible = state.phase === 'playing' && sim.phase === 'sailing';
  const cellRing = boatGroup.userData.cellRing;
  if (cellRing) {
    const s = 1 + Math.sin(t * 3) * 0.06;
    cellRing.scale.set(s, s, 1);
  }
  // Cell-square highlight tracks the LOGICAL cell (sim.x/sim.z), not the
  // tweened boat position, so during a sail it already names the square
  // the boat is sailing into — exact cell reading at all times.
  if (cellHighlight) {
    cellHighlight.position.x = wx(sim.x);
    cellHighlight.position.z = wz(sim.z);
    cellHighlight.visible = true;
    cellHighlight.material.opacity = 0.88 + Math.sin(t * 3) * 0.12;
  }
  for (const p of portMeshes) {
    const made = sim.delivered.has(p.index);
    p.lampMat.emissiveIntensity = made ? 2.4 : 1.1;
    // Undelivered ports pulse lamp-amber so the target cell reads at a
    // glance (state feedback only — no next-port guidance, oracle rule).
    p.ring.material.opacity = made ? 0.95 : 0.7 + Math.sin(t * 3) * 0.25;
    p.ring.material.color.setHex(made ? 0x9fc4b8 : 0xffc46b);
  }
}
function finishAnim() {
  state.anim = null;
  state.animating = false;
  syncBoatVisual(performance.now() / 1000, true);
}
function startAnim(kind, fromSim, toSim, dur) {
  state.anim = {
    kind, t: 0, dur,
    from: { x: wx(fromSim.x), z: wz(fromSim.z), yaw: headingYaw(fromSim.heading) },
    to: { x: wx(toSim.x), z: wz(toSim.z), yaw: headingYaw(toSim.heading) },
  };
  state.animating = true;
}

// ------------------------------------------------------------------ screens (stack)
const SCREEN_IDS = ['menu', 'voyages', 'howto', 'settings', 'complete', 'pause'];
function showScreen(id) {
  for (const s of SCREEN_IDS) $(s).classList.toggle('hidden', s !== id);
}
function pushScreen(id, focusId) {
  state.screenStack.push(id);
  showScreen(id);
  if (focusId && $(focusId)) $(focusId).focus();
}
function popScreen(focusId) {
  state.screenStack.pop();
  const top = state.screenStack[state.screenStack.length - 1] || null;
  showScreen(top);
  if (focusId && $(focusId)) $(focusId).focus();
  return top;
}
function resetScreens(top) {
  state.screenStack = top ? [top] : [];
  showScreen(top);
}
function fmtTime(sec) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

// ------------------------------------------------------------------ HUD + chart
const WIND_NAMES = { N: 'North', NE: 'North-east', E: 'East', SE: 'South-east', S: 'South', SW: 'South-west', W: 'West', NW: 'North-west' };
const POINT_NAMES = { running: 'Running', 'broad-reach': 'Broad reach', 'beam-reach': 'Beam reach', 'close-hauled': 'Close-hauled', 'in-irons': 'In irons!' };
function updateHud() {
  const sim = state.sim;
  if (!sim) return;
  $('hud-voyage').textContent = `Voyage ${sim.voyage.id} — ${sim.voyage.name}`;
  $('hud-time').textContent = fmtTime(sim.time);
  $('hud-score').textContent = `Score ${sim.score}`;
  const made = deliveriesMade(sim);
  const total = sim.voyage.deliveries.length;
  const delEl = $('hud-deliveries');
  delEl.textContent = `Deliveries ${made}/${total}`;
  delEl.classList.toggle('all-made', made === total);
  const pips = $('hud-turns-pips');
  if (pips.childElementCount !== sim.voyage.budget) {
    pips.innerHTML = '';
    for (let i = 0; i < sim.voyage.budget; i++) {
      const pip = document.createElement('span');
      pip.className = 'turn-pip';
      pips.appendChild(pip);
    }
  }
  [...pips.children].forEach((pip, i) => pip.classList.toggle('spent', i < sim.turnsUsed));
  $('hud-turns-count').textContent = `${sim.turnsUsed}/${sim.voyage.budget}`;
  const turnsEl = $('hud-turns');
  turnsEl.classList.toggle('low', turnsLeft(sim) <= 3 && sim.phase === 'sailing');
  turnsEl.classList.toggle('spent', turnsLeft(sim) === 0);
  // Chart: wind compass arrow points downwind (toward windDir).
  const windIdx = HEADINGS.indexOf(sim.windDir);
  const arrow = $('wind-arrow');
  if (arrow) arrow.setAttribute('transform', `rotate(${windIdx * 45} 32 32)`);
  $('wind-name').textContent = WIND_NAMES[sim.windDir] || sim.windDir;
  const point = pointOfSail(sim.heading, sim.windDir);
  const pointEl = $('wind-point');
  pointEl.textContent = POINT_NAMES[point] || point;
  pointEl.classList.toggle('in-irons', point === 'in-irons');
  $('wind-heading').textContent = `Heading ${WIND_NAMES[sim.heading] || sim.heading}`;
  const posEl = $('wind-pos');
  if (posEl) posEl.textContent = `Cell ${cellName(sim.x, sim.z)}`;
  $('wind-denial').textContent = state.lastDenied && state.lastDenied !== 'none' ? (DENIAL_TEXT[state.lastDenied] || '') : '';
  $('chart-hint').textContent = sim.voyage.hint;
  $('btn-sail').classList.toggle('in-irons', point === 'in-irons');
  $('btn-sail').classList.toggle('ready', sim.phase === 'sailing' && point !== 'in-irons');
}
function renderVoyageCards(containerId, hintId) {
  const container = $(containerId);
  container.innerHTML = '';
  for (const v of VOYAGES) {
    const unlocked = voyageUnlocked(v.id);
    const best = save.best[v.id];
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'track-card' + (v.id === state.selectedVoyageId ? ' selected' : '');
    card.disabled = !unlocked;
    const meta = unlocked
      ? `${v.deliveries.length} port${v.deliveries.length > 1 ? 's' : ''} · ${v.budget} turns · wind ${WIND_NAMES[v.windDir]}`
      : 'Locked — clear the previous voyage';
    card.innerHTML = `<span class="tc-title">Voyage ${v.id} — ${v.name}</span><span class="tc-meta">${meta}</span>` +
      (best && best.rank ? `<span class="tc-rank rank-${best.rank}">RANK ${best.rank}</span>` : '');
    card.addEventListener('click', () => {
      ensureAudio(); playSfx('ui');
      state.selectedVoyageId = v.id;
      refreshMenu();
      if (containerId === 'voyage-grid') startVoyage(v.id);
    });
    container.appendChild(card);
  }
  if (hintId) {
    const sel = voyageById(state.selectedVoyageId);
    $(hintId).textContent = sel ? sel.hint : '';
  }
}
function refreshMenu() {
  renderVoyageCards('voyage-select', 'voyage-hint');
  renderVoyageCards('voyage-grid', 'voyages-hint');
  const sel = voyageById(state.selectedVoyageId);
  $('btn-play').textContent = sel ? `Play — Voyage ${sel.id}: ${sel.name}` : 'Play';
  $('menu-hint').textContent = sel ? `Next up: Voyage ${sel.id} — ${sel.name}` : '';
  const best = sel ? save.best[sel.id] : null;
  $('menu-best').textContent = best ? `Best on ${sel.name}: ${best.score} (Rank ${best.rank || '—'})` : '';
}

// ------------------------------------------------------------------ gameplay actions
const DENIAL_TEXT = {
  inirons: 'In irons — tack off the wind',
  reef: 'Reef — too shallow to sail',
  island: 'Island — no passage',
  edge: 'Edge of the chart',
  overloaded: 'Hold overloaded — lighten the cargo',
  over: 'Voyage over — restart to sail again',
  baddir: 'Tack port or starboard',
};
function snapshot(sim) {
  return { x: sim.x, z: sim.z, heading: sim.heading };
}
function doTack(dir) {
  const sim = state.sim;
  if (!sim || state.phase !== 'playing') return 'over';
  if (state.animating) finishAnim();
  const before = snapshot(sim);
  const out = simTack(sim, dir);
  if (out === 'ok') {
    // Denial text persists through tacks (v0.2.4): tacking is how the
    // player responds to a denial, so the reason stays readable until
    // the next successful sail clears it.
    startAnim('tack', before, snapshot(sim), 0.18);
    feedback('tack', { x: wx(sim.x), y: 0.5, z: wz(sim.z) });
  } else {
    state.lastDenied = out;
    feedback('denied', { x: wx(sim.x), y: 0.4, z: wz(sim.z) });
    toast(DENIAL_TEXT[out] || out);
  }
  sim.events.length = 0;
  updateHud();
  return out;
}
function doSail() {
  const sim = state.sim;
  if (!sim || state.phase !== 'playing') return 'over';
  if (state.animating) finishAnim();
  const before = snapshot(sim);
  const madeBefore = deliveriesMade(sim);
  const out = simSail(sim);
  const moved = sim.events.some((e) => e.type === 'sail' && e.moved === true);
  if (out === 'ok') {
    state.lastDenied = 'none';
    startAnim('sail', before, snapshot(sim), 0.5);
    // Wake trail (M3): a ripple where the boat pushed off as well as
    // where it arrives, so the sail reads as motion through water.
    spawnRipple(wx(before.x), wz(before.z));
    spawnRipple(wx(sim.x), wz(sim.z));
    feedback('sail', { x: wx(sim.x), y: 0.3, z: wz(sim.z) });
    if (deliveriesMade(sim) > madeBefore) {
      feedback('delivery', { x: wx(sim.x), y: 0.8, z: wz(sim.z) }, `+${SCORE.delivery} DELIVERED`);
      spawnRipple(wx(sim.x), wz(sim.z));
      pulseEl($('hud-deliveries'));
      pulseEl($('hud-score'));
      toast(`Delivery made! ${deliveriesMade(sim)}/${sim.voyage.deliveries.length}`, 1.8);
    }
    // Low-turns warning pulse (M3): the turns readout throbs as the
    // budget runs out — current-run state only, never advice.
    if (sim.phase === 'sailing' && turnsLeft(sim) <= 3) pulseEl($('hud-turns-count'));
  } else {
    state.lastDenied = out;
    startAnim('denied', before, snapshot(sim), 0.3);
    feedback('denied', { x: wx(sim.x), y: 0.4, z: wz(sim.z) });
    toast(DENIAL_TEXT[out] || out, 3.2);
  }
  sim.events.length = 0;
  updateHud();
  if (sim.phase === 'won' || sim.phase === 'failed') {
    state.completeTimer = 0.75;
  }
  return out;
}
function doRestart() {
  const sim = state.sim;
  if (!sim || (state.phase !== 'playing' && state.phase !== 'paused' && state.phase !== 'complete')) return 'over';
  if (state.animating) finishAnim();
  const out = simRestart(sim);
  state.lastDenied = 'none';
  state.completeTimer = -1;
  state.autopilotIndex = 0;
  state.autopilotActions = solveVoyage(sim.voyage).actions;
  syncBoatVisual(performance.now() / 1000, true);
  feedback('restart', { x: wx(sim.x), y: 0.5, z: wz(sim.z) });
  toast(sim.voyage.hint, 3.2);
  sim.events.length = 0;
  updateHud();
  return out;
}
function startVoyage(id) {
  const voyage = voyageById(id);
  if (!voyage) return null;
  ensureAudio();
  startMusic();
  state.voyageId = id;
  state.selectedVoyageId = id;
  state.sim = simStartVoyage(id, nextSeed());
  state.phase = 'playing';
  state.completeTimer = -1;
  state.autopilotIndex = 0;
  state.autopilotActions = solveVoyage(voyage).actions;
  buildVoyageScene(voyage);
  resetScreens(null);
  $('hud').classList.remove('hidden');
  $('controls').classList.remove('hidden');
  $('chart').classList.remove('hidden');
  frameCamera();
  updateHud();
  toast(voyage.hint, 3.6);
  $('btn-sail').focus();
  return state.sim;
}
function showComplete() {
  const sim = state.sim;
  if (!sim) return;
  state.phase = 'complete';
  const won = sim.phase === 'won';
  $('complete-title').textContent = won ? 'Voyage Cleared' : 'Out of Turns';
  if (won) {
    feedback('clear', { x: wx(sim.x), y: 0.9, z: wz(sim.z) }, `SCORE ${sim.score}`);
    const rank = rankFor(sim);
    const firstClear = !(save.best[sim.voyage.id] && save.best[sim.voyage.id].rank);
    recordBest(save, sim.voyage.id, { won: true, score: sim.score, time: sim.time, rank });
    persistSave();
    $('complete-score').textContent = `Score ${sim.score}`;
    const p = sim.scoreParts;
    $('complete-parts').textContent = `Deliveries ${p.play} + Clear ${p.clear} + Turns ${p.turns} = ${sim.score}`;
    $('complete-detail').textContent = `${sim.voyage.name} cleared in ${sim.turnsUsed} turns (par ${sim.voyage.par}) · ${fmtTime(sim.time)}`;
    const best = save.best[sim.voyage.id];
    $('complete-best').textContent = best ? `Best: ${best.score}${firstClear ? ' — first clear!' : ''}` : '';
    $('complete-rank').textContent = `RANK ${rank}`;
    $('complete-rank-hint').textContent = rank === 'S'
      ? 'Par turns and par score — a masterful passage.'
      : `Rank S needs ${sim.voyage.par} turns and ${sim.voyage.parScore} points.`;
    $('btn-next').classList.toggle('hidden', sim.voyage.id >= VOYAGES.length);
    $('btn-next').textContent = 'Next Voyage';
  } else {
    feedback('failed', { x: wx(sim.x), y: 0.6, z: wz(sim.z) });
    $('complete-score').textContent = `Deliveries ${deliveriesMade(sim)}/${sim.voyage.deliveries.length}`;
    $('complete-parts').textContent = `The turns ran out on ${sim.voyage.name}.`;
    $('complete-detail').textContent = 'Failure is cheap — restart and read the wind again.';
    $('complete-best').textContent = '';
    $('complete-rank').textContent = '';
    $('complete-rank-hint').textContent = '';
    $('btn-next').classList.add('hidden');
  }
  $('btn-replay').textContent = won ? 'Sail Again' : 'Retry Voyage';
  resetScreens('complete');
  $(won && sim.voyage.id < VOYAGES.length ? 'btn-next' : 'btn-replay').focus();
  refreshMenu();
}
function pauseGame() {
  if (state.phase !== 'playing') return;
  state.phase = 'paused';
  pushScreen('pause', 'btn-resume');
}
function resumeGame() {
  if (state.phase !== 'paused') return;
  state.phase = 'playing';
  resetScreens(null);
  $('btn-sail').focus();
}
function quitToMenu() {
  state.phase = 'menu';
  state.sim = null;
  state.autopilot = false;
  state.completeTimer = -1;
  $('hud').classList.add('hidden');
  $('controls').classList.add('hidden');
  $('chart').classList.add('hidden');
  resetScreens('menu');
  startDemo();
  refreshMenu();
  frameCamera();
  $('btn-play').focus();
}

// ------------------------------------------------------------------ menu demo
function startDemo() {
  const voyage = VOYAGES[0];
  state.demoSim = simStartVoyage(voyage.id, 4242);
  state.demoActions = solveVoyage(voyage).actions;
  state.demoIndex = 0;
  state.demoTimer = 0;
  state.demoWait = 0;
  buildVoyageScene(voyage);
}
function updateDemo(dt) {
  if (!state.demoSim) return;
  if (state.demoWait > 0) { state.demoWait -= dt; return; }
  state.demoTimer -= dt;
  if (state.demoTimer > 0) return;
  state.demoTimer = 0.85;
  const sim = state.demoSim;
  if (sim.phase !== 'sailing' || state.demoIndex >= state.demoActions.length) {
    state.demoWait = 1.6;
    state.demoIndex = 0;
    simRestart(sim);
    syncBoatVisual(performance.now() / 1000, true);
    return;
  }
  const before = snapshot(sim);
  const action = state.demoActions[state.demoIndex++];
  if (action.type === 'tack') simTack(sim, action.dir); else simSail(sim);
  state.demoStep++;
  startAnim(action.type === 'tack' ? 'tack' : 'sail', before, snapshot(sim), action.type === 'tack' ? 0.28 : 0.5);
  if (action.type === 'sail') { spawnRipple(wx(before.x), wz(before.z)); spawnRipple(wx(sim.x), wz(sim.z)); }
  sim.events.length = 0;
}
function updateAutopilot(dt) {
  if (!state.autopilot || !state.sim || state.phase !== 'playing') return;
  if (state.animating) return;
  state.autopilotTimer -= dt;
  if (state.autopilotTimer > 0) return;
  state.autopilotTimer = 0.55;
  if (state.autopilotIndex >= state.autopilotActions.length) { state.autopilot = false; return; }
  const action = state.autopilotActions[state.autopilotIndex++];
  if (action.type === 'tack') doTack(action.dir); else doSail();
}

// ------------------------------------------------------------------ FPS guard
function stepFpsGuard() {
  if (dprCap > 1.5) dprCap = 1.5;
  else if (dprCap > 1) dprCap = 1;
  else if (dprCap > 0.75) dprCap = 0.75;
  else return;
  state.guardSteps++;
  state.guardCooldownUntil = performance.now() + 4000;
  onResize();
}
function updateFpsGuard(frameMs) {
  state.fpsEma = state.fpsEma * 0.95 + frameMs * 0.05;
  const now = performance.now();
  if (now - state.startTime < 4000) return; // shader-compile warmup grace
  if (now < state.guardCooldownUntil) return;
  if (state.fpsEma > 34 && dprCap > 0.75) stepFpsGuard();
}
function fpsInfo() {
  return {
    fps: Math.round(1000 / Math.max(1, state.fpsEma)),
    dprCap,
    guardActive: state.guardSteps > 0,
    renderScale: dprCap,
  };
}

// ------------------------------------------------------------------ settings
function applySettings() {
  shakeSetting = (save.settings.shake ?? 100) / 100;
  document.body.classList.toggle('reduce-flashing', save.settings.flash === false);
  document.body.classList.toggle('text-large', save.settings.textSize === 'large');
  document.body.classList.toggle('text-xlarge', save.settings.textSize === 'xlarge');
  document.body.classList.toggle('high-contrast', save.settings.contrast === true);
  $('volume-range').value = save.settings.volume ?? 60;
  $('volume-value').textContent = `${save.settings.volume ?? 60}%`;
  for (const [rangeId, valueId] of [['shake-range', 'shake-value'], ['shake-range-pause', 'shake-value-pause']]) {
    $(rangeId).value = save.settings.shake ?? 100;
    $(valueId).textContent = `${save.settings.shake ?? 100}%`;
  }
  $('music-toggle').checked = save.settings.music !== false;
  $('sfx-toggle').checked = save.settings.sfx !== false;
  $('reduce-flashing').checked = save.settings.flash === false;
  $('text-size-select').value = save.settings.textSize || 'normal';
  $('high-contrast-toggle').checked = save.settings.contrast === true;
  applyVolume();
  if (save.settings.music === false || save.settings.muted) stopMusic();
  else if (audioCtx) startMusic();
}

// ------------------------------------------------------------------ input wiring
function wireUi() {
  $('btn-play').addEventListener('click', () => { ensureAudio(); playSfx('ui'); startVoyage(state.selectedVoyageId); });
  $('btn-voyages').addEventListener('click', () => { playSfx('ui'); refreshMenu(); pushScreen('voyages', 'btn-voyages-back'); });
  $('btn-voyages-back').addEventListener('click', () => { playSfx('ui'); popScreen('btn-play'); });
  $('btn-howto').addEventListener('click', () => { playSfx('ui'); pushScreen('howto', 'btn-howto-close'); });
  $('btn-howto-close').addEventListener('click', () => { playSfx('ui'); popScreen('btn-play'); });
  $('btn-settings').addEventListener('click', () => { playSfx('ui'); pushScreen('settings', 'btn-settings-close'); });
  $('btn-settings-close').addEventListener('click', () => { playSfx('ui'); popScreen('btn-play'); });
  $('btn-tack-left').addEventListener('click', () => doTack(-1));
  $('btn-tack-right').addEventListener('click', () => doTack(1));
  $('btn-sail').addEventListener('click', () => doSail());
  $('btn-restart').addEventListener('click', () => doRestart());
  $('btn-restart-pause').addEventListener('click', () => { resumeGame(); doRestart(); });
  $('btn-pause').addEventListener('click', () => { playSfx('ui'); pauseGame(); });
  $('btn-resume').addEventListener('click', () => { playSfx('ui'); resumeGame(); });
  $('btn-quit').addEventListener('click', () => { playSfx('ui'); quitToMenu(); });
  $('btn-next').addEventListener('click', () => { playSfx('ui'); startVoyage(Math.min(VOYAGES.length, state.voyageId + 1)); });
  $('btn-replay').addEventListener('click', () => {
    playSfx('ui');
    state.phase = 'playing';
    resetScreens(null);
    doRestart();
  });
  $('btn-menu-complete').addEventListener('click', () => { playSfx('ui'); quitToMenu(); });
  for (const id of ['btn-mute-hud', 'btn-mute-menu', 'btn-mute-pause']) {
    $(id).addEventListener('click', () => { ensureAudio(); toggleMute(); });
  }
  $('slot-cargo').addEventListener('click', () => {
    feedback('denied', null);
    toast('Cargo hold locked — trading arrives with later voyages.');
  });
  $('slot-weather').addEventListener('click', () => {
    feedback('denied', null);
    toast('Weather glass locked — veering winds arrive with later voyages.');
  });
  $('volume-range').addEventListener('input', (e) => {
    save.settings.volume = parseInt(e.target.value, 10);
    persistSave(); applySettings();
  });
  const onShake = (e) => {
    save.settings.shake = parseInt(e.target.value, 10);
    persistSave(); applySettings();
  };
  $('shake-range').addEventListener('input', onShake);
  $('shake-range-pause').addEventListener('input', onShake);
  $('music-toggle').addEventListener('change', (e) => { save.settings.music = e.target.checked; persistSave(); applySettings(); });
  $('sfx-toggle').addEventListener('change', (e) => { save.settings.sfx = e.target.checked; persistSave(); applySettings(); });
  $('reduce-flashing').addEventListener('change', (e) => { save.settings.flash = !e.target.checked; persistSave(); applySettings(); });
  $('text-size-select').addEventListener('change', (e) => { save.settings.textSize = e.target.value; persistSave(); applySettings(); });
  $('high-contrast-toggle').addEventListener('change', (e) => { save.settings.contrast = e.target.checked; persistSave(); applySettings(); });
  // Hover tick on every button (small-tier feedback).
  document.querySelectorAll('button').forEach((b) => {
    b.addEventListener('mouseenter', () => { if (audioCtx && !b.disabled) playSfx('ui'); });
  });
  document.addEventListener('keydown', (e) => {
    const key = e.key;
    if (key === 'Escape') {
      if (state.phase === 'paused') resumeGame();
      else if (state.screenStack.length > 1) popScreen('btn-play');
      return;
    }
    if (key === 'm' || key === 'M') { ensureAudio(); toggleMute(); return; }
    if (state.phase === 'paused') {
      if (key === 'p' || key === 'P') resumeGame();
      return;
    }
    if (state.phase !== 'playing') return;
    if (key === 'a' || key === 'A' || key === 'ArrowLeft') { e.preventDefault(); doTack(-1); }
    else if (key === 'd' || key === 'D' || key === 'ArrowRight') { e.preventDefault(); doTack(1); }
    else if (key === ' ' || key === 'w' || key === 'W' || key === 'ArrowUp') { e.preventDefault(); doSail(); }
    else if (key === 'r' || key === 'R') { doRestart(); }
    else if (key === 'p' || key === 'P') { pauseGame(); }
  });
  document.addEventListener('pointerdown', () => ensureAudio(), { once: true });
}

// ------------------------------------------------------------------ main loop
let lastFrame = performance.now();
let perfTimer = 0;
function loop(now) {
  requestAnimationFrame(loop);
  const frameMs = now - lastFrame;
  lastFrame = now;
  const rawDt = Math.min(frameMs / 1000, 0.25);
  const timeScale = now < state.hitStopUntil ? 0.05 : 1;
  const dt = rawDt * timeScale;
  const t = now / 1000;
  updateFpsGuard(frameMs);
  if (state.phase === 'menu') updateDemo(rawDt);
  if (state.phase === 'playing') {
    simStep(state.sim, rawDt);
    updateAutopilot(rawDt);
    if (state.completeTimer > 0) {
      state.completeTimer -= rawDt;
      if (state.completeTimer <= 0 && !state.animating) showComplete();
    }
  }
  if (state.anim) {
    state.anim.t += rawDt;
    if (state.anim.t >= state.anim.dur) finishAnim();
  }
  state.trauma = Math.max(0, state.trauma - rawDt * 1.6);
  state.flashT = Math.max(0, state.flashT - rawDt * 2.2);
  const shakeAmp = state.trauma * state.trauma * shakeSetting;
  camShake.x = (Math.random() - 0.5) * shakeAmp * 0.35;
  camShake.y = (Math.random() - 0.5) * shakeAmp * 0.25;
  if (camera) {
    camera.position.x += camShake.x;
    camera.position.y += camShake.y;
  }
  $('hit-flash').style.opacity = String(clamp(state.flashT, 0, 0.6));
  if (state.toastUntil && now > state.toastUntil) {
    $('hud-toast').classList.remove('show');
    state.toastUntil = 0;
  }
  // The chart texture must NEVER scroll: its painted grid is the player's
  // cell reference, aligned to the true cells (see makeWaterTexture).
  // v0.2.3 fix: a former offset.x drift moved the grid up to ~4 world
  // units under the fixed ports/reefs within a minute of play and wrapped
  // it into two partial panels — the root cause of three NO-GO V12
  // playtests ("ports offset from discs", "chart splits into two pages").
  // Water life comes from wake ripples + bobbing, not texture scroll.
  syncBoatVisual(t);
  updateParticles(dt);
  updateRipples(dt);
  if (state.phase === 'playing' || state.phase === 'paused') updateHud();
  perfTimer -= rawDt;
  if (perfTimer <= 0) {
    perfTimer = 0.5;
    const f = fpsInfo();
    $('perf-line').textContent = `Performance: ${f.fps} fps · render scale ${f.renderScale}x`;
  }
  if (renderer && scene && camera) renderer.render(scene, camera);
  if (camera) {
    camera.position.x -= camShake.x;
    camera.position.y -= camShake.y;
  }
}

// ------------------------------------------------------------------ test hook
window.__ledger = {
  version: VERSION,
  state,
  get save() { return save; },
  get dprCap() { return dprCap; },
  voyages() {
    return VOYAGES.map((v) => ({
      id: v.id, name: v.name, par: v.par, budget: v.budget,
      deliveries: v.deliveries.length, windDir: v.windDir, startHeading: v.startHeading,
    }));
  },
  solution(n) {
    const v = voyageById(n);
    return v ? solveVoyage(v).actions : [];
  },
  startVoyage(n) { return startVoyage(n); },
  tack(dir) { return doTack(dir); },
  sail() { return doSail(); },
  restart() { return doRestart(); },
  pause() { pauseGame(); },
  resume() { resumeGame(); },
  quitToMenu() { quitToMenu(); },
  autopilot(on) {
    state.autopilot = !!on;
    state.autopilotTimer = 0;
    if (on && state.sim) {
      state.autopilotActions = solveVoyage(state.sim.voyage).actions;
      state.autopilotIndex = 0;
    }
  },
  info() {
    const sim = activeSim();
    return {
      phase: state.phase,
      voyageId: sim ? sim.voyage.id : 0,
      x: sim ? sim.x : -1, z: sim ? sim.z : -1,
      heading: sim ? sim.heading : 'E',
      windDir: sim ? sim.windDir : 'E',
      pointOfSail: sim ? pointOfSail(sim.heading, sim.windDir) : 'running',
      turnsUsed: sim ? sim.turnsUsed : 0,
      budget: sim ? sim.voyage.budget : 0,
      deliveriesMade: sim ? deliveriesMade(sim) : 0,
      deliveriesTotal: sim ? sim.voyage.deliveries.length : 0,
      score: sim ? sim.score : 0,
      simPhase: sim ? sim.phase : 'none',
      lastDenied: state.lastDenied,
      lastToast: state.lastToast,
      animating: state.animating,
      demoStep: state.demoStep,
      voyageSpanFrac: voyageSpanFrac(),
    };
  },
  feel: feelInfo,
  audio: audioInfo,
  fps: fpsInfo,
  cellScreen,
  setShake(v) { save.settings.shake = Math.round(clamp(v, 0, 1) * 100); persistSave(); applySettings(); },
  setFlash(on) { save.settings.flash = !!on; persistSave(); applySettings(); },
  setMusic(on) { save.settings.music = !!on; persistSave(); applySettings(); },
  setTextSize(s) { save.settings.textSize = s; persistSave(); applySettings(); },
  setContrast(on) { save.settings.contrast = !!on; persistSave(); applySettings(); },
  triggerFpsGuard() { stepFpsGuard(); },
};

// ------------------------------------------------------------------ boot
try {
  initThree();
  initMaterials();
  initParticles();
  initRipples();
} catch (err) {
  $('webgl-error').classList.remove('hidden');
  console.error('WebGL init failed', err);
}
wireUi();
applySettings();
state.selectedVoyageId = Math.min(save.unlocked || 1, VOYAGES.length);
if (urlVoyage >= 1 && urlVoyage <= VOYAGES.length) {
  startVoyage(urlVoyage);
} else {
  startDemo();
  refreshMenu();
  $('btn-play').focus();
}
requestAnimationFrame(loop);
