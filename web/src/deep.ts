// Deep time: stars on orbits integrated through the Galaxy (galpy, see pipeline/build_m2.py).
// Each chapter covers a span of time and holds, per star, Hermite keyframes (position and velocity
// relative to the Sun) for the part of the span in which that star is visible.

import * as THREE from "three";
import { V3 } from "./astro";
import { get, unpackTable } from "./data";

export interface DeepMeta {
  frames: number[];
  chapters: Record<string, { range: [number, number]; frames: number[]; count: number; synthetic: number; keys: number; bytes: number }>;
  sun: { t: number[]; lgc: number[]; z: number[] };
  model: { potential: string; handover_myr: number; calibration: number };
}

export const HANDOVER_YR = 0.5e6;
import { DecodedChapter, emptyEvolution, Evolution, NEVER, TEX_W } from "./deepDecode";
export { emptyEvolution, NEVER };
export type { Evolution };

/** How far a star has evolved at t (0 = as today, 1 = fully a giant), or -1 if it has died. */
export function evoStage(evo: Evolution, i: number, t: number): number {
  if (t > evo.tDeath[i]) return -1;
  const a = evo.tPost[i];
  if (a >= NEVER) return 0;
  const span = Math.max(0.25 * (evo.tDeath[i] - a), 1);
  const x = Math.min(Math.max((t - a) / span, 0), 1);
  return x * x * (3 - 2 * x);
}

/** Evolution of the catalogue (main stars, then faint stars), from stars_evo.bin. */
export async function loadEvolution(nTotal: number): Promise<Evolution> {
  const buf = await get("data/stars_evo.bin").then((r) => r.arrayBuffer());
  const m = new DataView(buf).getUint32(0, true);
  let o = 4;
  const take = <T>(make: (b: ArrayBuffer) => T, bytes: number) => {
    const v = make(buf.slice(o, o + bytes));
    o += bytes;
    return v;
  };
  const idx = take((b) => new Uint32Array(b), 4 * m);
  const tp = take((b) => new Float32Array(b), 4 * m);
  const td = take((b) => new Float32Array(b), 4 * m);
  const dm = take((b) => new Float32Array(b), 4 * m);
  const bv = take((b) => new Float32Array(b), 4 * m);
  const sn = take((b) => new Uint8Array(b), m);
  const evo = emptyEvolution(nTotal);
  for (let k = 0; k < m; k++) {
    const i = idx[k];
    if (i >= nTotal) continue;
    evo.tPost[i] = tp[k];
    evo.tDeath[i] = td[k];
    evo.dmag[i] = dm[k];
    evo.bvPost[i] = bv[k];
    evo.sn[i] = sn[k];
  }
  return evo;
}

/** A supernova: when, where (heliocentric J2000, pc), how bright at peak, and which star. */
export interface Supernova {
  t: number;
  pos: V3;
  peak: number;
  name: string | null;
  id: number; // catalogue index, -1 uncatalogued, -2 statistical
  /** Famous stars: the published estimate behind the timing. */
  ref?: string;
  lo?: number;
  hi?: number;
  basis?: "published" | "derived";
}

export async function loadSupernovae(): Promise<Supernova[]> {
  type Row = [number, number, number, number, number, string | null, number, string?, number?, number?, ("published" | "derived")?];
  const raw = (await get("data/supernovae.json").then((r) => r.json())) as Row[];
  return raw.map(([t, x, y, z, peak, name, id, ref, lo, hi, basis]) => ({ t, pos: [x, y, z], peak, name, id, ref, lo, hi, basis }));
}
export const ID_SYNTHETIC = -2;

export class Chapter {
  readonly frames: number[]; // years from now
  readonly n: number;
  readonly id: Int32Array;
  readonly absmag: Float32Array;
  readonly ci: Float32Array;
  readonly first: Uint8Array;
  readonly count: Uint8Array;
  /** bit 0: statistical star; bit 1: real star whose radial velocity was drawn statistically */
  readonly flags: Uint8Array;
  readonly base: Uint32Array; // index of each star's first stored key
  readonly keys: Float32Array; // 6 floats per key: x y z [pc], vx vy vz [pc/yr]
  readonly evo!: Evolution;
  readonly texture: THREE.DataTexture;
  readonly texW = TEX_W;

  constructor(readonly name: string, readonly range: [number, number], d: DecodedChapter) {
    this.frames = d.frames;
    this.n = d.n;
    this.id = d.id;
    this.absmag = d.absmag;
    this.ci = d.ci;
    this.first = d.first;
    this.count = d.count;
    this.flags = d.flags;
    this.base = d.base;
    this.keys = d.keys;
    this.evo = d.evo;
    this.texture = new THREE.DataTexture(d.tex, TEX_W, d.texH, THREE.RGBAFormat, THREE.FloatType);
    this.texture.minFilter = THREE.NearestFilter;
    this.texture.magFilter = THREE.NearestFilter;
    this.texture.generateMipmaps = false;
    this.texture.needsUpdate = true;
  }

  contains(t: number) {
    return t >= this.range[0] * 1e6 && t <= this.range[1] * 1e6;
  }

  /** Heliocentric position [pc] at t (years from now); false if the star is outside its stored window. */
  pos(i: number, t: number, out: V3): boolean {
    const f = this.frames;
    let k = -1;
    for (let j = 0; j + 1 < f.length; j++)
      if (t >= f[j] && t <= f[j + 1]) {
        k = j;
        break;
      }
    const f0 = this.first[i];
    if (k < f0 || k + 1 > f0 + this.count[i] - 1) return false;
    const a = (this.base[i] + k - f0) * 6, b = a + 6, K = this.keys;
    const h = f[k + 1] - f[k], s = (t - f[k]) / h, s2 = s * s, s3 = s2 * s;
    const h00 = 2 * s3 - 3 * s2 + 1, h10 = (s3 - 2 * s2 + s) * h, h01 = -2 * s3 + 3 * s2, h11 = (s3 - s2) * h;
    for (let c = 0; c < 3; c++) out[c] = h00 * K[a + c] + h10 * K[a + 3 + c] + h01 * K[b + c] + h11 * K[b + 3 + c];
    return true;
  }

  /** Brightest apparent magnitude at any stored keyframe (used to pick which stars get trails). */
  peakMag(i: number): number {
    let best = 99;
    for (let k = this.base[i], e = k + this.count[i]; k < e; k++) {
      const d = Math.max(Math.hypot(this.keys[k * 6], this.keys[k * 6 + 1], this.keys[k * 6 + 2]), 1e-3);
      best = Math.min(best, this.absmag[i] + 5 * Math.log10(d / 10));
    }
    return best;
  }
}

/** Interpolate the Sun's galactic progress (Galactic-centre longitude shift, height above the plane). */
export function sunAt(meta: DeepMeta, tYr: number): { lgc: number; z: number } {
  const t = tYr / 1e6, ts = meta.sun.t;
  if (t <= ts[0]) return { lgc: meta.sun.lgc[0], z: meta.sun.z[0] };
  const k = Math.min(ts.length - 2, Math.floor((t - ts[0]) / (ts[1] - ts[0])));
  const f = Math.min(1, (t - ts[k]) / (ts[k + 1] - ts[k]));
  return {
    lgc: meta.sun.lgc[k] + (meta.sun.lgc[k + 1] - meta.sun.lgc[k]) * f,
    z: meta.sun.z[k] + (meta.sun.z[k + 1] - meta.sun.z[k]) * f,
  };
}

/** Loads chapters on demand and keeps them. */
export class DeepSky {
  private loading = new Map<string, Promise<Chapter>>();
  readonly loaded = new Map<string, Chapter>();
  onLoaded: (c: Chapter) => void = () => {};
  /** A chapter failed to download or decode (it is retried a few seconds later, on the next request). */
  onError: (name: string, e: unknown) => void = () => {};

  constructor(readonly meta: DeepMeta) {}

  static async load(): Promise<DeepSky> {
    const meta = (await get("data/deep_meta.json").then((r) => r.json())) as DeepMeta;
    return new DeepSky(meta);
  }

  /** Chapter name covering t (years from now), or null before the hand-over to orbits. */
  chapterFor(t: number): string | null {
    if (t < HANDOVER_YR) return null;
    for (const [name, c] of Object.entries(this.meta.chapters))
      if (t >= c.range[0] * 1e6 && t <= c.range[1] * 1e6) return name;
    return Object.keys(this.meta.chapters).at(-1)!;
  }

  ensure(name: string): Promise<Chapter> {
    let p = this.loading.get(name);
    if (!p) {
      // "MC": Monte Carlo samples of the bright stars on their orbits, shown alongside chapter B.
      const info = name === "MC" ? { range: [0.5, 10] as [number, number] } : this.meta.chapters[name];
      // Fetch and decode in a worker; only the finished typed arrays come back (transferred, not copied).
      p = new Promise<DecodedChapter>((resolve, reject) => {
        const w = new Worker(new URL("./deepWorker.ts", import.meta.url), { type: "module" });
        w.onmessage = (e: MessageEvent<DecodedChapter | { error: string }>) => {
          w.terminate();
          if ("error" in e.data) reject(new Error(e.data.error));
          else resolve(e.data);
        };
        w.onerror = (e) => (w.terminate(), reject(e));
        w.postMessage(new URL(`data/deep_${name}.bin`, location.href).href);
      }).then((d) => {
        const c = new Chapter(name, info.range, d);
        this.loaded.set(name, c);
        this.onLoaded(c);
        return c;
      });
      this.loading.set(name, p);
      // A failure must not stick: forget it after a pause, so the next request for this era tries again.
      const attempt = p;
      attempt.catch((e) => {
        this.onError(name, e);
        setTimeout(() => this.loading.get(name) === attempt && this.loading.delete(name), 4000);
      });
    }
    return p;
  }

  /** Free a loaded chapter (its GPU texture is released by the renderer). Chapters still loading are left alone. */
  unload(name: string): Chapter | null {
    const c = this.loaded.get(name);
    if (!c) return null;
    this.loaded.delete(name);
    this.loading.delete(name);
    c.texture.dispose();
    return c;
  }

  isLoading(name: string) {
    return this.loading.has(name) && !this.loaded.has(name);
  }
}

/** How fast each catalogue star's direction becomes uncertain (rad/yr), main stars then faint. */
export async function loadSpreadRates(): Promise<Float32Array> {
  const buf = await get("data/stars_sigma.bin").then((r) => r.arrayBuffer());
  const n = new DataView(buf).getUint32(0, true);
  const code = new Uint16Array(buf.slice(4, 4 + 2 * n));
  return Float32Array.from(code, (c) => Math.pow(10, c / 4096 - 16));
}

/** Monte Carlo clouds for the bright stars (straight-line era): K samples per star, sample 0 nominal. */
export interface MonteCarlo {
  n: number;
  K: number;
  idx: Uint32Array; // main catalogue index of each cloud's star
  rate: Float32Array;
  samples: Float32Array; // n*K*8: x y z, vx vy vz, absmag, B-V
}

export async function loadMonteCarlo(): Promise<MonteCarlo> {
  const buf = await get("data/mc_linear.pack").then((r) => r.arrayBuffer());
  const dv = new DataView(buf);
  const n = dv.getUint32(0, true), K = dv.getUint32(4, true);
  let o = 8;
  const idx = new Uint32Array(buf.slice(o, o + 4 * n));
  o += 4 * n;
  const rate = new Float32Array(buf.slice(o, o + 4 * n));
  o += 4 * n;
  return { n, K, idx, rate, samples: unpackTable(new Uint8Array(buf, o)) };
}
