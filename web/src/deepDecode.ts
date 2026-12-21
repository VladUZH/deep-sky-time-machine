// Decoding of deep-time chapter files (format DST5). Pure data, no three.js: runs in a Web Worker so a
// 4-5 MB file never freezes the page.

export const NEVER = 1e12;

/** Per-star evolution (M3): leaves the main sequence at tPost, dies at tDeath (years from now). */
export interface Evolution {
  tPost: Float32Array;
  tDeath: Float32Array;
  dmag: Float32Array; // change in absolute magnitude once evolved
  bvPost: Float32Array; // colour once evolved (NaN = unchanged)
  sn: Uint8Array; // 1 = dies as a supernova
}

export function emptyEvolution(n: number): Evolution {
  return {
    tPost: new Float32Array(n).fill(NEVER),
    tDeath: new Float32Array(n).fill(NEVER),
    dmag: new Float32Array(n),
    bvPost: new Float32Array(n).fill(NaN),
    sn: new Uint8Array(n),
  };
}

export const TEX_W = 4096;

export interface DecodedChapter {
  frames: number[]; // years from now
  n: number;
  id: Int32Array;
  absmag: Float32Array;
  ci: Float32Array;
  first: Uint8Array;
  count: Uint8Array;
  flags: Uint8Array;
  base: Uint32Array;
  keys: Float32Array;
  evo: Evolution;
  tex: Float32Array; // GPU copy, TEX_W x texH RGBA
  texH: number;
}

export function decodeChapter(buf: ArrayBuffer): DecodedChapter {
    const dv = new DataView(buf);
    const magic = String.fromCharCode(...new Uint8Array(buf, 0, 4));
    if (magic !== "DST5") throw new Error(`unknown deep-time format ${magic}`);
    const n = dv.getUint32(4, true), F = dv.getUint32(8, true);
    
    let o = 12;
    const frames = Array.from(new Float32Array(buf, o, F), (f) => f * 1e6);
    o += 4 * F;
    const id = new Int32Array(buf.slice(o, o + 4 * n));
    o += 4 * n;
    const pscale = new Float32Array(buf, o, n);
    o += 4 * n;
    const vscale = new Float32Array(buf, o, n);
    o += 4 * n;
    const am = new Int16Array(buf.slice(o, o + 2 * n));
    o += 2 * n;
    const cq = new Int16Array(buf.slice(o, o + 2 * n));
    o += 2 * n;
    const first = new Uint8Array(buf.slice(o, o + n));
    o += n;
    const count = new Uint8Array(buf.slice(o, o + n));
    o += n;
    const flags = new Uint8Array(buf.slice(o, o + n));
    o += n;
    const absmag = Float32Array.from(am, (x) => x / 1000);
    const ci = Float32Array.from(cq, (x) => x / 1000);

    const base = new Uint32Array(n);
    let total = 0;
    for (let i = 0; i < n; i++) {
      base[i] = total;
      total += count[i];
    }
    const q = new Int16Array(buf.slice(o, o + total * 12));
    // Evolution block (sparse) after the keyframes.
    const evo = emptyEvolution(n);
    {
      let e = o + total * 12;
      const m = new DataView(buf).getUint32(e, true);
      e += 4;
      const idx = new Uint32Array(buf.slice(e, e + 4 * m));
      e += 4 * m;
      const col = () => {
        const a = new Float32Array(buf.slice(e, e + 4 * m));
        e += 4 * m;
        return a;
      };
      const tp = col(), td = col(), dm = col(), bv = col();
      const sn = new Uint8Array(buf.slice(e, e + m));
      for (let k = 0; k < m; k++) {
        const i = idx[k];
        evo.tPost[i] = tp[k];
        evo.tDeath[i] = td[k];
        evo.dmag[i] = dm[k];
        evo.bvPost[i] = bv[k];
        evo.sn[i] = sn[k];
      }
    }
    const keys = new Float32Array(total * 6);
    for (let i = 0; i < n; i++) {
      const ps = pscale[i], vs = vscale[i];
      for (let k = base[i], e = k + count[i]; k < e; k++) {
        const j = k * 6;
        keys[j] = q[j] * ps;
        keys[j + 1] = q[j + 1] * ps;
        keys[j + 2] = q[j + 2] * ps;
        keys[j + 3] = q[j + 3] * vs;
        keys[j + 4] = q[j + 4] * vs;
        keys[j + 5] = q[j + 5] * vs;
      }
    }
    // GPU copy: two RGBA texels per key.
    const texels = total * 2;
    const h = Math.max(1, Math.ceil(texels / TEX_W));
    const tex = new Float32Array(TEX_W * h * 4);
    for (let k = 0; k < total; k++) {
      tex.set(keys.subarray(k * 6, k * 6 + 3), k * 8);
      tex.set(keys.subarray(k * 6 + 3, k * 6 + 6), k * 8 + 4);
    }
    return { frames, n, id, absmag, ci, first, count, flags, base, keys, evo, tex, texH: h };
}

/** Every typed-array buffer in a decoded chapter, to transfer (not copy) it out of the worker. */
export function transferables(d: DecodedChapter): ArrayBuffer[] {
  const e = d.evo;
  return [d.id, d.absmag, d.ci, d.first, d.count, d.flags, d.base, d.keys, d.tex, e.tPost, e.tDeath, e.dmag, e.bvPost, e.sn].map(
    (a) => a.buffer as ArrayBuffer,
  );
}
