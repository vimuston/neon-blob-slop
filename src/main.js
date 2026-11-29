import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SoftBlob, stepWorld, segPolyHits, splitBlob, mergeBlobs, pointIn, circlePoly, makeBond, bondSeam, outlineGap, DT } from './softbody.js';
import { BlobView, Background, Trail, Sparks, GlueStitches, hsl } from './render.js';
import { Synthwave, INSTRUMENTS, INST, VARIANT_COUNT, VARIANT_LIGHT, VARIANT_HUE, WAVES, hasWave, waveOf, fxListOf, FX_NAMES, MODES, DEFAULT_MODE, GATE_PATTERNS } from './music.js';

const MAX_BLOBS = 32; // one audio voice per blob
const $ = (s) => document.querySelector(s);

// ---------------- renderer ----------------
const canvas = $('#c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
const DPR = Math.min(window.devicePixelRatio || 1, 2);
renderer.setPixelRatio(DPR);
renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // shaders author display colours directly
const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera(0, 1, 1, 0, -10, 10);
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.85, 0.5, 0.22);
composer.addPass(bloom);

const bg = new Background();
const trail = new Trail();
const sparks = new Sparks(DPR);
const stitches = new GlueStitches(DPR);
scene.add(bg.mesh, trail.mesh, sparks.points, stitches.points);

const music = new Synthwave();

// ---------------- world ----------------
// A big ocean, many screens wide. The camera zooms and pans over it. `frame` is one screen at
// zoom 1 (the home view): it sets blob sizes, and each tune's effect area is a frame around it.
let W = 1, H = 1;
let bounds = { minX: 0, maxX: 1, minY: 0, maxY: 1 }; // the ocean's edges (physics walls)
let frame = { minX: 0, maxX: 1, minY: 0, maxY: 1 };  // home screen, minus the toolbar
const WORLD_SCREENS = 4;    // ocean half-size, in screens
const ZMAX = 1.6;
// furthest zoom: the view never gets bigger than the ocean (so there's never anything past its edge)
const zMin = () => Math.max(W / (bounds.maxX - bounds.minX), H / (bounds.maxY - bounds.minY));
let cam = null;             // { x, y, z }: world point at the screen centre, zoom
const blobs = [];
const views = new Map();
const minDim = () => Math.min(frame.maxX - frame.minX, frame.maxY - frame.minY);
const minArea = () => Math.PI * 13 * 13;
const maxArea = () => Math.PI * Math.pow(minDim() * 0.36, 2);
const refR = () => minDim() * 0.22;

function resize() {
  W = window.innerWidth;
  H = window.innerHeight;
  renderer.setSize(W, H, false);
  composer.setSize(W, H);
  bg.resize(W, H);
  const tb = $('#toolbar').getBoundingClientRect();
  frame = { minX: 4, maxX: W - 4, minY: H - tb.top + 6, maxY: H - 6 };
  const half = Math.max(W, H) * WORLD_SCREENS;
  bounds = { minX: W / 2 - half, maxX: W / 2 + half, minY: H / 2 - half, maxY: H / 2 + half };
  if (!cam) cam = { x: W / 2, y: H / 2, z: 1 };
  clampCam();
  applyCamera();
  canvas.style.width = W + 'px';
  canvas.style.height = H + 'px';
}
function clampCam() {
  cam.z = Math.max(zMin(), Math.min(ZMAX, cam.z));
  // keep the whole view inside the ocean
  const hw = W / 2 / cam.z, hh = H / 2 / cam.z;
  cam.x = Math.max(bounds.minX + hw, Math.min(bounds.maxX - hw, cam.x));
  cam.y = Math.max(bounds.minY + hh, Math.min(bounds.maxY - hh, cam.y));
}
function applyCamera() {
  const hw = W / 2 / cam.z, hh = H / 2 / cam.z;
  camera.left = cam.x - hw; camera.right = cam.x + hw;
  camera.top = cam.y + hh; camera.bottom = cam.y - hh;
  camera.updateProjectionMatrix();
}
// zoom to z keeping the world point under screen point (sx, sy) where it is
function zoomAt(z, sx, sy) {
  const a = toWorldXY(sx, sy);
  cam.z = Math.max(zMin(), Math.min(ZMAX, z));
  cam.x = a.x - (sx - W / 2) / cam.z;
  cam.y = a.y + (sy - H / 2) / cam.z;
  clampCam();
}
let camAnim = null; // { from, to, t }: the home button's glide
window.addEventListener('resize', resize);
resize();

function addBlob(b) {
  if (!b.anchor) b.anchor = { x: b.cx, y: b.cy };
  blobs.push(b);
  const v = new BlobView(b);
  views.set(b.id, v);
  scene.add(v.group);
  return b;
}
// ---------------- glue ----------------
// Bonds stitch two blobs together where they touched. Each keeps its own voice, body and
// position effects; they just move as one cluster.
const bonds = [];
const isGlued = (a, b) => bonds.some((x) => (x.A === a && x.B === b) || (x.A === b && x.B === a));
const partnersOf = (b) => bonds.filter((x) => x.A === b || x.B === b).map((x) => (x.A === b ? x.B : x.A));
function unbondAll(b) {
  for (let i = bonds.length - 1; i >= 0; i--) if (bonds[i].A === b || bonds[i].B === b) bonds.splice(i, 1);
}
function glue(a, b, quiet = false) {
  if (a === b || isGlued(a, b) || a.frozen || b.frozen) return false;
  const bd = makeBond(a, b);
  bonds.push(bd);
  if (!quiet) {
    const m = bondSeam(bd);
    sparks.ring(m.x, m.y, 6, (a.hue + b.hue) / 2, 18, 90);
    music.sfxGlue();
    haptic(14);
    gluesDone++;
    if (gluesDone === 1) hint('Glued! They move as one — slice along the seam to split', 4);
  }
  return true;
}
function unglue(bd) {
  const i = bonds.indexOf(bd);
  if (i < 0) return;
  bonds.splice(i, 1);
  const m = bondSeam(bd);
  sparks.line(m.x - m.tx * 30, m.y - m.ty * 30, m.x + m.tx * 30, m.y + m.ty * 30, (bd.A.hue + bd.B.hue) / 2, 26);
  ripple(m.x, m.y, 0.8);
  // nudge them apart so the split reads
  for (const [b, sgn] of [[bd.A, -1], [bd.B, 1]]) {
    const dx = (bd.B.cx - bd.A.cx) * sgn, dy = (bd.B.cy - bd.A.cy) * sgn, l = Math.hypot(dx, dy) || 1;
    for (let k = 0; k < b.n; k++) { b.px[k] -= (dx / l) * 0.9; b.py[k] -= (dy / l) * 0.9; }
  }
  music.sfxUnglue();
  haptic(16);
}
// after a slice or merge, pieces that still touch a former partner stay glued to it
function reglue(partners, pieces) {
  for (const P of partners) {
    if (!blobs.includes(P)) continue;
    for (const N of pieces) if (P !== N && blobs.includes(N) && outlineGap(P, N) < 16) glue(P, N, true);
  }
}

function removeBlob(b) {
  unbondAll(b);
  const i = blobs.indexOf(b);
  if (i >= 0) blobs.splice(i, 1);
  const v = views.get(b.id);
  if (v) { scene.remove(v.group); v.dispose(); views.delete(b.id); }
}
// Sound identity. A blob's colour is its instrument (fixed), its shade is its variant (mutation),
// and its voice id keeps its sound playing continuously through slices and merges.
let nextVoice = 1;
function setSound(b, inst, mut, voice) {
  b.inst = inst;
  b.mut = mut % VARIANT_COUNT;
  b.voice = voice ?? nextVoice++;
  b.hue = INSTRUMENTS[inst].hue + VARIANT_HUE[b.mut];
  b.light = VARIANT_LIGHT[b.mut];
  return b;
}
// a variant of `inst` that no other blob is playing (so duplicates never just double up)
function freeVariant(inst, avoid = -1) {
  const used = new Set(blobs.filter((o) => o.inst === inst).map((o) => o.mut));
  for (let m = 0; m < VARIANT_COUNT; m++) if (!used.has(m)) return m;
  let m;
  do { m = Math.floor(Math.random() * VARIANT_COUNT); } while (m === avoid && VARIANT_COUNT > 1);
  return m;
}
function spawnBlob(x, y, r, inst) {
  const b = setSound(new SoftBlob(circlePoly(x, y, r), { flash: 1 }), inst, freeVariant(inst));
  return addBlob(b);
}
spawnBlob(W / 2, (frame.minY + frame.maxY) / 2, minDim() * 0.27, INST.PAD);

// ---------------- water ripples ----------------
const ripples = []; // {x, y, t, s}
function ripple(x, y, s) {
  ripples.push({ x, y, t: clock, s });
  if (ripples.length > 8) ripples.shift();
}

// ---------------- HUD ----------------
const hintEl = $('#hint');
let hintTimer = 0;
function hint(text, secs = 4) {
  hintEl.textContent = text;
  hintEl.classList.add('show');
  hintTimer = secs;
}

let tool = 'drag';
let spawnInst = INST.BASS; // colour picked for the Blob tool
const paletteEl = $('#palette');
const modesEl = $('#modes');
document.querySelectorAll('#toolbar button').forEach((btn) => {
  btn.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    tool = btn.dataset.tool;
    document.querySelectorAll('#toolbar button').forEach((b) => b.classList.toggle('on', b === btn));
    paletteEl.hidden = tool !== 'spawn';
    modesEl.hidden = tool !== 'ink';
    const tips = {
      drag: 'Drag blobs together to glue them · drag the water to look around',
      cut: 'Swipe across a blob to slice it',
      spawn: 'Pick a colour, then tap the water',
      freeze: 'Tap a blob to freeze it in place — tap again to thaw',
      wave: 'Tap a synth blob to change its waveform',
      excite: 'Tap a blob for an effect — keep tapping for the next, and off',
      ink: 'Pick a mode, then tap the water to drop its ink',
      gate: 'Tap a blob for the next trance-gate pattern · move it right to hear it',
    };
    hint(tips[tool], 3);
    haptic(6);
  });
});

// colour picker for the Blob tool: one swatch per instrument; picking one plays a taste of it
const cssColor = (h, l) => { const [r, g, b] = hsl(h, 1, l); return `rgb(${(r * 255) | 0},${(g * 255) | 0},${(b * 255) | 0})`; };
const swatches = INSTRUMENTS.map((ins, i) => {
  const el = document.createElement('button');
  el.className = 'swatch' + (i === spawnInst ? ' on' : '');
  el.style.setProperty('--c', cssColor(ins.hue, 0.55));
  el.setAttribute('aria-label', ins.name);
  el.title = ins.name;
  el.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    spawnInst = i;
    swatches.forEach((s, k) => s.classList.toggle('on', k === i));
    if (started) music.preview(i);
    hint(ins.name, 1.5);
    haptic(6);
  });
  paletteEl.appendChild(el);
  return el;
});

// mode picker for the Ink tool: the water's colour is the music's mode
let inkMode = DEFAULT_MODE === 4 ? 0 : DEFAULT_MODE; // start on a different mode than the one playing
const inkRGB = (i) => hsl(MODES[i].hue, 0.83, 0.3);
const modePills = MODES.map((mode, i) => {
  const el = document.createElement('button');
  el.className = 'mode-pill' + (i === inkMode ? ' on' : '') + (i === DEFAULT_MODE ? ' playing' : '');
  el.style.setProperty('--c', cssColor(mode.hue, 0.5));
  el.textContent = mode.short;
  el.title = mode.name;
  el.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    inkMode = i;
    modePills.forEach((m, k) => m.classList.toggle('on', k === i));
    if (started) music.sfxMode(i);
    hint(mode.name + ' — tap the water', 1.5);
    haptic(6);
  });
  modesEl.appendChild(el);
  return el;
});

// Ink patches: each is a tendrilled pool of colour in the dark ocean, and a tune of its own.
// Blobs play in the mode of the patch they're in (or the nearest one). Ink dropped inside a
// patch recolours it (its tune changes mode); ink dropped out in the open starts a new patch.
const MAX_PATCH = 10;
const OCEAN = [0.03, 0.12, 0.16];
const patchR = () => Math.hypot(W, H) * 0.55;
const homeY = (frame.minY + frame.maxY) / 2;
const patches = [{ x: W / 2, y: homeY, R: patchR(), mode: DEFAULT_MODE, col: inkRGB(DEFAULT_MODE), old: inkRGB(DEFAULT_MODE), dx: W / 2, dy: homeY, t: -99 }];
const patchCol = (P) => { const k = Math.min(1, (clock - P.t) / 3); return P.old.map((o, c) => o + (P.col[c] - o) * k); };
// the patch a point belongs to: the closest one, measured in patch radii
function patchOf(x, y) {
  let best = patches[0], bd = Infinity;
  for (const P of patches) { const d = Math.hypot(x - P.x, y - P.y) / P.R; if (d < bd) { bd = d; best = P; } }
  return best;
}
function patchAt(x, y) { const P = patchOf(x, y); return Math.hypot(x - P.x, y - P.y) < P.R * 1.05 ? P : null; }

function dropInk(p) {
  const i = inkMode;
  const rgb = inkRGB(i);
  let P = patchAt(p.x, p.y), fresh = false;
  if (P) {
    P.old = patchCol(P);
  } else {
    if (patches.length >= MAX_PATCH) {
      // the ocean holds so many tunes: the emptiest, farthest patch dries up
      const score = (Q) => blobs.filter((b) => patchOf(b.cx, b.cy) === Q).length * 1e6 - Math.hypot(Q.x - cam.x, Q.y - cam.y);
      const drop = patches.slice(1).sort((a, b) => score(a) - score(b))[0];
      patches.splice(patches.indexOf(drop), 1);
    }
    P = { x: p.x, y: p.y, R: patchR(), old: OCEAN.slice() };
    patches.push(P);
    fresh = true;
  }
  const changed = P.mode !== i;
  Object.assign(P, { col: rgb, mode: i, dx: p.x, dy: p.y, t: clock });
  ripple(p.x, p.y, 1.3);
  sparks.ring(p.x, p.y, 8, MODES[i].hue, 26, 120);
  hint(fresh ? 'New tune · ' + MODES[i].name : changed ? MODES[i].name : MODES[i].name + ' (already)', 1.8);
  haptic(14);
}
let zoomHinted = false;
function zoomHint() {
  if (zoomHinted || cam.z > 0.6) return;
  zoomHinted = true;
  hint('Far-off blobs play quieter · ink open water to start another tune', 4);
}

$('#home').addEventListener('pointerdown', (e) => {
  e.stopPropagation();
  camAnim = { from: { ...cam }, to: { x: W / 2, y: H / 2, z: 1 }, t: 0 };
  haptic(6);
});

const muteBtn = $('#mute');
muteBtn.addEventListener('pointerdown', (e) => {
  e.stopPropagation();
  music.setMuted(!music.muted);
  muteBtn.classList.toggle('off', music.muted);
});

let started = false;
$('#start').addEventListener('pointerdown', (e) => {
  e.stopPropagation();
  music.init();
  started = true;
  $('#start').classList.add('gone');
  hint('Pinch a blob to grow or shrink it · pinch the water to zoom out', 5);
});

// Phones only let audio start on "activation" gestures (finger lift, click, key) — a touch-down
// doesn't count. Keep retrying on those until the audio context is actually running.
for (const type of ['pointerup', 'touchend', 'click', 'keydown']) {
  window.addEventListener(type, () => { if (started) music.unlock(); }, { capture: true, passive: true });
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) music.suspend();
  else if (started) music.resume();
});

function haptic(ms) {
  if (!navigator.vibrate || navigator.userActivation?.hasBeenActive === false) return;
  try { navigator.vibrate(ms); } catch (_) { /* ignore */ }
}

// ---------------- input ----------------
let ptr = null; // active pointer state
let clock = 0;
let cutsDone = 0, mergesDone = 0, gluesDone = 0, fxHintShown = false, frozenCutHint = false;

function toWorldXY(sx, sy) { return { x: cam.x + (sx - W / 2) / cam.z, y: cam.y + (H / 2 - sy) / cam.z }; }
function toWorld(e) { return toWorldXY(e.clientX, e.clientY); }

function pickBlob(x, y) {
  let best = null, bd = Infinity;
  for (const b of blobs) {
    if (b.contains(x, y)) {
      // prefer the smallest containing blob (it sits "on top" visually)
      const d = -1e6 + b.targetArea;
      if (d < bd) { bd = d; best = b; }
      continue;
    }
    const d = Math.hypot(b.cx - x, b.cy - y) - b.radius;
    if (d < 26 / cam.z && d < bd) { bd = d; best = b; }
  }
  return best;
}

// One finger: the selected tool (Cut: swipe across blobs to slice). Two fingers: pinch a blob to
// grow/shrink it, pinch the water to zoom, move both together to pan.
// Mouse: wheel over a blob resizes it, wheel over the water zooms.
const fingers = new Map(); // pointer id → {x, y}
let pinchDir = 0, pinchDirT = 0;

function tapTool(hit, p) {
  if (tool === 'ink') { dropInk(p); return; }
  if (!hit) { ripple(p.x, p.y, 0.6); return; }
  if (tool === 'freeze') toggleFreeze(hit);
  else if (tool === 'wave') cycleWave(hit);
  else if (tool === 'excite') cycleExcite(hit);
  else if (tool === 'gate') cycleGate(hit);
}

function startCut(p) {
  ptr.mode = 'cut';
  ptr.cut = new Map();
  ptr.x = p.x; ptr.y = p.y;
  trail.add(p.x, p.y, clock);
}

// resize a blob to `area` (pinch / wheel): clamps, plucks a note per size step, pops when tiny
function resizeBlob(b, area) {
  const prev = b.targetArea;
  b.targetArea = Math.min(maxArea(), area);
  const dir = Math.sign(b.targetArea - prev);
  if (dir) { pinchDir = dir; pinchDirT = 0.15; }
  const kick = dir * 0.25;
  for (let i = 0; i < b.n; i++) {
    const dx = b.x[i] - b.cx, dy = b.y[i] - b.cy, l = Math.hypot(dx, dy) || 1;
    b.x[i] += (dx / l) * kick * Math.random();
    b.y[i] += (dy / l) * kick * Math.random();
  }
  const r = Math.sqrt(b.targetArea / Math.PI);
  const note = Math.floor(Math.log2(r / 12) * 5);
  if (b._note === undefined) b._note = note;
  if (note !== b._note) { music.pluck(note); b.flash = Math.max(b.flash, 0.5); b._note = note; }
  if (b.targetArea < minArea()) {
    sparks.ring(b.cx, b.cy, r, b.hue, 40, 260);
    ripple(b.cx, b.cy, 1);
    music.sfxPop();
    haptic(25);
    removeBlob(b);
    if (blobs.length === 0) hint('All gone! Pick Blob and tap the water', 5);
    return false;
  }
  return true;
}

function twoFingerInfo() {
  const [sa, sb] = [...fingers.values()];
  const smx = (sa.sx + sb.sx) / 2, smy = (sa.sy + sb.sy) / 2;
  const m = toWorldXY(smx, smy);
  return { mx: m.x, my: m.y, smx, smy, d: Math.hypot(sa.sx - sb.sx, sa.sy - sb.sy), a: toWorldXY(sa.sx, sa.sy), b: toWorldXY(sb.sx, sb.sy) };
}

// the blob a pinch acts on: under the midpoint, else under a finger, else the nearest one
function pinchTarget(f) {
  for (const q of [{ x: f.mx, y: f.my }, f.a, f.b]) {
    const b = blobs.find((o) => o.contains(q.x, q.y));
    if (b) return b;
  }
  let best = null, bd = 70 / cam.z;
  for (const b of blobs) {
    const d = Math.hypot(b.cx - f.mx, b.cy - f.my) - b.radius;
    if (d < bd) { bd = d; best = b; }
  }
  return best;
}

function startTwoFinger() {
  // drop whatever the first finger was doing
  if (ptr) {
    if (ptr.blob && ptr.blob.grab) ptr.blob.grab = null;
    // a blob the first finger spawned a moment ago was a mis-tap of a two-finger gesture
    if (ptr.spawned && clock - ptr.t0 < 0.35 && blobs.includes(ptr.spawned)) removeBlob(ptr.spawned);
  }
  const f = twoFingerInfo();
  ptr = { id: 'two', two: true, x: f.mx, y: f.my, lx: f.mx, ly: f.my, mode: 'two?', blob: null, cut: new Map(), speed: 0,
    m0: { x: f.mx, y: f.my }, s0: { x: f.smx, y: f.smy }, d0: f.d, t0: clock };
}

canvas.addEventListener('pointerdown', (e) => {
  if (!started) return;
  try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* synthetic pointer */ }
  const p = toWorld(e);
  fingers.set(e.pointerId, { sx: e.clientX, sy: e.clientY });
  camAnim = null;
  if (fingers.size === 2) { startTwoFinger(); return; }
  if (fingers.size > 2 || ptr) return;
  ptr = { id: e.pointerId, x: p.x, y: p.y, lx: p.x, ly: p.y, sx: p.x, sy: p.y, mode: null, blob: null, cut: new Map(), speed: 0, t0: clock,
    scr0: { x: e.clientX, y: e.clientY }, scr: { x: e.clientX, y: e.clientY }, cam0: { ...cam } };

  const hit = pickBlob(p.x, p.y);
  // Cut tool: swipe across blobs to slice them
  if (tool === 'cut') { startCut(p); return; }
  if (tool === 'freeze' || tool === 'wave' || tool === 'excite' || tool === 'ink' || tool === 'gate') {
    // applied on release, so a two-finger gesture that starts on a blob doesn't also toggle it
    ptr.mode = 'tap'; ptr.blob = hit;
    return;
  }
  if (hit && hit.frozen && tool === 'drag') {
    music.sfxTink();
    hint('Frozen — thaw it with Freeze first', 2);
    return;
  }
  if (hit) hit.poke(p.x, p.y, tool === 'drag' ? 5 : 9, Math.max(22, hit.radius * 0.35));
  ripple(p.x, p.y, hit ? 0.5 : 0.8);
  if (tool === 'spawn' && !hit) {
    if (blobs.length < MAX_BLOBS) {
      // tap to place, keep holding to inflate it
      const nb = spawnBlob(p.x, Math.max(bounds.minY + 30, p.y), 24, spawnInst);
      sparks.ring(p.x, p.y, 20, nb.hue, 24, 140);
      ripple(p.x, p.y, 1);
      music.sfxPop();
      ptr.mode = 'grow'; ptr.blob = nb; ptr.note = null; ptr.spawned = nb;
    } else {
      hint(MAX_BLOBS + ' blobs max — merge or pop some first', 2);
    }
  } else if (tool === 'drag' && !hit) {
    ptr.mode = 'pan'; // drag the water: look around the ocean
  } else if (tool === 'drag' && hit) {
    ptr.mode = 'drag'; ptr.blob = hit;
    if (!fxHintShown) { fxHintShown = true; hint('Up/down: filter · Left/right: trance gate', 4); }
    hit.startGrab(p.x, p.y);
  }
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
// iOS Safari: keep a pinch on the game from zooming the page
for (const t of ['gesturestart', 'gesturechange']) document.addEventListener(t, (e) => e.preventDefault(), { passive: false });

window.addEventListener('pointermove', (e) => {
  if (!fingers.has(e.pointerId) || !ptr) return;
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
  for (const ev of (evs.length ? evs : [e])) {
    fingers.set(e.pointerId, { sx: ev.clientX, sy: ev.clientY });
    if (ptr.two) {
      if (fingers.size < 2) break;
      const f = twoFingerInfo();
      if (ptr.mode === 'two?') {
        // decide once: fingers spreading/closing = pinch (a blob, or the camera), moving together = pan
        const dd = Math.abs(f.d - ptr.d0), dm = Math.hypot(f.smx - ptr.s0.x, f.smy - ptr.s0.y);
        const pinchy = dd > 12 && dd > dm * 0.8;
        const tgt = pinchy ? pinchTarget(f) : null;
        if (tgt) {
          if (tgt.frozen) { music.sfxTink(); hint('Frozen — thaw it with Freeze first', 2); ptr.mode = 'none'; }
          else { ptr.mode = 'pinch'; ptr.blob = tgt; ptr.area0 = tgt.targetArea; ptr.d0 = f.d; tgt._note = undefined; }
        } else if (pinchy) {
          // pinching the water zooms the camera (and the pair of fingers pans it)
          ptr.mode = 'zoom'; ptr.d0 = f.d; ptr.z0 = cam.z; ptr.anchor = { x: f.mx, y: f.my };
        } else if (dm > 18) {
          // two fingers moving together: pan the camera
          ptr.mode = 'zoom'; ptr.d0 = f.d; ptr.z0 = cam.z; ptr.anchor = { x: f.mx, y: f.my };
        }
      }
      if (ptr.mode === 'zoom') {
        cam.z = Math.max(zMin(), Math.min(ZMAX, ptr.z0 * f.d / Math.max(20, ptr.d0)));
        cam.x = ptr.anchor.x - (f.smx - W / 2) / cam.z;
        cam.y = ptr.anchor.y + (f.smy - H / 2) / cam.z;
        clampCam();
        zoomHint();
        continue;
      }
      if (ptr.mode === 'pinch') {
        const b = ptr.blob;
        if (!blobs.includes(b)) { ptr.mode = 'none'; break; }
        const k = f.d / Math.max(20, ptr.d0);
        if (!resizeBlob(b, ptr.area0 * k * k)) ptr.mode = 'none';
      } else if (ptr.mode === 'cut') {
        processCut(ptr.x, ptr.y, f.mx, f.my);
        trail.add(f.mx, f.my, clock);
      }
      ptr.x = f.mx; ptr.y = f.my;
      continue;
    }
    if (e.pointerId !== ptr.id) continue;
    ptr.scr.x = ev.clientX; ptr.scr.y = ev.clientY;
    // a tap tool dragged across the water looks around instead
    if (ptr.mode === 'tap' && Math.hypot(ptr.scr.x - ptr.scr0.x, ptr.scr.y - ptr.scr0.y) >= 14) ptr.mode = 'pan';
    if (ptr.mode === 'pan') {
      cam.x = ptr.cam0.x - (ptr.scr.x - ptr.scr0.x) / cam.z;
      cam.y = ptr.cam0.y + (ptr.scr.y - ptr.scr0.y) / cam.z;
      clampCam();
      continue;
    }
    const p = toWorld(ev);
    if (ptr.mode === 'cut') {
      processCut(ptr.x, ptr.y, p.x, p.y);
      trail.add(p.x, p.y, clock);
    }
    ptr.x = p.x; ptr.y = p.y;
  }
  if (ptr && ptr.mode === 'drag' && ptr.blob && ptr.blob.grab) {
    ptr.blob.grab.tx = ptr.x;
    ptr.blob.grab.ty = ptr.y;
  }
});

function endPointer(e) {
  if (!fingers.has(e.pointerId)) return;
  fingers.delete(e.pointerId);
  if (!ptr) return;
  if (ptr.two) {
    // a two-finger gesture ends with its first lifted finger; the other one is ignored till lifted
    if (ptr.mode !== 'done') ptr = { id: 'two', two: true, mode: 'done', x: 0, y: 0, lx: 0, ly: 0, cut: new Map() };
    if (fingers.size === 0) ptr = null;
    return;
  }
  if (e.pointerId !== ptr.id) return;
  if (ptr.mode === 'tap') tapTool(ptr.blob && blobs.includes(ptr.blob) ? ptr.blob : null, ptr);
  if (ptr.blob && ptr.blob.grab) { ptr.blob.grab = null; ptr.blob.anchor = { x: ptr.blob.cx, y: ptr.blob.cy }; }
  ptr = null;
}
window.addEventListener('pointerup', endPointer);
window.addEventListener('pointercancel', endPointer);

// desktop: scroll over a blob to grow / shrink it
canvas.addEventListener('wheel', (e) => {
  if (!started) return;
  e.preventDefault();
  const p = toWorld(e);
  const b = pickBlob(p.x, p.y);
  if (!b) {
    // scroll over the water: zoom the camera about the cursor
    camAnim = null;
    zoomAt(cam.z * Math.exp(-Math.max(-80, Math.min(80, e.deltaY)) * 0.0018), e.clientX, e.clientY);
    zoomHint();
    return;
  }
  if (b.frozen) { music.sfxTink(); return; }
  resizeBlob(b, b.targetArea * Math.exp(-Math.max(-80, Math.min(80, e.deltaY)) * 0.0022));
}, { passive: false });

// ---------------- freezing ----------------
function toggleFreeze(b) {
  if (b.frozen) {
    b.thaw();
    sparks.ring(b.cx, b.cy, b.radius * 0.85, 0.55, 26, 70);  // melt droplets
    ripple(b.cx, b.cy, 0.7);
    music.sfxThaw();
  } else {
    b.freeze();
    sparks.ring(b.cx, b.cy, b.radius, 0.53, 34, 40);          // slow ice glitter
    music.sfxFreeze();
  }
  haptic(12);
}

// ---------------- waveform & excite ----------------
// Wave: synth blobs (pad, bass, lead, arp) step through sine → triangle → square → saw.
function cycleWave(b) {
  const cur = waveOf(b.inst, b.mut, b.wave);
  if (!cur) {
    music.sfxTink();
    hint(INSTRUMENTS[b.inst].name + ' has no waveform — try a synth blob', 2);
    return;
  }
  const next = WAVES[(WAVES.indexOf(cur) + 1) % WAVES.length];
  b.wave = next;
  if (!b.frozen) b.impulseMode(next === 'square' ? 4 : next === 'sawtooth' ? 3 : 2, 1.6, Math.random() * 6);
  b.flash = Math.max(b.flash, 0.7);
  ripple(b.cx, b.cy, 0.5);
  music.sfxWave(next);
  hint(INSTRUMENTS[b.inst].name + ' · ' + (next === 'sawtooth' ? 'saw' : next), 1.5);
  haptic(8);
}

// Excite: steps the blob through its family's effects; past the last one it turns off.
// b.excite: 0 = off, n = the n-th effect in the list.
function cycleExcite(b) {
  const list = fxListOf(b.inst);
  b.excite = ((b.excite | 0) + 1) % (list.length + 1);
  const on = b.excite > 0;
  if (on) {
    b.fxKind = list[b.excite - 1];
    sparks.ring(b.cx, b.cy, b.radius * 0.9, b.hue, 30, 180);
    if (!b.frozen) { b.impulseMode(5, 1.4, Math.random() * 6); b.impulseMode(3, 1, Math.random() * 6); }
  }
  ripple(b.cx, b.cy, on ? 0.9 : 0.4);
  music.sfxExcite(on);
  hint(on ? INSTRUMENTS[b.inst].name + ' · ' + FX_NAMES[b.fxKind] + '  ' + b.excite + '/' + list.length : 'Effects off', 1.5);
  haptic(12);
}

// Gate: steps through the trance-gate patterns (which 16ths open). The gate itself is still
// switched on and sped up by moving the blob right.
function cycleGate(b) {
  b.gatePat = ((b.gatePat || 0) + 1) % GATE_PATTERNS.length;
  if (!b.frozen) b.impulseMode(4, 1.2, Math.random() * 6);
  b.flash = Math.max(b.flash, 0.6);
  ripple(b.cx, b.cy, 0.5);
  music.sfxGate(b.gatePat);
  hint('Gate · ' + GATE_PATTERNS[b.gatePat].name + '  ' + (b.gatePat + 1) + '/' + GATE_PATTERNS.length, 1.5);
  haptic(8);
}

// ---------------- slicing ----------------
function processCut(ax, ay, bx, by) {
  // the blade running along a glued seam cuts the glue, not the blobs
  const sx = bx - ax, sy = by - ay, sl = Math.hypot(sx, sy);
  if (sl > 0.5) {
    for (const bd of bonds.slice()) {
      const m = bondSeam(bd);
      const along = Math.abs((sx * m.tx + sy * m.ty) / sl);
      if (along < 0.55) continue;
      let u = ((m.x - ax) * sx + (m.y - ay) * sy) / (sl * sl);
      u = Math.max(0, Math.min(1, u));
      if (Math.hypot(ax + sx * u - m.x, ay + sy * u - m.y) > 18) continue;
      unglue(bd);
      for (const b of [bd.A, bd.B]) ptr.cut.set(b.id, { blocked: true });
    }
  }
  for (const blob of blobs.slice()) {
    let st = ptr.cut.get(blob.id);
    if (!st) { st = { inside: pointIn(blob, ax, ay), entry: null }; ptr.cut.set(blob.id, st); }
    if (st.blocked) continue;
    const hits = segPolyHits(blob, ax, ay, bx, by);
    if (blob.frozen) {
      if (hits.length && !st.tinked) {
        st.tinked = true;
        music.sfxTink();
        sparks.ring(hits[0].x, hits[0].y, 2, 0.55, 12, 160);
        haptic(6);
        if (!frozenCutHint) { frozenCutHint = true; hint('Frozen blobs can\'t be sliced', 2); }
      }
      continue;
    }
    for (const h of hits) {
      if (!st.inside) { st.inside = true; st.entry = h; continue; }
      st.inside = false;
      if (st.entry && doCut(blob, st.entry, h)) break;
      st.entry = null;
    }
  }
}

function doCut(blob, e1, e2) {
  if (blobs.length >= MAX_BLOBS) {
    blob.flash = 1;
    hint('Max pieces — drag pieces together to merge', 2);
    return false;
  }
  const res = splitBlob(blob, e1, e2, minArea() * 1.1);
  if (!res) return false;
  const [mvx, mvy] = blob.meanVel();
  const cdx = e2.x - e1.x, cdy = e2.y - e1.y;
  const cl = Math.hypot(cdx, cdy) || 1;
  const nx = -cdy / cl, ny = cdx / cl;
  const curA = Math.max(1, blob.area);
  const ratio = blob.targetArea / curA;
  const gluedTo = partnersOf(blob);
  removeBlob(blob);
  const made = res.map((poly, k) => {
    let cx = 0, cy = 0;
    for (const p of poly) { cx += p.x; cy += p.y; }
    cx /= poly.length; cy /= poly.length;
    const side = Math.sign((cx - e1.x) * nx + (cy - e1.y) * ny) || (k ? 1 : -1);
    const push = 0.8;
    let a = 0;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += poly[j].x * poly[i].y - poly[i].x * poly[j].y;
    return new SoftBlob(poly, {
      targetArea: Math.abs(a * 0.5) * ratio,
      vx: mvx + nx * side * push,
      vy: mvy + ny * side * push,
      flash: 1,
    });
  });
  // same colour = same instrument. The bigger piece carries on the original sound (same voice,
  // no interruption); the smaller one becomes a mutation of it.
  const [big, small] = made[0].targetArea >= made[1].targetArea ? made : [made[1], made[0]];
  addBlob(setSound(big, blob.inst, blob.mut, blob.voice));
  addBlob(setSound(small, blob.inst, freeVariant(blob.inst, blob.mut)));
  for (const p of made) { p.wave = blob.wave; p.excite = blob.excite; p.exT = blob.exT; p.gatePat = blob.gatePat; }
  small.flash = 1.4;
  const pieces = [big, small];
  reglue(gluedTo, pieces);
  for (const p of pieces) {
    p.impulseMode(2, 2.5, Math.random() * 6);
    p.impulseMode(3, 1.5, Math.random() * 6);
    if (ptr) ptr.cut.set(p.id, { inside: pointIn(p, ptr.x, ptr.y), entry: null });
  }
  ripple((e1.x + e2.x) / 2, (e1.y + e2.y) / 2, 1.2);
  sparks.line(e1.x, e1.y, e2.x, e2.y, blob.hue, 50);
  music.sfxCut(blob.radius / refR());
  haptic(18);
  cutsDone++;
  if (cutsDone === 1) hint('Same colour, same instrument — the new piece plays a variation', 4);
  else if (cutsDone === 3) hint('Bigger pieces play louder — pinch to grow or shrink', 4);
  else if (cutsDone === 5 && mergesDone === 0) hint('Use Drag to glue pieces together — keep pushing to merge', 4);
  return true;
}

// ---------------- grow / shrink / merge ----------------
function handleHold(dt) {
  if (!ptr || !ptr.blob || (ptr.mode !== 'grow' && ptr.mode !== 'shrink')) return 0;
  const b = ptr.blob;
  if (!blobs.includes(b)) { ptr.blob = null; return 0; }
  const dir = ptr.mode === 'grow' ? 1 : -1;
  b.targetArea *= Math.exp(dir * 1.3 * dt);
  if (b.targetArea > maxArea()) b.targetArea = maxArea();
  // nudge the surface so it visibly swells / sucks in
  const kick = dir * 0.25;
  for (let i = 0; i < b.n; i++) {
    const dx = b.x[i] - b.cx, dy = b.y[i] - b.cy, l = Math.hypot(dx, dy) || 1;
    b.x[i] += (dx / l) * kick * Math.random();
    b.y[i] += (dy / l) * kick * Math.random();
  }
  const r = Math.sqrt(b.targetArea / Math.PI);
  const note = Math.floor(Math.log2(r / 12) * 5);
  if (note !== ptr.note) {
    if (ptr.note !== null) { music.pluck(note); b.flash = Math.max(b.flash, 0.5); }
    ptr.note = note;
  }
  if (b.targetArea < minArea()) {
    sparks.ring(b.cx, b.cy, r, b.hue, 40, 260);
    ripple(b.cx, b.cy, 1);
    music.sfxPop();
    haptic(25);
    removeBlob(b);
    ptr.blob = null;
    if (blobs.length === 0) hint('All gone! Pick Blob and tap the water', 5);
  }
  return dir;
}

// Merging: the dragged blob collides and squashes against others. Contact (how much of the
// outline is pressed) x push (how far the finger reaches past the blob toward the other one)
// builds surface tension; when it fills up the two blobs fuse.
const tension = new Map(); // other blob id -> 0..1
const pairKey = (a, b) => (a.id < b.id ? a.id + ':' + b.id : b.id + ':' + a.id);

const touching = new Map(); // other blob id → seconds the dragged blob has been touching it

function updateMerge(contacts, steps, dt) {
  if (!ptr || ptr.mode !== 'drag' || !ptr.blob || !blobs.includes(ptr.blob)) { tension.clear(); touching.clear(); return; }
  const D = ptr.blob;
  for (const O of blobs) {
    if (O === D || O.frozen) continue; // ice is a wall: you can squash against it, not glue or merge
    const c = (contacts.get(pairKey(D, O)) || 0) / Math.max(1, steps);
    const frac = c / Math.min(D.n, O.n);
    const dx = O.cx - D.cx, dy = O.cy - D.cy, dl = Math.hypot(dx, dy) || 1;
    const push = Math.max(0, ((ptr.x - D.cx) * dx + (ptr.y - D.cy) * dy) / dl / D.radius);
    let t = tension.get(O.id) || 0;
    // squash depth: how far the centres have been forced together (0 = just touching)
    const depth = Math.max(0, 1 - dl / (D.radius + O.radius));
    const glued = isGlued(D, O);
    if (!glued) {
      // dragging into another blob glues on touch (blobs never glue on their own)
      const tt = frac > 0.02 ? (touching.get(O.id) || 0) + dt : 0;
      touching.set(O.id, tt);
      if (tt > 0.12) glue(D, O);
    }
    if (glued) {
      // glued pairs are always touching, so only a deliberate press into the partner builds
      // tension: dragging the cluster around must never merge it by accident
      const press = push - 0.35;
      if (frac > 0.02 && press > 0) t += dt * 2.3 * (press * 2 + depth * 2.5);
      else t -= dt * 0.6;
    } else if (frac > 0.02) t += dt * 1.4 * (Math.min(1, frac * 10) * (0.6 + push) + depth * 2.5);
    else t -= dt * 0.6;
    t = Math.max(0, t);
    if (t > 0) tension.set(O.id, t); else tension.delete(O.id);
    // swallowed outright (dragged deep inside) also merges
    if (t >= 1 || dl < (D.radius + O.radius) * 0.15) { doMerge(D, O); return; }
    if (t > 0.5 && !(O._buzz > 0.5)) haptic(8);
    O._buzz = t;
  }
}

function doMerge(D, O) {
  const gluedTo = [...partnersOf(D), ...partnersOf(O)].filter((b) => b !== D && b !== O);
  const M = mergeBlobs(D, O);
  if (M.targetArea > maxArea()) M.targetArea = maxArea();
  const big = D.targetArea >= O.targetArea ? D : O; // the bigger blob absorbs the smaller one's sound
  setSound(M, big.inst, big.mut, big.voice);
  M.wave = big.wave; M.excite = big.excite; M.exT = big.exT; M.gatePat = big.gatePat;
  removeBlob(D);
  removeBlob(O);
  addBlob(M);
  reglue(gluedTo, [M]);
  M.impulseMode(2, 4, Math.random() * 6);
  M.impulseMode(3, 2, Math.random() * 6);
  M.startGrab(ptr.x, ptr.y);
  ptr.blob = M;
  tension.clear();
  sparks.ring(M.cx, M.cy, M.radius * 0.8, M.hue, 60, 320);
  ripple(M.cx, M.cy, 1.5);
  music.sfxMerge();
  haptic(30);
  mergesDone++;
  if (mergesDone === 1) hint('Merging shifts the chords', 3);
}

function tensionGlow(b) {
  if (!ptr || !ptr.blob) return 0;
  if (b === ptr.blob) { let m = 0; for (const v of tension.values()) m = Math.max(m, v); return m; }
  return tension.get(b.id) || 0;
}

// Music makes the blobs dance: each blob wobbles on its own voice's notes.
// [lobes, amplitude px] per instrument: PAD BASS KICK SNARE HATS LEAD ARP BELLS
// Kept small: the ocean current does the main motion, these are subtle pulses in time with the music.
const HIT_JIGGLE = [[2, 0], [3, 0.35], [2, 0.5], [4, 0.45], [6, 0.1], [3, 0.3], [5, 0.12], [5, 0.25]];
const seenHit = new Map(); // voice id → last note time already applied
let seenBeat = 0;

function musicJiggle(ranked) {
  if (!music.ready) return;
  const now = music.ctx.currentTime;
  if (music.lastBeat > seenBeat) {
    seenBeat = music.lastBeat;
    // every beat: vertical squash on all blobs, and a soft ripple under the biggest
    for (const b of ranked) b.impulseMode(2, 0.25 + Math.min(1, b.radius / refR()) * 0.25, 0);
    if (ranked[0]) ripple(ranked[0].cx, ranked[0].cy, 0.25);
  }
  for (const b of ranked) {
    const t = music.lastHit(b.voice);
    if (t > (seenHit.get(b.voice) ?? 0) && t <= now) {
      seenHit.set(b.voice, t);
      const [m, a] = HIT_JIGGLE[b.inst];
      if (a > 0) b.impulseMode(m, a, (b.voice * 1.7) % 6.283); // fixed phase per blob: rhythmic, not random
    }
  }
}

// ---------------- main loop ----------------
let last = performance.now();
let acc = 0;

function onFrame(now) {
  requestAnimationFrame(onFrame);
  update(now);
}

function update(now) {
  const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
  last = now;
  clock += dt;

  const pulse = started ? music.getPulse() : 0.5 + 0.5 * Math.sin(clock * 3.3);
  pinchDirT -= dt;
  if (pinchDirT <= 0) pinchDir = 0;
  const hold = handleHold(dt) || pinchDir;

  // Ice is solid: the finger's pull stops at a frozen blob's surface, so a dragged blob presses
  // and flattens against it instead of being dragged through and smeared around it.
  if (ptr && ptr.mode === 'drag' && ptr.blob && ptr.blob.grab) {
    const D = ptr.blob;
    let tx = ptr.x, ty = ptr.y;
    for (const F of blobs) {
      if (!F.frozen || F === D) continue;
      const minD = F.radius + D.radius * 0.55;
      if (Math.hypot(tx - F.cx, ty - F.cy) >= minD) continue;
      // hold the pull on the side the dragged blob is pressing from (not the finger's side, which
      // flips once the finger slides past the ice's centre and would drag the blob through it)
      const sx = D.cx - F.cx, sy = D.cy - F.cy, sl = Math.hypot(sx, sy) || 1;
      tx = F.cx + (sx / sl) * minD;
      ty = F.cy + (sy / sl) * minD;
    }
    ptr.blob.grab.tx = tx;
    ptr.blob.grab.ty = ty;
  }

  // home button glide
  if (camAnim) {
    camAnim.t = Math.min(1, camAnim.t + dt / 0.6);
    const k = camAnim.t * camAnim.t * (3 - 2 * camAnim.t);
    cam.x = camAnim.from.x + (camAnim.to.x - camAnim.from.x) * k;
    cam.y = camAnim.from.y + (camAnim.to.y - camAnim.from.y) * k;
    cam.z = camAnim.from.z * Math.pow(camAnim.to.z / camAnim.from.z, k);
    if (camAnim.t >= 1) camAnim = null;
  }
  // dragging a blob to the screen edge pans the camera along, so blobs can be carried far
  if (ptr && ptr.mode === 'drag' && ptr.scr && ptr.blob && ptr.blob.grab) {
    const m = 44, sp = 520 * dt / cam.z;
    const ex = ptr.scr.x < m ? -1 : ptr.scr.x > W - m ? 1 : 0;
    const ey = ptr.scr.y < m ? 1 : ptr.scr.y > H - m ? -1 : 0;
    if (ex || ey) {
      cam.x += ex * sp; cam.y += ey * sp; clampCam();
      const q = toWorldXY(ptr.scr.x, ptr.scr.y);
      ptr.x = q.x; ptr.y = q.y;
    }
  }
  applyCamera();

  acc += dt;
  let steps = 0;
  const contacts = new Map();
  while (acc >= DT && steps < 6) {
    stepWorld(blobs, bounds, pulse, contacts, clock, bonds);
    acc -= DT;
    steps++;
  }
  if (steps === 6) acc = 0;
  // leash: the current wobbles blobs about where they were put, but doesn't carry them off
  const leash = minDim() * 0.3;
  for (const b of blobs) {
    if (b.grab || b.frozen || !b.anchor) continue;
    const dx = b.anchor.x - b.cx, dy = b.anchor.y - b.cy, d = Math.hypot(dx, dy);
    if (d <= leash) continue;
    const k = Math.min(1, (d - leash) / d) * Math.min(1, dt * 1.5);
    for (let i = 0; i < b.n; i++) { b.x[i] += dx * k; b.y[i] += dy * k; b.px[i] += dx * k; b.py[i] += dy * k; }
    b.cx += dx * k; b.cy += dy * k;
  }

  updateMerge(contacts, steps, dt);

  // dragging through the water leaves a wake
  if (ptr && ptr.mode === 'drag' && ptr.blob && ptr.speed > 250 && clock - (ptr.wake || 0) > 0.15) {
    ptr.wake = clock;
    ripple(ptr.blob.cx, ptr.blob.cy, Math.min(0.7, ptr.speed / 2500));
  }

  // music: one voice per blob (ranked by size only for visuals)
  const ranked = blobs.slice().sort((a, b) => b.targetArea - a.targetArea);
  const R = refR();
  let dragAmt = 0;
  if (ptr && ptr.mode === 'drag') {
    ptr.speed += (Math.hypot(ptr.x - ptr.lx, ptr.y - ptr.ly) / Math.max(dt, 1e-3) - ptr.speed) * 0.2;
    dragAmt = Math.min(1, ptr.speed / 1500);
  }
  if (ptr) { ptr.lx = ptr.x; ptr.ly = ptr.y; }
  musicJiggle(ranked);
  // Normalise each blob's centre within the range it can actually reach (bounds minus its own
  // radius), so a blob touching a wall is at the full extreme whatever its size.
  const norm = (c, lo, hi, r) => {
    const pad = Math.min(r * 0.9 + 8, (hi - lo) * 0.35);
    return Math.max(0, Math.min(1, (c - lo - pad) / (hi - lo - 2 * pad)));
  };
  // the listener is at the camera: hovering higher the further out it zooms
  const Hs = Math.hypot(W, H) / 2;
  const lh = Hs * Math.max(0, 1 / cam.z - 1) * 0.35;
  const listen = patchOf(cam.x, cam.y);
  if (music.setMode(listen.mode)) modePills.forEach((m, k) => m.classList.toggle('playing', k === listen.mode));
  const fcy = (frame.minY + frame.maxY) / 2;
  music.update(ranked.map((b) => {
    const bx = b.grab ? b.grab.tx + b.grab.cox : b.cx, by = b.grab ? b.grab.ty + b.grab.coy : b.cy;
    const P = patchOf(bx, by);
    // effects area: one home-sized frame around the blob's patch
    const fx0 = P.x - W / 2 + frame.minX, fx1 = P.x - W / 2 + frame.maxX;
    const fy0 = P.y - fcy + frame.minY, fy1 = P.y - fcy + frame.maxY;
    const dx = bx - cam.x, dy = by - cam.y;
    const d3 = Math.hypot(dx, dy, lh) / Hs;
    const att = 1 / (1 + 1.5 * Math.pow(Math.max(0, d3 - 0.7), 2));
    return {
    mode: P.mode,
    att,
    pan: Math.max(-1, Math.min(1, dx / (Hs * 1.2))) * 0.6,
    id: b.voice,
    inst: b.inst,
    mut: b.mut,
    wave: b.wave || null,
    excite: b.excite ? fxListOf(b.inst)[b.excite - 1] : null,
    gatePat: b.gatePat || 0,
    s: b.radius / R,
    // a dragged blob's centre trails the finger on its soft spring; the effects follow the finger
    x01: norm(bx, fx0, fx1, b.radius),
    y01: norm(by, fy0, fy1, b.radius),
    energy: Math.min(1, Math.sqrt(b.energy) / 1.2),
    };
  }), dragAmt, hold);

  // visuals
  ranked.forEach((b) => {
    b.flash *= Math.exp(-dt * 3);
    b.frost = (b.frost || 0) + ((b.frozen ? 1 : 0) - (b.frost || 0)) * Math.min(1, dt * (b.frozen ? 4 : 6));
    const calm = 1 - 0.6 * b.frost; // ice glows steadier
    b.waveEff = waveOf(b.inst, b.mut, b.wave);
    b.exT = (b.exT || 0) + ((b.excite ? 1 : 0) - (b.exT || 0)) * Math.min(1, dt * 5);
    const fs = music.fxState(b.voice);
    if (b.excite) b.fxKind = fxListOf(b.inst)[b.excite - 1]; // kept when off, so the fade-out still shows it
    b.fxPhase = fs ? fs.phase : clock * 0.3;
    const g = calm * (0.12 * pulse + 0.45 * music.hitFlash(b.voice) + 0.4 * music.gateOpen(b.voice)) + 0.9 * tensionGlow(b) + b.flash * 0.6
      + Math.min(0.4, Math.sqrt(b.energy) * 0.25);
    views.get(b.id).update(b, clock, g);
  });

  if (hintTimer > 0) {
    hintTimer -= dt;
    if (hintTimer <= 0) hintEl.classList.remove('show');
  }

  // the water glows under the blobs nearest the middle of the view
  const near = blobs.slice().sort((a, b) => Math.hypot(a.cx - cam.x, a.cy - cam.y) - Math.hypot(b.cx - cam.x, b.cy - cam.y));
  bg.update(clock, pulse, ripples, near, cam, patches.map((P) => ({ ...P, col: P.col, old: P.old, age: clock - P.t })), bounds);
  trail.update(clock);
  sparks.update(dt);
  stitches.update(bonds, clock, pulse);
  composer.render();
}
requestAnimationFrame(onFrame);

// debug handle
window.__neon = {
  blobs, music, tension, bonds,
  get bounds() { return bounds; },
  get cam() { return cam; },
  patches,
  tick(frames = 1) { for (let i = 0; i < frames; i++) update(last + 1000 / 60); },
};
