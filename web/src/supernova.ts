// Supernovae: a flash when time crosses the explosion (shown slowed down: the real outburst lasts months),
// then an expanding remnant nebula that fades over ~150,000 years.

import * as THREE from "three";
import { V3 } from "./astro";
import { common } from "./shaders";

const MAX = 48;

const vert = /* glsl */ `
${common}
attribute vec3 aDir;     // J2000 direction of the explosion, seen from the Sun
attribute vec2 aCorner;  // quad corner in [-1, 1]
attribute vec4 aP;       // kind (0 flash, 1 remnant), size (px for flash, rad for remnant), intensity, seed
uniform vec2 uRes;
varying vec2 vUv;
varying vec4 vP;
varying float vOcc;
void main() {
  vec3 h = uEq2Hor * aDir;
  vec3 c = uHor2Cam * h;
  if (c.z < -0.25 || aP.z <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec2 ndc = project(c);
  vec2 r = aP.x < 0.5
    ? vec2(aP.y * 2.0 / uRes.x, aP.y * 2.0 / uRes.y)
    : vec2(1.0, uAspect) * aP.y * uScale / (1.0 + c.z);
  gl_Position = vec4(ndc + aCorner * r, 0.0, 1.0);
  vUv = aCorner;
  vP = aP;
  vOcc = asin(clamp(h.z, -1.0, 1.0)) - skyline(atan(h.x, h.y));
}
`;

const frag = /* glsl */ `
varying vec2 vUv;
varying vec4 vP;
varying float vOcc;
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float n2(vec2 x) {
  vec2 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
}
float fbm2(vec2 p) { return 0.5 * n2(p) + 0.3 * n2(p * 2.1 + 3.1) + 0.2 * n2(p * 4.3 + 7.7); }
void main() {
  if (vOcc < 0.0) discard;
  float r = length(vUv);
  if (r > 1.0) discard;
  vec3 col;
  if (vP.x < 0.5) {
    // Flash: blinding core, soft glare, a few long diffraction rays.
    float a = atan(vUv.y, vUv.x) + vP.w;
    float core = exp(-r * r * 500.0) * 3.0;
    float glow = exp(-r * 7.0) * 0.45 + exp(-r * r * 40.0) * 0.6;
    float rays = (pow(abs(cos(a * 2.0)), 160.0) + 0.6 * pow(abs(cos(a * 3.0 + 0.5)), 90.0)) * exp(-r * 2.6) * 0.9;
    col = vec3(0.86, 0.93, 1.0) * (core + glow + rays) * (1.0 - smoothstep(0.8, 1.0, r));
  } else {
    // Remnant: a broken, ragged shell of filaments (like the Veil Nebula): red hydrogen outside, teal oxygen inside.
    vec2 pc = vUv / max(r, 1e-4);
    float n = fbm2(pc * 2.2 + vP.w * 13.0);
    float rr = r + 0.14 * (n - 0.5);
    float shell = exp(-pow((rr - 0.68) / 0.08, 2.0));
    float fil = fbm2(pc * 5.0 + vec2(rr * 16.0) + vP.w * 7.0);
    fil = pow(smoothstep(0.35, 0.9, fil), 1.4);
    float wisps = fbm2(vUv * 7.0 + vP.w * 3.0);
    float broken = smoothstep(0.3, 0.65, fbm2(pc * 1.4 + vP.w * 5.0));
    float inner = exp(-r * r * 5.0) * 0.06 * wisps;
    col = mix(vec3(0.3, 0.8, 0.85), vec3(1.0, 0.3, 0.4), smoothstep(0.45, 0.78, rr))
        * (shell * (0.15 + 1.2 * fil) * (0.25 + 0.75 * broken) + inner) * (1.0 - smoothstep(0.85, 1.0, r));
  }
  gl_FragColor = vec4(col * vP.z, 1.0);
}
`;

export interface SNQuad {
  dir: V3;
  kind: 0 | 1;
  size: number;
  intensity: number;
  seed: number;
}

export class SupernovaLayer {
  private dir = new Float32Array(MAX * 6 * 3);
  private p = new Float32Array(MAX * 6 * 4);
  private g = new THREE.BufferGeometry();
  readonly mesh: THREE.Mesh;

  constructor(shared: Record<string, THREE.IUniform>) {
    const corner = new Float32Array(MAX * 6 * 2);
    const quad = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]];
    for (let q = 0; q < MAX; q++) quad.forEach(([x, y], k) => corner.set([x, y], (q * 6 + k) * 2));
    this.g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(MAX * 6 * 3), 3));
    this.g.setAttribute("aCorner", new THREE.BufferAttribute(corner, 2));
    this.g.setAttribute("aDir", new THREE.BufferAttribute(this.dir, 3).setUsage(THREE.DynamicDrawUsage));
    this.g.setAttribute("aP", new THREE.BufferAttribute(this.p, 4).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: { ...shared },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(this.g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  private shown = 0;
  update(items: SNQuad[]) {
    // Nothing to show and nothing to clear: no upload, no draw.
    this.mesh.visible = items.length > 0;
    if (!items.length && !this.shown) return;
    this.shown = items.length;
    this.p.fill(0);
    items.slice(0, MAX).forEach((it, q) => {
      for (let k = 0; k < 6; k++) {
        this.dir.set(it.dir, (q * 6 + k) * 3);
        this.p.set([it.kind, it.size, it.intensity, it.seed], (q * 6 + k) * 4);
      }
    });
    (this.g.getAttribute("aDir") as THREE.BufferAttribute).needsUpdate = true;
    (this.g.getAttribute("aP") as THREE.BufferAttribute).needsUpdate = true;
  }
}
