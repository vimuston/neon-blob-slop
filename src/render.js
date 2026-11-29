import * as THREE from 'three';
import { CURRENT_WAVES, currentScale } from './softbody.js';

export function hsl(h, s, l) {
  h = ((h % 1) + 1) % 1;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => {
    const k = (n + h * 12) % 12;
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0), f(8), f(4)];
}

const additive = {
  transparent: true,
  depthTest: false,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  side: THREE.DoubleSide,
};

// ---------------- blob view ----------------
const FILL_VS = /* glsl */ `
attribute float aEdge;
varying float vEdge;
varying vec2 vPos;
void main() {
  vEdge = aEdge;
  vPos = position.xy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const FILL_FS = /* glsl */ `
uniform vec3 uColor;
uniform vec2 uCenter;
uniform float uRadius, uTime, uGlow, uFrost;
varying float vEdge;
varying vec2 vPos;
vec2 hash2(vec2 p) {
  return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453);
}
void main() {
  vec2 d = (vPos - uCenter) / uRadius;
  float e = vEdge;
  float body = 0.06 + 0.34 * pow(e, 2.5);
  float pl = sin(d.x * 4.0 + uTime * 1.1 + sin(d.y * 3.0 - uTime * 0.7) * 1.5) * 0.5 + 0.5;
  body += 0.06 * pl * (1.0 - e);
  vec2 h = (d - vec2(-0.34, 0.38)) * vec2(1.0, 1.9);
  float hl = smoothstep(0.26, 0.0, length(h));
  vec3 c = uColor * body * (0.85 + uGlow * 0.5) + vec3(1.0, 0.95, 1.0) * hl * 0.22;

  // frost: faint ice-crystal cells (fixed ~26 px, whatever the blob size), a cooler tint,
  // and the odd crystal catching the light
  if (uFrost > 0.001) {
    vec2 q = vPos / 26.0;
    vec2 ip = floor(q), fp = fract(q);
    float d1 = 8.0, d2 = 8.0; vec2 cell = vec2(0.0);
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 r = g + hash2(ip + g) - fp;
      float dd = dot(r, r);
      if (dd < d1) { d2 = d1; d1 = dd; cell = ip + g; } else if (dd < d2) { d2 = dd; }
    }
    float seam = 1.0 - smoothstep(0.0, 0.09, sqrt(d2) - sqrt(d1));   // crystal boundaries
    vec2 hc = hash2(cell);
    float glint = smoothstep(0.93, 1.0, sin(uTime * (0.6 + hc.x) + hc.y * 40.0)) * exp(-d1 * 9.0);
    vec3 ice = vec3(0.72, 0.9, 1.0);
    vec3 frosted = mix(c, c * 0.7 + ice * 0.07, 0.6) + ice * seam * 0.07 * (0.4 + 0.6 * e) + ice * glint * 0.35;
    c = mix(c, frosted, uFrost);
  }
  gl_FragColor = vec4(c, 1.0);
}`;
const RIM_VS = /* glsl */ `
attribute float aD;
attribute float aU;
varying float vD;
varying float vU;
void main() {
  vD = aD;
  vU = aU;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const RIM_FS = /* glsl */ `
uniform vec3 uColor;
uniform float uGlow, uOuter, uFrost;
uniform float uExcite, uFxKind, uFxPhase;   // excite effect: 0 chorus 1 flanger 2 phaser 3 echo 4 crush 5 drive 6 ring 7 wobble
                                             // 8 space 9 ping-pong 10 tape 11 dub 12 reverse verb 13 gated verb
varying float vD;
varying float vU;                            // 0..1 around the outline
const float TAU = 6.2831853;
void main() {
  float d = vD;
  float core = exp(-d * d / 2.5);
  // frozen: the neon cools toward icy white and the outer glow pulls in tighter
  float reach = uOuter * mix(0.28, 0.17, uFrost);
  float g = d < 0.0 ? exp(d / 3.0) : exp(-d / reach) * smoothstep(uOuter, uOuter * 0.4, d);
  vec3 col = mix(uColor, vec3(0.75, 0.92, 1.0), 0.42 * uFrost);
  vec3 c = col * g * (0.75 + uGlow) + mix(col, vec3(1.0), 0.65 + 0.15 * uFrost) * core * (0.85 + uGlow * 0.5);

  // excite: each effect draws itself on the tube, moving with the effect's own LFO
  float ex = uExcite;
  if (ex > 0.001) {
    float outer = d > -1.0 ? exp(-max(d, 0.0) / (uOuter * 0.7)) : 0.0;
    if (uFxKind > 7.5) {
      if (uFxKind > 12.5) {
        // gated verb: a hard-edged halo that snaps on with each beat and cuts off
        float on = step(fract(uFxPhase), 0.35);
        c += col * on * ex * 1.1 * exp(-max(d, 0.0) / (uOuter * 0.55)) * step(-1.0, d);
      } else if (uFxKind > 11.5) {
        // reverse verb: rings drawn inward, swelling as they arrive
        float ph = fract(uFxPhase);
        float ring = pow(0.5 + 0.5 * cos(TAU * (d / 9.0 + ph)), 6.0);
        c += col * ring * ex * 1.5 * ph * outer;
      } else if (uFxKind > 10.5) {
        // dub delay: slow echo rings that change hue as they repeat outward
        float ring = pow(0.5 + 0.5 * cos(TAU * (d / 11.0 - fract(uFxPhase * 2.0))), 5.0);
        c += mix(col, col.brg, 0.5 + 0.5 * sin(TAU * uFxPhase)) * ring * ex * 1.4 * outer;
      } else if (uFxKind > 9.5) {
        // tape echo: the tube warbles in brightness, with smeared rings
        c *= mix(1.0, 0.75 + 0.45 * sin(TAU * (vU * 2.0 + uFxPhase)), ex);
        float ring = pow(0.5 + 0.5 * cos(TAU * (d / 14.0 - fract(uFxPhase * 0.7))), 3.0);
        c += col * ring * ex * 0.8 * outer;
      } else if (uFxKind > 8.5) {
        // ping-pong: a bright spot jumping between the left and right of the rim
        float side = step(0.5, fract(uFxPhase * 0.5));
        float spot = pow(0.5 + 0.5 * cos(TAU * (vU - 0.5 * side)), 16.0);
        c *= 1.0 + ex * (2.4 * spot * (1.0 - fract(uFxPhase) * 0.6) - 0.2);
      } else {
        // space verb: a vast soft halo, breathing slowly
        float br = 0.7 + 0.3 * sin(TAU * uFxPhase);
        c += col * ex * 0.75 * br * (d > -1.0 ? exp(-max(d, 0.0) / (uOuter * 1.6)) : 0.0);
      }
    } else if (uFxKind < 0.5) {
      // chorus: a second, slightly detuned tube wanders beside the first in a shifted hue
      float off = 4.0 * sin(TAU * (uFxPhase + vU * 3.0));
      float core2 = exp(-(d - off) * (d - off) / 3.0);
      c += mix(col, col.gbr, 0.55) * core2 * 0.9 * ex;
    } else if (uFxKind < 1.5) {
      // flanger: a bright comet sweeps round the rim with the jet sweep
      float band = pow(0.5 + 0.5 * cos(TAU * (vU - uFxPhase)), 12.0);
      c *= 1.0 + ex * (2.6 * band - 0.3);
    } else if (uFxKind < 2.5) {
      // phaser: four dark notches rotate around the outline
      float nt = 0.5 + 0.5 * cos(TAU * (vU * 4.0 + uFxPhase));
      c *= mix(1.0, 0.2 + 1.3 * nt * nt, ex);
    } else if (uFxKind > 6.5) {
      // wobble: the whole tube throbs with the filter LFO
      c *= mix(1.0, 0.3 + 1.3 * (0.5 + 0.5 * sin(TAU * uFxPhase)), ex);
    } else if (uFxKind > 5.5) {
      // ring mod: two band sets rotating against each other, beating
      float rb = cos(TAU * (vU * 6.0 + uFxPhase)) * cos(TAU * (vU * 7.0 - uFxPhase * 1.3));
      c *= mix(1.0, 0.25 + 1.6 * abs(rb), ex);
    } else if (uFxKind > 4.5) {
      // drive: running hot: a white-hot core that flickers
      float fl = 0.75 + 0.25 * sin(TAU * (uFxPhase * 7.0 + vU * 2.0));
      c += mix(col, vec3(1.0), 0.6) * core * ex * 1.1 * fl;
      c *= 1.0 + 0.35 * ex;
    } else if (uFxKind > 3.5) {
      // bitcrush: the rim broken into blocky segments of stepped brightness
      float seg = floor(vU * 28.0 + floor(uFxPhase * 3.0));
      float h = fract(sin(seg * 12.9898) * 43758.5453);
      c *= mix(1.0, 0.25 + 1.5 * step(0.35, h) * (0.6 + 0.4 * h), ex);
    } else {
      // echo: rings repeat outward, one per echo
      float ring = pow(0.5 + 0.5 * cos(TAU * (d / 8.0 - fract(uFxPhase))), 6.0);
      c += col * ring * ex * 1.4 * (d > -1.0 ? exp(-max(d, 0.0) / (uOuter * 0.7)) : 0.0);
    }
  }
  gl_FragColor = vec4(c, 1.0);
}`;

const RIM_IN = 7;
const RIM_OUT = 26;
const RIM_M = 240; // rim samples (finer than the physics outline so a waveform can be drawn on it)

// one cycle of a synth waveform, -1..1 (p in cycles)
function waveShape(w, p) {
  if (!w) return 0;
  const f = p - Math.floor(p);
  switch (w) {
    case 'sine': return Math.sin(f * Math.PI * 2);
    case 'triangle': return 1 - 4 * Math.abs(f - 0.5);
    case 'square': return f < 0.5 ? 1 : -1;
    case 'sawtooth': return 2 * f - 1;
    default: return 0;
  }
}

export class BlobView {
  constructor(blob) {
    const n = (this.n = blob.n);
    this.group = new THREE.Group();

    // filled body: triangle fan around the centroid
    const fg = new THREE.BufferGeometry();
    this.fillPos = new Float32Array((n + 1) * 3);
    const edge = new Float32Array(n + 1).fill(1);
    edge[0] = 0;
    const fi = [];
    for (let i = 0; i < n; i++) fi.push(0, 1 + i, 1 + ((i + 1) % n));
    fg.setAttribute('position', new THREE.BufferAttribute(this.fillPos, 3).setUsage(THREE.DynamicDrawUsage));
    fg.setAttribute('aEdge', new THREE.BufferAttribute(edge, 1));
    fg.setIndex(fi);
    this.fillMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color() },
        uCenter: { value: new THREE.Vector2() },
        uRadius: { value: 1 },
        uTime: { value: 0 },
        uGlow: { value: 0 },
        uFrost: { value: 0 },
      },
      vertexShader: FILL_VS,
      fragmentShader: FILL_FS,
      ...additive,
    });
    this.fill = new THREE.Mesh(fg, this.fillMat);
    this.fill.frustumCulled = false;

    // neon tube: inner ring, rim, outer glow ring
    // the rim is resampled to RIM_M points (Catmull-Rom through the physics outline) so it can
    // carry a waveform; the fill keeps the physics points
    const M = RIM_M;
    const rg = new THREE.BufferGeometry();
    this.rimPos = new Float32Array(3 * M * 3);
    this.bx = new Float32Array(M);
    this.by = new Float32Array(M);
    const aD = new Float32Array(3 * M), aU = new Float32Array(3 * M);
    for (let i = 0; i < M; i++) {
      aD[i] = -RIM_IN; aD[M + i] = 0; aD[2 * M + i] = RIM_OUT;
      aU[i] = aU[M + i] = aU[2 * M + i] = i / M;
    }
    const ri = [];
    for (let r = 0; r < 2; r++) {
      for (let i = 0; i < M; i++) {
        const a = r * M + i, b = r * M + ((i + 1) % M), c = (r + 1) * M + i, d = (r + 1) * M + ((i + 1) % M);
        ri.push(a, b, c, b, d, c);
      }
    }
    rg.setAttribute('position', new THREE.BufferAttribute(this.rimPos, 3).setUsage(THREE.DynamicDrawUsage));
    rg.setAttribute('aD', new THREE.BufferAttribute(aD, 1));
    rg.setAttribute('aU', new THREE.BufferAttribute(aU, 1));
    // waveform state (morphs between shapes when the wave is changed)
    this.wave = null; this.prevWave = null; this.wmix = 1; this.cycles = 0; this.lastT = null;
    rg.setIndex(ri);
    this.rimMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color() },
        uGlow: { value: 0 },
        uFrost: { value: 0 },
        uOuter: { value: RIM_OUT },
        uExcite: { value: 0 },
        uFxKind: { value: 0 },
        uFxPhase: { value: 0 },
      },
      vertexShader: RIM_VS,
      fragmentShader: RIM_FS,
      ...additive,
    });
    this.rim = new THREE.Mesh(rg, this.rimMat);
    this.rim.frustumCulled = false;

    this.group.add(this.fill, this.rim);
  }

  update(b, time, glow) {
    const n = this.n;
    const { x, y } = b;
    const fp = this.fillPos, rp = this.rimPos;
    fp[0] = b.cx; fp[1] = b.cy; fp[2] = 0;
    for (let i = 0; i < n; i++) {
      fp[3 + i * 3] = x[i];
      fp[4 + i * 3] = y[i];
      fp[5 + i * 3] = 0;
    }

    // smooth outline at rim resolution
    const M = RIM_M, bx = this.bx, by = this.by;
    let perim = 0;
    for (let k = 0; k < M; k++) {
      const u = (k * n) / M, i1 = Math.floor(u), t = u - i1;
      const i0 = (i1 - 1 + n) % n, i2 = (i1 + 1) % n, i3 = (i1 + 2) % n;
      const t2 = t * t, t3 = t2 * t;
      const c0 = -0.5 * t3 + t2 - 0.5 * t, c1 = 1.5 * t3 - 2.5 * t2 + 1, c2 = -1.5 * t3 + 2 * t2 + 0.5 * t, c3 = 0.5 * t3 - 0.5 * t2;
      bx[k] = c0 * x[i0] + c1 * x[i1] + c2 * x[i2] + c3 * x[i3];
      by[k] = c0 * y[i0] + c1 * y[i1] + c2 * y[i2] + c3 * y[i3];
      if (k) perim += Math.hypot(bx[k] - bx[k - 1], by[k] - by[k - 1]);
    }
    perim += Math.hypot(bx[0] - bx[M - 1], by[0] - by[M - 1]);

    // waveform on the edge, like a scope trace wrapped round the blob: a whole number of cycles
    // (~34 px each), scrolling slowly, swelling with the blob's notes
    const dtv = this.lastT === null ? 0 : Math.max(0, Math.min(0.1, time - this.lastT));
    this.lastT = time;
    const w = b.waveEff || null;
    if (w !== this.wave) { this.prevWave = this.wave; this.wave = w; this.wmix = 0; }
    this.wmix = Math.min(1, this.wmix + dtv * 3.5);
    const want = Math.max(5, Math.min(20, perim / 34));
    if (!this.cycles || Math.abs(want - this.cycles) > 0.8) this.cycles = Math.round(want);
    const cyc = this.cycles;
    const amp = (this.wave || this.prevWave) ? (2.6 + 2.6 * Math.min(1.3, glow)) * Math.min(1, b.radius / 45) * (1 - 0.6 * (b.frost || 0)) : 0;
    const scroll = time * 0.5 + b.id * 0.37;
    const ease = this.wmix * this.wmix * (3 - 2 * this.wmix);
    for (let k = 0; k < M; k++) {
      const p = (k - 1 + M) % M, q = (k + 1) % M;
      const tx = bx[q] - bx[p], ty = by[q] - by[p];
      const l = Math.hypot(tx, ty) || 1;
      const nx = ty / l, ny = -tx / l;
      let off = 0;
      if (amp > 0) {
        const ph = (k / M) * cyc - scroll;
        off = amp * (waveShape(this.prevWave, ph) * (1 - ease) + waveShape(this.wave, ph) * ease);
      }
      const ex = bx[k] + nx * off, ey = by[k] + ny * off;
      rp[k * 3] = ex - nx * RIM_IN;
      rp[k * 3 + 1] = ey - ny * RIM_IN;
      rp[(M + k) * 3] = ex;
      rp[(M + k) * 3 + 1] = ey;
      rp[(2 * M + k) * 3] = ex + nx * RIM_OUT;
      rp[(2 * M + k) * 3 + 1] = ey + ny * RIM_OUT;
    }
    const ru = this.rimMat.uniforms;
    ru.uExcite.value = b.exT || 0;
    ru.uFxKind.value = b.fxKind || 0;
    ru.uFxPhase.value = b.fxPhase || 0;
    this.fill.geometry.attributes.position.needsUpdate = true;
    this.rim.geometry.attributes.position.needsUpdate = true;

    const [r, g, bl] = hsl(b.hue, 1.0, b.light ?? 0.55);
    this.fillMat.uniforms.uColor.value.setRGB(r, g, bl);
    this.rimMat.uniforms.uColor.value.setRGB(r, g, bl);
    this.fillMat.uniforms.uCenter.value.set(b.cx, b.cy);
    this.fillMat.uniforms.uRadius.value = Math.max(10, b.radius);
    this.fillMat.uniforms.uTime.value = time + b.id * 3.1;
    this.fillMat.uniforms.uGlow.value = glow;
    this.rimMat.uniforms.uGlow.value = glow;
    this.fillMat.uniforms.uFrost.value = b.frost || 0;
    this.rimMat.uniforms.uFrost.value = b.frost || 0;
  }

  dispose() {
    this.fill.geometry.dispose();
    this.rim.geometry.dispose();
    this.fillMat.dispose();
    this.rimMat.dispose();
  }
}

// ---------------- water backdrop ----------------
// Dark water seen from above: two layers of drifting caustics, ripple rings that refract
// the light, and a coloured glow pooled under every blob.
const MAX_RIP = 8;
const MAX_GLOW = 8;
const MAX_PATCH = 10;
const BG_FS = /* glsl */ `
uniform vec2 uRes;
uniform vec3 uCam;       // world x, y at the screen centre, zoom
uniform vec4 uWorld;     // ocean edges: minX, minY, maxX, maxY
uniform vec4 uPatch[${MAX_PATCH}];     // ink patch: x, y, radius, age since its last drop
uniform vec4 uPatchDrop[${MAX_PATCH}]; // drop x, y, active
uniform vec3 uPatchOld[${MAX_PATCH}];  // colour before / after the last drop
uniform vec3 uPatchNew[${MAX_PATCH}];
uniform float uTime, uBeat;
uniform vec4 uRip[${MAX_RIP}];     // x, y, age, strength
uniform vec4 uGlow[${MAX_GLOW}];   // x, y, radius, intensity
uniform vec3 uGlowCol[${MAX_GLOW}];
uniform vec4 uWave[4];   // ocean current: A, a, b, w  (same field the physics uses)
uniform vec4 uPhase;     // phase per wave
uniform float uCurScale;
varying vec2 vUv;

float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), u.x), mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int k = 0; k < 4; k++) { s += a * vnoise(p); p = p * 2.03 + vec2(17.1, 9.2); a *= 0.5; }
  return s;
}

// stream function psi and velocity (dpsi/dy, -dpsi/dx)
vec3 current(vec2 x, float t) {
  float psi = 0.0; vec2 v = vec2(0.0);
  for (int k = 0; k < 4; k++) {
    vec4 w = uWave[k];
    float arg = w.y * x.x + w.z * x.y + w.w * t + uPhase[k];
    psi += w.x * sin(arg);
    float c = w.x * cos(arg);
    v += vec2(c * w.z, -c * w.y);
  }
  return vec3(v, psi) * uCurScale;
}

// iterative warped-trig caustic pattern
float caustic(vec2 p, float t) {
  vec2 i = p;
  float c = 1.0;
  const float inten = 0.005;
  for (int n = 0; n < 4; n++) {
    float tt = t * (1.0 - 3.5 / float(n + 1));
    i = p + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
    c += 1.0 / length(vec2(p.x / (sin(i.x + tt) / inten), p.y / (cos(i.y + tt) / inten)));
  }
  c /= 4.0;
  c = 1.17 - pow(c, 1.4);
  return pow(abs(c), 8.0);
}

void main() {
  vec2 px = uCam.xy + (vUv - 0.5) * uRes / uCam.z;   // this pixel's place in the ocean
  vec2 disp = vec2(0.0);
  float crest = 0.0;
  for (int k = 0; k < ${MAX_RIP}; k++) {
    vec4 r = uRip[k];
    if (r.w <= 0.0 || r.z > 3.5) continue;
    vec2 d = px - r.xy;
    float dist = length(d);
    float rad = r.z * 230.0;
    float x = (dist - rad) / (16.0 + r.z * 14.0);
    float amp = r.w * exp(-r.z * 1.2);
    float wave = sin(x * 3.2) * exp(-x * x) * amp;
    disp += d / max(dist, 1.0) * wave * 16.0;
    crest += max(wave, 0.0);
  }

  // light bends along the current: sample the pattern upstream of the flow
  vec3 cur = current(px, uTime);
  vec2 p = (px + disp - cur.xy * 0.9) / 150.0;
  // the pattern is tuned for inputs around -250 (smaller values blow up toward infinity)
  float c1 = caustic(p * 2.2 - 250.0, uTime * 0.32);
  float c2 = caustic(p * 1.3 - vec2(239.0, 246.0), uTime * 0.21 + 5.0);
  float caus = min(c1 * 0.65 + c2 * 0.45, 2.0);
  // zoomed far out the caustic cells get smaller than pixels: fade them to their average glow
  float zf = smoothstep(0.14, 0.55, uCam.z);
  caus = mix(0.28, caus, zf);

  // ink patches: tendrilled pools of colour drifting in a dark ocean. The outline is pushed about
  // by two noise fields (flowing with the current), with thin ridged streamers trailing off it.
  // A fresh drop blooms out from where it landed, with a bright front.
  vec2 fp = (px - cur.xy * 0.8) / 300.0;
  float n1 = fbm(fp + uTime * 0.012);
  float n2 = fbm(fp * 2.1 - 7.3 - uTime * 0.017);
  float ridge = 1.0 - abs(2.0 * fbm(fp * 1.4 + vec2(3.1, -5.7) + uTime * 0.01) - 1.0);
  vec3 ocean = vec3(0.03, 0.12, 0.16);
  vec3 acc = vec3(0.0);
  float wsum = 0.0, cover = 0.0, front = 0.0;
  for (int k = 0; k < ${MAX_PATCH}; k++) {
    vec4 P = uPatch[k];
    vec4 D = uPatchDrop[k];
    if (D.z < 0.5) continue;
    float rr = length(px - P.xy) / P.z;
    if (rr > 1.8) continue;
    float edge = rr + (n1 - 0.5) * 0.95 + (n2 - 0.5) * 0.5;
    float body = smoothstep(1.0, 0.74, edge);
    float streak = smoothstep(0.86, 0.97, ridge) * smoothstep(1.65, 0.95, rr) * 0.85;
    float m = max(body, streak);
    if (m < 0.001) continue;
    float age = P.w;
    float reach = P.z * 1.9 * (1.0 - exp(-age * 0.8));
    float rd = length(px + disp * 1.5 - D.xy) + (n1 - 0.5) * P.z * 0.3;
    float inked = smoothstep(reach + 50.0, reach - 50.0, rd);
    vec3 pc = mix(uPatchOld[k], uPatchNew[k], inked);
    acc += pc * m;
    wsum += m;
    cover = max(cover, m);
    front += exp(-pow((rd - reach) / 36.0, 2.0)) * exp(-age * 0.55) * m * step(0.0, age);
  }
  vec3 ink = mix(ocean, acc / max(wsum, 1e-4), cover);

  float depthTint = smoothstep(0.0, 1.0, vUv.y);
  vec3 col = ink * mix(0.05, 0.16, depthTint) + vec3(0.0, 0.004, 0.018);
  col += ink * caus * (0.16 + 0.10 * uBeat);
  col += ink * min(front, 1.5) * (0.35 + caus * 0.6);
  col += ink * cover * 0.2 * (1.0 - zf); // zoomed far out the patches read as glowing pools

  // blob light spilling onto the water; caustics sparkle brighter inside it
  for (int k = 0; k < ${MAX_GLOW}; k++) {
    vec4 g = uGlow[k];
    if (g.w <= 0.0) continue;
    float d = length(px + disp * 0.6 - g.xy);
    float f = exp(-pow(max(d - g.z * 0.5, 0.0) / (g.z * 0.8 + 40.0), 2.0));
    col += uGlowCol[k] * f * g.w * (0.05 + caus * 0.5);
  }

  col += vec3(0.45, 0.9, 1.0) * crest * 0.10;

  // faint streamlines: contours of psi are exactly the paths the current flows along
  float sl = cur.z / 1400.0;
  float fw = max(fwidth(sl), 1e-4);
  float line = 1.0 - smoothstep(0.0, fw * 1.2, abs(fract(sl + 0.5) - 0.5));
  float speed = length(cur.xy);
  col += ink * 1.3 * line * (0.025 + 0.06 * caus) * smoothstep(5.0, 60.0, speed);

  // beyond the ocean's edge: dark
  float inside = min(min(px.x - uWorld.x, uWorld.z - px.x), min(px.y - uWorld.y, uWorld.w - px.y));
  col *= mix(0.18, 1.0, smoothstep(-40.0, 120.0, inside));

  vec2 q = vUv - 0.5;
  col *= 1.0 - dot(q * vec2(1.2, 0.8), q * vec2(1.2, 0.8)) * 1.3; // vignette
  gl_FragColor = vec4(max(col, 0.0), 1.0);
}`;

export class Background {
  constructor() {
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uRes: { value: new THREE.Vector2(1, 1) },
        uTime: { value: 0 },
        uBeat: { value: 0 },
        uRip: { value: Array.from({ length: MAX_RIP }, () => new THREE.Vector4()) },
        uGlow: { value: Array.from({ length: MAX_GLOW }, () => new THREE.Vector4()) },
        uGlowCol: { value: Array.from({ length: MAX_GLOW }, () => new THREE.Color()) },
        uWave: { value: CURRENT_WAVES.map(([A, a, b, w]) => new THREE.Vector4(A, a, b, w)) },
        uPhase: { value: new THREE.Vector4(...CURRENT_WAVES.map((w) => w[4])) },
        uCurScale: { value: 1 },
        uCam: { value: new THREE.Vector3(0, 0, 1) },
        uWorld: { value: new THREE.Vector4(-1e5, -1e5, 1e5, 1e5) },
        uPatch: { value: Array.from({ length: MAX_PATCH }, () => new THREE.Vector4()) },
        uPatchDrop: { value: Array.from({ length: MAX_PATCH }, () => new THREE.Vector4()) },
        uPatchOld: { value: Array.from({ length: MAX_PATCH }, () => new THREE.Color()) },
        uPatchNew: { value: Array.from({ length: MAX_PATCH }, () => new THREE.Color()) },
      },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: BG_FS,
      depthTest: false,
      depthWrite: false,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
  }
  resize(w, h) { this.mat.uniforms.uRes.value.set(w, h); }
  // ripples: [{x,y,t,s}] (t = start time); blobs: SoftBlob[] (glow under the first few);
  // cam {x, y, z}; patches [{x, y, R, dx, dy, old, col, age}]; world {minX, maxX, minY, maxY}
  update(time, beat, ripples, blobs, cam, patches, world) {
    const u = this.mat.uniforms;
    u.uTime.value = time;
    u.uBeat.value = beat;
    u.uCurScale.value = currentScale.value;
    u.uCam.value.set(cam.x, cam.y, cam.z);
    u.uWorld.value.set(world.minX, world.minY, world.maxX, world.maxY);
    for (let k = 0; k < MAX_PATCH; k++) {
      const P = patches[k];
      if (!P) { u.uPatchDrop.value[k].set(0, 0, 0, 0); continue; }
      u.uPatch.value[k].set(P.x, P.y, P.R, P.age);
      u.uPatchDrop.value[k].set(P.dx, P.dy, 1, 0);
      u.uPatchOld.value[k].setRGB(P.old[0], P.old[1], P.old[2]);
      u.uPatchNew.value[k].setRGB(P.col[0], P.col[1], P.col[2]);
    }
    for (let k = 0; k < MAX_RIP; k++) {
      const r = ripples[k];
      u.uRip.value[k].set(r ? r.x : 0, r ? r.y : 0, r ? time - r.t : 99, r ? r.s : 0);
    }
    for (let k = 0; k < MAX_GLOW; k++) {
      const b = blobs[k];
      if (!b) { u.uGlow.value[k].set(0, 0, 0, 0); continue; }
      u.uGlow.value[k].set(b.cx, b.cy, b.radius, 1);
      const [r, g, bl] = hsl(b.hue, 1, b.light ?? 0.55);
      u.uGlowCol.value[k].setRGB(r, g, bl);
    }
  }
}

// ---------------- swipe trail ----------------
const TRAIL_MAX = 48;
const TRAIL_LIFE = 0.22;
export class Trail {
  constructor() {
    this.pts = [];
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(TRAIL_MAX * 2 * 3);
    this.col = new Float32Array(TRAIL_MAX * 2 * 3);
    const idx = [];
    for (let i = 0; i < TRAIL_MAX - 1; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, ...additive }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }
  add(x, y, t) {
    this.pts.push({ x, y, t });
    if (this.pts.length > TRAIL_MAX) this.pts.shift();
  }
  update(time) {
    while (this.pts.length && time - this.pts[0].t > TRAIL_LIFE) this.pts.shift();
    const p = this.pts, m = p.length;
    const g = this.mesh.geometry;
    if (m < 2) { g.setDrawRange(0, 0); return; }
    for (let i = 0; i < m; i++) {
      const a = p[Math.max(0, i - 1)], b = p[Math.min(m - 1, i + 1)];
      let tx = b.x - a.x, ty = b.y - a.y;
      const l = Math.hypot(tx, ty) || 1;
      const nx = -ty / l, ny = tx / l;
      const life = 1 - (time - p[i].t) / TRAIL_LIFE;
      const w = 5 * life * (0.3 + 0.7 * (i / (m - 1)));
      const o = i * 6;
      this.pos[o] = p[i].x + nx * w; this.pos[o + 1] = p[i].y + ny * w; this.pos[o + 2] = 0;
      this.pos[o + 3] = p[i].x - nx * w; this.pos[o + 4] = p[i].y - ny * w; this.pos[o + 5] = 0;
      const c = life * life;
      this.col[o] = this.col[o + 3] = 0.55 * c;
      this.col[o + 1] = this.col[o + 4] = 1.0 * c;
      this.col[o + 2] = this.col[o + 5] = 1.0 * c;
    }
    g.attributes.position.needsUpdate = true;
    g.attributes.color.needsUpdate = true;
    g.setDrawRange(0, (m - 1) * 6);
  }
}

// ---------------- sparks ----------------
const SPARK_MAX = 700;
export class Sparks {
  constructor(dpr) {
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(SPARK_MAX * 3);
    this.col = new Float32Array(SPARK_MAX * 3);
    this.size = new Float32Array(SPARK_MAX);
    this.vel = new Float32Array(SPARK_MAX * 2);
    this.life = new Float32Array(SPARK_MAX);
    this.maxLife = new Float32Array(SPARK_MAX).fill(1);
    this.base = new Float32Array(SPARK_MAX * 3);
    this.baseSize = new Float32Array(SPARK_MAX);
    this.next = 0;
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aCol', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({
      uniforms: { uDpr: { value: dpr } },
      vertexShader: `attribute float aSize; attribute vec3 aCol; varying vec3 vCol; uniform float uDpr;
        void main(){ vCol = aCol; gl_PointSize = aSize * uDpr; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying vec3 vCol;
        void main(){ vec2 p = gl_PointCoord - 0.5; float a = smoothstep(0.5, 0.0, length(p)); gl_FragColor = vec4(vCol * a * a, 1.0); }`,
      ...additive,
    }));
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;
  }
  emit(x, y, vx, vy, rgb, size, life) {
    const i = this.next;
    this.next = (this.next + 1) % SPARK_MAX;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = 0;
    this.vel[i * 2] = vx; this.vel[i * 2 + 1] = vy;
    this.base[i * 3] = rgb[0]; this.base[i * 3 + 1] = rgb[1]; this.base[i * 3 + 2] = rgb[2];
    this.baseSize[i] = size;
    this.life[i] = life; this.maxLife[i] = life;
  }
  line(x1, y1, x2, y2, hue, count) {
    const dx = x2 - x1, dy = y2 - y1, l = Math.hypot(dx, dy) || 1;
    const nx = -dy / l, ny = dx / l;
    for (let k = 0; k < count; k++) {
      const t = Math.random();
      const side = Math.random() < 0.5 ? -1 : 1;
      const sp = 60 + Math.random() * 260;
      const rgb = Math.random() < 0.3 ? [1, 1, 1] : hsl(hue + (Math.random() - 0.5) * 0.1, 1, 0.6);
      this.emit(x1 + dx * t, y1 + dy * t, nx * side * sp + (Math.random() - 0.5) * 80, ny * side * sp + (Math.random() - 0.5) * 80,
        rgb, 2 + Math.random() * 3.5, 0.35 + Math.random() * 0.5);
    }
  }
  ring(x, y, r, hue, count, speed = 220) {
    for (let k = 0; k < count; k++) {
      const a = Math.random() * Math.PI * 2;
      const sp = speed * (0.4 + Math.random() * 0.8);
      const rgb = Math.random() < 0.25 ? [1, 1, 1] : hsl(hue + (Math.random() - 0.5) * 0.12, 1, 0.6);
      this.emit(x + Math.cos(a) * r, y + Math.sin(a) * r, Math.cos(a) * sp, Math.sin(a) * sp, rgb, 2 + Math.random() * 4, 0.4 + Math.random() * 0.6);
    }
  }
  update(dt) {
    for (let i = 0; i < SPARK_MAX; i++) {
      if (this.life[i] <= 0) { this.size[i] = 0; continue; }
      this.life[i] -= dt;
      const f = Math.max(0, this.life[i] / this.maxLife[i]);
      this.vel[i * 2] *= 0.95; this.vel[i * 2 + 1] *= 0.95;
      this.pos[i * 3] += this.vel[i * 2] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 2 + 1] * dt;
      this.size[i] = this.baseSize[i] * (0.4 + 0.6 * f);
      this.col[i * 3] = this.base[i * 3] * f;
      this.col[i * 3 + 1] = this.base[i * 3 + 1] * f;
      this.col[i * 3 + 2] = this.base[i * 3 + 2] * f;
    }
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.aCol.needsUpdate = true;
    g.attributes.aSize.needsUpdate = true;
  }
}

// ---------------- glue stitches ----------------
// Small glowing beads at each glued point pair, in a blend of the two blobs' colours.
const STITCH_MAX = 160;
export class GlueStitches {
  constructor(dpr) {
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(STITCH_MAX * 3);
    this.col = new Float32Array(STITCH_MAX * 3);
    this.size = new Float32Array(STITCH_MAX);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aCol', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({
      uniforms: { uDpr: { value: dpr } },
      vertexShader: `attribute float aSize; attribute vec3 aCol; varying vec3 vCol; uniform float uDpr;
        void main(){ vCol = aCol; gl_PointSize = aSize * uDpr; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying vec3 vCol;
        void main(){ vec2 p = gl_PointCoord - 0.5; float r = length(p);
          float a = smoothstep(0.5, 0.0, r); float core = smoothstep(0.18, 0.0, r);
          gl_FragColor = vec4(vCol * a * a + vec3(1.0) * core * 0.8, 1.0); }`,
      ...additive,
    }));
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
  }
  update(bonds, time, pulse) {
    let k = 0;
    for (const bd of bonds) {
      const { A, B } = bd;
      const ca = hsl(A.hue, 1, A.light ?? 0.55), cb = hsl(B.hue, 1, B.light ?? 0.55);
      for (let p = 0; p < bd.pairs.length && k < STITCH_MAX; p++, k++) {
        const [i, j] = bd.pairs[p];
        this.pos[k * 3] = (A.x[i] + B.x[j]) / 2;
        this.pos[k * 3 + 1] = (A.y[i] + B.y[j]) / 2;
        this.pos[k * 3 + 2] = 0;
        const w = 0.6 + 0.4 * Math.sin(time * 3 + p * 1.3); // a slow shimmer runs along the seam
        for (let c = 0; c < 3; c++) this.col[k * 3 + c] = ((ca[c] + cb[c]) / 2) * w;
        this.size[k] = 7 + 2 * pulse;
      }
    }
    for (let r = k; r < STITCH_MAX; r++) this.size[r] = 0;
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.aCol.needsUpdate = true;
    g.attributes.aSize.needsUpdate = true;
  }
}
