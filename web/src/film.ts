// Film mode: a scripted, frame-exact journey through the app for the launch video (docs/video-plan.md).
// Open the app with ?film and call window.__film.render(i) for frame i; film/capture.mjs does this and pipes
// screenshots to ffmpeg. Nothing here depends on wall-clock time, so every render of frame i is identical.
import { DEG, mulv, altAz } from "./astro";
import type { FilmHooks, SnPolicy } from "./main";
import type { Target } from "./tours";
import type { Place } from "./ui/location";
import { dialPoint } from "./ui/dial";
import { V2 } from "./film-v2";
import { V3 } from "./film-v3";
import { V4 } from "./film-v4";
import { V5 } from "./film-v5";

export const FPS = 60;
const ZURICH: Place = { name: "Zürich", lat: 47.377, lon: 8.541 };
const ATACAMA: Place = { name: "Atacama Desert, Chile", lat: -24.627, lon: -70.404 };
/** Local sidereal angle of a December midnight in Zürich: Orion due south, the Big Dipper climbing in the north-east. */
const LST_DEC = 89.56;

/** "dipper@0": where the Big Dipper is tonight (shot 8 lands there while time rewinds). */
export type Aim = Target | "dipper" | "dipper@0" | { az: number; alt: number } | { at: Target; t: number };
export type TimeKey = [sec: number, years: number, mode?: "ease" | "lin" | "log"];
/** lift: how far above the centre the target sits, as a fraction of the vertical field (the dial covers the bottom). */
export type CamKey = [sec: number, aim: Aim, fov: number, lift?: number];
export type Labels = { stars: string[]; pole: boolean; compass: boolean };

export interface Shot {
  from: number;
  to: number;
  /** Where to stand when the shot starts (omitted: stay where the previous shot, or the visitor's clicks, left us). */
  place?: Place | ((h: FilmHooks) => Place);
  /** Sky rotation: a fixed sidereal angle (degrees) or a target to put on the meridian at a given time. */
  lst: number | { target: Target; t: number };
  time: TimeKey[];
  cam: CamKey[];
  sn: SnPolicy;
  highlight?: [from: number, to: number][];
  compare?: [from: number, to: number];
  select?: { name: string; from: number; to: number };
  frame?: "sky" | "earth";
  trails?: boolean;
  /** Only stars brighter than this leave trails (null: the app's own rule). */
  trailLim?: number;
  /** Seconds during which time comes from the real dial being dragged (the director does not set it). */
  driven?: [from: number, to: number];
  /** Supernova policy changes within the shot. */
  snKeys?: [sec: number, policy: SnPolicy][];
  /** Labels on the sky (keyframed; null = the app's own). */
  labels?: [sec: number, labels: Labels | null][];
  /** Tonight's gold Big Dipper: target opacity, keyframed. */
  ghost?: [sec: number, value: number][];
  conDim?: number;
  highlightColor?: [number, number, number];
  /** Tonight's gold Big Dipper: line width (CSS px) and brightness. */
  ghostStyle?: [width: number, alpha: number];
  /** Once the visitor has moved to this place (by the real location menu), turn the sky to put a target on the meridian. */
  relocate?: { name: string; target: Target; t: number; snap?: boolean; hourAngle?: number };
  /** Not a cut: carry on from the previous shot without resetting the camera or the trails. */
  continuous?: boolean;
}

export interface Caption {
  from: number;
  to: number;
  eyebrow?: string;
  title: string;
  /** A line, or lines that replace each other at given times ("KEY" draws the colour key). */
  sub?: string | [sec: number, text: string][];
  note?: string;
}

/** The drawn pointer. Real mouse and keyboard input is sent at the same places by the capture script. */
export type CursorTarget = [x: number, y: number] | string | { star: string } | "dial";
export type CursorSeg =
  | { kind: "show"; from: number; to: number }
  | { kind: "move"; from: number; to: number; target: CursorTarget }
  | { kind: "drag"; from: number; to: number; time: TimeKey[] }
  | { kind: "click"; at: number }
  | { kind: "type"; at: number; text: string; every: number };

export interface Script {
  name: string;
  duration: number;
  shots: Shot[];
  captions: Caption[];
  dips: [number, number][];
  fadeIn: number;
  fadeOut: number;
  end: { from: number; html: string; fadeUi: boolean };
  cursor?: CursorSeg[];
  bodyClass?: string;
  /** A list of named stars that dims each one as it dies (with what it became). */
  tally?: { from: number; to: number; title: string; stars: [name: string, fate: string][] };
  /** Short labels beside a star at the moment something happens to it. */
  flashLabels?: { name: string; at: number; dur: number; text: string }[];
}

const ORION_FOUR = new Set(["Alnilam", "Rigel", "Saiph", "Alnitak"]);
const G710: Target = { star: "Gliese 710" };

const V1_SHOTS: Shot[] = [
  // 1-2 · Zürich: tonight, then Earth's axis wobbles. Shown along Earth's real axis ("Earth's axis" view), so the
  // pole stays put and the sky turns under it: at a December midnight in the sky-fixed view, Vega would be
  // below Zürich's horizon in the year 14,000.
  {
    from: 0, to: 13, place: ZURICH, lst: LST_DEC, frame: "earth",
    time: [[0, 0], [3, 0], [9.5, 12000, "ease"], [13, 12000]],
    cam: [[0, "dipper", 96], [4.6, "dipper", 92], [5.4, { pole: true }, 96], [13, { pole: true }, 92]],
    sn: { style: "none", remnants: 0 },
    highlight: [[0, 13]],
  },
  // 3 · The Big Dipper comes apart; then compare with tonight's outline.
  {
    from: 13, to: 24, place: ZURICH, lst: LST_DEC,
    time: [[13, 12000], [20.4, 100000, "ease"], [24, 100000]],
    cam: [[13, "dipper", 92], [19.5, "dipper", 90], [21, "dipper", 84, -0.04], [24, "dipper", 82, -0.04]],
    sn: { style: "none", remnants: 0 },
    highlight: [[13, 20.4]],
    compare: [20.8, 24],
  },
  // 4 · Betelgeuse explodes, at 200 years per second.
  {
    from: 24, to: 34, place: ZURICH, lst: LST_DEC,
    time: [[24, 99200], [28.2, 100000, "lin"], [34, 101160, "lin"]],
    cam: [[24, { star: "Betelgeuse" }, 72], [34, { star: "Betelgeuse" }, 66]],
    sn: { style: "hero", only: new Set(["Betelgeuse"]), remnants: 1 },
  },
  // 5 · The rest of Orion's giants follow within 1.2 million years (no trails: at these rates they are rain).
  {
    from: 34, to: 44, place: ZURICH, lst: LST_DEC, trails: false,
    time: [[34, 101160], [43.4, 1.25e6, "ease"], [44, 1.25e6]],
    cam: [[34, { con: "Ori" }, 70], [44, { con: "Ori" }, 82]],
    sn: { style: "medium", only: ORION_FOUR, remnants: 0.7 },
  },
  // 6 · Gliese 710 sweeps past; time pauses at the closest pass for its card.
  {
    from: 44, to: 54,
    // Whichever site sees the closest pass higher in the sky.
    place: (h) => {
      const dec = h.decOf(h.dirOf(G710, 1.294e6)!);
      return Math.abs(ZURICH.lat - dec) <= Math.abs(ATACAMA.lat - dec) ? ZURICH : ATACAMA;
    },
    lst: { target: G710, t: 1.294e6 },
    time: [[44, 1.25e6], [48.4, 1.294e6, "ease"], [51.6, 1.294e6], [54, 1.306e6, "ease"]],
    cam: [[44, G710, 104], [54, G710, 104]],
    sn: { style: "none", remnants: 0 },
    select: { name: "Gliese 710", from: 48.6, to: 53.6 },
  },
  // 7 · Deep time from the Atacama: the Milky Way swings round, the sky is replaced.
  {
    from: 54, to: 66, place: ATACAMA, lst: { target: { galacticCenter: true }, t: 4e7 },
    time: [[54, 1.306e6], [61.5, 1e8, "ease"], [66, 1e8]],
    cam: [[54, { az: 180, alt: 66 }, 132, 0], [66, { az: 180, alt: 66 }, 136, 0]],
    sn: { style: "sparkle", remnants: 0 },
  },
  // 8 · Back to tonight over Zürich: the figures re-form.
  {
    from: 66, to: 74, place: ZURICH, lst: LST_DEC,
    time: [[66, 1e8], [70.2, 0, "ease"], [74, 0]],
    cam: [[66, "dipper@0", 100], [74, "dipper@0", 94]],
    sn: { style: "none", remnants: 0 },
    trailLim: 3.4,
    highlight: [[69.6, 74]],
  },
];

const V1_CAPTIONS: Caption[] = [
  { from: 0.9, to: 4.6, title: "Tonight, from Zürich.", sub: "Every star is moving." },
  { from: 5.2, to: 9.3, title: "Earth's axis wobbles like a spinning top", sub: "Over 26,000 years it traces a slow circle across the stars" },
  { from: 9.8, to: 12.8, eyebrow: "Year 14,000", title: "The pole now points near Vega", sub: "The brightest pole star of the whole cycle" },
  { from: 14.0, to: 20.3, title: "The Big Dipper comes apart", sub: "Five of its stars travel together. Dubhe and Alkaid do not." },
  { from: 20.9, to: 23.7, eyebrow: "100,000 years from now", title: "In gold: the Big Dipper as we know it" },
  { from: 24.8, to: 27.9, eyebrow: "100,000 years from now", title: "Orion", sub: "Betelgeuse, the red supergiant at its shoulder, is near the end of its life" },
  { from: 28.6, to: 33.7, title: "Betelgeuse explodes", sub: "Brighter than the half Moon, for a few months. Shown slowed down.",
    note: "Published estimate ≈100,000 years (Joyce et al. 2020). It could be much sooner." },
  { from: 34.8, to: 43.6, title: "Four more of Orion's giants follow", sub: "Alnilam, Rigel, Saiph and Alnitak, within 1.2 million years",
    note: "Timings from published masses and ages, uncertain by tens of percent" },
  { from: 44.8, to: 53.7, eyebrow: "1.29 million years from now", title: "Gliese 710 passes 0.17 light-years from the Sun",
    sub: "Brighter than any star in today's sky", note: "Gaia DR3 astrometry, orbit integrated through the Galaxy" },
  { from: 55.2, to: 59.8, title: "New neighbours arrive", sub: "The Sun's orbit carries us past stars too far away to catalogue today" },
  { from: 61.3, to: 65.8, eyebrow: "100 million years from now", title: "The Sun is almost halfway round the Galaxy",
    note: "99% of bright stars are drawn from a statistical model: today's catalogues can't see who they will be" },
];

/** Black dips between shots (centre, total length) and the opening/closing fades. */
const V1_DIPS: [number, number][] = [[13, 0.5], [24, 0.5], [44, 0.5], [54, 0.7], [66, 0.6]];

const V1: Script = {
  name: "v1", duration: 74, shots: V1_SHOTS, captions: V1_CAPTIONS, dips: V1_DIPS, fadeIn: 0.9, fadeOut: 0.7,
  end: {
    from: 70.6, fadeUi: false,
    html: `<div class="fe-mark"><span></span></div><div class="fe-title">Deep Sky <em>Time Machine</em></div>
      <div class="fe-sub">The night sky over the next 100 million years</div>
      <div class="fe-url">${(new URLSearchParams(location.search).get("url") ?? "deep-sky-time-machine.vercel.app").replace(/[<>&"']/g, "").slice(0, 80)}</div>
      <div class="fe-credits">Hipparcos · Gaia DR3 (ESA/Gaia/DPAC) · HYG v4.1 · Orbits: galpy · Stellarium sky cultures</div>`,
  },
};

const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

function timeAt(keys: TimeKey[], sec: number): number {
  if (sec <= keys[0][0]) return keys[0][1];
  for (let k = 1; k < keys.length; k++) {
    const [s1, t1, mode] = keys[k], [s0, t0] = keys[k - 1];
    if (sec > s1) continue;
    const x = clamp((sec - s0) / (s1 - s0), 0, 1);
    if (t0 === t1) return t0;
    if (mode === "lin") return t0 + (t1 - t0) * x;
    const e = mode === "log" ? x : ease(x);
    const a = Math.log10(1 + t0), b = Math.log10(1 + t1);
    return Math.pow(10, a + (b - a) * e) - 1;
  }
  return keys[keys.length - 1][1];
}

function camAt(keys: CamKey[], sec: number): { aim: Aim; fov: number; lift: number } {
  let k = 0;
  while (k + 1 < keys.length && keys[k + 1][0] <= sec) k++;
  const [s0, aim, f0, l0 = 0.12] = keys[k];
  const next = keys[k + 1];
  const x = next ? ease(clamp((sec - s0) / (next[0] - s0), 0, 1)) : 0;
  const fov = next ? f0 + (next[2] - f0) * x : f0;
  const lift = next ? l0 + ((next[3] ?? 0.12) - l0) * x : l0;
  return { aim, fov, lift };
}

const inRange = (sec: number, r?: [number, number]) => !!r && sec >= r[0] && sec < r[1];
const fadeIO = (sec: number, a: number, b: number, d = 0.6) => clamp(Math.min((sec - a) / d, (b - sec) / d), 0, 1);
/** Last keyframe value at or before sec (step function). */
function stepAt<T>(keys: [number, T][] | undefined, sec: number): T | undefined {
  if (!keys) return undefined;
  let v: T | undefined;
  for (const [s, x] of keys) if (sec >= s) v = x;
  return v;
}
/** Piecewise-linear keyframes. */
function lerpAt(keys: [number, number][], sec: number): number {
  if (sec <= keys[0][0]) return keys[0][1];
  for (let k = 1; k < keys.length; k++) {
    const [s1, v1] = keys[k], [s0, v0] = keys[k - 1];
    if (sec <= s1) return v0 + (v1 - v0) * clamp((sec - s0) / (s1 - s0), 0, 1);
  }
  return keys[keys.length - 1][1];
}

type Action = { type: "move"; x: number; y: number } | { type: "down" } | { type: "up" } | { type: "type"; text: string };

export function runFilm(h: FilmHooks) {
  const which = new URLSearchParams(location.search).get("film");
  const S: Script = which === "v5" ? V5 : which === "v4" ? V4 : which === "v3" ? V3 : which === "v2" ? V2 : V1;
  if (S.bodyClass) document.body.classList.add(...S.bodyClass.split(" "));
  document.body.insertAdjacentHTML(
    "beforeend",
    `<div id="film-cap"><div class="fc-eyebrow"></div><div class="fc-title"></div><div class="fc-sub"></div><div class="fc-note"></div></div>
     <div id="film-end">${S.end.html}</div>
     <div id="film-cursor"><svg viewBox="0 0 24 24"><path d="M4 2.5 4 19.6 8.6 15.4 11.7 22.2 14.7 20.9 11.6 14.2 17.9 14.2Z"/></svg></div>
     <div id="film-fade"></div>
     <div id="film-tally"></div>
     <div id="film-flash"></div>`,
  );
  const tallyEl = document.getElementById("film-tally")!, flashEl = document.getElementById("film-flash")!;
  if (S.tally)
    tallyEl.innerHTML = `<div class="ft-title">${S.tally.title}</div>` +
      S.tally.stars.map(([n]) => `<div class="ft-row" data-star="${n}"><span class="ft-dot"></span><span class="ft-name">${n}</span><span class="ft-fate"></span></div>`).join("");
  if (S.flashLabels) flashEl.innerHTML = S.flashLabels.map((f, k) => `<div class="ff" data-k="${k}">${f.text}</div>`).join("");
  const cap = document.getElementById("film-cap")!, end = document.getElementById("film-end")!, fade = document.getElementById("film-fade")!;
  const cursorEl = document.getElementById("film-cursor")!;
  const ui = document.getElementById("ui")!, labelsEl = document.getElementById("labels")!;
  const card = document.getElementById("star-card")!;
  const parts = ["eyebrow", "title", "sub", "note"].map((k) => cap.querySelector(`.fc-${k}`) as HTMLElement);
  const KEY = `<span class="fc-key"><i class="sw gold"></i>Gold · Tonight</span><span class="fc-key"><i class="sw white"></i>White · In ~100,000 years</span>`;

  let shotIdx = -1;
  let shownCap: Caption | null = null, shownSub = "";
  let relocated = false;

  function enterShot(i: number, sec: number) {
    const s = S.shots[i];
    if (s.place) h.setPlace(typeof s.place === "function" ? s.place(h) : s.place);
    if (typeof s.lst === "number") h.setTheta(s.lst * DEG);
    else {
      const dir = h.dirOf(s.lst.target, s.lst.t);
      if (dir) h.setTheta(h.raOf(dir));
    }
    h.state.frame = s.frame ?? "sky";
    h.state.showTrails = s.trails ?? true;
    h.setTrailLim(s.trailLim ?? null);
    h.setConDim(s.conDim ?? null);
    if (s.highlightColor) h.setHighlightColor(s.highlightColor);
    if (s.ghostStyle) h.setGhostStyle(s.ghostStyle[0], s.ghostStyle[1]);
    // A cut starts fully formed: no fade-ins of the highlight, the gold outline or the dimmed lines.
    if (!s.continuous) {
      h.sky.highlight = s.highlight?.some((r) => sec >= r[0] && sec < r[1]) ? 1 : 0;
      h.sky.ghostOne = s.ghost ? lerpAt(s.ghost, sec) : 0;
      h.sky.conDim = s.conDim ?? 1;
    }
    h.state.t = timeAt(s.time, sec);
    h.setSn(s.sn);
    relocated = false;
    if (!s.continuous) {
      h.resetMotion();
      snapCamera(s, sec);
    }
  }

  function aimDir(aim: Aim, t: number): { az: number; alt: number } | null {
    if (typeof aim === "object" && "az" in aim) return { az: aim.az * DEG, alt: aim.alt * DEG };
    const dir = aim === "dipper@0" ? h.dirOf("dipper", 0)
      : typeof aim === "object" && "at" in aim ? h.dirOf(aim.at, aim.t)
      : h.dirOf(aim as Target | "dipper", t);
    if (!dir) return null;
    return altAz(mulv(h.eq2hor(), dir));
  }
  /** Where the camera should look so the target sits a little above the centre (the dial covers the bottom). */
  function wanted(aim: Aim, fov: number, lift: number) {
    const d = aimDir(aim, h.state.t);
    if (!d) return null;
    if (typeof aim === "object" && "az" in aim) return d; // a fixed direction is where the camera looks
    const vfov = fov * DEG * (innerHeight / innerWidth); // 9/16 in the wide cuts, 16/9 in the vertical one
    return { az: d.az, alt: clamp(d.alt - lift * vfov, 8 * DEG, 76 * DEG) };
  }
  function snapCamera(s: Shot, sec: number) {
    const { aim, fov, lift } = camAt(s.cam, sec);
    h.state.fov = fov * DEG;
    const w = wanted(aim, fov, lift);
    if (w) (h.state.az = w.az), (h.state.alt = w.alt);
  }
  function steerCamera(s: Shot, sec: number) {
    const { aim, fov, lift } = camAt(s.cam, sec);
    h.state.fov = fov * DEG;
    const w = wanted(aim, fov, lift);
    if (!w) return;
    const k = 0.05;
    let dAz = w.az - h.state.az;
    dAz = Math.atan2(Math.sin(dAz), Math.cos(dAz));
    h.state.az += dAz * k;
    h.state.alt += (w.alt - h.state.alt) * k;
  }

  // ---------------------------------------------------------------- the pointer
  let cur: [number, number] = [1500, 980];
  let curFrom: [number, number] = cur;
  let curSeg: CursorSeg | null = null;
  let pressed = false;
  const center = (el: Element | null): [number, number] | null => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return r.width ? [r.left + r.width / 2, r.top + r.height / 2] : null;
  };
  const dialAt = (t: number): [number, number] | null => {
    const svg = document.querySelector(".dial svg");
    if (!svg) return null;
    const r = svg.getBoundingClientRect();
    const [x, y] = dialPoint(t);
    return [r.left + (x / 1000) * r.width, r.top + (y / 150) * r.height];
  };
  const resolve = (tg: CursorTarget): [number, number] | null => {
    if (Array.isArray(tg)) return [tg[0], tg[1]];
    if (tg === "dial") return dialAt(h.state.t);
    if (typeof tg === "string") return center(document.querySelector(tg));
    const dir = h.dirOf({ star: tg.star }, h.state.t);
    return dir ? h.screenOf(dir) : null;
  };
  /** The input for frame i: where the pointer is and what it does. Runs before the frame is rendered. */
  function input(frameIdx: number): Action[] {
    const sec = frameIdx / FPS, prev = (frameIdx - 1) / FPS;
    const out: Action[] = [];
    if (!S.cursor) return out;
    for (const seg of S.cursor) {
      if (seg.kind === "move" && sec >= seg.from && sec <= seg.to) {
        if (curSeg !== seg) (curSeg = seg), (curFrom = cur);
        const to = resolve(seg.target);
        if (to) {
          const x = ease(clamp((sec - seg.from) / (seg.to - seg.from), 0, 1));
          cur = [curFrom[0] + (to[0] - curFrom[0]) * x, curFrom[1] + (to[1] - curFrom[1]) * x];
        }
      }
      if (seg.kind === "drag" && sec >= seg.from && sec <= seg.to) {
        const p = dialAt(timeAt(seg.time, sec));
        if (p) cur = p;
        if (!pressed) {
          out.push({ type: "move", x: cur[0], y: cur[1] }, { type: "down" });
          pressed = true;
        }
      }
      if (seg.kind === "drag" && pressed && prev <= seg.to && sec > seg.to) {
        out.push({ type: "up" });
        pressed = false;
      }
      if (seg.kind === "type" && sec >= seg.at) {
        const k = Math.floor((sec - seg.at) / seg.every), kp = Math.floor((prev - seg.at) / seg.every);
        if (k !== kp && k >= 0 && k < seg.text.length) out.push({ type: "type", text: seg.text[k] });
      }
    }
    out.unshift({ type: "move", x: cur[0], y: cur[1] });
    for (const seg of S.cursor)
      if (seg.kind === "click" && prev < seg.at && sec >= seg.at) out.push({ type: "down" }, { type: "up" });
    return out;
  }
  function drawCursor(sec: number) {
    const vis = S.cursor?.filter((c): c is Extract<CursorSeg, { kind: "show" }> => c.kind === "show").reduce((m, c) => Math.max(m, fadeIO(sec, c.from, c.to, 0.3)), 0) ?? 0;
    const down = pressed || !!S.cursor?.some((c) => c.kind === "click" && sec >= c.at && sec < c.at + 0.18);
    cursorEl.style.opacity = vis.toFixed(3);
    cursorEl.style.transform = `translate(${cur[0].toFixed(1)}px, ${cur[1].toFixed(1)}px) scale(${down ? 0.86 : 1})`;
  }

  // ---------------------------------------------------------------- one frame
  function render(frameIdx: number) {
    const sec = frameIdx / FPS;
    const found = S.shots.findIndex((s) => sec >= s.from && sec < s.to);
    const i = found >= 0 ? found : S.shots.length - 1;
    const s = S.shots[i];
    if (i !== shotIdx) {
      shotIdx = i;
      enterShot(i, sec);
    }
    if (!inRange(sec, s.driven)) h.state.t = timeAt(s.time, sec);
    h.state.playing = false;
    const sn = stepAt(s.snKeys, sec);
    if (sn) h.setSn(sn);
    const lb = stepAt(s.labels, sec);
    h.setLabels(lb === undefined ? null : lb);
    h.setGhost(s.ghost ? lerpAt(s.ghost, sec) : null);
    if (s.relocate && !relocated && h.state.place.name === s.relocate.name) {
      // The visitor's click moved us: choose the hour (sky rotation) so the target is on the meridian.
      relocated = true;
      const dir = h.dirOf(s.relocate.target, s.relocate.t);
      if (dir) h.setTheta(h.raOf(dir) + (s.relocate.hourAngle ?? 0) * DEG);
      if (s.relocate.snap) snapCamera(s, sec);
    }
    h.setHighlight(s.highlight?.some((r) => sec >= r[0] && sec < r[1]) ? 1 : 0);
    h.setCompare(inRange(sec, s.compare));
    if (s.select) {
      const sel = sec >= s.select.from && sec < s.select.to ? s.select.name : null;
      if ((sel ?? null) !== (card.dataset.film ?? null) || (!sel && card.dataset.film)) {
        h.select(sel);
        if (sel) card.dataset.film = sel;
        else delete card.dataset.film;
      }
      card.style.opacity = sel ? String(fadeIO(sec, s.select.from, s.select.to, 0.5)) : "";
    }
    steerCamera(s, sec);

    h.frame(sec);

    // Captions; a caption's lines can change while its title stays.
    const c = S.captions.find((x) => sec >= x.from && sec < x.to) ?? null;
    const subNow = !c?.sub ? "" : typeof c.sub === "string" ? c.sub : stepAt(c.sub, sec) ?? "";
    if (c !== shownCap) {
      shownCap = c;
      if (c) [c.eyebrow, c.title, undefined, c.note].forEach((v, k) => k !== 2 && ((parts[k].textContent = v ?? ""), (parts[k].style.display = v ? "" : "none")));
    }
    if (subNow !== shownSub) {
      shownSub = subNow;
      parts[2].innerHTML = subNow === "KEY" ? KEY : subNow.replace(/&/g, "&amp;").replace(/</g, "&lt;");
      parts[2].style.display = subNow ? "" : "none";
    }
    // Sub-lines cross-fade when they change within a caption.
    if (c && Array.isArray(c.sub)) {
      const starts = c.sub.map(([t]) => t).filter((t) => t > c.from);
      const near = starts.reduce((m, t) => Math.min(m, Math.abs(sec - t)), 9);
      parts[2].style.opacity = clamp(near / 0.3, 0, 1).toFixed(3);
    } else parts[2].style.opacity = "";
    const co = c ? (c.from === 0 && sec < 0.5 ? clamp((c.to - sec) / 0.55, 0, 1) : fadeIO(sec, c.from, c.to, 0.55)) : 0;
    cap.style.opacity = co.toFixed(3);
    cap.style.transform = `translate(-50%, ${((1 - co) * 8).toFixed(1)}px)`;
    // Black: fades and dips (v1); v2 has none.
    let black = Math.max(0, S.fadeIn ? 1 - sec / S.fadeIn : 0, S.fadeOut ? (sec - (S.duration - S.fadeOut)) / S.fadeOut : 0);
    for (const [at, len] of S.dips) black = Math.max(black, 1 - Math.abs(sec - at) / (len / 2));
    fade.style.opacity = clamp(black, 0, 1).toFixed(3);
    const eo = clamp((sec - S.end.from) / 0.8, 0, 1) * (S.fadeOut ? clamp((S.duration - 0.2 - sec) / 0.5, 0, 1) : 1);
    end.style.opacity = eo.toFixed(3);
    if (S.end.fadeUi) {
      const uo = (1 - clamp((sec - S.end.from + 0.3) / 0.8, 0, 1)).toFixed(3);
      ui.style.opacity = uo;
      labelsEl.style.opacity = uo;
    }
    document.body.classList.toggle("film-end", eo > 0.01);
    drawCursor(sec);
    // The list of named stars: each dims, with its fate, once it has died at the time on screen.
    if (S.tally) {
      tallyEl.style.opacity = fadeIO(sec, S.tally.from, S.tally.to, 0.6).toFixed(3);
      S.tally.stars.forEach(([n, fate], k) => {
        const row = tallyEl.children[k + 1] as HTMLElement;
        const dead = h.state.t >= h.deathOf(n);
        if (row.classList.contains("dead") !== dead) {
          row.classList.toggle("dead", dead);
          (row.querySelector(".ft-fate") as HTMLElement).textContent = dead ? fate : "";
        }
      });
    }
    // Labels beside stars as things happen to them.
    S.flashLabels?.forEach((f, k) => {
      const el = flashEl.children[k] as HTMLElement;
      const o = fadeIO(sec, f.at, f.at + f.dur, 0.35);
      el.style.opacity = o.toFixed(3);
      if (o <= 0) return;
      const dir = h.dirOf({ star: f.name }, h.state.t);
      const p = dir ? h.screenOf(dir) : null;
      if (p) el.style.transform = `translate(${(p[0] + 34).toFixed(1)}px, ${(p[1] - 18).toFixed(1)}px)`;
    });
  }

  const ready = h.ready((sec) => {
    h.state.t = 0;
    h.frame(sec);
  });
  (window as any).__film = {
    fps: FPS,
    duration: S.duration,
    name: S.name,
    frames: Math.round(S.duration * FPS),
    ready,
    /** Real input to send before rendering frame i (the capture script performs it with the browser's mouse and keyboard). */
    input: (frameIdx: number) => input(frameIdx),
    /** Render frame i; resolves after the browser has presented it. */
    render: async (frameIdx: number) => {
      render(frameIdx);
      await new Promise((r) => requestAnimationFrame(() => r(null)));
    },
  };
}
