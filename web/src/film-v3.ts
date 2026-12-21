// "Orion" (v3): about 45 s on one subject. Orion's seven bright stars die one by one: six explode, Bellatrix fades.
// The camera stays locked on where Orion is tonight. Nothing to read but the captions; the app's ordinary lines only.
// Dates are the model's (published estimates where they exist), uncertain by tens of percent. Times are film seconds.
import type { Caption, Script, Shot } from "./film";
import type { SnPolicy } from "./main";
import type { Place } from "./ui/location";

const ZURICH: Place = { name: "Zürich", lat: 47.377, lon: 8.541 };
/** A December midnight in Zürich: Orion due south. */
const LST_ORION = 89.56;
const ORION_TONIGHT = { at: { con: "Ori" }, t: 0 };
const NONE: SnPolicy = { style: "none", remnants: 0 };
const QUIET = { stars: [] as string[], pole: false, compass: true };

const shots: Shot[] = [
  {
    from: 0, to: 37, place: ZURICH, lst: LST_ORION, trails: false,
    // Explosions land on chosen seconds: Betelgeuse 9.0 (then its shell grows for ~3 s), Alnilam 17.0, Rigel 19.3,
    // Saiph 21.4, Alnitak 23.2; then the sky comes alive: Mintaka 27.6, π4 Ori 28.8, Meissa 29.8, π5 Ori 30.7,
    // and Bellatrix fades out at 9 Myr (32.6).
    time: [
      [0, 0], [4.0, 0], [7.6, 98800, "ease"], [9.0, 100000, "lin"], [12.0, 101400, "lin"], [15.4, 250000, "ease"],
      [17.0, 400000, "lin"], [19.3, 700000, "lin"], [21.4, 1.0e6, "lin"], [23.2, 1.2e6, "lin"], [25.4, 1.6e6, "lin"],
      [27.6, 3.3e6, "log"], [28.8, 4.13783e6, "log"], [29.8, 5.310684e6, "log"], [30.7, 6.4318365e6, "log"], [32.6, 9.0e6, "log"],
      [33.3, 9.5e6, "lin"], [37, 9.5e6],
    ],
    cam: [[0, ORION_TONIGHT, 72, 0.21], [37, ORION_TONIGHT, 72, 0.21]],
    sn: { style: "hero", only: new Set(["Betelgeuse"]), remnants: 1 },
    snKeys: [
      [0, { style: "hero", only: new Set(["Betelgeuse"]), remnants: 1 }],
      [12, { style: "large", only: new Set(["Alnilam", "Rigel", "Saiph", "Alnitak", "Mintaka", "π4 Ori", "Meissa", "π5 Ori"]), remnants: 1 }],
    ],
    // Only in the final hold: tonight's Orion, faintly, to show where it was.
    ghost: [[0, 0], [33.0, 0], [34.0, 0.5], [37, 0.5]],
    ghostStyle: [2.4, 1.2],
    labels: [[0, { stars: ["Betelgeuse"], pole: false, compass: true }], [8.9, QUIET]],
  },
  // The way home: the stars come back and Orion re-forms; then the title.
  {
    from: 37, to: 46, place: ZURICH, lst: LST_ORION, trails: false, continuous: true,
    time: [[37, 9.5e6], [40.6, 0, "ease"], [46, 0]],
    cam: [[37, ORION_TONIGHT, 72, 0.21], [46, ORION_TONIGHT, 72, 0.21]],
    sn: NONE,
    ghost: [[37, 0.5], [38.0, 0]],
    ghostStyle: [2.4, 1.2],
    labels: [[37, QUIET], [41.0, { stars: [], pole: false, compass: false }]],
  },
];

const captions: Caption[] = [
  { from: 0, to: 3.8, title: "The constellations you know will disappear.", sub: "Orion · Tonight" },
  { from: 4.4, to: 8.7, title: "Watch Orion's shoulder." },
  // Held back until the flash has had its moment and its glare no longer runs through the text.
  { from: 10.8, to: 15.4, title: "Betelgeuse explodes.", sub: "Shown in slow motion. The timing is uncertain." },
  { from: 23.6, to: 26.8, title: "Within 1.2 million years, five of Orion's seven brightest stars are gone." },
  { from: 33.2, to: 36.9, eyebrow: "9 million years from now", title: "None of the seven remain.",
    note: "Gold: Orion tonight · Dates are model and published estimates, uncertain by tens of percent" },
];

export const V3: Script = {
  name: "v3",
  duration: 46,
  shots,
  captions,
  dips: [],
  fadeIn: 0,
  fadeOut: 0,
  bodyClass: "film-v2 film-v3",
  end: {
    from: 41.2,
    fadeUi: true,
    html: `<div class="fe-title fe-message">Look at Orion tonight.</div>
      <div class="fe-sub fe-message-sub">It won't always be there.</div>
      <div class="fe-brand">Deep Sky <em>Time Machine</em></div>
      <div class="fe-cta">Try it yourself</div>
      <div class="fe-credits">Stars: Hipparcos · Gaia DR3 (ESA/Gaia/DPAC) · HYG v4.1 (CC BY-SA 4.0) · Orbits: galpy · Constellations: Stellarium (CC BY-SA)</div>`,
  },
};
