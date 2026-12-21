import * as THREE from "three";
import { bvToRgb, M3, V3 } from "./astro";
import { Catalog } from "./data";
import { bakeFrag, bgFrag, bgVert, lineFrag, lineVert, orbitStarVert, orbitTrailVert, starFrag, starVert, trailVert } from "./shaders";
import { Chapter, Evolution, ID_SYNTHETIC, NEVER } from "./deep";
import { SupernovaLayer } from "./supernova";

/** Evolution attributes for stars: (tPost, tDeath, dmag, 0) and evolved colour. */
function evoAttributes(n: number, evo: Evolution | null, at: (k: number) => number, baseColor: (k: number) => V3) {
  const e = new Float32Array(n * 4), c = new Float32Array(n * 3);
  for (let k = 0; k < n; k++) {
    const i = at(k);
    if (evo && i >= 0) {
      e[k * 4] = evo.tPost[i];
      e[k * 4 + 1] = evo.tDeath[i];
      e[k * 4 + 2] = evo.dmag[i];
      c.set(Number.isNaN(evo.bvPost[i]) ? baseColor(k) : bvToRgb(evo.bvPost[i]), k * 3);
    } else {
      e[k * 4] = NEVER;
      e[k * 4 + 1] = NEVER;
      c.set(baseColor(k), k * 3);
    }
  }
  return { e, c };
}
import { Skyline } from "./landscape";

export interface OrbitLayer {
  chapter: Chapter;
  starMat: THREE.ShaderMaterial;
  trailMat: THREE.ShaderMaterial;
  points: THREE.Points;
  trails: THREE.Mesh;
  opacity: number;
}

export interface ViewUniforms {
  eq2hor: M3;
  hor2cam: M3;
  fovH: number; // radians
  timeJ2000: number;
  clock: number;
}

const m3 = (m: M3) => new THREE.Matrix3().set(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8]);

export class SkyRenderer {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.Camera();
  private shared: Record<string, THREE.IUniform>;
  private starMats: THREE.ShaderMaterial[] = [];
  private lineMats: THREE.ShaderMaterial[] = [];
  private bgMat: THREE.ShaderMaterial;
  readonly constellationMat: THREE.ShaderMaterial;
  private maxPoint = 64;

  /** Per-constellation opacity (fades a figure once its shape is no longer recognisable). */
  readonly conAlpha = new Array(96).fill(1);
  private conAlphaUniform = { value: this.conAlpha };
  fade = 0;
  supernovae: SupernovaLayer;
  /** Sky glow from a bright supernova flash (0..1+). */
  flash = 0;
  evolution: Evolution | null = null;
  private linearGeoms: { g: THREE.BufferGeometry; at: (k: number) => number; count: number; col: Float32Array; mcK: number }[] = [];
  /** Uncertainty data: angular spread rate per catalogue star (rad/yr), and which main stars have clouds. */
  spreadRates: Float32Array | null = null;
  mcStars = new Set<number>();
  linearMCReady = 0;
  orbitMCReady = 0;
  cloud = 0;

  private mcAttr(count: number, at: (k: number) => number, mcK: number, flags?: Uint8Array) {
    const a = new Float32Array(count * 2);
    for (let k = 0; k < count; k++) {
      const i = at(k);
      a[k * 2 + 1] = this.spreadRates && i >= 0 ? this.spreadRates[i] : 0;
      if (flags && flags[k] & 8) a[k * 2] = flags[k] & 4 ? 1 : 0;
      else if (mcK > 0) a[k * 2] = k % mcK === 0 ? 1 : 0;
      else a[k * 2] = i >= 0 && this.mcStars.has(i) ? -2 : -1;
    }
    return new THREE.BufferAttribute(a, 2);
  }

  /** Spread rates and Monte Carlo membership arrived (or changed): refresh every star layer. */
  applyUncertainty(rates: Float32Array | null, mcStars?: Set<number>) {
    if (rates) this.spreadRates = rates;
    if (mcStars) this.mcStars = mcStars;
    for (const L of this.linearGeoms) L.g.setAttribute("aMC", this.mcAttr(L.count, L.at, L.mcK));
    for (const O of this.orbitLayers) {
      const ch = O.chapter;
      O.points.geometry.setAttribute("aMC", this.mcAttr(ch.n, (k) => ch.id[k], 0, ch.flags));
    }
  }
  private segGeoms: { g: THREE.BufferGeometry; segs: number[]; per: number }[] = [];
  /** Line and trail meshes whose material has a uAlpha: skipped entirely while that is (all but) zero. */
  private alphaMeshes: THREE.Mesh[] = [];
  private linearPoints: THREE.Points[] = [];
  private trailGeom: { g: THREE.BufferGeometry; idx: number[]; verts: number } | null = null;

  /** Catalogue evolution arrived: update straight-line stars, constellation lines and trails. */
  applyEvolution(evo: Evolution) {
    this.evolution = evo;
    for (const L of this.linearGeoms) {
      const ev = evoAttributes(L.count, evo, L.at, (k) => [L.col[k * 3], L.col[k * 3 + 1], L.col[k * 3 + 2]]);
      L.g.setAttribute("aEvo", new THREE.BufferAttribute(ev.e, 4));
      L.g.setAttribute("aColEvo", new THREE.BufferAttribute(ev.c, 3));
    }
    for (const S of this.segGeoms) {
      const a = S.g.getAttribute("aDeathA") as THREE.BufferAttribute, b = S.g.getAttribute("aDeathB") as THREE.BufferAttribute;
      for (let s = 0; s < S.segs.length / 2; s++) {
        (a.array as Float32Array).fill(evo.tDeath[S.segs[s * 2]], s * S.per, (s + 1) * S.per);
        (b.array as Float32Array).fill(evo.tDeath[S.segs[s * 2 + 1]], s * S.per, (s + 1) * S.per);
      }
      a.needsUpdate = true;
      b.needsUpdate = true;
    }
    if (this.trailGeom) {
      const a = this.trailGeom.g.getAttribute("aDeath") as THREE.BufferAttribute;
      this.trailGeom.idx.forEach((i, k) => (a.array as Float32Array).fill(evo.tDeath[i], k * this.trailGeom!.verts, (k + 1) * this.trailGeom!.verts));
      a.needsUpdate = true;
    }
  }
  readonly linearStarMats: THREE.ShaderMaterial[] = [];
  readonly orbitLayers: OrbitLayer[] = [];
  /** Opacity of the straight-line star layers, and the brightest magnitude they still draw. */
  linearOpacity = 1;
  linearTrails = 1;
  linearMagMin = -99;
  /** Real stars fainter than this are left to the straight-line layers while those are still shown. */
  orbitRealMagMax = 99;
  lgc = 0;
  bshift = 0;
  trailMat: THREE.ShaderMaterial | null = null;
  trailSpan = 0;
  trailOpacity = 0;
  conDim = 1;
  highlightMat: THREE.ShaderMaterial | null = null;
  highlight = 0;
  /** Tonight's constellation figures, frozen in time: shown while comparing with the present. */
  ghostMat: THREE.ShaderMaterial | null = null;
  ghost = 0;
  /** A single frozen figure (the film compares the Big Dipper alone). */
  ghostOneMat: THREE.ShaderMaterial | null = null;
  ghostOne = 0;
  private ghostOneWidth = 2.0;
  private ghostOneAlpha = 1.2;
  setGhostOneStyle(widthCss: number, alpha: number) {
    this.ghostOneWidth = widthCss;
    this.ghostOneAlpha = alpha;
  }
  /** Faintest magnitude that draws a trail (comparing shows only the stars you can follow). */
  trailLim = 99;
  trailTaper = 1;
  milkyWay = 1;
  linesOpacity = 1;

  constructor(canvas: HTMLCanvasElement, skyline: Skyline) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(this.pixelRatio());
    this.renderer.autoClear = true;
    this.renderer.setClearColor(0x000000, 1);
    const gl = this.renderer.getContext();
    const range = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) as Float32Array;
    this.maxPoint = Math.min(range[1], 160);

    // Uniform objects shared by reference across all materials.
    this.shared = {
      uEq2Hor: { value: new THREE.Matrix3() },
      uHor2Cam: { value: new THREE.Matrix3() },
      uScale: { value: 1 },
      uAspect: { value: 1 },
      uSkyline: { value: skyline.texture },
      uTime: { value: 0 },
      uClock: { value: 0 },
      uFade: { value: 0 },
      uRes: { value: new THREE.Vector2(1, 1) },
      uCloud: { value: 0 },
      uCloudK: { value: 24 },
    };

    this.bgMat = new THREE.ShaderMaterial({
      vertexShader: bgVert,
      fragmentShader: bgFrag,
      uniforms: {
        ...this.shared,
        uMilkyWay: { value: 1 },
        uMilkyWayTex: { value: this.bakeMilkyWay() },
        uLgc: { value: 0 },
        uBshift: { value: 0 },
        uGlowAz: { value: (290 * Math.PI) / 180 },
        uFlash: { value: 0 },
      },
      depthTest: false,
      depthWrite: false,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.bgMat);
    quad.frustumCulled = false;
    quad.renderOrder = 0;
    this.scene.add(quad);

    this.supernovae = new SupernovaLayer(this.shared);
    this.scene.add(this.supernovae.mesh);

    this.constellationMat = this.makeLineMaterial({
      color: new THREE.Color(0.62, 0.74, 1.0),
      warn: new THREE.Color(1.0, 0.62, 0.38),
      alpha: 0.42,
      width: 1.25,
      gap: 0.9,
      tear: 1,
    });

    this.resize();
  }

  /**
   * The Milky Way model is static in galactic coordinates, so we evaluate its (expensive) noise
   * once into a texture instead of per pixel per frame.
   */
  /**
   * The Milky Way texture is baked in tiles, one per frame. A single 8-megapixel draw of this noise shader
   * can take seconds on a weak GPU, and Windows resets a GPU that is busy for ~2 s in one go.
   */
  private bakeMilkyWay(): THREE.Texture {
    const W = 4096, H = 2048, TX = 8, TY = 4;
    const rt = new THREE.WebGLRenderTarget(W, H, {
      type: THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: false,
      depthBuffer: false,
    });
    rt.texture.wrapS = THREE.RepeatWrapping;
    rt.texture.wrapT = THREE.ClampToEdgeWrapping;
    const mat = new THREE.ShaderMaterial({
      vertexShader: bgVert,
      fragmentShader: bakeFrag,
      uniforms: { uGain: { value: 0.42 }, uTile: { value: new THREE.Vector4(0, 0, 1, 1) } },
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
    quad.frustumCulled = false;
    const scene = new THREE.Scene();
    scene.add(quad);
    const tiles: [number, number][] = [];
    for (let y = 0; y < TY; y++) for (let x = 0; x < TX; x++) tiles.push([x, y]);
    // Bake the bright Galactic centre band first (middle rows), so the visible part appears soonest.
    tiles.sort((a, b) => Math.abs(a[1] + 0.5 - TY / 2) - Math.abs(b[1] + 0.5 - TY / 2));
    // Clear once so unbaked tiles read as empty sky, not garbage.
    this.renderer.setRenderTarget(rt);
    this.renderer.clear();
    this.renderer.setRenderTarget(null);
    this.bakeStep = () => {
      const tile = tiles.shift();
      if (!tile) {
        mat.dispose();
        quad.geometry.dispose();
        this.bakeStep = null;
        return;
      }
      const [x, y] = tile, w = W / TX, h = H / TY;
      mat.uniforms.uTile.value.set(x / TX, y / TY, 1 / TX, 1 / TY);
      rt.viewport.set(x * w, y * h, w, h);
      rt.scissor.set(x * w, y * h, w, h); // auto-clear must not wipe tiles already baked
      rt.scissorTest = true;
      this.renderer.setRenderTarget(rt);
      this.renderer.render(scene, this.camera);
      this.renderer.setRenderTarget(null);
    };
    return rt.texture;
  }
  private bakeStep: (() => void) | null = null;
  /** True once the Milky Way texture is fully baked. */
  get baked() {
    return this.bakeStep === null;
  }

  /** Device pixel ratio within a pixel budget, so 5K screens do not render 15 MP every frame. */
  private pixelRatio() {
    // Quality 0: full detail. 1: lower resolution. 2: lower still (and no faint texture or clouds, see setQuality).
    const budget = [7e6, 3.5e6, 2.2e6][this.quality], maxDpr = [2, 1.5, 1][this.quality];
    const css = window.innerWidth * window.innerHeight;
    return Math.max(1, Math.min(window.devicePixelRatio, maxDpr, Math.sqrt(budget / css)));
  }

  /** Adaptive quality for slow machines: only ever applied when frames are measurably too slow. */
  quality = 0;
  private roleLayers = new Map<string, THREE.Points>();
  setQuality(q: number) {
    this.quality = Math.max(0, Math.min(2, q));
    this.resize(); // which layers are drawn at this level is decided in render()
  }

  makeLineMaterial(o: { color: THREE.Color; warn: THREE.Color; alpha: number; width: number; gap: number; tear: number }) {
    const pr = this.renderer.getPixelRatio();
    const mat = new THREE.ShaderMaterial({
      vertexShader: lineVert,
      fragmentShader: lineFrag,
      uniforms: {
        ...this.shared,
        uWidth: { value: o.width * pr + 2 },
        uGap: { value: (o.gap * Math.PI) / 180 },
        uAlpha: { value: o.alpha },
        uColor: { value: o.color },
        uWarn: { value: o.warn },
        uTear: { value: o.tear },
        uConAlpha: this.conAlphaUniform,
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    mat.userData.baseAlpha = o.alpha;
    mat.userData.widthCss = o.width;
    this.lineMats.push(mat);
    return mat;
  }

  /**
   * Straight-line stars. `owner` maps each entry to its catalogue index (default offset + k); `mcK` > 0 marks a
   * Monte Carlo layer whose entries come in groups of mcK samples (the first of each group is nominal).
   */
  addStars(data: Float32Array, count: number, opts: { lim: number; offset: number; owner?: Uint32Array; mcK?: number; role?: "faint" | "mc" }) {
    const at = opts.owner ? (k: number) => opts.owner![Math.floor(k / (opts.mcK || 1))] : (k: number) => opts.offset + k;
    const mcK = opts.mcK ?? 0;
    const pos = new Float32Array(count * 3), vel = new Float32Array(count * 3);
    const abs = new Float32Array(count), col = new Float32Array(count * 3), seed = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const o = i * 8;
      pos.set([data[o], data[o + 1], data[o + 2]], i * 3);
      vel.set([data[o + 3], data[o + 4], data[o + 5]], i * 3);
      abs[i] = data[o + 6];
      col.set(bvToRgb(data[o + 7]), i * 3);
      seed[i] = (Math.sin(i * 78.233) * 43758.5453) % 1;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("aPos", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("aVel", new THREE.BufferAttribute(vel, 3));
    g.setAttribute("aAbs", new THREE.BufferAttribute(abs, 1));
    g.setAttribute("aColor", new THREE.BufferAttribute(col, 3));
    g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
    const ev = evoAttributes(count, this.evolution, at, (k) => [col[k * 3], col[k * 3 + 1], col[k * 3 + 2]]);
    g.setAttribute("aEvo", new THREE.BufferAttribute(ev.e, 4));
    g.setAttribute("aColEvo", new THREE.BufferAttribute(ev.c, 3));
    g.setAttribute("aMC", this.mcAttr(count, at, mcK));
    this.linearGeoms.push({ g, at, count, col, mcK });
    // `position` is required by three for draw counts; the shader ignores it.
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.ShaderMaterial({
      vertexShader: starVert,
      fragmentShader: starFrag,
      uniforms: {
        ...this.shared,
        uLim: { value: opts.lim },
        uPx: { value: this.renderer.getPixelRatio() },
        uMaxPoint: { value: this.maxPoint },
        uMagMin: { value: -99 },
        uMagMax: { value: 99 },
        uLayer: { value: 1 },
        uMCReady: { value: 0 },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
    });
    mat.userData.baseLim = opts.lim;
    const pts = new THREE.Points(g, mat);
    pts.frustumCulled = false;
    pts.renderOrder = 2;
    this.scene.add(pts);
    this.starMats.push(mat);
    this.linearStarMats.push(mat);
    this.linearPoints.push(pts);
    if (opts.role) this.roleLayers.set(opts.role, pts);
  }

  /** Stars of one deep-time chapter, moving along their integrated orbits (plus trails for bright ones). */
  addOrbitLayer(ch: Chapter): OrbitLayer {
    const n = ch.n;
    const base = new Float32Array(n), first = new Float32Array(n), count = new Float32Array(n);
    const abs = new Float32Array(n), col = new Float32Array(n * 3), seed = new Float32Array(n), syn = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      base[i] = ch.base[i] * 2;
      first[i] = ch.first[i];
      count[i] = ch.count[i];
      abs[i] = ch.absmag[i];
      col.set(bvToRgb(ch.ci[i]), i * 3);
      seed[i] = Math.abs((Math.sin((i + n) * 78.233) * 43758.5453) % 1);
      syn[i] = ch.id[i] === ID_SYNTHETIC ? 1 : 0;
    }
    const frames = new Array(16).fill(1e12);
    ch.frames.forEach((f, k) => (frames[k] = f));
    const orbitUniforms = {
      uKeys: { value: ch.texture },
      uKeysW: { value: ch.texW },
      uFrames: { value: frames },
      uNF: { value: ch.frames.length },
      uT: { value: 0 },
    };
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute("aBase", new THREE.BufferAttribute(base, 1));
    g.setAttribute("aFirst", new THREE.BufferAttribute(first, 1));
    g.setAttribute("aCount", new THREE.BufferAttribute(count, 1));
    g.setAttribute("aAbs", new THREE.BufferAttribute(abs, 1));
    g.setAttribute("aColor", new THREE.BufferAttribute(col, 3));
    g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
    g.setAttribute("aSyn", new THREE.BufferAttribute(syn, 1));
    const ev = evoAttributes(n, ch.evo, (k) => k, (k) => [col[k * 3], col[k * 3 + 1], col[k * 3 + 2]]);
    g.setAttribute("aEvo", new THREE.BufferAttribute(ev.e, 4));
    g.setAttribute("aColEvo", new THREE.BufferAttribute(ev.c, 3));
    g.setAttribute("aMC", this.mcAttr(n, (k) => ch.id[k], 0, ch.flags));
    const mat = new THREE.ShaderMaterial({
      vertexShader: orbitStarVert,
      fragmentShader: starFrag,
      uniforms: {
        ...this.shared,
        ...orbitUniforms,
        uLim: { value: 6.4 },
        uPx: { value: this.renderer.getPixelRatio() },
        uMaxPoint: { value: this.maxPoint },
        uMagMin: { value: -99 },
        uMagMax: { value: 99 },
        uLayer: { value: 0 },
        uMCReady: { value: 0 },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
    });
    mat.userData.baseLim = 6.4;
    const pts = new THREE.Points(g, mat);
    pts.frustumCulled = false;
    pts.renderOrder = 2;
    this.scene.add(pts);
    this.starMats.push(mat);

    // Trails for the stars that get bright enough to follow.
    const bright: number[] = [];
    // (Monte Carlo samples get no trails: their nominal star in chapter B already has one.)
    if (ch.name !== "MC") for (let i = 0; i < n; i++) if (ch.peakMag(i) < 4.8) bright.push(i);
    const SUB = 12, verts = bright.length * SUB * 6;
    const tb = new Float32Array(verts), tf = new Float32Array(verts), tc = new Float32Array(verts), ta = new Float32Array(verts);
    const tcol = new Float32Array(verts * 3), F = new Float32Array(verts), Fo = new Float32Array(verts), S = new Float32Array(verts);
    const tdeath = new Float32Array(verts);
    let v = 0;
    for (const i of bright) {
      const c = bvToRgb(ch.ci[i]);
      tdeath.fill(ch.evo.tDeath[i], v, v + SUB * 6);
      for (let k = 0; k < SUB; k++) {
        const f0 = k / SUB, f1 = (k + 1) / SUB;
        for (const [f, fo, sd] of [[f0, f1, -1], [f0, f1, 1], [f1, f0, -1], [f1, f0, -1], [f0, f1, 1], [f1, f0, 1]]) {
          tb[v] = base[i];
          tf[v] = first[i];
          tc[v] = count[i];
          ta[v] = abs[i];
          tcol.set(c, v * 3);
          F[v] = f;
          Fo[v] = fo;
          S[v] = sd;
          v++;
        }
      }
    }
    const tg = new THREE.BufferGeometry();
    tg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(verts * 3), 3));
    tg.setAttribute("aBase", new THREE.BufferAttribute(tb, 1));
    tg.setAttribute("aFirst", new THREE.BufferAttribute(tf, 1));
    tg.setAttribute("aCount", new THREE.BufferAttribute(tc, 1));
    tg.setAttribute("aAbs", new THREE.BufferAttribute(ta, 1));
    tg.setAttribute("aColor", new THREE.BufferAttribute(tcol, 3));
    tg.setAttribute("aF", new THREE.BufferAttribute(F, 1));
    tg.setAttribute("aFo", new THREE.BufferAttribute(Fo, 1));
    tg.setAttribute("aSide", new THREE.BufferAttribute(S, 1));
    tg.setAttribute("aDeath", new THREE.BufferAttribute(tdeath, 1));
    const pr = this.renderer.getPixelRatio();
    const tmat = new THREE.ShaderMaterial({
      vertexShader: orbitTrailVert,
      fragmentShader: lineFrag,
      uniforms: {
        ...this.shared,
        ...orbitUniforms,
        uSpan: { value: 0 },
        uWidth: { value: 1.6 * pr + 2 },
        uAlpha: { value: 0 },
        uLim: { value: 99 },
        uTaper: { value: 1 },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const tmesh = new THREE.Mesh(tg, tmat);
    tmesh.frustumCulled = false;
    tmesh.renderOrder = 1;
    this.scene.add(tmesh);
    const layer: OrbitLayer = { chapter: ch, starMat: mat, trailMat: tmat, opacity: 0, points: pts, trails: tmesh };
    this.orbitLayers.push(layer);
    return layer;
  }

  /** Constellation figures: each segment is subdivided so it curves correctly in the stereographic view. */
  addConstellations(cat: Catalog) {
    const segs: number[] = [], conOf: number[] = [];
    cat.meta.constellations.forEach((c, ci) => {
      segs.push(...c.segs);
      for (let k = 0; k < c.segs.length / 2; k++) conOf.push(ci);
    });
    this.addSegments(cat, segs, this.constellationMat, 10, 3, conOf);
  }

  /** Constellation figures as they are tonight, frozen at time tJ (a golden outline for comparing). */
  addGhostConstellations(cat: Catalog, tJ: number, only?: number[]) {
    const mat = this.makeLineMaterial({
      color: new THREE.Color(1.0, 0.8, 0.5), warn: new THREE.Color(1.0, 0.8, 0.5), alpha: 0.8, width: 1.3, gap: 0.9, tear: 0,
    });
    this.lineMats.splice(this.lineMats.indexOf(mat), 1); // its own opacity, not the lines toggle
    mat.uniforms.uTime = { value: tJ }; // its own clock: never moves
    const segs: number[] = [];
    if (only) segs.push(...only);
    else for (const c of cat.meta.constellations) segs.push(...c.segs);
    if (only) this.ghostOneMat = mat;
    else this.ghostMat = mat;
    this.addSegments(cat, segs, mat, 10, 2, undefined, false);
  }

  /** A bright asterism drawn over the constellation lines (used by the intro). */
  addHighlight(cat: Catalog, segs: number[]) {
    this.highlightMat = this.makeLineMaterial({
      color: new THREE.Color(1.0, 0.86, 0.62), warn: new THREE.Color(1.0, 0.55, 0.35), alpha: 0.85, width: 2.0, gap: 1.1, tear: 0,
    });
    this.addSegments(cat, segs, this.highlightMat, 10, 4);
  }

  /** Motion trails for the given stars (bright or nearby ones: the stars whose motion you can follow). */
  addTrails(cat: Catalog, idx: number[]) {
    const SUB = 12;
    const verts = idx.length * SUB * 6;
    const P = new Float32Array(verts * 3), V = new Float32Array(verts * 3), C = new Float32Array(verts * 3);
    const A = new Float32Array(verts), F = new Float32Array(verts), Fo = new Float32Array(verts), S = new Float32Array(verts);
    const d = cat.data;
    let v = 0;
    for (const i of idx) {
      const o = i * 8;
      const col = bvToRgb(d[o + 7]);
      for (let k = 0; k < SUB; k++) {
        const f0 = k / SUB, f1 = (k + 1) / SUB;
        for (const [f, fo, sd] of [[f0, f1, -1], [f0, f1, 1], [f1, f0, -1], [f1, f0, -1], [f0, f1, 1], [f1, f0, 1]]) {
          P.set([d[o], d[o + 1], d[o + 2]], v * 3);
          V.set([d[o + 3], d[o + 4], d[o + 5]], v * 3);
          C.set(col, v * 3);
          A[v] = d[o + 6];
          F[v] = f;
          Fo[v] = fo;
          S[v] = sd;
          v++;
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(P, 3));
    g.setAttribute("aPos", new THREE.BufferAttribute(P, 3));
    g.setAttribute("aVel", new THREE.BufferAttribute(V, 3));
    g.setAttribute("aColor", new THREE.BufferAttribute(C, 3));
    g.setAttribute("aAbs", new THREE.BufferAttribute(A, 1));
    g.setAttribute("aF", new THREE.BufferAttribute(F, 1));
    g.setAttribute("aFo", new THREE.BufferAttribute(Fo, 1));
    g.setAttribute("aSide", new THREE.BufferAttribute(S, 1));
    const death = new Float32Array(verts).fill(NEVER);
    g.setAttribute("aDeath", new THREE.BufferAttribute(death, 1));
    this.trailGeom = { g, idx, verts: SUB * 6 };
    const pr = this.renderer.getPixelRatio();
    this.trailMat = new THREE.ShaderMaterial({
      vertexShader: trailVert,
      fragmentShader: lineFrag,
      uniforms: {
        ...this.shared,
        uSpan: { value: 0 },
        uWidth: { value: 1.6 * pr + 2 },
        uAlpha: { value: 0 },
        uLim: { value: 99 },
        uTaper: { value: 1 },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.trailMat.userData.widthCss = 1.6;
    const mesh = new THREE.Mesh(g, this.trailMat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    this.scene.add(mesh);
    this.alphaMeshes.push(mesh);
  }

  /** Remove a chapter's stars and trails and free their GPU buffers. */
  removeOrbitLayer(ch: Chapter) {
    const k = this.orbitLayers.findIndex((L) => L.chapter === ch);
    if (k < 0) return;
    const L = this.orbitLayers[k];
    for (const obj of [L.points, L.trails]) {
      this.scene.remove(obj);
      obj.geometry.dispose();
      (obj.material as THREE.Material).dispose();
    }
    this.starMats.splice(this.starMats.indexOf(L.starMat), 1);
    this.orbitLayers.splice(k, 1);
  }

  /** Static polyline in J2000 directions (e.g. the path of the precessing pole). */
  addPolyline(points: V3[], mat: THREE.ShaderMaterial) {
    const fake = new Float32Array(points.length * 8);
    points.forEach((p, i) => fake.set([p[0] * 1000, p[1] * 1000, p[2] * 1000, 0, 0, 0, -30, 0], i * 8));
    const segs: number[] = [];
    for (let i = 0; i + 1 < points.length; i++) segs.push(i, i + 1);
    const cat = { data: fake } as unknown as Catalog;
    return this.addSegments(cat, segs, mat, 1, 1, undefined, false);
  }

  private addSegments(cat: Catalog, segs: number[], mat: THREE.ShaderMaterial, sub: number, order: number, conOf?: number[], catalogued = true) {
    const nSeg = segs.length / 2;
    const verts = nSeg * sub * 6;
    const A = new Float32Array(verts * 3), VA = new Float32Array(verts * 3);
    const B = new Float32Array(verts * 3), VB = new Float32Array(verts * 3);
    const con = new Float32Array(verts).fill(-1);
    const absA = new Float32Array(verts), absB = new Float32Array(verts);
    const rest = new Float32Array(verts), F = new Float32Array(verts), Fo = new Float32Array(verts), side = new Float32Array(verts);
    const d = cat.data;
    let v = 0;
    for (let s = 0; s < nSeg; s++) {
      const a = segs[s * 2] * 8, b = segs[s * 2 + 1] * 8;
      const pa: V3 = [d[a], d[a + 1], d[a + 2]], pb: V3 = [d[b], d[b + 1], d[b + 2]];
      const na = Math.hypot(...pa), nb = Math.hypot(...pb);
      const dot = (pa[0] * pb[0] + pa[1] * pb[1] + pa[2] * pb[2]) / (na * nb);
      const ang = Math.acos(Math.max(-1, Math.min(1, dot)));
      for (let k = 0; k < sub; k++) {
        const f0 = k / sub, f1 = (k + 1) / sub;
        // Two triangles: (f0,-) (f0,+) (f1,-) / (f1,-) (f0,+) (f1,+)
        const quad: [number, number, number][] = [
          [f0, f1, -1], [f0, f1, 1], [f1, f0, -1],
          [f1, f0, -1], [f0, f1, 1], [f1, f0, 1],
        ];
        for (const [f, fo, sd] of quad) {
          A.set(pa, v * 3);
          B.set(pb, v * 3);
          VA.set([d[a + 3], d[a + 4], d[a + 5]], v * 3);
          VB.set([d[b + 3], d[b + 4], d[b + 5]], v * 3);
          rest[v] = ang;
          absA[v] = d[a + 6];
          absB[v] = d[b + 6];
          if (conOf) con[v] = conOf[s];
          F[v] = f;
          Fo[v] = fo;
          side[v] = sd;
          v++;
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(A, 3));
    g.setAttribute("aA", new THREE.BufferAttribute(A, 3));
    g.setAttribute("aVA", new THREE.BufferAttribute(VA, 3));
    g.setAttribute("aB", new THREE.BufferAttribute(B, 3));
    g.setAttribute("aVB", new THREE.BufferAttribute(VB, 3));
    g.setAttribute("aRest", new THREE.BufferAttribute(rest, 1));
    g.setAttribute("aF", new THREE.BufferAttribute(F, 1));
    g.setAttribute("aFo", new THREE.BufferAttribute(Fo, 1));
    g.setAttribute("aSide", new THREE.BufferAttribute(side, 1));
    g.setAttribute("aCon", new THREE.BufferAttribute(con, 1));
    g.setAttribute("aAbsA", new THREE.BufferAttribute(absA, 1));
    g.setAttribute("aAbsB", new THREE.BufferAttribute(absB, 1));
    g.setAttribute("aDeathA", new THREE.BufferAttribute(new Float32Array(verts).fill(NEVER), 1));
    g.setAttribute("aDeathB", new THREE.BufferAttribute(new Float32Array(verts).fill(NEVER), 1));
    if (catalogued) this.segGeoms.push({ g, segs, per: sub * 6 });
    const mesh = new THREE.Mesh(g, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    this.scene.add(mesh);
    this.alphaMeshes.push(mesh);
    return mesh;
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    const pr = this.pixelRatio();
    if (pr !== this.renderer.getPixelRatio()) {
      this.renderer.setPixelRatio(pr);
      for (const m of this.starMats) m.uniforms.uPx.value = pr;
      for (const m of this.lineMats) m.uniforms.uWidth.value = (m.userData.widthCss as number) * pr + 2;
      if (this.trailMat) this.trailMat.uniforms.uWidth.value = 1.6 * pr + 2;
      for (const L of this.orbitLayers) L.trailMat.uniforms.uWidth.value = 1.6 * pr + 2;
    }
    this.renderer.setSize(w, h, false);
    const buf = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    (this.shared.uRes.value as THREE.Vector2).copy(buf);
    this.shared.uAspect.value = w / h;
  }

  render(v: ViewUniforms) {
    if (this.bakeStep) this.bakeStep(); // one Milky Way tile per frame until done
    (this.shared.uEq2Hor.value as THREE.Matrix3).copy(m3(v.eq2hor));
    (this.shared.uHor2Cam.value as THREE.Matrix3).copy(m3(v.hor2cam));
    this.shared.uScale.value = 1 / Math.tan(v.fovH / 4);
    this.shared.uTime.value = v.timeJ2000;
    this.shared.uClock.value = v.clock;
    this.shared.uFade.value = this.fade;
    this.bgMat.uniforms.uMilkyWay.value = this.milkyWay;
    this.bgMat.uniforms.uLgc.value = this.lgc;
    this.bgMat.uniforms.uBshift.value = this.bshift;
    this.bgMat.uniforms.uFlash.value = this.flash;
    this.shared.uCloud.value = this.cloud;
    // The lowest quality level leaves out the faint texture and the Monte Carlo clouds. A star normally drawn
    // by its cloud must then be drawn by its own layer again (uMCReady 0), or the brightest stars would vanish.
    const clouds = this.quality < 2;
    for (const m of this.linearStarMats) {
      m.uniforms.uLayer.value = this.linearOpacity;
      m.uniforms.uMagMin.value = this.linearMagMin;
      m.uniforms.uMCReady.value = clouds ? this.linearMCReady : 0;
    }
    const faintPts = this.roleLayers.get("faint"), mcPts = this.roleLayers.get("mc");
    // Below this opacity no star can add half an 8-bit step: the whole layer is skipped (past 10 Myr).
    const linearShown = this.linearOpacity > 5e-4;
    for (const pts of this.linearPoints) pts.visible = linearShown && (clouds || (pts !== faintPts && pts !== mcPts));
    for (const L of this.orbitLayers) {
      const vis = L.opacity > 0.002 && !(L.chapter.name === "MC" && !clouds);
      L.points.visible = vis;
      L.trails.visible = vis && this.trailOpacity > 0.002;
      L.starMat.uniforms.uLayer.value = L.opacity;
      L.starMat.uniforms.uT.value = v.timeJ2000 - 26; // years from now
      L.starMat.uniforms.uMagMax.value = this.orbitRealMagMax;
      // The clouds accompany the first era only: in any other era its stars draw themselves.
      L.starMat.uniforms.uMCReady.value = clouds && L.chapter.name === "B" ? this.orbitMCReady : 0;
      L.trailMat.uniforms.uT.value = v.timeJ2000 - 26;
      L.trailMat.uniforms.uSpan.value = this.trailSpan;
      L.trailMat.uniforms.uAlpha.value = 0.55 * this.trailOpacity * this.fade * L.opacity;
      L.trailMat.uniforms.uLim.value = this.trailLim;
      L.trailMat.uniforms.uTaper.value = this.trailTaper;
    }
    // Zooming in reveals fainter stars, as through binoculars.
    const zoomGain = 2.2 * Math.log10(Math.max(1, 120 / ((v.fovH * 180) / Math.PI)));
    for (const m of this.starMats) m.uniforms.uLim.value = m.userData.baseLim + zoomGain;
    for (const m of this.lineMats) m.uniforms.uAlpha.value = m.userData.baseAlpha * this.linesOpacity * this.fade;
    this.constellationMat.uniforms.uAlpha.value *= this.conDim;
    if (this.trailMat) {
      this.trailMat.uniforms.uSpan.value = this.trailSpan;
      this.trailMat.uniforms.uAlpha.value = 0.55 * this.trailOpacity * this.fade * this.linearTrails;
      this.trailMat.uniforms.uLim.value = this.trailLim;
      this.trailMat.uniforms.uTaper.value = this.trailTaper;
    }
    if (this.ghostOneMat) {
      this.ghostOneMat.uniforms.uAlpha.value = this.ghostOneMat.userData.baseAlpha * this.ghostOneAlpha * this.ghostOne * this.fade;
      this.ghostOneMat.uniforms.uWidth.value = this.ghostOneWidth * this.renderer.getPixelRatio() + 2;
    }
    if (this.ghostMat) {
      this.ghostMat.uniforms.uAlpha.value = this.ghostMat.userData.baseAlpha * this.ghost * this.fade;
      this.ghostMat.uniforms.uWidth.value = 1.3 * this.renderer.getPixelRatio() + 2;
    }
    if (this.highlightMat) this.highlightMat.uniforms.uAlpha.value = this.highlightMat.userData.baseAlpha * this.highlight * this.fade;
    // Lines and trails that are faded out (the gold outlines, the intro highlight, trails while time stands still,
    // the figures past 2.5 Myr) are not submitted at all. 0.0015 is under half an 8-bit step: nothing is lost.
    for (const mesh of this.alphaMeshes) mesh.visible = ((mesh.material as THREE.ShaderMaterial).uniforms.uAlpha.value as number) > 0.0015;
    this.renderer.render(this.scene, this.camera);
  }
}
