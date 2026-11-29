// Generative synthwave. Every blob is one voice:
//   colour  → instrument (fixed: the same colour always plays the same instrument)
//   variant → a mutation of that instrument (sliced-off pieces play different notes / rhythm / timbre)
//   size    → loudness and brightness
//   up/down → DJ filter · left/right → trance gate (and bass rhythm)

const BPM = 100;
function curveOf(fn, n = 2048) {
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) c[i] = fn((i / (n - 1)) * 2 - 1);
  return c;
}
const midiHz = (m) => 440 * Math.pow(2, (m - 69) / 12);

// ---------- instruments: colour ↔ sound ----------
export const INSTRUMENTS = [
  { name: 'Pad',   hue: 0.88, gain: 0.9,  cut: [500, 5200],   q: 0.7, rev: 0.55, del: 0.0,  duck: true },
  { name: 'Bass',  hue: 0.76, gain: 1.0,  cut: [260, 2600],   q: 3.0, rev: 0.03, del: 0.0,  duck: true },
  { name: 'Kick',  hue: 0.99, gain: 1.0,  cut: [1500, 12000], q: 0.7, rev: 0.03, del: 0.0,  duck: false },
  { name: 'Snare', hue: 0.07, gain: 0.85, cut: [2500, 14000], q: 0.7, rev: 0.35, del: 0.04, duck: false },
  { name: 'Hats',  hue: 0.14, gain: 0.6,  cut: [5000, 16000], q: 0.7, rev: 0.1,  del: 0.12, duck: false },
  { name: 'Lead',  hue: 0.33, gain: 0.8,  cut: [1000, 7500],  q: 2.0, rev: 0.4,  del: 0.4,  duck: false },
  { name: 'Arp',   hue: 0.51, gain: 0.8,  cut: [700, 7000],   q: 5.0, rev: 0.25, del: 0.45, duck: true },
  { name: 'Bells', hue: 0.62, gain: 0.7,  cut: [2000, 12000], q: 0.7, rev: 0.6,  del: 0.35, duck: false },
];
export const INST = { PAD: 0, BASS: 1, KICK: 2, SNARE: 3, HATS: 4, LEAD: 5, ARP: 6, BELLS: 7 };

// Mutations: variant 0 is the original. Same family, different notes, rhythm or treatment.
// rev/del multiply the instrument's reverb/delay sends.
export const VARIANT_COUNT = 8;
const VARIANTS = [
  // PAD: warm saw · inverted triangle · low detuned · airy sine · beat stabs · house stabs · wide swell · deep sine
  [{}, { inv: 1, wave: 'triangle', retrig: 8, rev: 1.3 }, { oct: -12, det: 18 }, { oct: 12, wave: 'sine', attack: 1.2, rev: 1.8 },
   { retrig: 4, wave: 'square', attack: 0.01, stab: 1.2 }, { inv: 1, oct: 12, retrig: 8, attack: 0.005, stab: 0.9, wave: 'sawtooth' },
   { det: 32, attack: 2.2, rev: 2 }, { inv: 1, oct: -12, wave: 'sine', det: 5 }],
  // BASS: finger funk · slap · auto-wah · walking · high wah · acid · octaves · fifths
  [{}, { slap: true, wave: 'square' }, { wah: true }, { walk: true },
   { oct: 12, wave: 'triangle', wah: true }, { acid: true }, { tokMap: { r: 'O', x: 'O' }, wave: 'square', slap: true }, { tokMap: { r: '5', O: '7' } }],
  // KICK: step patterns and pitch sweeps
  [{ steps: [0, 4, 8, 12], f0: 165, f1: 42, len: 0.42, duck: true },
   { steps: [3, 6, 11, 14], f0: 260, f1: 90, len: 0.22 },
   { steps: [0, 7, 10], f0: 140, f1: 38, len: 0.55, duck: true },
   { steps: [2, 6, 10, 14], f0: 330, f1: 120, len: 0.16 },
   { steps: [0, 3, 6, 10, 12], f0: 150, f1: 45, len: 0.35, duck: true },   // broken beat
   { steps: [0, 8, 11], f0: 120, f1: 32, len: 0.85, duck: true },          // long boom
   { steps: [0, 2, 4, 6, 8, 10, 12, 14], f0: 200, f1: 62, len: 0.16 },    // tight 8ths
   { steps: [0, 4, 8, 12, 14, 15], f0: 180, f1: 48, len: 0.3, duck: true }], // fill
  // SNARE
  [{ steps: [4, 12], ghost: true }, { steps: [4, 12], clap: true, extra: [7] }, { steps: [3, 6, 11, 14], rim: true }, { roll: true },
   { steps: [12], clap: true, extra: [10, 15] },              // halftime clap
   { steps: [4, 12], rim: true, extra: [2, 9, 14] },          // rimshot groove
   { steps: [4, 12], ghost: true, extra: [3, 7, 10, 13] },    // ghost-note funk
   { steps: [4, 10, 12], clap: true }],                       // skip clap
  // HATS (pat: c closed · o open · s shaker · r ratchet · . rest)
  [{}, { shaker: true }, { openOnly: true }, { ratchet: true },
   { pat: 'cccccccccccccccc' }, { pat: 'c.coc.c.c.cocrc.' }, { pat: 'ss.sss.sss.ss.ss' }, { pat: 'r...r...r.r.rrrr' }],
  // LEAD: all variants follow one shared melody line
  [{}, { harmony: 2, rev: 1.2 }, { oct: -12, wave: 'square' }, { answer: true, del: 1.5 },
   { harmony: 4, wave: 'triangle' }, { oct: 12, wave: 'sine', del: 1.6 }, { lenMul: 0.3, wave: 'square' }, { answer: true, oct: -12, wave: 'sawtooth' }],
  // ARP
  [{}, { reverse: true, oct: 12, wave: 'triangle' }, { every: 2, oct: -12, wave: 'sawtooth', long: true }, { every: 3, wave: 'sine', del: 1.4 },
   { every: 2, oct: 12, wave: 'triangle', long: true }, { reverse: true, wave: 'sawtooth', oct: -12 }, { wave: 'sine', oct: 24, del: 1.6 }, { every: 4, long: true, wave: 'square' }],
  // BELLS
  [{ steps: [0, 6, 11], prob: 0.7, ratio: 3.5 }, { steps: [3, 9, 14], prob: 0.8, ratio: 2.0, oct: 12 },
   { steps: [0, 4, 8, 12], prob: 0.5, ratio: 1.5, oct: -12 }, { strum: true, ratio: 3.5 },
   { steps: [0, 2, 4, 6, 8, 10, 12, 14], prob: 0.35, ratio: 3.5, oct: 12 }, { steps: [2, 10], prob: 1, ratio: 1.0, oct: -12 },
   { strum: true, ratio: 2.0 }, { steps: [0, 3, 6, 9, 12], prob: 0.6, ratio: 5.1 }],
];
// variant → shade of the instrument's colour: lightness plus a small hue nudge. Kept close:
// under bloom, anything much lighter washes out to white and the colour (= instrument) stops reading.
export const VARIANT_LIGHT = [0.55, 0.62, 0.47, 0.66, 0.53, 0.6, 0.45, 0.64];
export const VARIANT_HUE = [0, 0.012, -0.012, 0, 0.028, -0.028, 0.028, -0.028];

// ---------- waveforms (synth instruments only) ----------
// Pad, bass, lead and arp are oscillator instruments: their waveform can be changed per blob with
// the Wave tool. null override = the variant's own wave.
export const WAVES = ['sine', 'triangle', 'square', 'sawtooth'];
const WAVE_DEFAULT = { 0: 'sawtooth', 1: 'sawtooth', 5: 'sawtooth', 6: 'square' };
export function hasWave(inst) { return inst in WAVE_DEFAULT; }
export function waveOf(inst, mut, override) {
  if (!hasWave(inst)) return null;
  return override || VARIANTS[inst][mut % VARIANT_COUNT].wave || WAVE_DEFAULT[inst];
}
// rough loudness match between shapes (square is the loudest by far)
const WAVE_GAIN = { sine: 1.0, triangle: 1.15, square: 0.7, sawtooth: 1.0 };

// ---------- excite effects ----------
// Excite steps a blob through its family's effects (tap again for the next, past the last = off).
// Mutations (variants) run each effect at a different rate / echo time / crush / pitch.
export const FX = {
  CHORUS: 0, FLANGER: 1, PHASER: 2, ECHO: 3, CRUSH: 4, DRIVE: 5, RING: 6, WOBBLE: 7,
  SPACE: 8, PINGPONG: 9, TAPE: 10, DUB: 11, SWELL: 12, GATED: 13,
};
export const FX_NAMES = ['Chorus', 'Flanger', 'Phaser', 'Echo', 'Bitcrush', 'Drive', 'Ring mod', 'Wobble',
  'Space verb', 'Ping-pong', 'Tape echo', 'Dub delay', 'Reverse verb', 'Gated verb'];
const F = FX;
const FX_LISTS = [
  [F.CHORUS, F.SPACE, F.PINGPONG, F.SWELL, F.PHASER, F.ECHO, F.WOBBLE, F.RING],      // pad
  [F.PHASER, F.WOBBLE, F.DUB, F.DRIVE, F.TAPE, F.CRUSH, F.FLANGER],                  // bass
  [F.GATED, F.FLANGER, F.DUB, F.CRUSH, F.DRIVE, F.ECHO, F.RING],                     // kick
  [F.GATED, F.SPACE, F.DUB, F.FLANGER, F.ECHO, F.CRUSH, F.RING, F.DRIVE],            // snare
  [F.PINGPONG, F.TAPE, F.FLANGER, F.SPACE, F.ECHO, F.CRUSH, F.PHASER, F.RING],       // hats
  [F.PINGPONG, F.TAPE, F.SPACE, F.ECHO, F.SWELL, F.DRIVE, F.CHORUS, F.CRUSH],        // lead
  [F.PINGPONG, F.DUB, F.TAPE, F.ECHO, F.SWELL, F.CRUSH, F.FLANGER, F.WOBBLE],        // arp
  [F.SPACE, F.SWELL, F.PINGPONG, F.CHORUS, F.TAPE, F.ECHO, F.RING, F.PHASER],        // bells
];
export function fxListOf(inst) { return FX_LISTS[inst]; }
const FX_RATE_MUT = [1, 1.6, 0.6, 2.2, 0.8, 1.3, 0.45, 1.9];
const ECHO_TIME_MUT = [0.75, 0.5, 0.375, 1, 0.25, 1.5, 2 / 3, 0.125]; // in beats

// ---------- harmony: modes ----------
// Everything melodic is built from the current mode on A: pad chords, bass roots, arp and bell
// tones, and the lead's scale. Ink dropped in the water picks the mode (its colour = its mode).
// Progressions are scale degrees (0 = i/I); each mode's set leans on its characteristic note.
// Ordered bright → dark.
export const MODES = [
  { name: 'Lydian',     short: 'Lydian', hue: 0.15, iv: [0, 2, 4, 6, 7, 9, 11], progs: [[0, 1, 0, 1], [0, 1, 4, 0], [0, 6, 1, 0]] }, // I II: the #4
  { name: 'Major',      short: 'Major',  hue: 0.07, iv: [0, 2, 4, 5, 7, 9, 11], progs: [[0, 4, 5, 3], [0, 5, 3, 4], [5, 3, 0, 4]] }, // I V vi IV
  { name: 'Mixolydian', short: 'Mixo',   hue: 0.33, iv: [0, 2, 4, 5, 7, 9, 10], progs: [[0, 6, 3, 0], [0, 6, 0, 3], [0, 4, 6, 3]] }, // I bVII IV
  { name: 'Dorian',     short: 'Dorian', hue: 0.45, iv: [0, 2, 3, 5, 7, 9, 10], progs: [[0, 3, 0, 3], [0, 6, 3, 0], [0, 2, 3, 0]] }, // i IV: the major 6
  { name: 'Minor',      short: 'Minor',  hue: 0.54, iv: [0, 2, 3, 5, 7, 8, 10], progs: [[0, 5, 2, 6], [0, 3, 5, 4], [5, 6, 2, 0]] }, // Am F C G
  { name: 'Phrygian',   short: 'Phryg',  hue: 0.80, iv: [0, 1, 3, 5, 7, 8, 10], progs: [[0, 1, 0, 6], [0, 1, 6, 1], [0, 5, 1, 0]] }, // i bII: the b2
];
export const DEFAULT_MODE = 4;
const TONIC = 9; // A
const pcOf = (mode, deg) => (TONIC + mode.iv[((deg % 7) + 7) % 7]) % 12;
const inRange = (pc, lo) => lo + ((((pc - lo) % 12) + 12) % 12); // lowest note of pitch class pc at/above lo
// r = bass root, c = pad voicing (close triad around middle C + the root an octave up)
function buildChord(mode, deg) {
  const pcs = [pcOf(mode, deg), pcOf(mode, deg + 2), pcOf(mode, deg + 4)];
  const c = pcs.map((pc) => inRange(pc, 55)).sort((a, b) => a - b);
  const root = inRange(pcs[0], 55);
  c.push(root + 12 <= 72 ? root + 12 : root - 12);
  c.sort((a, b) => a - b);
  return { r: inRange(pcs[0], 28), c, pcs, sev: pcOf(mode, deg + 6) };
}
// the lead's scale: every note of the mode from E4 up
function buildScale(mode) {
  const set = new Set(mode.iv.map((i) => (TONIC + i) % 12));
  const out = [];
  for (let m = 64; m < 93; m++) if (set.has(m % 12)) out.push(m);
  return out;
}
const MELODY_TOP = 86; // the walk stays at or below this (room above for harmony)
const ARP_PATTERNS = [
  [0, 1, 2, 3, 4, 3, 2, 1],
  [0, 2, 1, 3, 2, 4, 3, 5],
  [0, 1, 2, 4, 3, 2, 4, 5],
];

// ---------- blob position → effects ----------
// Vertical (y01: 0 bottom … 1 top): DJ filter. Middle band is open; sinking closes a lowpass
// (muffled, underwater), rising opens a highpass (thin, airy).
export function djFilter(y01) {
  const dead = 0.08; // open band around the middle
  if (y01 < 0.5 - dead) {
    const t = Math.min(1, (0.5 - dead - y01) / (0.5 - dead));
    return { hp: 20, lp: 20000 * Math.pow(220 / 20000, t), q: 0.8 + 1.4 * t, amount: -t };
  }
  if (y01 > 0.5 + dead) {
    const t = Math.min(1, (y01 - 0.5 - dead) / (0.5 - dead));
    return { hp: 20 * Math.pow(2600 / 20, t), lp: 20000, q: 0.8 + 1.4 * t, amount: t };
  }
  return { hp: 20, lp: 20000, q: 0.8, amount: 0 };
}

// Horizontal (x01: 0 left … 1 right): tempo-synced trance gate.
// Each 16th step is first masked on/off by a pattern, then chopped into `sub` slices
// (open, closed, open, …): sub 1 → 16th slices, 2 → 32nds (75 ms), 4 → 64ths (37.5 ms @ 100 BPM).
//   left: off · towards middle: 16ths getting deeper · centre-right: 32nds · far right: 64ths
// Which 16ths are open is the blob's gate pattern (the Gate tool cycles it). "Classic" keeps
// the original per-zone masks: alternating 16ths, all 32nds, the syncopated trance mask for 64ths+.
const MASK_ALT = [1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0];
const MASK_ALL = new Array(16).fill(1);
const MASK_TRANCE = [1, 0, 1, 1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 1, 0];
// Values per 16th: 0 closed · 0..1 open at that level · 2 open and ratcheted (twice as fast).
// shape: chop (open then dip) · gated (hard square) · decay (plucked) · swell (reverse) · smooth (glide)
const rampUp = (n, lo) => Array.from({ length: n }, (_, k) => +(1 - (1 - lo) * (k / (n - 1))).toFixed(2));
export const GATE_PATTERNS = [
  { name: 'Classic', mask: null },
  { name: 'Trance', mask: MASK_TRANCE },
  { name: 'Offbeat', mask: [0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0], shape: 'gated' },
  { name: 'Pump', mask: [0.05, 0.45, 0.8, 1, 0.05, 0.45, 0.8, 1, 0.05, 0.45, 0.8, 1, 0.05, 0.45, 0.8, 1], shape: 'smooth' },
  { name: 'Dotted', mask: [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 1, 0] },
  { name: 'Gallop', mask: [1, 0, 1, 1, 1, 0, 1, 1, 1, 0, 1, 1, 1, 0, 1, 1], shape: 'gated' },
  { name: 'Clave', mask: [1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 0], shape: 'decay' },
  { name: 'Stutter', mask: [1, 1, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0, 1, 0] },
  { name: 'Ratchet', mask: [1, 0, 2, 0, 1, 0, 2, 2, 1, 0, 2, 0, 1, 2, 2, 2] },
  { name: 'Swell', mask: [1, 1, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1, 0, 1, 1], shape: 'swell' },
  { name: 'Pluck', mask: [1, 1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1], shape: 'decay' },
  { name: 'Accent', mask: [1, 0.35, 0.6, 0.35, 1, 0.35, 0.6, 0.35, 1, 0.35, 0.6, 0.35, 1, 0.6, 1, 0.6], shape: 'gated' },
  { name: 'Morse', mask: [1, 1, 1, 0, 1, 0, 1, 1, 1, 0, 0, 1, 0, 1, 0, 0], shape: 'gated' },
  { name: 'Glitch', mask: [2, 0, 1, 2, 0, 0, 1, 0, 2, 1, 0, 2, 0, 1, 2, 0] },
  { name: 'Halftime', mask: [1, 1, 1, 1, 1, 1, 0, 0, 1, 1, 1, 1, 0, 0, 0, 0], shape: 'gated' },
  { name: 'Fade', mask: rampUp(16, 0.05), shape: 'smooth' },
  { name: 'Build', mask: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 1, 1, 1, 1] },
];
const smooth01 = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export function tranceGate(x01, pat = 0) {
  const prog = GATE_PATTERNS[pat] || GATE_PATTERNS[0];
  const own = prog.mask, shape = prog.shape || 'chop';
  const g = tranceGateZone(x01, own);
  g.shape = shape;
  return g;
}
function tranceGateZone(x01, own) {
  if (x01 < 0.15) return { depth: 0, sub: 1, mask: own || MASK_ALT, name: 'off' };
  if (x01 < 0.45) return { depth: 0.9 * smooth01(0.15, 0.4, x01), sub: 1, mask: own || MASK_ALT, name: '16ths' };
  if (x01 < 0.75) return { depth: 0.9 + 0.1 * smooth01(0.45, 0.7, x01), sub: 2, mask: own || MASK_ALL, name: '32nds' };
  return { depth: 1, sub: 4, mask: own || MASK_TRANCE, name: '64ths' };
}

// Bass grooves: one 16-step bar per string. The groove gets busier left → right, with the gate.
//   R root (accent, "the one")  r root  x ghost (dead, muted thump)  O octave pop
//   5 fifth  3 third  7 seventh (below the root)  / slide up into the octave
//   a approach: the scale note leading into next bar's root   . rest
// Each groove level has a few bars; a voice alternates a main bar with an answering one.
const GROOVES = [
  { name: 'lazy', legato: 0.92, bars: ['R.......5.....a.', 'R.....7.R.......', 'R.........../..a'] },
  { name: 'pocket', legato: 0.7, bars: ['R.....r...5...a.', 'R..x..R...O...x.', 'R.....7.R..x5...'] },
  { name: 'syncopated', legato: 0.55, bars: ['R..r..O.x.r..5a.', 'R.xR..7.R..O.x5.', 'R..O..r.xR..5.a.'] },
  { name: 'slap', legato: 0.45, bars: ['R.xO.xr.R.xO7.5a', 'RxO.xrO.x5.OxR7.', 'R.x.O.xRx.O.5x/a'] },
  { name: 'busy', legato: 0.5, bars: ['RxOxr5xOR7xO5xaO', 'RxrOxRx5OxR7xOxa', 'R.xOxRxO.xR5O7xa'] },
];
const VEL = { R: 1, r: 0.72, x: 0.4, O: 1.12, 5: 0.8, 3: 0.75, 7: 0.78, '/': 0.9, a: 0.7 };
export function bassRhythm(x01) {
  if (x01 < 0.15) return GROOVES[0];
  if (x01 < 0.3) return GROOVES[1];
  if (x01 < 0.45) return GROOVES[2];
  if (x01 < 0.75) return GROOVES[3];
  return GROOVES[4];
}

export class Synthwave {
  constructor() {
    this.ready = false;
    this.muted = false;
    this.progIdx = 0;
    this.pendingProg = null;
    this.modeIdx = DEFAULT_MODE;
    this.pendingMode = null;
    this.scale = buildScale(MODES[DEFAULT_MODE]);
    this.chordCache = new Map();
    this.voices = new Map(); // voice id → voice
    this.beatQ = [];
    this.lastBeat = -10;
    this.drag = 0;
    this.lastUpdate = -1;
    this.melIdx = 4;
    this.leadPrev = new Map();
    this.arpPat = 0;
  }

  init() {
    if (this.ready) { this.unlock(); return; }
    // iOS: treat this as media playback so the ring/silent switch doesn't mute it
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (_) { /* ignore */ }
    const AC = window.AudioContext || window.webkitAudioContext;
    const ctx = (this.ctx = new AC({ latencyHint: 'interactive' }));
    this.unlock();

    // master chain
    this.masterIn = ctx.createGain();
    this.masterIn.gain.value = 0.85;
    this.masterFilter = ctx.createBiquadFilter();
    this.masterFilter.type = 'lowpass';
    this.masterFilter.frequency.value = 20000;
    this.masterFilter.Q.value = 0.9;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 10;
    comp.ratio.value = 4;
    comp.attack.value = 0.004;
    comp.release.value = 0.2;
    this.out = ctx.createGain();
    this.out.gain.value = this.muted ? 0 : 1;
    this.masterIn.connect(this.masterFilter).connect(comp).connect(this.out).connect(ctx.destination);

    // reverb: a dark hall. Lows are kept out of it (no mud), a short pre-delay keeps the dry hit
    // clear in front, and the tail is stereo, with early reflections and highs dying first.
    this.reverb = ctx.createGain();
    const revHP = ctx.createBiquadFilter();
    revHP.type = 'highpass'; revHP.frequency.value = 220;
    const preDelay = ctx.createDelay(0.1);
    preDelay.delayTime.value = 0.022;
    const conv = ctx.createConvolver();
    conv.buffer = this.ir('hall');
    const revLP = ctx.createBiquadFilter();
    revLP.type = 'lowpass'; revLP.frequency.value = 7500;
    const revOut = ctx.createGain();
    revOut.gain.value = 0.75;
    this.reverb.connect(revHP).connect(preDelay).connect(conv).connect(revLP).connect(revOut).connect(this.masterIn);

    // stereo ping-pong delay, dotted 8ths: repeats bounce left ↔ right, each one a little darker,
    // thinner and softly saturated, with a slow tape wobble so the tail shimmers instead of ringing
    const beat = 60 / BPM;
    this.delayL = ctx.createDelay(2);
    this.delayR = ctx.createDelay(2);
    this.delayL.delayTime.value = beat * 0.75;
    this.delayR.delayTime.value = beat * 0.75;
    const wow = ctx.createOscillator();
    wow.frequency.value = 0.37;
    const wowG = ctx.createGain();
    wowG.gain.value = 0.0016;
    wow.connect(wowG);
    wowG.connect(this.delayL.delayTime);
    wowG.connect(this.delayR.delayTime);
    wow.start();
    this.fb = ctx.createGain();
    this.fb.gain.value = 0.35;
    const dlp = ctx.createBiquadFilter();
    dlp.type = 'lowpass'; dlp.frequency.value = 3400;
    const dhp = ctx.createBiquadFilter();
    dhp.type = 'highpass'; dhp.frequency.value = 320;
    const sat = ctx.createWaveShaper();
    sat.curve = curveOf((x) => Math.tanh(x * 1.4) / 1.4); // unity gain for quiet echoes, soft-limits loud ones
    const merger = ctx.createChannelMerger(2);
    this.delayIn = ctx.createGain();
    this.delayIn.connect(this.delayL);
    this.delayL.connect(this.delayR);                              // L → R
    this.delayR.connect(dlp).connect(dhp).connect(sat).connect(this.fb).connect(this.delayL); // R → (darker) → L
    this.delayL.connect(merger, 0, 0);
    this.delayR.connect(merger, 0, 1);
    const delOut = ctx.createGain();
    delOut.gain.value = 0.55;
    merger.connect(delOut).connect(this.masterIn);
    const delRev = ctx.createGain();
    delRev.gain.value = 0.5;
    delOut.connect(delRev).connect(this.reverb);                    // echoes melt into the hall

    // sidechain duck bus
    this.duck = ctx.createGain();
    this.duck.connect(this.masterIn);

    // noise
    const nb = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = nb.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.noise = nb;

    this.stepDur = 60 / BPM / 4;
    this.gStep = 0;
    this.nextTime = ctx.currentTime + 0.12;
    this.sched = []; // recently scheduled steps {g, t}: the gate is re-laid on these when it changes
    this.timer = setInterval(() => this.schedule(), 15);
    this.ready = true;
  }

  // Impulse responses, made once and shared (by the hall and every voice's reverb effect).
  //   hall: 3.2 s · space: a 7 s dark wash · swell: rises then stops dead (reverse reverb)
  //   gated: a dense burst that cuts off at 0.35 s (the 80s drum sound)
  ir(kind) {
    if (!this.irs) this.irs = {};
    if (!this.irs[kind]) {
      const o = {
        hall: { sec: 3.2, curve: 3.0, bright: 0.55, dark: 0.08, er: true },
        space: { sec: 7, curve: 2.2, bright: 0.35, dark: 0.04, er: false, gain: 0.8 },
        swell: { sec: 1.8, curve: 0, bright: 0.3, dark: 0.3, swell: true, gain: 0.9 },
        gated: { sec: 0.36, curve: 0, bright: 0.6, dark: 0.35, gated: true, er: true, gain: 0.7 },
      }[kind];
      this.irs[kind] = this.makeIR(o);
    }
    return this.irs[kind];
  }

  makeIR({ sec, curve, bright, dark, er = false, swell = false, gated = false, gain = 1 }) {
    const ctx = this.ctx;
    const sr = ctx.sampleRate;
    const len = Math.max(2, Math.floor(sr * sec));
    const buf = ctx.createBuffer(2, len, sr);
    // loudness reference: the energy of the original 2.8 s reverb, so every IR sits at a similar level
    const ref = Math.sqrt(sr * 2.8 / (3 * 7.4)) * gain;
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      let y = 0, e = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        let env;
        if (swell) env = Math.pow(t, 2.2) * (t > 0.97 ? (1 - t) / 0.03 : 1);       // rises, then stops dead
        else if (gated) env = Math.min(1, i / (sr * 0.004)) * (t > 0.9 ? (1 - t) / 0.1 : 1); // flat burst
        else env = Math.min(1, i / (sr * 0.012)) * Math.pow(1 - t, curve);           // swell in, decay
        // one-pole lowpass whose cutoff falls through the tail: highs die before lows
        const a = bright + (dark - bright) * Math.min(1, t * 1.6);
        y += a * ((Math.random() * 2 - 1) - y);
        d[i] = y * env;
      }
      // early reflections: a few distinct taps in the first 80 ms, different per side
      if (er) {
        for (let k = 0; k < 7; k++) {
          const at = Math.floor(sr * (0.007 + 0.011 * k + Math.random() * 0.006 + c * 0.0023));
          if (at < len) d[at] += (Math.random() < 0.5 ? -1 : 1) * 0.5 * Math.pow(0.78, k);
        }
      }
      for (let i = 0; i < len; i++) e += d[i] * d[i];
      const k = ref / Math.sqrt(e || 1);
      for (let i = 0; i < len; i++) d[i] *= k;
    }
    return buf;
  }

  setMuted(m) {
    this.muted = m;
    if (this.ready) this.out.gain.setTargetAtTime(m ? 0 : 1, this.ctx.currentTime, 0.05);
  }
  // Mobile browsers only allow audio to start from certain gestures (finger lift / click, not
  // touch-down). Call this from every such gesture until the context reports 'running'.
  unlock() {
    const ctx = this.ctx;
    if (!ctx || ctx.state === 'running' || this.userSuspended) return;
    ctx.resume().catch(() => {});
    // a silent one-sample buffer started inside the gesture is what older iOS needs
    try {
      const b = ctx.createBuffer(1, 1, ctx.sampleRate);
      const s = ctx.createBufferSource();
      s.buffer = b;
      s.connect(ctx.destination);
      s.start(0);
    } catch (_) { /* ignore */ }
  }
  get running() { return !!this.ctx && this.ctx.state === 'running'; }
  suspend() { if (this.ready) { this.userSuspended = true; this.ctx.suspend(); } }
  resume() { if (this.ready) { this.userSuspended = false; this.unlock(); } }

  // ---------- voices ----------
  makeVoice(id, inst, mut) {
    const ctx = this.ctx;
    const def = INSTRUMENTS[inst];
    const vr = VARIANTS[inst][mut % VARIANT_COUNT];
    const input = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = def.cut[1];
    filter.Q.value = def.q;
    const level = ctx.createGain();
    level.gain.value = 0;
    const djHP = ctx.createBiquadFilter();
    djHP.type = 'highpass';
    djHP.frequency.value = 20;
    const djLP = ctx.createBiquadFilter();
    djLP.type = 'lowpass';
    djLP.frequency.value = 20000;
    const gate = ctx.createGain();
    const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : ctx.createGain();
    const dry = ctx.createGain(); // some effects (crush, drive, ring, wobble) replace the clean sound
    input.connect(filter).connect(dry).connect(level);
    level.connect(djHP).connect(djLP).connect(gate).connect(pan);
    pan.connect(def.duck ? this.duck : this.masterIn);
    const sends = [];
    const rev = Math.min(1, def.rev * (vr.rev ?? 1)), del = Math.min(0.8, def.del * (vr.del ?? 1) + (vr.del ? 0.15 : 0));
    if (rev > 0) { const s = ctx.createGain(); s.gain.value = rev; pan.connect(s).connect(this.reverb); sends.push(s); }
    if (del > 0) { const s = ctx.createGain(); s.gain.value = del; pan.connect(s).connect(this.delayIn); sends.push(s); }
    return {
      id, inst, mut, def, vr, input, filter, dry, level, djHP, djLP, gate, pan, sends,
      gateDepth: 0, gateMask: MASK_ALT, gateSub: 1, gateShape: 'chop', gateOn: false, bassRhythm: bassRhythm(0.5),
      active: true, liveUntil: 0, hit: -10, hitPrev: -10, fx: null, walk: 0,
      waveOv: null, ex: null, exs: new Map(), fxOn: -1,
    };
  }

  // Excite effects, each built the first time the blob uses it, inserted after the voice filter:
  // filter -> dry -> level, filter -> effect -> wet -> level. Switching only fades the gains.
  buildFx(v, kind) {
    const ctx = this.ctx;
    const mut = v.mut % VARIANT_COUNT;
    let dryAmt = 1;
    const shaper = (fn) => {
      const ws = ctx.createWaveShaper();
      const n = 2048, curve = new Float32Array(n);
      for (let i = 0; i < n; i++) curve[i] = fn((i / (n - 1)) * 2 - 1);
      ws.curve = curve;
      nodes.push(ws);
      return ws;
    };
    const gain = (x) => { const g = ctx.createGain(); g.gain.value = x; nodes.push(g); return g; };
    const inp = ctx.createGain(), wet = ctx.createGain();
    wet.gain.value = 0;
    const nodes = [inp, wet], oscs = [];
    const lfo = (rate, depth) => {
      const o = ctx.createOscillator();
      o.frequency.value = rate;
      const g = ctx.createGain();
      g.gain.value = depth;
      o.connect(g);
      o.start();
      oscs.push(o); nodes.push(o, g);
      return g;
    };
    let rate, mix;
    if (kind === FX.CHORUS) {
      // two short delays wobbling against each other
      rate = 0.5 * FX_RATE_MUT[mut]; mix = 0.9;
      for (const [base, rk, depth] of [[0.017, 1, 0.0035], [0.024, 1.37, 0.0045]]) {
        const dl = ctx.createDelay(0.1);
        dl.delayTime.value = base;
        lfo(rate * rk, depth).connect(dl.delayTime);
        inp.connect(dl).connect(wet);
        nodes.push(dl);
      }
    } else if (kind === FX.FLANGER) {
      // a very short delay sweeping 0.7-6 ms with heavy feedback: the jet whoosh
      rate = 0.22 * FX_RATE_MUT[mut]; mix = 0.85;
      const dl = ctx.createDelay(0.05);
      dl.delayTime.value = 0.0035;
      lfo(rate, 0.0028).connect(dl.delayTime);
      const fb = ctx.createGain();
      fb.gain.value = 0.72;
      inp.connect(dl);
      dl.connect(fb).connect(dl);
      dl.connect(wet);
      nodes.push(dl, fb);
    } else if (kind === FX.PHASER) {
      // four allpass stages swept together; summed with the dry signal they carve moving notches
      rate = 0.35 * FX_RATE_MUT[mut]; mix = 1;
      const sweep = lfo(rate, 650);
      let prev = inp;
      for (let k = 0; k < 4; k++) {
        const ap = ctx.createBiquadFilter();
        ap.type = 'allpass';
        ap.frequency.value = 800;
        ap.Q.value = 0.6;
        sweep.connect(ap.frequency);
        prev.connect(ap);
        prev = ap;
        nodes.push(ap);
      }
      prev.connect(wet);
    } else if (kind === FX.CRUSH) {
      // bitcrusher: the waveform squashed onto a few levels: gritty, 8-bit
      const levels = [5, 3, 8, 2, 4, 6, 3, 10][mut];
      rate = 2; mix = 0.9; dryAmt = 0.15;
      const pre = gain(3), post = gain(0.33);
      const ws = shaper((x) => Math.round(x * levels) / levels);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 6500; nodes.push(lp);
      inp.connect(pre).connect(ws).connect(post).connect(lp).connect(wet);
    } else if (kind === FX.DRIVE) {
      // overdrive: soft-clipped, with a tone filter that wah-sweeps slowly
      rate = 0.3 * FX_RATE_MUT[mut]; mix = 0.85; dryAmt = 0.25;
      const pre = gain(3 + 2 * FX_RATE_MUT[mut]), post = gain(0.3);
      const ws = shaper((x) => Math.tanh(x * 2.5));
      const tone = ctx.createBiquadFilter();
      tone.type = 'lowpass'; tone.frequency.value = 2600; tone.Q.value = 2; nodes.push(tone);
      lfo(rate, 1200).connect(tone.frequency);
      inp.connect(pre).connect(ws).connect(tone).connect(post).connect(wet);
    } else if (kind === FX.RING) {
      // ring modulator: the signal multiplied by a sine: metallic, clangy
      const freq = [220, 330, 110, 587, 165, 440, 277, 880][mut];
      rate = 0.7; mix = 0.9; dryAmt = 0.35;
      const rm = gain(0);
      const o = ctx.createOscillator();
      o.frequency.value = freq;
      o.connect(rm.gain);
      o.start();
      oscs.push(o); nodes.push(o);
      inp.connect(rm).connect(wet);
    } else if (kind === FX.SPACE || kind === FX.SWELL || kind === FX.GATED) {
      // reverb inserts: a huge dark wash · a reverse swell that sucks into each note's tail ·
      // a gated burst that cuts dead (the 80s snare)
      const cv = ctx.createConvolver();
      cv.buffer = this.ir(kind === FX.SPACE ? 'space' : kind === FX.SWELL ? 'swell' : 'gated');
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass'; hp.frequency.value = kind === FX.GATED ? 160 : 260;
      nodes.push(cv, hp);
      if (kind === FX.SPACE) { rate = 0.12; mix = 1.1; dryAmt = 0.75; }
      else if (kind === FX.SWELL) { rate = 1 / ((60 / BPM) * 1.2); mix = 1.2; dryAmt = 0.8; }
      else { rate = BPM / 60; mix = 1.3; dryAmt = 0.85; }
      inp.connect(hp).connect(cv).connect(wet);
    } else if (kind === FX.PINGPONG) {
      // its own stereo ping-pong, timed per variant
      const dt = (60 / BPM) * [0.75, 0.5, 0.375, 1, 0.25, 1.5, 2 / 3, 0.75][mut];
      rate = 1 / dt; mix = 0.8; dryAmt = 1;
      const dl = ctx.createDelay(2), dr = ctx.createDelay(2);
      dl.delayTime.value = dt; dr.delayTime.value = dt;
      const fb = gain(0.62);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 4200; nodes.push(lp);
      const mg = ctx.createChannelMerger(2);
      nodes.push(dl, dr, mg);
      inp.connect(dl);
      dl.connect(dr);
      dr.connect(lp).connect(fb).connect(dl);
      dl.connect(mg, 0, 0);
      dr.connect(mg, 0, 1);
      mg.connect(wet);
    } else if (kind === FX.TAPE) {
      // tape echo: wobbly (wow and flutter on the delay time), warm and saturated, darkening fast
      const dt = (60 / BPM) * [0.5, 0.75, 0.375, 1, 0.5, 0.25, 0.75, 1.5][mut];
      rate = 0.55 * FX_RATE_MUT[mut]; mix = 0.85; dryAmt = 1;
      const dl = ctx.createDelay(2);
      dl.delayTime.value = dt;
      lfo(rate, 0.0045).connect(dl.delayTime);      // wow
      lfo(6.3, 0.0006).connect(dl.delayTime);       // flutter
      const ws = shaper((x) => Math.tanh(x * 2) / 2); // unity gain when quiet: the loop stays below 1
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 2300; nodes.push(lp);
      const fb = gain(0.58);
      nodes.push(dl);
      inp.connect(dl);
      dl.connect(lp).connect(ws).connect(fb).connect(dl);
      dl.connect(wet);
    } else if (kind === FX.DUB) {
      // dub delay: long feedback through a band-pass that sweeps, so the echoes morph as they repeat
      const dt = (60 / BPM) * [0.75, 0.5, 1, 0.375, 0.75, 1.5, 0.5, 0.25][mut];
      rate = 0.18 * FX_RATE_MUT[mut]; mix = 0.95; dryAmt = 1;
      const dl = ctx.createDelay(2);
      dl.delayTime.value = dt;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass'; bp.frequency.value = 1100; bp.Q.value = 1.6;
      lfo(rate, 750).connect(bp.frequency);
      const ws = shaper((x) => Math.tanh(x * 1.6) / 1.6); // unity gain when quiet, squashes peaks: long but tame
      const fb = gain(0.8);
      const send = gain(1.8);
      nodes.push(dl, bp);
      inp.connect(send).connect(dl);
      dl.connect(bp).connect(ws).connect(fb).connect(dl);
      ws.connect(wet);
    } else if (kind === FX.WOBBLE) {
      // tempo-synced resonant lowpass wobble
      rate = (BPM / 60) * [1, 2, 0.5, 1.5, 4 / 3, 0.75, 3, 1][mut];
      mix = 1.15; dryAmt = 0;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 950; lp.Q.value = 11; nodes.push(lp);
      lfo(rate, 820).connect(lp.frequency);
      inp.connect(lp).connect(wet);
    } else {
      // tempo echo with darkening repeats
      const dt = (60 / BPM) * ECHO_TIME_MUT[mut];
      rate = 1 / dt; mix = 0.7;
      const dl = ctx.createDelay(2);
      dl.delayTime.value = dt;
      const fb = ctx.createGain();
      fb.gain.value = 0.55;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 2800;
      inp.connect(dl);
      dl.connect(lp).connect(fb).connect(dl);
      dl.connect(wet);
      nodes.push(dl, fb, lp);
    }
    v.filter.connect(inp);
    wet.connect(v.level);
    v.exs.set(kind, { kind, rate, mix, dry: dryAmt, inp, wet, nodes, oscs, t0: ctx.currentTime });
  }

  // where a voice's excite effect is in its cycle (for the rim visual)
  fxState(id) {
    const v = this.voices.get(id);
    if (!v || !v.ex) return null;
    return { kind: v.ex.kind, phase: (this.ctx.currentTime - v.ex.t0) * v.ex.rate };
  }

  disposeVoice(v) {
    for (const ex of v.exs.values()) {
      for (const o of ex.oscs) { try { o.stop(); } catch (_) { /* ignore */ } }
      for (const n of ex.nodes) { try { n.disconnect(); } catch (_) { /* ignore */ } }
    }
    for (const n of [v.input, v.filter, v.dry, v.level, v.djHP, v.djLP, v.gate, v.pan, ...v.sends]) {
      try { n.disconnect(); } catch (_) { /* ignore */ }
    }
    this.voices.delete(v.id);
    this.leadPrev.delete(v.id);
  }

  // ---------- game → music ----------
  // infos: one per blob: {id, inst, mut, s: size factor (~1 = medium), x01, y01: 0..1, energy: 0..1}
  update(infos, drag, hold) {
    if (!this.ready) return;
    const now = this.ctx.currentTime;
    this.drag += (drag - this.drag) * 0.2;
    if (now - this.lastUpdate < 0.012) return;
    this.lastUpdate = now;
    const seen = new Set();
    let kickDuck = false;
    // a crowd of voices shares the mix: past 8 blobs everyone plays a bit softer (32 → half)
    const crowd = Math.sqrt(8 / Math.max(8, infos.length));
    for (const inf of infos) {
      let v = this.voices.get(inf.id);
      if (v && (v.inst !== inf.inst || v.mut !== inf.mut)) { v.active = false; v.liveUntil = now; this.disposeVoice(v); v = null; }
      if (!v) { v = this.makeVoice(inf.id, inf.inst, inf.mut); this.voices.set(inf.id, v); }
      seen.add(inf.id);
      v.active = true;
      v.liveUntil = now + 2.5;
      if (v.inst === INST.KICK && v.vr.duck) kickDuck = true;
      const s = inf.s;
      v.waveOv = inf.wave || null;
      const wEff = waveOf(v.inst, v.mut, v.waveOv), wBase = waveOf(v.inst, v.mut, null);
      const wg = wEff ? WAVE_GAIN[wEff] / WAVE_GAIN[wBase] : 1;
      const att = inf.att ?? 1;
      v.wantMode = inf.mode ?? null;
      const lvl = Math.min(1.25, 0.3 + 0.75 * s) * v.def.gain * wg * crowd * att;
      // excite: inf.excite is the effect kind to run, or null for off
      const fxk = typeof inf.excite === 'number' ? inf.excite : -1;
      if (fxk >= 0 && !v.exs.has(fxk)) this.buildFx(v, fxk);
      if (fxk !== v.fxOn) {
        for (const [k, e] of v.exs) e.wet.gain.setTargetAtTime(k === fxk ? e.mix : 0, now, 0.12);
        v.dry.gain.setTargetAtTime(fxk >= 0 ? v.exs.get(fxk).dry : 1, now, 0.12);
        v.fxOn = fxk;
        if (fxk >= 0) v.ex = v.exs.get(fxk);
      }
      v.level.gain.setTargetAtTime(lvl, now, 0.2);
      const [lo, hi] = v.def.cut;
      let k = 0.2 + 0.55 * Math.min(s, 1.4) + 0.45 * inf.energy;
      if (v.inst === INST.ARP || v.inst === INST.LEAD) k += this.drag * 0.5;
      k = Math.max(0, Math.min(1, k) - 0.45 * (1 - att)); // far away: duller as well as quieter
      v.filter.frequency.setTargetAtTime(lo * Math.pow(hi / lo, k), now, 0.08);
      if (v.pan.pan) v.pan.pan.setTargetAtTime(inf.pan ?? (inf.x01 * 2 - 1) * 0.45, now, 0.05);
      const f = djFilter(inf.y01);
      v.djHP.frequency.setTargetAtTime(f.hp, now, 0.018);
      v.djLP.frequency.setTargetAtTime(f.lp, now, 0.018);
      v.djHP.Q.setTargetAtTime(f.hp > 25 ? f.q : 0.7, now, 0.1);
      v.djLP.Q.setTargetAtTime(f.lp < 19000 ? f.q : 0.7, now, 0.1);
      const g = tranceGate(inf.x01, inf.gatePat || 0);
      const gateChanged = g.sub !== v.gateSub || g.mask !== v.gateMask || g.shape !== v.gateShape || Math.abs(g.depth - v.gateDepth) > 0.1;
      v.gateShape = g.shape;
      v.gateDepth = g.depth;
      v.gateMask = g.mask;
      v.gateSub = g.sub;
      if (gateChanged) this.regate(v, now);
      v.bassRhythm = bassRhythm(inf.x01);
      v.energy = inf.energy || 0;
      v.fx = { filter: f.amount, gate: g.name, depth: g.depth, rhythm: v.bassRhythm.name };
    }
    this.kickDuck = kickDuck;
    // voices whose blob is gone fade out, then get cleaned up
    for (const v of [...this.voices.values()]) {
      if (seen.has(v.id)) continue;
      if (v.active) { v.active = false; v.level.gain.setTargetAtTime(0, now, 0.4); }
      if (now > v.liveUntil + 1) this.disposeVoice(v);
    }
    this.fb.gain.setTargetAtTime(0.32 + this.drag * 0.3, now, 0.1);
    // holding shrink closes the master filter, grow opens it with a touch of resonance
    const mf = hold < 0 ? 900 : 20000;
    this.masterFilter.frequency.setTargetAtTime(mf, now, hold < 0 ? 0.25 : 0.4);
    this.masterFilter.Q.setTargetAtTime(hold !== 0 ? 4 : 0.9, now, 0.2);
  }

  getPulse() {
    if (!this.ready) return 0;
    const now = this.ctx.currentTime;
    while (this.beatQ.length && this.beatQ[0] <= now) this.lastBeat = this.beatQ.shift();
    return Math.exp(-(now - this.lastBeat) * 6);
  }

  // how open a voice's gate is right now (glow follows the 16th mask; 64th flicker would strobe)
  gateOpen(id) {
    if (!this.ready) return 0;
    const v = this.voices.get(id);
    if (!v || v.gateDepth < 0.01) return 0;
    const now = this.ctx.currentTime;
    const pos = this.gStep - (this.nextTime - now) / this.stepDur;
    if (pos < 0) return 0;
    const step = Math.floor(pos) % 16, frac = pos - Math.floor(pos);
    const mv = v.gateMask[step];
    return mv ? v.gateDepth * Math.min(1, mv) * (1 - 0.45 * frac) : 0;
  }

  // last note time that has already sounded (for glow / wobble)
  lastHit(id) {
    if (!this.ready) return -10;
    const v = this.voices.get(id);
    if (!v) return -10;
    return this.ctx.currentTime >= v.hit ? v.hit : v.hitPrev;
  }

  hitFlash(id) {
    if (!this.ready) return 0;
    return Math.exp(-(this.ctx.currentTime - this.lastHit(id)) * 9);
  }

  // ---------- scheduler ----------
  schedule() {
    const ctx = this.ctx;
    if (ctx.state !== 'running') return;
    if (this.nextTime < ctx.currentTime - 0.2) this.nextTime = ctx.currentTime + 0.05; // recovered from a stall
    while (this.nextTime < ctx.currentTime + 0.07) {
      this.sched.push({ g: this.gStep, t: this.nextTime });
      if (this.sched.length > 8) this.sched.shift();
      this.playStep(this.gStep, this.nextTime);
      this.nextTime += this.stepDur;
      this.gStep++;
    }
  }

  mark(v, t) {
    if (t > v.hit) { v.hitPrev = v.hit; v.hit = t; }
  }

  playStep(g, t) {
    const step = g % 16;
    const bar = Math.floor(g / 16);
    if (step === 0) {
      if (this.pendingProg !== null && bar % 2 === 0) { this.progIdx = this.pendingProg; this.pendingProg = null; }
      if (bar % 4 === 0) this.arpPat = Math.floor(Math.random() * ARP_PATTERNS.length);
    }
    // a new mode lands on the next beat; held pad chords are released so old and new don't clash
    if (this.pendingMode !== null && step % 4 === 0) {
      this.modeIdx = this.pendingMode;
      this.pendingMode = null;
      this.scale = this.scaleOf(this.modeIdx);
    }
    const ch = this.chord(bar);
    this.curChord = ch;
    const sd = this.stepDur;
    if (step % 4 === 0) this.beatQ.push(t);

    // one shared melody line per step: every Lead variant derives from it
    const mel = this.melodyStep(step, ch);

    for (const v of this.voices.values()) {
      if (!(v.liveUntil > t)) continue;
      this.scheduleGate(v, step, t, sd);
      // the voice's own mode (its ink patch), switching on a beat; held pad chords are released
      const want = v.wantMode ?? this.modeIdx;
      let modeChange = false;
      if (v.modeIdx === undefined) v.modeIdx = want;
      else if (want !== v.modeIdx && step % 4 === 0) { v.modeIdx = want; modeChange = true; }
      const vch = v.modeIdx === this.modeIdx ? ch : this.chord(bar, v.modeIdx);
      v.scale = this.scaleOf(v.modeIdx);
      switch (v.inst) {
        case INST.PAD: this.playPad(v, step, t, sd, vch, modeChange); break;
        case INST.BASS: this.playBass(v, step, bar, t, sd, vch); break;
        case INST.KICK: this.playKick(v, step, t); break;
        case INST.SNARE: this.playSnare(v, step, bar, t, sd); break;
        case INST.HATS: this.playHats(v, step, t, sd); break;
        case INST.LEAD: this.playLead(v, step, t, sd, mel); break;
        case INST.ARP: this.playArp(v, step, g, t, sd, vch); break;
        case INST.BELLS: this.playBells(v, step, t, vch); break;
      }
    }
  }

  // trance gate: sample-accurate gain automation, sliced inside each 16th
  // redo a voice's gate from now on, over the steps the scheduler already laid down
  regate(v, now) {
    const gg = v.gate.gain;
    gg.cancelScheduledValues(now);
    gg.setValueAtTime(gg.value, now);
    if (v.gateDepth < 0.01) { gg.setTargetAtTime(1, now, 0.004); v.gateOn = false; return; }
    // including what's left of the step playing right now (its later 32nd/64th slices)
    for (const st of this.sched) if (st.t + this.stepDur > now) this.scheduleGate(v, st.g % 16, st.t, this.stepDur, now + 0.003);
  }

  scheduleGate(v, step, t, sd, from = 0) {
    const gg = v.gate.gain;
    const d = v.gateDepth;
    if (d < 0.01) {
      if (v.gateOn) { gg.cancelScheduledValues(t); gg.setValueAtTime(1, t); v.gateOn = false; }
      return;
    }
    v.gateOn = true;
    const lo = 1 - d;
    const mv = v.gateMask[step];
    if (!mv) { gg.linearRampToValueAtTime(lo, Math.max(t, from) + 0.002); return; } // whole step closed
    const top = 1 - d * (1 - Math.min(1, mv));                 // a quieter step opens less
    const sub = mv === 2 ? Math.min(4, v.gateSub * 2) : v.gateSub; // ratchet: twice as fast
    const slice = sd / sub;
    const shape = v.gateShape;
    for (let k = 0; k < sub; k++) {
      const s0 = t + k * slice;
      if (s0 < from) continue; // slice already under way
      const open = sub === 1 || k % 2 === 0;
      if (!open) { gg.linearRampToValueAtTime(lo, s0 + 0.002); continue; }
      const shut = sub > 1; // chopped slices close before the next one
      if (shape === 'smooth') {
        gg.linearRampToValueAtTime(top, s0 + slice * 0.95);                   // glide level to level
        if (shut) gg.linearRampToValueAtTime(lo, s0 + slice * 0.98);
      } else if (shape === 'gated') {
        gg.linearRampToValueAtTime(top, s0 + 0.002);                          // hard square
        gg.linearRampToValueAtTime(top, s0 + slice * 0.86);
        gg.linearRampToValueAtTime(lo, s0 + slice * 0.97);
      } else if (shape === 'decay') {
        gg.linearRampToValueAtTime(top, s0 + 0.002);                          // pluck: hit, then fall
        gg.linearRampToValueAtTime(lo + (top - lo) * 0.12, s0 + slice * 0.6);
        if (shut) gg.linearRampToValueAtTime(lo, s0 + slice * 0.95);
      } else if (shape === 'swell') {
        gg.linearRampToValueAtTime(lo, s0 + 0.003);                           // reverse: rise into the next
        gg.linearRampToValueAtTime(top, s0 + slice * 0.92);
        gg.linearRampToValueAtTime(lo, s0 + slice * 0.99);
      } else {
        gg.linearRampToValueAtTime(top, s0 + 0.002);                          // 2 ms attack: crisp, no click
        gg.linearRampToValueAtTime(Math.max(lo, top - d * (sub === 1 ? 0.45 : 0.15)), s0 + slice * 0.8);
        if (shut) gg.linearRampToValueAtTime(lo, s0 + slice * 0.95);       // shut before the next slice
      }
    }
  }

  // chord for a bar in the current mode and progression
  chord(bar, mi = this.modeIdx) {
    const progs = MODES[mi].progs;
    const prog = progs[this.progIdx % progs.length];
    const deg = prog[bar % prog.length];
    const key = mi + ':' + deg;
    let ch = this.chordCache.get(key);
    if (!ch) { ch = buildChord(MODES[mi], deg); this.chordCache.set(key, ch); }
    return ch;
  }
  scaleOf(mi) {
    if (!this.scaleCache) this.scaleCache = new Map();
    let sc = this.scaleCache.get(mi);
    if (!sc) { sc = buildScale(MODES[mi]); this.scaleCache.set(mi, sc); }
    return sc;
  }

  // ink: switch every melodic part to a mode, from the next beat
  setMode(i) {
    if (i === (this.pendingMode ?? this.modeIdx)) return false;
    this.pendingMode = i;
    return true;
  }
  get mode() { return this.pendingMode ?? this.modeIdx; }

  // a taste of a mode: a quick run up its scale, landing on its characteristic note, then the tonic
  sfxMode(i) {
    if (!this.ready) return;
    const mode = MODES[i];
    const t = this.ctx.currentTime + 0.02;
    const run = [0, 1, 2, 3, 4, 7];
    run.forEach((d, k) => {
      const m = 69 + (d === 7 ? 12 : mode.iv[d]);
      this.tone(this.masterIn, 'triangle', midiHz(m), t + k * 0.075, 0.12, { a: 0.004, peak: 0.07, sus: 0.04, rel: 0.25 });
      this.tone(this.reverb, 'sine', midiHz(m + 12), t + k * 0.075, 0.1, { a: 0.004, peak: 0.03, sus: 0.02, rel: 0.4 });
    });
  }

  // ---------- per-instrument patterns (variant-aware) ----------
  playPad(v, step, t, sd, ch, modeChange = false) {
    const vr = v.vr;
    const every = vr.retrig || 16;
    if (step % every !== 0 && !modeChange) return;
    // release whatever this pad is still holding
    if (v.padNotes) {
      for (const o of v.padNotes) {
        try { o._g.gain.cancelScheduledValues(t); o._g.gain.setTargetAtTime(0, t, 0.06); o.stop(t + 0.4); } catch (_) { /* ignore */ }
      }
    }
    v.padNotes = [];
    const len = every - (step % every);
    const plen = vr.stab ? Math.min(len, vr.stab) : len;    // stabs: short chords
    let notes = ch.c.slice();
    if (vr.inv) notes = [...notes.slice(1), notes[0] + 12];      // inversion: same chord, new voicing
    const oct = vr.oct || 0, det = vr.det || 9, wave = v.waveOv || vr.wave || 'sawtooth';
    const a = vr.attack ?? (every < 16 ? 0.15 : 0.5);
    const peak = wave === 'sine' ? 0.06 : 0.045;
    for (const m of notes) {
      for (const dt of [-det, det]) {
        v.padNotes.push(this.tone(v.input, wave, midiHz(m + oct), t, sd * plen, { a: Math.min(a, sd * plen * 0.5), peak, sus: peak * 0.78, rel: 0.9, detune: dt }));
      }
    }
    this.mark(v, t);
  }

  // funk bass: a groove bar (picked by position), call-and-response between bars, accents and
  // ghost notes, octave pops, slides, and an approach note leading into the next chord.
  // The blob's jiggle energy digs in: harder accents, more ghost notes.
  playBass(v, step, bar, t, sd, ch) {
    const vr = v.vr;
    const gr = v.bassRhythm;
    const n = gr.bars.length;
    // bar A on even bars, an answering bar B on odd ones (B changes every 2 bars)
    const pick = bar % 2 === 0 ? v.id % n : (v.id + 1 + (Math.floor(bar / 2) % (n - 1))) % n;
    const pat = gr.bars[pick];
    let tok = pat[step];
    if (vr.tokMap && vr.tokMap[tok]) tok = vr.tokMap[tok];
    const energy = v.energy || 0;
    // excited blobs throw in extra ghost notes on empty off-beats
    if (tok === '.' && step % 2 === 1 && Math.random() < energy * 0.45) tok = 'x';
    if (tok === '.') return;
    if (step === 0) v.walk = 0;

    const root = ch.r + 12 + (vr.oct || 0);
    const rpc = ((root % 12) + 12) % 12;
    const above = (pc) => root + ((pc - rpc + 12) % 12);
    let note = root, glide = null;
    switch (tok) {
      case 'O': note = root + 12; break;
      case '5': note = above(ch.pcs[2]); break;
      case '3': note = above(ch.pcs[1]); break;
      case '7': note = above(ch.sev) - 12; break;
      case '/': note = root + 12; glide = root; break;
      case 'a': {
        // scale note just below (or, half the time, above) next bar's root
        const next = this.chord(bar + 1, v.modeIdx).r + 12 + (vr.oct || 0);
        const inMode = (m) => MODES[v.modeIdx].iv.some((iv) => (TONIC + iv) % 12 === ((m % 12) + 12) % 12);
        const dir = Math.random() < 0.5 ? -1 : 1;
        note = next + dir;
        if (!inMode(note)) note += dir;
        if (note === root) note = next - dir * 2;
        if (!inMode(note)) note = next + 7 - 12;
        break;
      }
    }
    // walking variant: plain roots walk up the chord instead of repeating
    if (vr.walk && (tok === 'r' || tok === '5' || tok === '3')) {
      note = [root, above(ch.pcs[1]), above(ch.pcs[2]), root + 12][(v.walk++) % 4];
    }
    // note length: up to the next event in the bar, shortened by the groove's articulation
    let gap = 1;
    while (step + gap < 16 && pat[step + gap] === '.') gap++;
    const ghost = tok === 'x';
    const legato = vr.wah ? Math.max(gr.legato, 0.85) : vr.slap ? gr.legato * 0.75 : gr.legato;
    const len = ghost ? Math.min(0.05, sd * 0.5) : Math.max(sd * 0.4, sd * gap * legato);
    // the wah variant slides between nearby notes
    if ((vr.wah || vr.acid) && !ghost && glide === null && v.lastBass && Math.abs(v.lastBass - note) <= (vr.acid ? 12 : 7) && v.lastBass !== note) glide = v.lastBass;
    let vel = (VEL[tok] ?? 0.75) * (0.9 + Math.random() * 0.2);
    if (tok === 'R' || tok === 'O') vel += energy * 0.35;
    this.bass(v.input, note, t, len, v.waveOv || vr.wave, {
      vel, ghost, glide, pop: tok === 'O' || (vr.slap && tok === 'R'), slap: !!vr.slap, wah: !!vr.wah, acid: !!vr.acid,
    });
    if (!ghost) v.lastBass = note;
    this.mark(v, t);
  }

  playKick(v, step, t) {
    const vr = v.vr;
    if (!vr.steps.includes(step)) return;
    this.kick(v.input, t, vr.f0, vr.f1, vr.len);
    if (vr.duck && this.kickDuck) {
      this.duck.gain.setValueAtTime(0.35, t);
      this.duck.gain.linearRampToValueAtTime(1, t + 0.24);
    }
    this.mark(v, t);
  }

  playSnare(v, step, bar, t, sd) {
    const vr = v.vr;
    if (vr.roll) {
      // fill: 16th roll swelling into the bar line every other bar, backbeat otherwise
      if (bar % 2 === 1 && step >= 12) { this.snare(v.input, t, 0.3 + (step - 12) * 0.2); this.mark(v, t); }
      else if (step === 8) { this.snare(v.input, t, 0.9); this.mark(v, t); }
      return;
    }
    let vel = 0;
    if (vr.steps.includes(step)) vel = 1;
    else if (vr.extra && vr.extra.includes(step)) vel = 0.45;
    else if (vr.ghost && step === 15 && bar % 2 === 1) vel = 0.35;
    if (!vel) return;
    if (vr.clap) this.clap(v.input, t, vel);
    else if (vr.rim) this.rim(v.input, t, vel);
    else this.snare(v.input, t, vel);
    this.mark(v, t);
  }

  playHats(v, step, t, sd) {
    const vr = v.vr;
    if (vr.pat) {
      const c = vr.pat[step];
      if (c === '.') return;
      const acc = step % 4 === 2 ? 1.4 : step % 2 ? 0.7 : 1;
      if (c === 'o') this.hat(v.input, t, true);
      else if (c === 's') this.hat(v.input, t, false, { hp: 4800, len: 0.06, vel: 0.07 * acc });
      else if (c === 'r') { for (let k = 0; k < 3; k++) this.hat(v.input, t + (sd / 3) * k, false, { vel: 0.05 + 0.02 * k }); }
      else this.hat(v.input, t, false, { vel: 0.07 * acc });
      this.mark(v, t);
      return;
    }
    if (vr.shaker) {
      this.hat(v.input, t, false, { hp: 4800, len: 0.06, vel: step % 4 === 2 ? 0.14 : 0.06 });
    } else if (vr.openOnly) {
      if (step % 4 !== 2) return;
      this.hat(v.input, t, true, { hp: 6000, len: 0.4, vel: 0.12 });
    } else if (vr.ratchet) {
      // closed 8ths, with a 32nd-note ratchet burst rolling out of beats 2 and 4
      if (step % 2 !== 0) return;
      this.hat(v.input, t, false);
      if (step === 6 || step === 14) {
        for (let k = 1; k <= 3; k++) this.hat(v.input, t + (sd / 2) * k, false, { vel: 0.05 + 0.025 * k });
      }
    } else {
      if (step % 4 === 2) this.hat(v.input, t, true);
      else if (step % 2 === 1 || Math.random() < 0.5) this.hat(v.input, t, false);
    }
    this.mark(v, t);
  }

  // shared melody: random walk on the pentatonic, snapping to chord tones on downbeats
  melodyStep(step, ch) {
    if (step % 2 !== 0) return { play: false, rest: false };
    const strong = step % 8 === 0;
    if (Math.random() >= (strong ? 0.75 : 0.32)) return { play: false, rest: true };
    const sc = this.scale;
    let top = 0;
    while (top + 1 < sc.length && sc[top + 1] <= MELODY_TOP) top++;
    this.melIdx += [-2, -1, -1, 1, 1, 2][Math.floor(Math.random() * 6)];
    this.melIdx = Math.max(0, Math.min(top, this.melIdx));
    let idx = this.melIdx;
    if (strong) {
      // nearest pentatonic degree that is also a chord tone
      let best = idx, bd = 99;
      for (let k = 0; k <= top; k++) {
        if (!ch.pcs.includes(sc[k] % 12)) continue;
        const d = Math.abs(k - idx);
        if (d < bd) { bd = d; best = k; }
      }
      idx = best;
    }
    return { play: true, rest: false, idx, strong };
  }

  playLead(v, step, t, sd, mel) {
    const vr = v.vr;
    const sc = v.scale || this.scale;
    let idx, len;
    const top = sc.length - 1;
    if (v.gateDepth > 0.25) {
      // gated: a continuous held line, retriggered every 8th. It moves to each new melody note and
      // holds through the rests, so the gate (not random rests) makes the rhythm.
      if (step % 2) return;
      const shift = vr.answer ? -2 : (vr.harmony || 0); // answer variant: a third below the line
      if (mel.play || v.leadIdx == null) v.leadIdx = Math.max(0, Math.min(top, (mel.play ? mel.idx : this.melIdx) + shift));
      idx = v.leadIdx;
      len = sd * 2;
      const m = sc[idx] + (vr.oct || 0);
      this.lead(v, midiHz(m), t, len, v.waveOv || vr.wave, !!v.waveOv);
      this.mark(v, t);
      return;
    }
    v.leadIdx = null;
    if (vr.answer) {
      // call & response: fills the melody's rests
      if (!mel.rest || Math.random() < 0.4) return;
      idx = Math.max(0, Math.min(sc.length - 1, this.melIdx + (Math.random() < 0.5 ? -1 : 1)));
      len = sd * 2;
    } else {
      if (!mel.play) return;
      idx = Math.min(sc.length - 1, mel.idx + (vr.harmony || 0)); // harmony: in-scale above
      len = sd * (mel.strong ? 4 : 2);
    }
    const m = sc[idx] + (vr.oct || 0);
    this.lead(v, midiHz(m), t, (vr.oct ? len * 1.5 : len) * (vr.lenMul || 1), v.waveOv || vr.wave, !!v.waveOv);
    this.mark(v, t);
  }

  playArp(v, step, g, t, sd, ch) {
    const vr = v.vr;
    const every = vr.every || 1;
    if (every === 3 ? g % 3 !== 0 : step % every !== 0) return;
    const pat = ARP_PATTERNS[this.arpPat];
    let i = every === 3 ? Math.floor(g / 3) % pat.length : step % pat.length;
    if (vr.reverse) i = pat.length - 1 - i;
    const idx = pat[i] + (step >= 8 ? 1 : 0);
    const tones = ch.c;
    const m = tones[idx % tones.length] + 12 * Math.floor(idx / tones.length) + 12 + (vr.oct || 0);
    const wave = v.waveOv || vr.wave || 'square';
    this.tone(v.input, wave, midiHz(m), t, sd * (vr.long ? 1.6 : 0.7),
      { a: 0.003, peak: wave === 'sine' ? 0.1 : 0.06, sus: 0.03, rel: vr.long ? 0.12 : 0.06 });
    this.mark(v, t);
  }

  playBells(v, step, t, ch) {
    const vr = v.vr;
    if (vr.strum) {
      if (step !== 0) return;
      ch.c.forEach((c, k) => this.bell(v.input, midiHz(c + 24), t + k * 0.045, vr.ratio));
      this.mark(v, t);
      return;
    }
    if (!vr.steps.includes(step) || Math.random() >= vr.prob) return;
    const m = ch.c[Math.floor(Math.random() * ch.c.length)] + 24 + (vr.oct || 0);
    this.bell(v.input, midiHz(m), t, vr.ratio);
    this.mark(v, t);
  }

  // ---------- instruments ----------
  tone(dest, type, freq, t, dur, o = {}) {
    const ctx = this.ctx;
    const a = o.a ?? 0.005, peak = o.peak ?? 0.2, sus = o.sus ?? peak * 0.7, rel = o.rel ?? 0.1;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (o.detune) osc.detune.value = o.detune;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.setTargetAtTime(sus, t + a, Math.max(0.02, dur * 0.3));
    g.gain.setTargetAtTime(0, t + dur, rel / 3);
    osc.connect(g).connect(dest);
    osc.start(t);
    osc.stop(t + dur + rel * 2 + 0.05);
    osc._g = g;
    return osc;
  }

  // o.vel: how hard the note is played (opens the filter and sets loudness)
  // o.ghost: a muted dead note · o.pop: a bright snapped note · o.glide: slide in from that note
  // o.wah: the filter swells open through the note instead of snapping shut
  bass(dest, m, t, dur, wave = 'sawtooth', o = {}) {
    const ctx = this.ctx;
    const vel = o.vel ?? 0.85;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.connect(dest);
    if (o.ghost) {
      f.Q.value = 2;
      f.frequency.setValueAtTime(420, t);
    } else if (o.acid) {
      // acid: squelchy resonant snap, harder notes squelch more
      f.Q.value = 15;
      f.frequency.setValueAtTime(350 + 3200 * vel * vel, t);
      f.frequency.exponentialRampToValueAtTime(190, t + 0.1 + Math.min(dur, 0.4) * 0.4);
    } else if (o.wah) {
      f.Q.value = 11;
      f.frequency.setValueAtTime(230, t);
      f.frequency.exponentialRampToValueAtTime(700 + 1700 * vel, t + Math.max(0.05, dur * 0.45));
      f.frequency.exponentialRampToValueAtTime(260, t + dur + 0.08);
    } else {
      f.Q.value = o.pop ? 9 : 6;
      // the harder the note, the brighter its attack; long notes close more slowly
      const peakF = (o.pop ? 1800 : 600) + 2400 * vel;
      const sweep = Math.min(0.09 + dur * 0.35 + (o.pop ? 0 : 0.05), 1.1);
      f.frequency.setValueAtTime(peakF, t);
      f.frequency.exponentialRampToValueAtTime(o.pop ? 420 : 200, t + sweep);
    }
    const loud = o.ghost ? 0.45 : Math.min(1.3, 0.5 + 0.5 * vel); // a full accent (vel 1) = the old level
    const peak = (wave === 'square' ? 0.16 : 0.22) * loud;
    const osc = this.tone(f, wave, midiHz(m), t, dur, { a: 0.003, peak, sus: peak * (o.pop || o.slap ? 0.45 : 0.65), rel: o.ghost ? 0.03 : 0.05 });
    const sub = this.tone(dest, 'sine', midiHz(m - 12), t, dur, { a: 0.004, peak: 0.28 * (o.ghost ? 0.35 : Math.min(1.2, 0.55 + 0.45 * vel)), sus: 0.2, rel: 0.05 });
    if (o.glide != null) {
      const g = Math.min(0.09, dur * 0.5);
      for (const [x, mm] of [[osc, m], [sub, m - 12]]) {
        x.frequency.setValueAtTime(midiHz(mm - m + o.glide), t);
        x.frequency.exponentialRampToValueAtTime(midiHz(mm), t + g);
      }
    }
    // string noise: a thumb/finger click on accents and the dead thump of ghost notes
    if (o.ghost || o.pop || vel > 0.95) {
      const n = this.noiseSrc(t, 0.03);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = o.ghost ? 700 : 2600;
      bp.Q.value = 1.2;
      const g = ctx.createGain();
      g.gain.setValueAtTime(o.ghost ? 0.05 : 0.035 * vel, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + (o.ghost ? 0.03 : 0.02));
      n.connect(bp).connect(g).connect(dest);
    }
  }

  kick(dest, t, f0 = 165, f1 = 42, len = 0.42) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + 0.12);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(1.0, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.001, t + len);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + len + 0.03);
    // click
    const n = this.noiseSrc(t, 0.02);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 2500;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.25, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.02);
    n.connect(hp).connect(ng).connect(dest);
  }

  snare(dest, t, v) {
    const ctx = this.ctx;
    const n = this.noiseSrc(t, 0.3);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1900;
    bp.Q.value = 0.7;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.55 * v, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    n.connect(bp).connect(g).connect(dest);
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(210, t);
    o.frequency.exponentialRampToValueAtTime(150, t + 0.08);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.35 * v, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
    o.connect(og).connect(dest);
    o.start(t);
    o.stop(t + 0.12);
  }

  // clap: three fast noise bursts then a tail
  clap(dest, t, v) {
    const ctx = this.ctx;
    const n = this.noiseSrc(t, 0.35);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1200;
    bp.Q.value = 1.2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    for (let k = 0; k < 3; k++) {
      g.gain.setValueAtTime(0.5 * v, t + k * 0.011);
      g.gain.exponentialRampToValueAtTime(0.06 * v, t + k * 0.011 + 0.009);
    }
    g.gain.setValueAtTime(0.4 * v, t + 0.034);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    n.connect(bp).connect(g).connect(dest);
  }

  // rimshot: short bright tick
  rim(dest, t, v) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'square';
    o.frequency.setValueAtTime(1700, t);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2600;
    bp.Q.value = 3;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.3 * v, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
    o.connect(bp).connect(g).connect(dest);
    o.start(t);
    o.stop(t + 0.05);
  }

  hat(dest, t, open, o = {}) {
    const ctx = this.ctx;
    const len = o.len ?? (open ? 0.22 : 0.045);
    const n = this.noiseSrc(t, len + 0.02);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = o.hp ?? (open ? 7000 : 9000);
    const g = ctx.createGain();
    g.gain.setValueAtTime(o.vel ?? (open ? 0.13 : 0.07 + Math.random() * 0.04), t);
    g.gain.exponentialRampToValueAtTime(0.001, t + len);
    n.connect(hp).connect(g).connect(dest);
  }

  lead(v, freq, t, dur, wave, fat = false) {
    const ctx = this.ctx;
    const dest = v.input;
    const from = this.leadPrev.get(v.id) ?? freq;
    this.leadPrev.set(v.id, freq);
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 5.5;
    const lg = ctx.createGain();
    lg.gain.setValueAtTime(0, t);
    lg.gain.linearRampToValueAtTime(14, t + dur * 0.6);
    lfo.connect(lg);
    lfo.start(t);
    lfo.stop(t + dur + 0.4);
    // default: detuned saw + square; a chosen wave plays as two detuned copies of that wave
    const oscs = fat ? [[wave, -7], [wave, 7]] : wave ? [[wave, 0]] : [['sawtooth', -7], ['square', 7]];
    const single = oscs.length === 1;
    for (const [type, det] of oscs) {
      const o = this.tone(dest, type, from, t, dur, { a: 0.02, peak: single ? 0.08 : 0.055, sus: single ? 0.065 : 0.045, rel: 0.25, detune: det });
      o.frequency.setValueAtTime(from, t);
      o.frequency.exponentialRampToValueAtTime(freq, t + 0.06);
      lg.connect(o.detune);
    }
  }

  bell(dest, freq, t, ratio = 3.5) {
    const ctx = this.ctx;
    const car = ctx.createOscillator();
    car.frequency.value = freq;
    const mod = ctx.createOscillator();
    mod.frequency.value = freq * ratio;
    const mg = ctx.createGain();
    mg.gain.setValueAtTime(freq * 2.2, t);
    mg.gain.exponentialRampToValueAtTime(1, t + 1.0);
    mod.connect(mg).connect(car.frequency);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.09, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0005, t + 1.4);
    car.connect(g).connect(dest);
    car.start(t); mod.start(t);
    car.stop(t + 1.5); mod.stop(t + 1.5);
  }

  noiseSrc(t, dur) {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    s.start(t, Math.random() * 0.5);
    s.stop(t + dur);
    return s;
  }

  // ---------- previews / SFX ----------
  // one short taste of an instrument, played when its colour is picked
  preview(inst) {
    if (!this.ready) return;
    const t = this.ctx.currentTime + 0.02;
    const d = this.masterIn;
    const ch = this.curChord || this.chord(0);
    switch (inst) {
      case INST.PAD: for (const m of ch.c) this.tone(d, 'sawtooth', midiHz(m), t, 0.6, { a: 0.08, peak: 0.04, rel: 0.5 }); break;
      case INST.BASS: this.bass(d, ch.r + 12, t, 0.35); break;
      case INST.KICK: this.kick(d, t); break;
      case INST.SNARE: this.snare(d, t, 0.8); break;
      case INST.HATS: this.hat(d, t, true); this.hat(d, t + 0.15, false); break;
      case INST.LEAD: this.lead({ id: -1, input: d }, midiHz(76), t, 0.4); break;
      case INST.ARP: [0, 1, 2, 3].forEach((k) => this.tone(d, 'square', midiHz(ch.c[k] + 12), t + k * 0.09, 0.08, { a: 0.003, peak: 0.05, sus: 0.03, rel: 0.05 })); break;
      case INST.BELLS: this.bell(d, midiHz(ch.c[2] + 24), t); break;
    }
  }

  sfxCut(size) {
    if (!this.ready) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const n = this.noiseSrc(t, 0.4);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 4;
    bp.frequency.setValueAtTime(5500, t);
    bp.frequency.exponentialRampToValueAtTime(500, t + 0.3);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.5, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    n.connect(bp).connect(g);
    g.connect(this.masterIn);
    g.connect(this.reverb);
    // laser zap, lower for big blobs
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    const f0 = 1800 / Math.max(0.6, size);
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f0 * 0.12, t + 0.22);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.07, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
    o.connect(og).connect(this.delayIn);
    og.connect(this.masterIn);
    o.start(t);
    o.stop(t + 0.26);
  }

  sfxMerge() {
    if (!this.ready) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(110, t);
    o.frequency.exponentialRampToValueAtTime(36, t + 0.6);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.7, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.7);
    o.connect(g).connect(this.masterIn);
    o.start(t);
    o.stop(t + 0.75);
    const n = this.noiseSrc(t, 1.2);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 4500;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.16, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 1.1);
    n.connect(hp).connect(ng).connect(this.reverb);
    // merging shifts the harmony
    this.pendingProg = (this.progIdx + 1) % MODES[this.modeIdx].progs.length;
  }

  sfxPop() {
    if (!this.ready) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(500, t);
    o.frequency.exponentialRampToValueAtTime(1600, t + 0.08);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.25, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
    o.connect(g).connect(this.masterIn);
    g.connect(this.delayIn);
    o.start(t);
    o.stop(t + 0.16);
  }

  // freeze: a few glassy high partials ringing into the reverb, over a brief icy crackle
  sfxFreeze() {
    if (!this.ready) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const partials = [2093, 2637, 3136, 4186, 5274]; // C7 E7 G7 C8 E8: bright, consonant
    partials.forEach((f, k) => {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = f * (1 + (Math.random() - 0.5) * 0.004);
      const g = ctx.createGain();
      const t0 = t + k * 0.03;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.035, t0 + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.9 + k * 0.1);
      o.connect(g);
      g.connect(this.masterIn);
      g.connect(this.reverb);
      o.start(t0);
      o.stop(t0 + 1.1 + k * 0.1);
    });
    const n = this.noiseSrc(t, 0.25);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(3000, t);
    hp.frequency.exponentialRampToValueAtTime(9000, t + 0.2);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.06, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    n.connect(hp).connect(ng).connect(this.masterIn);
  }

  // thaw: a soft rising water bloop
  sfxThaw() {
    if (!this.ready) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(260, t);
    o.frequency.exponentialRampToValueAtTime(620, t + 0.22);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.16, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    o.connect(g).connect(this.masterIn);
    g.connect(this.delayIn);
    o.start(t);
    o.stop(t + 0.32);
  }

  // glue: a sticky two-note "blip-blop" rising a fifth
  sfxGlue() {
    if (!this.ready) return;
    const ctx = this.ctx, t = ctx.currentTime;
    [[440, 0], [660, 0.07]].forEach(([f, dt]) => {
      const o = ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.setValueAtTime(f * 0.8, t + dt);
      o.frequency.exponentialRampToValueAtTime(f, t + dt + 0.03);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t + dt);
      g.gain.exponentialRampToValueAtTime(0.14, t + dt + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dt + 0.16);
      o.connect(g).connect(this.masterIn);
      g.connect(this.delayIn);
      o.start(t + dt);
      o.stop(t + dt + 0.18);
    });
  }

  // unglue: a short tearing rip and a falling note
  sfxUnglue() {
    if (!this.ready) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const n = this.noiseSrc(t, 0.14);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 2;
    bp.frequency.setValueAtTime(1200, t);
    bp.frequency.exponentialRampToValueAtTime(4000, t + 0.12);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, t);
    for (let k = 0; k < 4; k++) { // crackly: a few fast bursts
      ng.gain.setValueAtTime(0.22, t + k * 0.03);
      ng.gain.exponentialRampToValueAtTime(0.02, t + k * 0.03 + 0.025);
    }
    n.connect(bp).connect(ng).connect(this.masterIn);
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(660, t);
    o.frequency.exponentialRampToValueAtTime(330, t + 0.15);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.1, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    o.connect(g).connect(this.masterIn);
    o.start(t);
    o.stop(t + 0.2);
  }

  // blade (or a locked tool) glancing off ice
  // Wave tool: a quick two-note blip in the new waveform
  sfxWave(wave) {
    if (!this.ready) return;
    const t = this.ctx.currentTime + 0.01;
    const pk = wave === 'square' ? 0.035 : wave === 'sawtooth' ? 0.045 : 0.07;
    this.tone(this.masterIn, wave, midiHz(69), t, 0.07, { a: 0.003, peak: pk, sus: pk * 0.8, rel: 0.05 });
    this.tone(this.masterIn, wave, midiHz(76), t + 0.08, 0.1, { a: 0.003, peak: pk, sus: pk * 0.8, rel: 0.08 });
  }

  // Excite on/off: a filtered noise swoosh, rising for on, falling for off
  // gate pattern picked: its 16 steps rattled off quickly, open steps ticking
  sfxGate(i) {
    if (!this.ready) return;
    const mask = GATE_PATTERNS[i].mask || MASK_TRANCE;
    const t = this.ctx.currentTime + 0.02;
    mask.forEach((on, k) => {
      if (!on) return;
      this.tone(this.masterIn, 'square', midiHz(k % 4 === 0 ? 93 : 88), t + k * 0.045, 0.025, { a: 0.002, peak: 0.035, sus: 0.02, rel: 0.02 });
    });
  }

  sfxExcite(on) {
    if (!this.ready) return;
    const ctx = this.ctx, t = ctx.currentTime + 0.01;
    const n = this.noiseSrc(t, 0.45);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 6;
    bp.frequency.setValueAtTime(on ? 400 : 4000, t);
    bp.frequency.exponentialRampToValueAtTime(on ? 4000 : 400, t + 0.38);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.18, t + 0.08);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
    n.connect(bp).connect(g).connect(this.masterIn);
    g.connect(this.delayIn);
  }

  sfxTink() {
    if (!this.ready) return;
    const ctx = this.ctx, t = ctx.currentTime;
    for (const [f, a] of [[3100, 0.07], [4650, 0.04]]) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = f;
      const g = ctx.createGain();
      g.gain.setValueAtTime(a, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
      o.connect(g).connect(this.masterIn);
      g.connect(this.reverb);
      o.start(t);
      o.stop(t + 0.2);
    }
  }

  // pluck a scale note — used while growing/shrinking so size changes are "played"
  pluck(step) {
    if (!this.ready) return;
    const scale = [0, 3, 5, 7, 10];
    const oct = Math.floor(step / 5);
    const m = 57 + scale[((step % 5) + 5) % 5] + 12 * oct;
    const t = this.ctx.currentTime;
    this.tone(this.masterIn, 'triangle', midiHz(m), t, 0.12, { a: 0.003, peak: 0.12, sus: 0.04, rel: 0.2 });
    return this.tone(this.delayIn, 'square', midiHz(m), t, 0.08, { a: 0.003, peak: 0.03, sus: 0.01, rel: 0.1 });
  }
}
