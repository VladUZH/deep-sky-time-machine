// Procedural mountain skyline: three silhouette layers (far, middle, near) as a function of azimuth.
// Generated once in JS and uploaded as a texture, so the GPU and the label code agree exactly.

import * as THREE from "three";

const N = 2048;
const SKY_MIN = -4;
const SKY_RANGE = 30;

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Periodic fractal noise on the circle. x in [0, 1). */
function makeNoise(seed: number) {
  const rnd = mulberry32(seed);
  const tables = Array.from({ length: 10 }, (_, o) => Array.from({ length: 4 << o }, () => rnd()));
  const sample = (tab: number[], x: number) => {
    const n = tab.length, p = x * n, i = Math.floor(p), f = p - i;
    const u = f * f * (3 - 2 * f);
    return tab[((i % n) + n) % n] * (1 - u) + tab[(((i + 1) % n) + n) % n] * u;
  };
  return (x: number, base: number, octaves: number, ridged = false, gain = 0.5) => {
    let s = 0, a = 1, tot = 0;
    for (let o = 0; o < octaves; o++) {
      let v = sample(tables[Math.min(base + o, tables.length - 1)], x);
      if (ridged) v = 1 - Math.abs(2 * v - 1);
      s += a * v;
      tot += a;
      a *= gain;
    }
    return s / tot;
  };
}

export interface Skyline {
  texture: THREE.DataTexture;
  /** Altitude (radians) of the highest skyline layer at azimuth `az` (radians, from north through east). */
  altAt(az: number): number;
}

export function makeSkyline(seed = 7): Skyline {
  const noise = makeNoise(seed);
  const far = new Float32Array(N), mid = new Float32Array(N), near = new Float32Array(N);
  const bump = (x: number, c: number, w: number) => {
    let d = Math.abs(x - c);
    d = Math.min(d, 1 - d);
    return Math.exp(-(d * d) / (2 * w * w));
  };
  for (let i = 0; i < N; i++) {
    const x = i / N;
    const envFar = 0.45 + 0.55 * noise(x + 0.13, 0, 2);
    far[i] = 0.6 + 6.5 * Math.pow(noise(x, 2, 7), 1.6) * envFar;
    const envMid = 0.2 + 0.8 * noise(x + 0.5, 0, 2);
    mid[i] = -1.5 + 9.5 * Math.pow(noise(x + 0.37, 3, 7, true, 0.48), 2.1) * envMid;
    // A dramatic near ridge on the west and north-west, low and open toward the south.
    const envNear = 0.15 + 1.15 * bump(x, 0.75, 0.09) + 0.6 * bump(x, 0.04, 0.05) + 0.35 * bump(x, 0.33, 0.04);
    near[i] = -3 + 16 * Math.pow(noise(x + 0.71, 2, 8, true, 0.52), 2.4) * envNear;
  }
  const data = new Uint8Array(N * 4);
  const enc = (deg: number) => Math.max(0, Math.min(255, Math.round(((deg - SKY_MIN) / SKY_RANGE) * 255)));
  for (let i = 0; i < N; i++) {
    data[i * 4] = enc(far[i]);
    data[i * 4 + 1] = enc(mid[i]);
    data[i * 4 + 2] = enc(near[i]);
    data[i * 4 + 3] = 255;
  }
  const texture = new THREE.DataTexture(data, N, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.wrapS = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;

  const dec = (v: number) => (v / 255) * SKY_RANGE + SKY_MIN;
  const altAt = (az: number) => {
    let x = (az / (2 * Math.PI)) % 1;
    if (x < 0) x += 1;
    const p = x * N - 0.5;
    const i0 = ((Math.floor(p) % N) + N) % N, i1 = (i0 + 1) % N, f = p - Math.floor(p);
    let best = 0;
    for (let c = 0; c < 3; c++) {
      const v = dec(data[i0 * 4 + c]) * (1 - f) + dec(data[i1 * 4 + c]) * f;
      best = Math.max(best, v);
    }
    return (best * Math.PI) / 180;
  };
  return { texture, altAt };
}
