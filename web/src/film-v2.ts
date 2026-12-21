// The landscape v2 cut (docs/video-v2-handoff.md): about 55 s, one continuous journey with real interactions.
// The pointer is drawn, but everything it does is real input: it drags the app's dial, opens the location menu,
// types, picks a result, clicks a star and closes its card. Times are seconds of the film.
import type { Caption, CursorSeg, Script, Shot } from "./film";
import type { SnPolicy } from "./main";
import type { Target } from "./tours";
import type { Place } from "./ui/location";

const ZURICH: Place = { name: "Zürich", lat: 47.377, lon: 8.541 };
/** Before dawn on a December night in Zürich: the Big Dipper high, Vega and the pole's future path in the north-east. */
const LST_DIPPER = 172;
/** A December midnight in Zürich: Orion due south. */
const LST_ORION = 89.56;
const G710: Target = { star: "Gliese 710" };
const ORION_FOUR = new Set(["Alnilam", "Rigel", "Saiph", "Alnitak"]);
const WHITE: [number, number, number] = [0.92, 0.95, 1.0];
const NONE: SnPolicy = { style: "none", remnants: 0 };
const QUIET = { stars: [] as string[], pole: false, compass: true };

const shots: Shot[] = [
  // 0–16 · Zürich. The pointer drags the dial; the pole drifts to Vega; the Big Dipper comes apart; compare.
  {
    from: 0, to: 16, place: ZURICH, lst: LST_DIPPER,
    time: [[0, 0], [0.9, 0], [5.4, 12000, "ease"], [8.3, 12000], [12.8, 99200, "ease"], [16, 99200]],
    driven: [0.9, 5.45],
    cam: [[0, "dipper", 88, -0.06], [2.9, "dipper", 88, -0.06], [3.9, { pole: true }, 92, 0.05], [7.9, { pole: true }, 92, 0.05], [8.9, "dipper", 88, -0.06], [16, "dipper", 86, -0.08]],
    sn: NONE,
    highlight: [[0, 16]],
    highlightColor: WHITE,
    conDim: 0.45,
    ghost: [[0, 0.5], [12.4, 0.5], [12.9, 1], [16, 1]],
    ghostStyle: [3.4, 1.55],
    labels: [[0, QUIET], [3.3, { stars: ["Vega", "Polaris"], pole: true, compass: true }], [8.0, QUIET], [10.5, { stars: ["Dubhe", "Alkaid"], pole: false, compass: true }]],
  },
  // 16–28 · Orion. Find Betelgeuse; it flares (slow motion); then more giants follow. Same night, a few hours earlier.
  {
    from: 16, to: 28, place: ZURICH, lst: LST_ORION, trails: false,
    time: [[16, 99200], [20.0, 100000, "lin"], [22.6, 100520, "lin"], [24.6, 360000, "ease"], [27.6, 1.25e6, "log"], [28, 1.25e6]],
    cam: [[16, { star: "Betelgeuse" }, 70], [22.6, { star: "Betelgeuse" }, 70], [24.4, { con: "Ori" }, 84], [28, { con: "Ori" }, 86]],
    sn: { style: "hero", only: new Set(["Betelgeuse"]), remnants: 1 },
    snKeys: [[16, { style: "hero", only: new Set(["Betelgeuse"]), remnants: 1 }], [22.6, { style: "medium", only: ORION_FOUR, remnants: 0.8 }]],
    labels: [[16, { stars: ["Betelgeuse"], pole: false, compass: true }], [20.0, QUIET]],
  },
  // 28–45 · The pointer moves us to Paranal, clicks Gliese 710 at its closest pass, closes the card; then 100 Myr.
  {
    from: 28, to: 45, lst: LST_ORION, continuous: true,
    time: [[28, 1.25e6], [30.7, 1.25e6], [33.0, 1.294e6, "ease"], [36.3, 1.294e6], [41.6, 1e8, "ease"], [45, 1e8]],
    cam: [[28, { con: "Ori" }, 86], [30.6, G710, 100, -0.02], [36.2, G710, 100, -0.02], [37.4, { az: 180, alt: 64 }, 130, 0], [45, { az: 180, alt: 64 }, 134, 0]],
    // A little west of the meridian, so the star stands clear of the caption.
    relocate: { name: "Paranal (VLT)", target: G710, t: 1.294e6, snap: true, hourAngle: 38 },
    sn: NONE,
    snKeys: [[28, NONE], [36.3, { style: "sparkle", remnants: 0 }]],
    labels: [[28, QUIET], [31.0, { stars: ["Gliese 710"], pole: false, compass: true }], [36.3, { stars: [], pole: false, compass: false }]],
  },
  // 45–55 · Home: rewind to tonight over Zürich, the opening framing; then the title.
  {
    from: 45, to: 55, place: ZURICH, lst: LST_DIPPER,
    time: [[45, 1e8], [48.6, 0, "ease"], [55, 0]],
    cam: [[45, "dipper@0", 88, -0.06], [55, "dipper@0", 88, -0.06]],
    sn: NONE,
    trailLim: 3.4,
    highlight: [[46.8, 50.0]],
    highlightColor: WHITE,
    conDim: 0.45,
    ghost: [[45, 0], [47.4, 0], [48.4, 0.5], [50.0, 0.5], [50.6, 0]],
    ghostStyle: [3.4, 1.55],
    labels: [[45, { stars: [], pole: false, compass: true }], [50.0, { stars: [], pole: false, compass: false }]],
  },
];

const captions: Caption[] = [
  { from: 0, to: 3.0, title: "The constellations you know will disappear.", sub: "Zürich · Tonight" },
  { from: 3.4, to: 7.9, title: "Even the North Star changes.", sub: "In about 12,000 years, Earth's axis will point near Vega." },
  { from: 8.5, to: 16, title: "The Big Dipper comes apart.", sub: [[8.5, "Five stars travel together. The other two drift away."], [12.9, "KEY"]] },
  { from: 16.3, to: 19.7, title: "Watch Orion's shoulder." },
  { from: 20.0, to: 23.6, title: "Betelgeuse goes supernova.", sub: "One possible future. The timing is uncertain.", note: "Shown in slow motion" },
  { from: 23.9, to: 28.0, title: "More of Orion's giants follow.", note: "Model estimates · timings uncertain by tens of percent" },
  { from: 30.9, to: 36.1, title: "A passing star could outshine every star in tonight's sky.", sub: "Gliese 710 · About 1.3 million years from now" },
  { from: 36.6, to: 40.6, title: "New neighbours arrive." },
  { from: 41.3, to: 45.0, eyebrow: "100 million years from now", title: "The Sun has travelled nearly halfway around the Galaxy.",
    note: "Most stars here are simulated statistically." },
];

const cursor: CursorSeg[] = [
  // Take hold of the timeline and drag it to 12,000 years.
  { kind: "show", from: 0.2, to: 5.9 },
  { kind: "move", from: 0.2, to: 0.85, target: "dial" },
  { kind: "drag", from: 0.9, to: 5.4, time: [[0.9, 0], [5.4, 12000, "ease"]] },
  { kind: "move", from: 5.45, to: 5.9, target: [1180, 1000] },
  // Move to Paranal with the real location menu.
  { kind: "show", from: 28.1, to: 36.7 },
  { kind: "move", from: 28.1, to: 28.85, target: "#top-left .chip.place" },
  { kind: "click", at: 28.95 },
  { kind: "type", at: 29.25, text: "Paranal", every: 0.09 },
  { kind: "move", from: 29.95, to: 30.35, target: ".panel.location .results li[data-i]" },
  { kind: "click", at: 30.45 },
  { kind: "move", from: 30.55, to: 31.3, target: [1240, 560] },
  // Click the passing star; read; close the card.
  { kind: "move", from: 32.4, to: 33.2, target: { star: "Gliese 710" } },
  { kind: "move", from: 33.2, to: 33.45, target: { star: "Gliese 710" } },
  { kind: "click", at: 33.5 },
  { kind: "move", from: 35.5, to: 35.95, target: "#star-card .close" },
  { kind: "click", at: 36.05 },
  { kind: "move", from: 36.15, to: 36.7, target: [1500, 760] },
];

export const V2: Script = {
  name: "v2",
  duration: 55,
  shots,
  captions,
  dips: [],
  fadeIn: 0,
  fadeOut: 0,
  cursor,
  bodyClass: "film-v2",
  end: {
    from: 50.2,
    fadeUi: true,
    html: `<div class="fe-title">Deep Sky <em>Time Machine</em></div>
      <div class="fe-sub">Explore the next 100 million years from your own city.</div>
      <div class="fe-cta">Try it yourself</div>
      <div class="fe-credits">Stars: Hipparcos · Gaia DR3 (ESA/Gaia/DPAC) · HYG v4.1 (CC BY-SA 4.0) · Orbits: galpy · Constellations: Stellarium (CC BY-SA)</div>`,
  },
};
