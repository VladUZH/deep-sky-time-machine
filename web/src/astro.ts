// Astronomy helpers: frames, precession, star photometry and colour.
// Matrices are row-major arrays of 9 numbers.

export type M3 = number[];
export type V3 = [number, number, number];

/** Years between the catalogue epoch (J2000) and "now" on the dial. */
export const NOW_YEAR = 2026;
export const EPOCH_OFFSET = NOW_YEAR - 2000;

const DEG = Math.PI / 180;

export function mul(a: M3, b: M3): M3 {
  const r = new Array(9);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++)
      r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
  return r;
}

export function mulv(m: M3, v: V3): V3 {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}

export function transpose(m: M3): M3 {
  return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
}

export function rotAxis(axis: V3, a: number): M3 {
  const [x, y, z] = axis;
  const c = Math.cos(a), s = Math.sin(a), t = 1 - c;
  return [
    c + x * x * t, x * y * t - z * s, x * z * t + y * s,
    y * x * t + z * s, c + y * y * t, y * z * t - x * s,
    z * x * t - y * s, z * y * t + x * s, c + z * z * t,
  ];
}

function orthonormalize(m: M3): M3 {
  const a: V3 = [m[0], m[1], m[2]];
  let b: V3 = [m[3], m[4], m[5]];
  const na = Math.hypot(...a);
  a[0] /= na; a[1] /= na; a[2] /= na;
  const d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  b = [b[0] - d * a[0], b[1] - d * a[1], b[2] - d * a[2]];
  const nb = Math.hypot(...b);
  b[0] /= nb; b[1] /= nb; b[2] /= nb;
  const c: V3 = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  return [...a, ...b, ...c];
}

/**
 * Long-term precession (Vondrák et al. 2011), tabulated by the pipeline with ERFA.
 * Valid to +200 kyr. Beyond that the axis is held where the model ends: its direction cannot be predicted
 * further, and a guessed precession would spin the sky many times a second during playback. The app says so.
 */
export class Precession {
  readonly tMax: number;
  constructor(private mats: number[][], private dt: number) {
    this.tMax = (mats.length - 1) * dt;
  }
  /** Rotation J2000 -> mean equator & equinox of date. `t` = years after J2000. */
  at(t: number): M3 {
    if (t <= 0) return this.mats[0];
    if (t <= this.tMax) {
      const x = t / this.dt;
      const i = Math.min(Math.floor(x), this.mats.length - 2);
      const f = x - i;
      const a = this.mats[i], b = this.mats[i + 1];
      return orthonormalize(a.map((v, k) => v + (b[k] - v) * f));
    }
    return this.mats[this.mats.length - 1];
  }
  valid(t: number): boolean {
    return t <= this.tMax;
  }
}

/** J2000 equatorial -> local horizon (east, north, up). */
export function eqToHorizon(P: M3, latRad: number, theta: number): M3 {
  const c = Math.cos(theta), s = Math.sin(theta);
  const Rz: M3 = [c, s, 0, -s, c, 0, 0, 0, 1];
  const sp = Math.sin(latRad), cp = Math.cos(latRad);
  const L: M3 = [0, 1, 0, -sp, 0, cp, cp, 0, sp];
  return mul(L, mul(Rz, P));
}

/** RA (of date) of the J2000 equinox direction. Used to cancel the precession spin. */
export function equinoxDrift(P: M3): number {
  return Math.atan2(P[3], P[0]);
}

/** Horizon (ENU) -> camera frame. Rows: right, up, forward. */
export function horizonToCamera(az: number, alt: number): M3 {
  const ca = Math.cos(alt), sa = Math.sin(alt), cz = Math.cos(az), sz = Math.sin(az);
  const f: V3 = [sz * ca, cz * ca, sa];
  const r: V3 = [cz, -sz, 0];
  const u: V3 = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
  return [...r, ...u, ...f];
}

export function altAz(h: V3): { alt: number; az: number } {
  return { alt: Math.asin(Math.max(-1, Math.min(1, h[2]))), az: Math.atan2(h[0], h[1]) };
}

/** B-V colour index -> perceptual star colour (slightly saturated for display). */
export function bvToRgb(bv: number): V3 {
  bv = Math.max(-0.4, Math.min(2.0, bv));
  const T = 4600 * (1 / (0.92 * bv + 1.7) + 1 / (0.92 * bv + 0.62));
  const t = T / 100;
  let r: number, g: number, b: number;
  if (t <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(t) - 161.1195681661;
    b = t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(t - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(t - 60, -0.0755148492);
    b = 255;
  }
  const c = [r, g, b].map((x) => Math.max(0, Math.min(255, x)) / 255) as V3;
  // Boost saturation around the mean so colours read clearly against the dark sky.
  const m = (c[0] + c[1] + c[2]) / 3;
  const sat = 1.55;
  const out = c.map((x) => Math.max(0, m + (x - m) * sat)) as V3;
  const mx = Math.max(...out);
  return out.map((x) => x / mx) as V3;
}

export function fmtYears(t: number): string {
  if (t < 1) return "Now";
  if (t < 1e6) return `${Math.round(t).toLocaleString("en-US")} years`;
  return `${(t / 1e6).toFixed(t < 1e7 ? 2 : 1)} million years`;
}

export { DEG };
