import { V3 } from "./astro";

export interface Constellation {
  abbr: string;
  name: string;
  segs: number[];
}

export interface Meta {
  count: number;
  faintCount: number;
  stride: number;
  hip: number[];
  noRv: number[];
  noPlx: number[];
  gaiaRv: number[];
  names: { i: number; name: string }[];
  constellations: Constellation[];
  precession: { model: string; t0: number; dt: number; mats: number[][] };
}

/** Star catalogue: 8 floats per star (x y z [pc], vx vy vz [pc/yr], absmag, B-V), J2000 equatorial. */
export class Catalog {
  readonly names = new Map<number, string>();
  readonly noRv: Set<number>;
  constructor(readonly meta: Meta, readonly data: Float32Array) {
    for (const n of meta.names) this.names.set(n.i, n.name);
    this.noRv = new Set(meta.noRv);
  }
  get count() {
    return this.meta.count;
  }
  /** Heliocentric position [pc] at `t` years after J2000. */
  pos(i: number, t: number, out: V3 = [0, 0, 0]): V3 {
    const o = i * 8, d = this.data;
    out[0] = d[o] + d[o + 3] * t;
    out[1] = d[o + 1] + d[o + 4] * t;
    out[2] = d[o + 2] + d[o + 5] * t;
    return out;
  }
  mag(i: number, t: number): number {
    const o = i * 8, d = this.data;
    const x = d[o] + d[o + 3] * t, y = d[o + 1] + d[o + 4] * t, z = d[o + 2] + d[o + 5] * t;
    const dist = Math.max(Math.hypot(x, y, z), 1e-3);
    return d[o + 6] + 5 * Math.log10(dist / 10);
  }
  label(i: number): string {
    return this.names.get(i) ?? (this.meta.hip[i] ? `HIP ${this.meta.hip[i]}` : "Unnamed star");
  }
}

/** fetch that fails on an error page instead of handing its HTML to a binary parser. */
export async function get(url: string): Promise<Response> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
  return r;
}

/** Unpack a table of 8 values per row (written by pipeline/pack.py: columns, each as its three upper byte planes). */
export function unpackTable(b: Uint8Array): Float32Array {
  const n = b.length / 24;
  if (!Number.isInteger(n)) throw new Error("star table is incomplete");
  const u = new Uint32Array(n * 8);
  for (let c = 0; c < 8; c++) {
    const lo = c * 3 * n, mid = lo + n, hi = mid + n;
    for (let i = 0; i < n; i++) u[i * 8 + c] = (b[lo + i] << 8) | (b[mid + i] << 16) | (b[hi + i] << 24);
  }
  return new Float32Array(u.buffer);
}

export async function loadCatalog(): Promise<Catalog> {
  const [meta, bin] = await Promise.all([
    get("data/meta.json").then((r) => r.json() as Promise<Meta>),
    get("data/stars.pack").then((r) => r.arrayBuffer()),
  ]);
  return new Catalog(meta, unpackTable(new Uint8Array(bin)));
}

export async function loadFaint(): Promise<Float32Array> {
  const bin = await get("data/stars_faint.pack").then((r) => r.arrayBuffer());
  return unpackTable(new Uint8Array(bin));
}
