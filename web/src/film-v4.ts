// "Orion" v4: opens exactly like the landscape v2 cut from its 17th second ("Watch Orion's shoulder") and runs it to its
// 27th second, then, without changing the view, follows the rest of Orion's stars as in the v3 Orion cut.
// Film second s here equals v2 second s + 17 up to 10.0. Times are film seconds.
import type { Caption, Script, Shot } from "./film";
import type { Place } from "./ui/location";
import { V3 } from "./film-v3";

const ZURICH: Place = { name: "Zürich", lat: 47.377, lon: 8.541 };
const LST_ORION = 89.56;
const ORI = { con: "Ori" };
const QUIET = { stars: [] as string[], pole: false, compass: true };
const ORION_FOUR = new Set(["Alnilam", "Rigel", "Saiph", "Alnitak"]);
/** Where v2's log-spaced segment (360,000 yr at its 24.6 s → 1.25 Myr at 27.6 s) stands at its 27.0 s. */
const T_V2_27 = 360000 * Math.pow(1.25e6 / 360000, 0.8);
const LOCK = { at: ORI, t: T_V2_27 };

const shots: Shot[] = [
  {
    from: 0, to: 29.7, place: ZURICH, lst: LST_ORION, trails: false,
    time: [
      // v2, shifted by 17 s: 200 years per second into the explosion, then the acceleration.
      [0, 99400], [3.0, 100000, "lin"], [5.6, 100520, "lin"], [7.6, 360000, "ease"], [10.0, T_V2_27, "log"],
      // From here as in the v3 Orion cut: Saiph, Alnitak, then the sky comes alive; Bellatrix fades out at 9 Myr.
      [11.2, 1.0e6, "lin"], [13.0, 1.2e6, "lin"], [16.2, 1.6e6, "lin"],
      [18.4, 3.3e6, "log"], [19.6, 4.13783e6, "log"], [20.6, 5.310684e6, "log"], [21.5, 6.4318365e6, "log"],
      // Bellatrix, the last: a red giant from 7 Myr, gone (a white dwarf, too faint to see) at 9 Myr. Slowed to ~3 s.
      [22.3, 7.0e6, "log"], [25.3, 9.0e6, "lin"],
      [26.0, 9.5e6, "lin"], [29.7, 9.5e6],
    ],
    // v2's camera: on Betelgeuse, then widening to the whole of Orion, and it stays there.
    // From v2's 27th second the view is locked where it was then (the figure's average would drift in deep time,
    // pulled by a few nearby fast-moving stars of the figure).
    cam: [[0, { star: "Betelgeuse" }, 70], [5.6, { star: "Betelgeuse" }, 70], [7.4, ORI, 84], [10.0, LOCK, 85.0], [11.0, LOCK, 86], [29.7, LOCK, 86]],
    sn: { style: "hero", only: new Set(["Betelgeuse"]), remnants: 1 },
    snKeys: [
      [0, { style: "hero", only: new Set(["Betelgeuse"]), remnants: 1 }],
      [5.6, { style: "medium", only: ORION_FOUR, remnants: 0.8 }],
      // Only Orion's seven bright stars flash (Bellatrix fades instead); the fainter figure stars that also explode
      // in the model (π4 Ori, Meissa, π5 Ori) vanish without a flash, so the count matches the captions.
      [10.0, { style: "large", only: new Set(["Saiph", "Alnitak", "Mintaka"]), remnants: 1 }],
    ],
    // A thin ring on Bellatrix (faint by then) so its disappearance can be seen; the ring goes when the star does.
    select: { name: "Bellatrix", from: 21.6, to: 25.6 },
    // Only in the final hold: tonight's Orion, faintly, to show where it was.
    ghost: [[0, 0], [25.7, 0], [26.7, 0.5], [29.7, 0.5]],
    ghostStyle: [2.4, 1.2],
    // Names only where the viewer must find a star: Betelgeuse before it flares, Bellatrix as it turns red
    // (a dead star's name disappears with it).
    labels: [[0, { stars: ["Betelgeuse"], pole: false, compass: true }], [3.0, QUIET], [21.6, { stars: ["Bellatrix"], pole: false, compass: true }], [25.6, QUIET]],
  },
  // The way home, as in v3.
  {
    from: 29.7, to: 36.4, place: ZURICH, lst: LST_ORION, trails: false, continuous: true,
    time: [[29.7, 9.5e6], [33.3, 0, "ease"], [36.4, 0]],
    cam: [[29.7, LOCK, 86], [36.4, LOCK, 86]],
    sn: { style: "none", remnants: 0 },
    ghost: [[29.7, 0.5], [30.7, 0]],
    ghostStyle: [2.4, 1.2],
    labels: [[29.7, QUIET], [33.7, { stars: [], pole: false, compass: false }]],
  },
];

const captions: Caption[] = [
  // v2's captions, shifted by 17 s (the first is already fully visible on the first frame).
  { from: 0, to: 2.7, title: "Watch Orion's shoulder." },
  { from: 3.0, to: 6.6, title: "Betelgeuse goes supernova.", sub: "One possible future. The timing is uncertain.", note: "Shown in slow motion" },
  { from: 6.9, to: 11.0, title: "More of Orion's giants follow.", note: "Model estimates · timings uncertain by tens of percent" },
  // Then as in v3.
  // After Alnitak's glare has faded.
  { from: 14.6, to: 18.0, title: "Within 1.2 million years, five of Orion's seven brightest stars are gone." },
  // Bellatrix recedes at 18 km/s: magnitude 1.6 tonight, ~3.8 by 7 Myr, ~4.7 just before it goes at 9 Myr.
  { from: 22.2, to: 25.6, title: "Bellatrix, the last, drifts away and fades from view." },
  { from: 25.9, to: 29.6, eyebrow: "9 million years from now", title: "None of the seven remain." },
];

export const V4: Script = {
  ...V3,
  name: "v4",
  duration: 36.4,
  shots,
  captions,
  bodyClass: "film-v2 film-v3",
  // The title arrives while time is still rolling back to tonight.
  end: { ...V3.end, from: 30.9 },
};
