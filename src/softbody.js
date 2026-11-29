// 2D soft-body blobs: Verlet point ring + edge springs + pressure + shape matching.
// World units are CSS pixels, y up.

export const DT = 1 / 120;
const TAU = Math.PI * 2;
let nextId = 1;

// ---------- polygon helpers (arrays of {x,y}) ----------
export function areaOf(pts) {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += pts[j].x * pts[i].y - pts[i].x * pts[j].y;
  return a * 0.5;
}
function perimOf(pts) {
  let p = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) p += Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y);
  return p;
}
export function resample(pts, n) {
  const m = pts.length;
  const cum = new Float64Array(m + 1);
  for (let i = 0; i < m; i++) {
    const a = pts[i], b = pts[(i + 1) % m];
    cum[i + 1] = cum[i] + Math.hypot(b.x - a.x, b.y - a.y);
  }
  const total = cum[m];
  const out = [];
  let seg = 0;
  for (let k = 0; k < n; k++) {
    const s = (k * total) / n;
    while (seg < m - 1 && cum[seg + 1] < s) seg++;
    const len = cum[seg + 1] - cum[seg];
    const t = len > 1e-9 ? (s - cum[seg]) / len : 0;
    const a = pts[seg], b = pts[(seg + 1) % m];
    out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  }
  return out;
}
export function circlePoly(cx, cy, r, n = 48) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    pts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
  }
  return pts;
}

// ---------- blob ----------
export class SoftBlob {
  constructor(poly, opts = {}) {
    let pts = poly;
    let a = areaOf(pts);
    if (a < 0) { pts = pts.slice().reverse(); a = -a; }
    const per = perimOf(pts);
    const n = Math.max(24, Math.min(72, Math.round(per / 12)));
    pts = resample(pts, n);

    this.id = nextId++;
    this.n = n;
    this.x = new Float32Array(n);
    this.y = new Float32Array(n);
    this.px = new Float32Array(n);
    this.py = new Float32Array(n);
    this.qx = new Float32Array(n);
    this.qy = new Float32Array(n);

    let cx = 0, cy = 0;
    for (const p of pts) { cx += p.x; cy += p.y; }
    cx /= n; cy /= n;
    const vx = opts.vx || 0, vy = opts.vy || 0;
    for (let i = 0; i < n; i++) {
      this.x[i] = pts[i].x; this.y[i] = pts[i].y;
      this.px[i] = pts[i].x - vx; this.py[i] = pts[i].y - vy;
      this.qx[i] = pts[i].x - cx; this.qy[i] = pts[i].y - cy;
    }
    this.targetArea = opts.targetArea ?? a;
    this.hue = opts.hue ?? 0.85;
    this.cx = cx; this.cy = cy;
    this.area = a;
    this.radius = Math.sqrt(this.targetArea / Math.PI);
    this.energy = 0;
    this.grab = null;
    this.flash = opts.flash ?? 0;
    this.updateRest();
    this.measure();
    this.energy = 0;
  }

  updateRest() {
    const { qx, qy, n } = this;
    let a = 0, p = 0;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      a += qx[j] * qy[i] - qx[i] * qy[j];
      p += Math.hypot(qx[i] - qx[j], qy[i] - qy[j]);
    }
    this.qArea = Math.max(1, a * 0.5);
    this.qPerim = p;
  }

  // Slowly morph the rest shape toward a circle so cut pieces round out.
  relaxRest(rate) {
    const { qx, qy, n } = this;
    let sx = 0, sy = 0;
    for (let i = 0; i < n; i++) {
      const d = Math.atan2(qy[i], qx[i]) - (TAU * i) / n;
      sx += Math.cos(d); sy += Math.sin(d);
    }
    const th0 = Math.atan2(sy, sx);
    const R = Math.sqrt(this.qArea / Math.PI);
    for (let i = 0; i < n; i++) {
      const th = th0 + (TAU * i) / n;
      qx[i] += (Math.cos(th) * R - qx[i]) * rate;
      qy[i] += (Math.sin(th) * R - qy[i]) * rate;
    }
    this.updateRest();
  }

  meanVel() {
    let vx = 0, vy = 0;
    for (let i = 0; i < this.n; i++) { vx += this.x[i] - this.px[i]; vy += this.y[i] - this.py[i]; }
    return [vx / this.n, vy / this.n];
  }

  integrate(damp) {
    const { x, y, px, py, n } = this;
    for (let i = 0; i < n; i++) {
      const vx = (x[i] - px[i]) * damp, vy = (y[i] - py[i]) * damp;
      px[i] = x[i]; py[i] = y[i];
      x[i] += vx; y[i] += vy;
    }
  }

  currentArea() {
    const { x, y, n } = this;
    let a = 0;
    for (let i = 0, j = n - 1; i < n; j = i++) a += x[j] * y[i] - x[i] * y[j];
    return a * 0.5;
  }

  solveEdges(k, rest) {
    const { x, y, n } = this;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const dx = x[j] - x[i], dy = y[j] - y[i];
      const d = Math.hypot(dx, dy) || 1e-6;
      const f = ((d - rest) / d) * 0.5 * k;
      x[i] += dx * f; y[i] += dy * f;
      x[j] -= dx * f; y[j] -= dy * f;
    }
  }

  solvePressure(target, k) {
    const { x, y, n } = this;
    let a = 0, per = 0;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      a += x[j] * y[i] - x[i] * y[j];
      per += Math.hypot(x[i] - x[j], y[i] - y[j]);
    }
    a *= 0.5;
    const d = ((target - a) / (per || 1)) * k;
    // outward normals from neighbours (CCW → normal = (ty, -tx))
    const nx = this._nx || (this._nx = new Float32Array(n));
    const ny = this._ny || (this._ny = new Float32Array(n));
    for (let i = 0; i < n; i++) {
      const p = (i - 1 + n) % n, q = (i + 1) % n;
      const tx = x[q] - x[p], ty = y[q] - y[p];
      const l = Math.hypot(tx, ty) || 1;
      nx[i] = ty / l; ny[i] = -tx / l;
    }
    for (let i = 0; i < n; i++) { x[i] += nx[i] * d; y[i] += ny[i] * d; }
  }

  solveShape(alpha, scale) {
    const { x, y, qx, qy, n } = this;
    let cx = 0, cy = 0;
    for (let i = 0; i < n; i++) { cx += x[i]; cy += y[i]; }
    cx /= n; cy /= n;
    let s1 = 0, s2 = 0;
    for (let i = 0; i < n; i++) {
      const rx = x[i] - cx, ry = y[i] - cy;
      s1 += qx[i] * ry - qy[i] * rx;
      s2 += qx[i] * rx + qy[i] * ry;
    }
    const ang = Math.atan2(s1, s2);
    const c = Math.cos(ang) * scale, s = Math.sin(ang) * scale;
    for (let i = 0; i < n; i++) {
      const gx = cx + c * qx[i] - s * qy[i];
      const gy = cy + s * qx[i] + c * qy[i];
      x[i] += (gx - x[i]) * alpha;
      y[i] += (gy - y[i]) * alpha;
    }
  }

  // Freeze: pin every point where it is now (shape and place). The blob becomes ice: no current,
  // no wobble, and other blobs bounce off it without moving it.
  freeze() {
    this.frozen = true;
    this.fzx = Float32Array.from(this.x);
    this.fzy = Float32Array.from(this.y);
    this.grab = null;
    this.pin();
  }
  thaw() {
    this.frozen = false;
    this.px.set(this.x); this.py.set(this.y); // start from rest
  }
  pin() {
    this.x.set(this.fzx); this.y.set(this.fzy);
    this.px.set(this.fzx); this.py.set(this.fzy);
  }

  smooth(k) {
    const { x, y, n } = this;
    const sx = this._sx || (this._sx = new Float32Array(n));
    const sy = this._sy || (this._sy = new Float32Array(n));
    for (let i = 0; i < n; i++) {
      const p = (i - 1 + n) % n, q = (i + 1) % n;
      sx[i] = (x[p] + x[q]) * 0.5 - x[i];
      sy[i] = (y[p] + y[q]) * 0.5 - y[i];
    }
    for (let i = 0; i < n; i++) { x[i] += sx[i] * k; y[i] += sy[i] * k; }
  }

  // Kick a standing wave into the outline: m lobes, amplitude in px (radial velocity impulse).
  impulseMode(m, amp, phase = 0) {
    if (this.frozen) return;
    const { x, y, n, cx, cy } = this;
    for (let i = 0; i < n; i++) {
      const dx = x[i] - cx, dy = y[i] - cy;
      const l = Math.hypot(dx, dy) || 1;
      const a = Math.cos(m * Math.atan2(dy, dx) + phase) * amp;
      x[i] += (dx / l) * a;
      y[i] += (dy / l) * a;
    }
  }

  // Finger poke: dent the surface near (px,py) toward the centre.
  poke(px, py, amp, radius) {
    if (this.frozen) return;
    const { x, y, n, cx, cy } = this;
    const s2 = 2 * radius * radius;
    for (let i = 0; i < n; i++) {
      const d2 = (x[i] - px) ** 2 + (y[i] - py) ** 2;
      const w = Math.exp(-d2 / s2);
      if (w < 0.02) continue;
      const dx = cx - x[i], dy = cy - y[i], l = Math.hypot(dx, dy) || 1;
      x[i] += (dx / l) * amp * w;
      y[i] += (dy / l) * amp * w;
    }
  }

  startGrab(gx, gy) {
    const n = this.n;
    const sig = Math.max(20, this.radius * 0.8);
    // cox/coy: where the centre sits relative to the finger, so callers know where the blob is headed
    const g = { tx: gx, ty: gy, cox: this.cx - gx, coy: this.cy - gy, ox: new Float32Array(n), oy: new Float32Array(n), w: new Float32Array(n) };
    for (let i = 0; i < n; i++) {
      const dx = this.x[i] - gx, dy = this.y[i] - gy;
      g.ox[i] = dx; g.oy[i] = dy;
      g.w[i] = Math.max(0.05, Math.exp(-(dx * dx + dy * dy) / (2 * sig * sig)));
    }
    this.grab = g;
  }

  applyGrab() {
    const g = this.grab;
    const { x, y, n } = this;
    for (let i = 0; i < n; i++) {
      const k = g.w[i] * 0.3;
      x[i] += (g.tx + g.ox[i] - x[i]) * k;
      y[i] += (g.ty + g.oy[i] - y[i]) * k;
    }
  }

  applyBounds(b) {
    const { x, y, px, py, n } = this;
    // soft cushion: water near the edges gently pushes back, so currents don't pin blobs to walls
    const soft = 36, k = 0.012;
    for (let i = 0; i < n; i++) {
      if (x[i] < b.minX + soft) x[i] += (b.minX + soft - x[i]) * k;
      else if (x[i] > b.maxX - soft) x[i] += (b.maxX - soft - x[i]) * k;
      if (y[i] < b.minY + soft) y[i] += (b.minY + soft - y[i]) * k;
      else if (y[i] > b.maxY - soft) y[i] += (b.maxY - soft - y[i]) * k;
    }
    for (let i = 0; i < n; i++) {
      if (x[i] < b.minX) { const v = x[i] - px[i]; x[i] = b.minX; px[i] = x[i] + v * 0.4; py[i] = y[i] - (y[i] - py[i]) * 0.9; }
      else if (x[i] > b.maxX) { const v = x[i] - px[i]; x[i] = b.maxX; px[i] = x[i] + v * 0.4; py[i] = y[i] - (y[i] - py[i]) * 0.9; }
      if (y[i] < b.minY) { const v = y[i] - py[i]; y[i] = b.minY; py[i] = y[i] + v * 0.4; px[i] = x[i] - (x[i] - px[i]) * 0.9; }
      else if (y[i] > b.maxY) { const v = y[i] - py[i]; y[i] = b.maxY; py[i] = y[i] + v * 0.4; px[i] = x[i] - (x[i] - px[i]) * 0.9; }
    }
  }

  measure() {
    const { x, y, px, py, n } = this;
    let cx = 0, cy = 0, mvx = 0, mvy = 0;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < n; i++) {
      cx += x[i]; cy += y[i];
      mvx += x[i] - px[i]; mvy += y[i] - py[i];
      if (x[i] < minX) minX = x[i]; if (x[i] > maxX) maxX = x[i];
      if (y[i] < minY) minY = y[i]; if (y[i] > maxY) maxY = y[i];
    }
    this.cx = cx / n; this.cy = cy / n;
    mvx /= n; mvy /= n;
    let e = 0;
    for (let i = 0; i < n; i++) {
      const dx = x[i] - px[i] - mvx, dy = y[i] - py[i] - mvy;
      e += dx * dx + dy * dy;
    }
    this.energy += (e / n - this.energy) * 0.05;
    this.speed = Math.hypot(mvx, mvy);
    this.minX = minX; this.maxX = maxX; this.minY = minY; this.maxY = maxY;
    this.area = this.currentArea();
    this.radius = Math.sqrt(this.targetArea / Math.PI);
  }

  contains(px, py) {
    if (px < this.minX || px > this.maxX || py < this.minY || py > this.maxY) return false;
    return pointIn(this, px, py);
  }
}

export function pointIn(b, px, py) {
  const { x, y, n } = b;
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    if ((y[i] > py) !== (y[j] > py) && px < ((x[j] - x[i]) * (py - y[i])) / (y[j] - y[i]) + x[i]) inside = !inside;
  }
  return inside;
}

// push points of A that are inside B back out to B's closest edge
function collideOneWay(A, B) {
  const n = B.n;
  let count = 0;
  for (let i = 0; i < A.n; i++) {
    const ax = A.x[i], ay = A.y[i];
    if (!B.contains(ax, ay)) continue;
    count++;
    let best = Infinity, bj = 0, bt = 0, bx = 0, by = 0;
    for (let j = 0; j < n; j++) {
      const k = (j + 1) % n;
      const ex = B.x[k] - B.x[j], ey = B.y[k] - B.y[j];
      const l2 = ex * ex + ey * ey || 1e-6;
      let t = ((ax - B.x[j]) * ex + (ay - B.y[j]) * ey) / l2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const cx = B.x[j] + ex * t, cy = B.y[j] + ey * t;
      const d2 = (cx - ax) * (cx - ax) + (cy - ay) * (cy - ay);
      if (d2 < best) { best = d2; bj = j; bt = t; bx = cx; by = cy; }
    }
    // split the correction by mobility: frozen blobs don't move, the other one takes all of it
    const wa = A.frozen ? 0 : B.frozen ? 1 : 0.5, wb = B.frozen ? 0 : A.frozen ? 1 : 0.5;
    const ex = bx - ax, ey = by - ay;
    A.x[i] += ex * wa; A.y[i] += ey * wa;
    const bk = (bj + 1) % n;
    B.x[bj] -= ex * wb * (1 - bt); B.y[bj] -= ey * wb * (1 - bt);
    B.x[bk] -= ex * wb * bt; B.y[bk] -= ey * wb * bt;
  }
  return count;
}

function aabbOverlap(A, B) {
  return !(A.maxX < B.minX || A.minX > B.maxX || A.maxY < B.minY || A.minY > B.maxY);
}

// Physics tuning — soft and wobbly.
export const PHYS = {
  damp: 0.999,      // per-step velocity retention
  iters: 4,
  edge: 0.2,        // edge spring stiffness
  pressure: 0.25,   // area restoration
  drift: 0.006,     // extra drag on whole-blob motion only (wobble keeps ringing)
  current: 0.004,   // how strongly the mean ocean current carries a blob
  shear: 0.06,      // drag toward the local eddy flow across a blob (squish); also water viscosity
  shape: 0.005,     // pull toward rest shape (low = jellier, rings ~3 s)
  smooth: 0.06,     // laplacian smoothing: kills wrinkles, keeps big wobbles
  glue: 0.3,        // stiffness of glue stitches between bonded blobs
};

// ---------- ocean currents ----------
// Divergence-free flow from a stream function psi = sum A sin(a x + b y + w t + phase);
// velocity = (dpsi/dy, -dpsi/dx). Two broad slow currents + two smaller eddies, in px/s.
// Points of one blob sit in slightly different water, so blobs drift AND get stretched/twisted.
export const CURRENT_WAVES = [
  // A,     a,       b,       w,     phase      (A·k ≈ peak speed in px/s; w in rad/s)
  [3000,   0.0055,  0.0031,  0.17,  0.0],   // broad slow current
  [2600,  -0.0024,  0.0062, -0.13,  1.7],   // broad slow current
  [6500,   0.017,  -0.011,   0.44,  4.1],   // eddies ~370 px across, ~14 s cycle
  [5500,  -0.012,  -0.019,  -0.385, 2.6],   // eddies
];
export const currentScale = { value: 1 }; // global strength multiplier
const _cur = [0, 0];
export function currentAt(x, y, t) {
  let vx = 0, vy = 0;
  for (const [A, a, b, w, ph] of CURRENT_WAVES) {
    const c = A * Math.cos(a * x + b * y + w * t + ph);
    vx += c * b;
    vy -= c * a;
  }
  _cur[0] = vx * currentScale.value;
  _cur[1] = vy * currentScale.value;
  return _cur;
}

// ---------- glue ----------
// A bond stitches the two outlines together at the points where they touched: a few short
// distance constraints between point pairs. Each blob keeps its own body and jiggle; they just
// can't come apart (until the bond is removed).
export function makeBond(A, B, maxPairs = 6) {
  const cand = [];
  for (let i = 0; i < A.n; i++) {
    let bj = 0, bd = Infinity;
    for (let j = 0; j < B.n; j++) {
      const d = (A.x[i] - B.x[j]) ** 2 + (A.y[i] - B.y[j]) ** 2;
      if (d < bd) { bd = d; bj = j; }
    }
    cand.push([i, bj, Math.sqrt(bd)]);
  }
  cand.sort((p, q) => p[2] - q[2]);
  let close = cand.filter((c) => c[2] < 16);
  if (close.length < 3) close = cand.slice(0, 3);
  close.sort((p, q) => p[0] - q[0]);
  const pairs = [];
  const stride = Math.max(1, close.length / maxPairs);
  for (let k = 0; k < close.length && pairs.length < maxPairs; k += stride) {
    const c = close[Math.floor(k)];
    pairs.push([c[0], c[1], Math.min(c[2], 3)]);
  }
  return { A, B, pairs };
}

function solveBond(bd, k) {
  const { A, B } = bd;
  const wa = A.frozen ? 0 : B.frozen ? 1 : 0.5, wb = B.frozen ? 0 : A.frozen ? 1 : 0.5;
  for (const [i, j, rest] of bd.pairs) {
    const dx = B.x[j] - A.x[i], dy = B.y[j] - A.y[i];
    const d = Math.hypot(dx, dy) || 1e-6;
    const c = ((d - rest) / d) * k;
    // pull the pair together, spreading half of it to each point's neighbours so it doesn't spike
    for (const [o, w] of [[0, 1], [-1, 0.5], [1, 0.5]]) {
      const ia = (i + o + A.n) % A.n, jb = (j + o + B.n) % B.n;
      A.x[ia] += dx * c * wa * w; A.y[ia] += dy * c * wa * w;
      B.x[jb] -= dx * c * wb * w; B.y[jb] -= dy * c * wb * w;
    }
  }
}

// where a bond's seam is: the middle of its stitches, and the seam's direction
export function bondSeam(bd) {
  const { A, B } = bd;
  let mx = 0, my = 0;
  for (const [i, j] of bd.pairs) { mx += (A.x[i] + B.x[j]) / 2; my += (A.y[i] + B.y[j]) / 2; }
  mx /= bd.pairs.length; my /= bd.pairs.length;
  const cx = B.cx - A.cx, cy = B.cy - A.cy, l = Math.hypot(cx, cy) || 1;
  return { x: mx, y: my, tx: -cy / l, ty: cx / l };
}

// closest distance between two outlines (used to re-glue pieces that still touch a partner)
export function outlineGap(A, B) {
  let best = Infinity;
  for (let i = 0; i < A.n; i++) {
    for (let j = 0; j < B.n; j++) {
      const d = (A.x[i] - B.x[j]) ** 2 + (A.y[i] - B.y[j]) ** 2;
      if (d < best) best = d;
    }
  }
  return Math.sqrt(best);
}

// One fixed physics step for every blob.
// `contacts` (optional Map) collects penetrating point counts per touching pair ("idA:idB").
export function stepWorld(blobs, bounds, pulse, contacts, time = 0, bonds = []) {
  const breathe = 1 + 0.05 * pulse;
  for (const b of blobs) {
    if (b.frozen) continue;
    b.integrate(PHYS.damp);
    if (!b.grab) {
      const [mvx, mvy] = b.meanVel();
      const ox = mvx * PHYS.drift, oy = mvy * PHYS.drift;
      for (let i = 0; i < b.n; i++) { b.x[i] -= ox; b.y[i] -= oy; }
    }
    if (b.grab) b.applyGrab();
    // Ocean current. The mean flow over the blob gently carries it (water drag);
    // the flow's variation across the blob (eddies/shear) pushes its outline around → smooth squish.
    if (PHYS.current > 0 || PHYS.shear > 0) {
      const fx = b._fx || (b._fx = new Float32Array(b.n));
      const fy = b._fy || (b._fy = new Float32Array(b.n));
      let mx = 0, my = 0;
      for (let i = 0; i < b.n; i++) {
        const v = currentAt(b.x[i], b.y[i], time);
        fx[i] = v[0]; fy[i] = v[1]; mx += v[0]; my += v[1];
      }
      mx /= b.n; my /= b.n;
      const [bvx, bvy] = b.meanVel();
      const kc = PHYS.current, ks = PHYS.shear;
      const ox = (mx * DT - bvx) * kc, oy = (my * DT - bvy) * kc;
      for (let i = 0; i < b.n; i++) {
        // each point's motion relative to the blob relaxes toward the local eddy flow (drag, so it
        // can't pump energy or buzz)
        const rvx = b.x[i] - b.px[i] - bvx, rvy = b.y[i] - b.py[i] - bvy;
        b.x[i] += ox + ((fx[i] - mx) * DT - rvx) * ks;
        b.y[i] += oy + ((fy[i] - my) * DT - rvy) * ks;
      }
    }
  }
  for (let it = 0; it < PHYS.iters; it++) {
    for (const b of blobs) {
      if (b.frozen) continue;
      const target = b.targetArea * breathe;
      const scale = Math.sqrt(target / b.qArea);
      b.solveEdges(PHYS.edge, (b.qPerim * scale) / b.n);
      b.solvePressure(target, PHYS.pressure);
      b.solveShape(PHYS.shape, scale);
      b.smooth(PHYS.smooth);
    }
    // collide inside the solver loop so blobs push back hard enough to squash, not overlap
    if (blobs.length > 1) {
      for (const b of blobs) b.measure();
      const first = it === 0; // count contact before this step resolves it
      for (let i = 0; i < blobs.length; i++) {
        for (let j = i + 1; j < blobs.length; j++) {
          const A = blobs[i], B = blobs[j];
          if (A.frozen && B.frozen) continue;
          if (!aabbOverlap(A, B)) continue;
          const c = collideOneWay(A, B) + collideOneWay(B, A);
          if (first && contacts && c > 0) {
            const key = A.id < B.id ? A.id + ':' + B.id : B.id + ':' + A.id;
            contacts.set(key, (contacts.get(key) || 0) + c);
          }
        }
      }
    }
    for (const bd of bonds) solveBond(bd, PHYS.glue);
  }
  for (const b of blobs) {
    if (b.frozen) { b.pin(); b.measure(); continue; } // exactly where it was frozen
    b.applyBounds(bounds);
    b.relaxRest(0.0025);
    b.measure();
  }
}

// ---------- cutting ----------
function cross(ax, ay, bx, by) { return ax * by - ay * bx; }

// all crossings of segment a→b with the blob outline, sorted along the segment
export function segPolyHits(b, ax, ay, bx, by) {
  const hits = [];
  const rx = bx - ax, ry = by - ay;
  if (Math.max(ax, bx) < b.minX || Math.min(ax, bx) > b.maxX || Math.max(ay, by) < b.minY || Math.min(ay, by) > b.maxY) return hits;
  for (let i = 0; i < b.n; i++) {
    const j = (i + 1) % b.n;
    const sx = b.x[j] - b.x[i], sy = b.y[j] - b.y[i];
    const den = cross(rx, ry, sx, sy);
    if (Math.abs(den) < 1e-9) continue;
    const wx = b.x[i] - ax, wy = b.y[i] - ay;
    const t = cross(wx, wy, sx, sy) / den;
    const u = cross(wx, wy, rx, ry) / den;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) hits.push({ t, edge: i, x: ax + rx * t, y: ay + ry * t });
  }
  hits.sort((p, q) => p.t - q.t);
  return hits;
}

// Split along the chord e1→e2 (e = {x,y,edge}). Returns [polyA, polyB] or null.
export function splitBlob(b, e1, e2, minArea) {
  if (e1.edge === e2.edge) return null;
  const n = b.n;
  const A = [{ x: e1.x, y: e1.y }];
  let k = (e1.edge + 1) % n;
  for (let guard = 0; guard <= n; guard++) {
    A.push({ x: b.x[k], y: b.y[k] });
    if (k === e2.edge) break;
    k = (k + 1) % n;
  }
  A.push({ x: e2.x, y: e2.y });
  const B = [{ x: e2.x, y: e2.y }];
  k = (e2.edge + 1) % n;
  for (let guard = 0; guard <= n; guard++) {
    B.push({ x: b.x[k], y: b.y[k] });
    if (k === e1.edge) break;
    k = (k + 1) % n;
  }
  B.push({ x: e1.x, y: e1.y });
  const aA = Math.abs(areaOf(A)), aB = Math.abs(areaOf(B));
  if (aA < minArea || aB < minArea) return null;
  return [A, B];
}

// ---------- merging ----------
function rayFar(b, ox, oy, dx, dy) {
  let best = -1;
  for (let i = 0; i < b.n; i++) {
    const j = (i + 1) % b.n;
    const sx = b.x[j] - b.x[i], sy = b.y[j] - b.y[i];
    const den = cross(dx, dy, sx, sy);
    if (Math.abs(den) < 1e-9) continue;
    const wx = b.x[i] - ox, wy = b.y[i] - oy;
    const t = cross(wx, wy, sx, sy) / den;
    const u = cross(wx, wy, dx, dy) / den;
    if (t >= 0 && u >= 0 && u <= 1 && t > best) best = t;
  }
  return best;
}

export function mixHue(h1, w1, h2, w2) {
  const s = Math.sin(h1 * TAU) * w1 + Math.sin(h2 * TAU) * w2;
  const c = Math.cos(h1 * TAU) * w1 + Math.cos(h2 * TAU) * w2;
  return ((Math.atan2(s, c) / TAU) % 1 + 1) % 1;
}

// Union outline (star-shaped from the combined centre) → one new blob.
export function mergeBlobs(A, B) {
  const ma = A.targetArea, mb = B.targetArea, m = ma + mb;
  const cx = (A.cx * ma + B.cx * mb) / m, cy = (A.cy * ma + B.cy * mb) / m;
  const N = 64, pts = [];
  for (let k = 0; k < N; k++) {
    const th = (k / N) * TAU, dx = Math.cos(th), dy = Math.sin(th);
    const r = Math.max(rayFar(A, cx, cy, dx, dy), rayFar(B, cx, cy, dx, dy), 8);
    pts.push({ x: cx + dx * r, y: cy + dy * r });
  }
  const [vax, vay] = A.meanVel(), [vbx, vby] = B.meanVel();
  return new SoftBlob(pts, {
    targetArea: m,
    hue: mixHue(A.hue, ma, B.hue, mb),
    vx: (vax * ma + vbx * mb) / m,
    vy: (vay * ma + vby * mb) / m,
    flash: 1,
  });
}
