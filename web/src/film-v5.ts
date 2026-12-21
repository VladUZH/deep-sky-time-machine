// "Orion", vertical (1080×1920) for Shorts, Reels and TikTok: the v4 cut with the same events at the same seconds,
// framed tighter for a tall screen. Type and controls stay clear of the areas those apps cover (see .film-tall).
import type { CamKey, Script } from "./film";
import { V4 } from "./film-v4";

/** Horizontal field of a wide framing, for the tall frame; the target sits above the middle, clear of the readout. */
const tall = ([sec, aim, fov]: CamKey): CamKey => [sec, aim, fov * 0.6, 0.06];

export const V5: Script = {
  ...V4,
  name: "v5",
  shots: V4.shots.map((s) => ({ ...s, cam: s.cam.map(tall) })),
  bodyClass: "film-v2 film-v3 film-tall",
  end: {
    ...V4.end,
    html: `<div class="fe-title fe-message">Look at Orion tonight.</div>
      <div class="fe-sub fe-message-sub">It won't always be there.</div>
      <div class="fe-brand">Deep Sky <em>Time Machine</em></div>
      <div class="fe-cta">deep-sky-time-machine<br>.vercel.app</div>
      <div class="fe-credits">Hipparcos · Gaia DR3 (ESA/Gaia/DPAC) · HYG v4.1 (CC BY-SA 4.0)<br>Orbits: galpy · Constellations: Stellarium (CC BY-SA)</div>`,
  },
};
