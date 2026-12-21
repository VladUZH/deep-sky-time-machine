import "@fontsource-variable/inter-tight";
import "@fontsource/instrument-serif";
import "@fontsource/instrument-serif/400-italic.css";
import "./style.css";
import * as THREE from "three";
import {
  altAz, DEG, EPOCH_OFFSET, eqToHorizon, horizonToCamera, M3, mulv, NOW_YEAR, Precession, V3,
} from "./astro";
import { Catalog, loadCatalog, loadFaint } from "./data";
import { makeSkyline } from "./landscape";
import { SkyRenderer } from "./sky";
import { Dial, MEASURED_MAX, MODELLED_MAX, T_MAX, tToU, uToT } from "./ui/dial";
import {
  Chapter, DeepSky, Evolution, evoStage, HANDOVER_YR, ID_SYNTHETIC, loadEvolution, loadMonteCarlo, loadSpreadRates, loadSupernovae, Supernova, sunAt,
} from "./deep";
import { LocationPicker, Place } from "./ui/location";
import { SNQuad } from "./supernova";
import { STORIES, Story, StoryContext, storyById, Target, ZODIAC, zodiacStory } from "./tours";
import { CITIES } from "./ui/cities";
import { interaction, startAnalytics } from "./analytics";

// ------------------------------------------------------------------ state
const state = {
  t: 0, // years from now
  place: { name: "Zürich", lat: 47.377, lon: 8.541 } as Place,
  az: 180 * DEG,
  alt: 26 * DEG,
  fov: 124 * DEG,
  // "sky": orientation held at tonight's, so only the stars' own motion shows (the pole marker wanders).
  // "earth": the true view along Earth's precessing axis on the same calendar night.
  frame: "sky" as "sky" | "earth",
  showTrails: true,
  showUncertainty: true,
  speed: -1, // index into SPEEDS; -1 = choose automatically when play starts
  showLines: true,
  showNames: true,
  showMilkyWay: true,
  playing: false,
  intro: true,
  hourOffset: 0, // hours added to local midnight
  lst: null as number | null, // explicit sidereal angle (shared links, stories)
  story: "" as string,
  storyStep: 0,
  reverse: false, // play backwards in time
  compare: false, // holding "compare": tonight's figures and each star's path since tonight
};
const vel = { az: 0, alt: 0 };
/** Steady playback rates, years per second. */
const SPEEDS = [100, 1000, 10000, 100000, 1e6, 1e7];
const SPEED_LABELS = ["100 yr/s", "1,000 yr/s", "10,000 yr/s", "100,000 yr/s", "1 Myr/s", "10 Myr/s"];
/** Layers that can be switched off, in the order they appear in a shared link's "off" list. */
const LAYERS = ["lines", "names", "milkyway", "trails", "uncertainty"] as const;
const LAYER_STATE = { lines: "showLines", names: "showNames", milkyway: "showMilkyWay", trails: "showTrails", uncertainty: "showUncertainty" } as const;
const PLACE_KEY = "dstm-place-v1", SEEN_KEY = "dstm-seen-intro-v1";
/** Returning visitors get a shorter, quieter intro. */
const returning = (() => { try { return localStorage.getItem(SEEN_KEY) === "1"; } catch { return false; } })();

function clampLat(x: number) {
  return Math.max(-90, Math.min(90, x));
}
/** A place name that came from outside (a link, saved storage) is plain text: no markup, and not endless. */
function cleanName(x: unknown) {
  return String(x ?? "").replace(/[<>&]/g, "").trim().slice(0, 60);
}

/** A phone or similar small touch screen (not a tablet): compact layout, landscape. Checked again whenever the
 *  window changes size (a foldable opening, a tablet's split screen, a device emulator switching off). */
const FORCE_PHONE = new URLSearchParams(location.search).get("phone") === "1"; // preview the phone layout anywhere
const isPhone = () => FORCE_PHONE || (matchMedia("(pointer: coarse)").matches && Math.min(innerWidth, innerHeight) < 600);
const PHONE = isPhone();

/** Film mode (?film): the app is driven frame by frame by a scripted timeline (see film.ts) for video capture. */
const FILM = new URLSearchParams(location.search).has("film");
export type SnPolicy = { only?: Set<string>; style: "hero" | "large" | "medium" | "sparkle" | "none"; remnants?: number };

// Shareable view in the URL: ?t=50000&lat=..&lon=..&az=..&alt=..&fov=..
{
  const q = new URLSearchParams(location.search);
  const n = (k: string) => (q.has(k) && Number.isFinite(+q.get(k)!) ? +q.get(k)! : null);
  if (n("t") !== null) (state.t = Math.max(0, Math.min(1e8, n("t")!))), (state.intro = false);
  if (n("lat") !== null && n("lon") !== null)
    state.place = { name: cleanName(q.get("place")), lat: clampLat(n("lat")!), lon: n("lon")! };
  else {
    // The place chosen last time, if any.
    try {
      const p = JSON.parse(localStorage.getItem(PLACE_KEY) ?? "null");
      if (p && Number.isFinite(p.lat) && Number.isFinite(p.lon)) state.place = { name: cleanName(p.name), lat: clampLat(p.lat), lon: p.lon };
    } catch { /* ignore */ }
  }
  for (const k of (q.get("off") ?? "").split(",")) if (k in LAYER_STATE) state[LAYER_STATE[k as keyof typeof LAYER_STATE]] = false;
  if (n("speed") !== null) state.speed = Math.max(-1, Math.min(SPEEDS.length - 1, Math.round(n("speed")!)));
  if (q.get("rev") === "1") state.reverse = true;
  if (n("az") !== null) state.az = n("az")! * (Math.PI / 180);
  if (n("alt") !== null) state.alt = n("alt")! * (Math.PI / 180);
  if (n("fov") !== null) state.fov = n("fov")! * (Math.PI / 180);
  if (q.get("intro") === "0" || FILM) state.intro = false;
  if (n("hour") !== null) state.hourOffset = n("hour")!;
  if (n("lst") !== null) state.lst = n("lst")! * (Math.PI / 180);
  if (q.get("frame") === "earth") state.frame = "earth";
  if (q.get("story")) (state.story = q.get("story")!), (state.storyStep = Math.max(0, (n("step") ?? 1) - 1)), (state.intro = false);
}

/** The current view as a link: anyone opening it lands on exactly this sky. */
function viewUrl(theta: number, story?: { id: string; step: number }): string {
  const r = (x: number, d = 1) => +x.toFixed(d);
  const q = new URLSearchParams();
  if (story) {
    q.set("story", story.id);
    q.set("step", String(story.step + 1));
  }
  q.set("t", String(Math.round(state.t)));
  // A place found by the browser's location service is shared only to ~10 km.
  const dp = state.place.name === "Your location" ? 1 : 3;
  q.set("lat", String(r(state.place.lat, dp)));
  q.set("lon", String(r(state.place.lon, dp)));
  if (state.place.name) q.set("place", state.place.name);
  q.set("az", String(r((((state.az * 180) / Math.PI) % 360 + 360) % 360)));
  q.set("alt", String(r((state.alt * 180) / Math.PI)));
  q.set("fov", String(r((state.fov * 180) / Math.PI)));
  q.set("lst", String(r((((theta * 180) / Math.PI) % 360 + 360) % 360, 2)));
  if (state.frame === "earth") q.set("frame", "earth");
  const off = LAYERS.filter((k) => !state[LAYER_STATE[k]]);
  if (off.length) q.set("off", off.join(","));
  if (state.speed >= 0) q.set("speed", String(state.speed));
  if (state.reverse) q.set("rev", "1");
  return `${location.origin}${location.pathname}?${q.toString()}`;
}

// ------------------------------------------------------------------ helpers
const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** DOM writes only when the value changes: unchanged writes still cost style and layout work every frame. */
/** Text written by someone else (a story file) placed in HTML: never markup. */
const esc = (x: string) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const setText = (el: HTMLElement, v: string) => { if (el.textContent !== v) el.textContent = v; };
const setHTML = (el: HTMLElement, v: string) => { if (el.dataset.html !== v) (el.dataset.html = v), (el.innerHTML = v); };
const setClass = (el: HTMLElement, v: string) => { if (el.className !== v) el.className = v; };
/** A calendar year: "2027", "12,026" (a thousands comma only from 10,000, as years are usually written). */
const calYear = (y: number) => (y < 10000 ? String(y) : y.toLocaleString("en-US"));
const easeInOut = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
/** Try a download up to three times, a few seconds apart (a dropped connection is usually brief). */
function retry<T>(load: () => Promise<T>, tries = 3): Promise<T> {
  return load().catch((e) => {
    if (tries <= 1) throw e;
    return new Promise<T>((res, rej) => setTimeout(() => retry(load, tries - 1).then(res, rej), 2500));
  });
}
const norm = (v: V3): V3 => {
  const n = Math.hypot(...v);
  return [v[0] / n, v[1] / n, v[2] / n];
};

/** Local sidereal angle at local midnight tonight. Longitude enters only here. */
function tonightTheta(lon: number): number {
  const now = new Date();
  const localHours = now.getUTCHours() + now.getUTCMinutes() / 60 + lon / 15;
  const dayShift = localHours >= 12 && localHours < 36 ? 1 : 0;
  const jd0 = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + dayShift) / 86400000 + 2440587.5;
  const jd = jd0 - lon / 360;
  const gmst = 280.46061837 + 360.98564736629 * (jd - 2451545.0);
  return (((gmst + lon) % 360) + 360) % 360 * DEG;
}

// ------------------------------------------------------------------ boot
async function main() {
  startAnalytics();
  const canvas = $<HTMLCanvasElement>("#sky");
  const skyline = makeSkyline(11);
  const sky = new SkyRenderer(canvas, skyline);
  // Weak or overheating graphics chips can be reset by the system: say what happened instead of freezing.
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    showFatal(
      "The graphics card took a break",
      "Your computer reset its graphics processor, which sometimes happens on busy or older machines. Reload to continue where you were: the address bar keeps your place in time.",
      true,
    );
  });
  const [cat, deep] = await Promise.all([loadCatalog(), DeepSky.load()]);
  deep.onLoaded = (ch) => sky.addOrbitLayer(ch);
  const eraFailed = new Set<string>(); // one notice per era: retries carry on quietly
  deep.onError = (name) => {
    if (!eraFailed.has(name)) showToast("This era's star orbits did not download. Trying again…");
    eraFailed.add(name);
  };
  const z0 = deep.meta.sun.z[0];
  const prec = new Precession(cat.meta.precession.mats, cat.meta.precession.dt);

  sky.addStars(cat.data, cat.count, { lim: 6.4, offset: 0 });
  sky.addConstellations(cat);
  sky.addGhostConstellations(cat, EPOCH_OFFSET);
  // Trails for the stars whose motion you can follow: naked-eye or nearby, and actually moving.
  {
    const trailIdx: number[] = [];
    for (let i = 0; i < cat.count; i++) {
      const o = i * 8, d = cat.data;
      const dist = Math.hypot(d[o], d[o + 1], d[o + 2]);
      const speed = Math.hypot(d[o + 3], d[o + 4], d[o + 5]);
      if (speed > 0 && (cat.mag(i, EPOCH_OFFSET) < 5.2 || dist < 30)) trailIdx.push(i);
    }
    sky.addTrails(cat, trailIdx);
  }

  // Path of the celestial pole over one precession cycle, a faint dotted ring.
  const poleMat = sky.makeLineMaterial({
    color: new THREE.Color(1.0, 0.82, 0.55), warn: new THREE.Color(1, 1, 1), alpha: 0.16, width: 1.2, gap: 0, tear: 0,
  });
  const polePath: V3[] = [];
  for (let t = 0; t <= 26000; t += 200) {
    const P = prec.at(t);
    polePath.push([P[6], P[7], P[8]]);
  }
  sky.addPolyline(polePath, poleMat);
  sky.addPolyline(polePath.map(([x, y, z]) => [-x, -y, -z] as V3), poleMat);

  const P0 = prec.at(EPOCH_OFFSET);
  let theta0 = state.lst ?? tonightTheta(state.place.lon) + state.hourOffset * 15 * DEG;

  // Constellation bookkeeping for labels.
  const cons = cat.meta.constellations.map((c) => ({
    ...c,
    stars: [...new Set(c.segs)],
    rest: [] as number[],
    deform: 1,
    el: null as HTMLElement | null,
  }));
  const tmpA: V3 = [0, 0, 0], tmpB: V3 = [0, 0, 0];
  const angBetween = (i: number, j: number, t: number) => {
    const a = norm(cat.pos(i, t, tmpA)), b = norm(cat.pos(j, t, tmpB));
    return Math.acos(clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1));
  };
  for (const c of cons) for (let k = 0; k < c.segs.length; k += 2) c.rest.push(angBetween(c.segs[k], c.segs[k + 1], EPOCH_OFFSET));

  // ---------------------------------------------------------------- UI
  const ui = $("#ui");
  const dial = new Dial($("#dial-wrap"));
  const loc = new LocationPicker($("#top-left"), state.place);
  const labelsEl = $("#labels");
  /** "12,000 years from now", "1.29 million years from now": the same wording everywhere. */
  const fmtAhead = (t: number) =>
    t < 0.5 ? "tonight"
    : t < 1.5 ? "1 year from now"
    : t < 1e6 ? `${Math.round(t).toLocaleString("en-US")} years from now`
    : `${+(t / 1e6).toFixed(t < 1e7 ? 2 : 1)} million years from now`;
  const fmtYear = (t: number) => (t < 1e6 ? `year ${calYear(Math.round(NOW_YEAR + t))}` : `year ${+(t / 1e6).toFixed(t < 1e7 ? 2 : 1)} million`);
  dial.describe = (t) => (t < 0.5 ? "Tonight" : `${fmtAhead(t)[0].toUpperCase()}${fmtAhead(t).slice(1)} · ${fmtYear(t)}`);

  // Phones (and other small touch screens) get the compact layout; tablets keep the desktop one.
  // Upright phones see a tall, narrow sky: the same horizontal field of view would leave most of the screen
  // below the horizon, so every framing is tighter there (and loosens again when the phone turns).
  const UPRIGHT_FOV = 0.68;
  let upright = false;
  const fovK = () => (upright ? UPRIGHT_FOV : 1);
  const syncPhone = () => {
    const phone = isPhone(), up = phone && innerHeight > innerWidth;
    document.body.classList.toggle("phone", phone);
    document.body.classList.toggle("upright", up);
    if (up !== upright) state.fov = clamp(state.fov * (up ? UPRIGHT_FOV : 1 / UPRIGHT_FOV), 18 * DEG, 190 * DEG);
    upright = up;
  };
  syncPhone();
  // Upright, the controls take the bottom of a tall screen: look a little higher, so the horizon sits just above
  // them instead of a band of dark ground (unless a shared link says where to look).
  if (upright && !new URLSearchParams(location.search).has("alt")) state.alt = 47 * DEG;
  window.addEventListener("resize", syncPhone);
  // Upright works, but sideways shows the most sky: say so once, gently, after the first moments.
  if (upright && !FILM) setTimeout(() => upright && showToast("Tip: turn your phone sideways for the widest sky"), 6000);
  if (!state.intro) document.body.classList.add("interactive");
  else document.body.classList.add("in-intro");
  let introStart = 0; // clock time at which the intro (re)started
  const endIntro = (keepCaption = false) => {
    if (!state.intro) return;
    state.intro = false;
    document.body.classList.add("interactive");
    document.body.classList.remove("in-intro");
    try { localStorage.setItem(SEEN_KEY, "1"); } catch { /* private mode */ }
    if (!keepCaption) hideCaption();
    syncPlay();
  };
  $("#skip-intro").addEventListener("click", () => {
    interaction("skip-intro");
    endIntro(true);
    showChoices();
  });

  dial.onGrab = () => {
    interaction("dial");
    endIntro();
    exitStory();
    setPlaying(false);
    setFocus(null);
    timeAnim = null; // a glide in progress must not pull the knob away from the pointer
  };
  dial.onInput = (t) => (state.t = t);
  dial.onJump = (t) => watchSupernova(t);
  loc.onChange = (p) => {
    interaction("place");
    endIntro();
    setPlace(p);
    showCaption(p.name || "A new place on Earth", "The same stars, seen from another latitude", 5);
  };
  function setPlace(p: Place, remember = true) {
    state.place = p;
    loc.set(p);
    theta0 = tonightTheta(p.lon) + state.hourOffset * 15 * DEG;
    factsAt = -1;
    scan = null; // facts that depend on the hemisphere (pole star) are recomputed at once
    if (remember) try { localStorage.setItem(PLACE_KEY, JSON.stringify(p)); } catch { /* private mode */ }
  }

  let prevTJump = -1;
  let cloudHintShown = false;
  const playBtn = $<HTMLButtonElement>("#play");
  // The intro is time running, so the button shows "pause" while it plays.
  const syncPlay = () => {
    const on = state.playing || state.intro;
    playBtn.classList.toggle("on", on);
    playBtn.setAttribute("aria-label", on ? "Pause" : "Play");
  };
  const setPlaying = (on: boolean) => {
    state.playing = on;
    syncPlay();
  };
  const speedBtn = $<HTMLButtonElement>("#speed"), speedMenu = $("#speed-menu");
  const autoSpeed = (t: number) => (t < 20000 ? 1 : t < 200000 ? 2 : t < 2e6 ? 3 : t < 2e7 ? 4 : 5);
  const syncSpeed = () => {
    const i = state.speed < 0 ? autoSpeed(state.t) : state.speed;
    const label = `${state.reverse ? "◀ " : ""}${SPEED_LABELS[i]}`;
    if (speedBtn.textContent !== label) speedBtn.textContent = label;
    speedBtn.classList.toggle("auto", state.speed < 0);
  };
  const setSpeed = (i: number) => {
    state.speed = clamp(i, -1, SPEEDS.length - 1);
    syncSpeed();
  };
  const renderSpeedMenu = () => {
    speedMenu.innerHTML =
      `<button data-s="-1" class="${state.speed < 0 ? "on" : ""}">Automatic<small>faster as you travel deeper</small></button>` +
      SPEED_LABELS.map((l, i) => `<button data-s="${i}" class="${state.speed === i ? "on" : ""}">${l}</button>`).join("") +
      `<hr><button data-rev class="${state.reverse ? "on" : ""}">◀ Play backwards<small>watch the figures re-form (R)</small></button>`;
  };
  speedBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    endIntro();
    renderSpeedMenu();
    speedMenu.classList.toggle("hidden");
  });
  speedMenu.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest("button");
    if (!b) return;
    if (b.dataset.rev !== undefined) setReverse(!state.reverse);
    else setSpeed(Number(b.dataset.s));
    speedMenu.classList.add("hidden");
  });
  function setReverse(on: boolean) {
    state.reverse = on;
    if (on && state.t < 1) state.reverse = false; // nothing before tonight
    syncSpeed();
    showToast(state.reverse ? "Playing backwards: towards tonight" : "Playing forwards");
  }
  syncSpeed();
  syncPlay();
  playBtn.addEventListener("click", () => {
    interaction("play");
    if (state.intro) {
      endIntro();
      setPlaying(false);
      return;
    }
    if (!state.reverse && state.t >= T_MAX * 0.999) state.t = 0;
    if (state.reverse && state.t < 1) state.reverse = false;
    syncSpeed();
    setPlaying(!state.playing);
  });

  const toggles: Record<string, () => void> = {
    lines: () => (state.showLines = !state.showLines),
    names: () => (state.showNames = !state.showNames),
    milkyway: () => (state.showMilkyWay = !state.showMilkyWay),
    frame: () => (state.frame = state.frame === "sky" ? "earth" : "sky"),
    trails: () => (state.showTrails = !state.showTrails),
    uncertainty: () => (state.showUncertainty = !state.showUncertainty),
  };
  document.querySelectorAll<HTMLButtonElement>("[data-toggle]").forEach((b) =>
    b.addEventListener("click", () => {
      interaction(`toggle/${b.dataset.toggle}`);
      toggles[b.dataset.toggle!]();
      syncToggles();
    }),
  );
  // Phones: the layer switches fold behind one button, and the facts behind a one-line peek.
  const layersBtn = $("#layers-btn"), factsToggle = $("#facts-toggle");
  const setOpen = (cls: string, btn: HTMLElement, on: boolean) => {
    document.body.classList.toggle(cls, on);
    btn.setAttribute("aria-expanded", String(on));
  };
  layersBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    setOpen("layers-open", layersBtn, !document.body.classList.contains("layers-open"));
  });
  factsToggle.addEventListener("click", (e) => {
    e.stopPropagation();
    setOpen("facts-open", factsToggle, !document.body.classList.contains("facts-open"));
  });
  document.addEventListener("pointerdown", (e) => {
    const t = e.target as HTMLElement;
    if (!t.closest("#toggles, #layers-btn")) setOpen("layers-open", layersBtn, false);
    if (!t.closest("#facts")) setOpen("facts-open", factsToggle, false);
  });
  const syncToggles = () => {
    const on: Record<string, boolean> = {
      lines: state.showLines, names: state.showNames, milkyway: state.showMilkyWay, frame: true, trails: state.showTrails, uncertainty: state.showUncertainty,
    };
    document.querySelectorAll<HTMLButtonElement>("[data-toggle]").forEach((b) => {
      b.classList.toggle("on", on[b.dataset.toggle!]);
      if (b.dataset.toggle !== "frame") b.setAttribute("aria-pressed", String(on[b.dataset.toggle!]));
    });
    $("#frame-label").textContent = state.frame === "sky" ? "Sky held still" : "Earth's axis";
  };
  syncToggles();

  // About: pauses time while you read; closes with ×, Escape or a click outside.
  const about = $("#about"), storiesPanel = $("#stories");
  const setAbout = (open: boolean) => {
    about.classList.toggle("hidden", !open);
    if (open) document.body.classList.remove("layers-open");
    if (open) {
      interaction("about");
      endIntro();
      exitStory();
      setPlaying(false);
      about.querySelector(".panel-scroll")!.scrollTop = 0;
    }
  };
  $("#about-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    setAbout(about.classList.contains("hidden"));
  });
  about.querySelector(".close")!.addEventListener("click", () => setAbout(false));
  document.addEventListener("pointerdown", (e) => {
    const t = e.target as HTMLElement;
    if (!about.contains(t) && !t.closest("#about-btn")) about.classList.add("hidden");
    if (!speedMenu.contains(t) && t !== speedBtn) speedMenu.classList.add("hidden");
  });
  $("#stat-norv").textContent = `${Math.round((100 * cat.meta.noRv.length) / cat.count)}%`;
  $("#stat-gaia").textContent = cat.meta.gaiaRv.length.toLocaleString("en-US");

  // Back to tonight, and "hold to compare" with tonight's sky.
  const toNowBtn = $("#to-now"), compareBtn = $("#compare");
  const goToNow = () => {
    endIntro();
    exitStory();
    setPlaying(false);
    state.reverse = false;
    syncSpeed();
    timeAnim = { from: state.t, to: 0, start: clockNow, dur: 1.6 };
  };
  toNowBtn.addEventListener("click", goToNow);
  let compareHinted = false;
  const setCompare = (on: boolean) => {
    if (on && (state.t < 500 || state.t > 2.5e6)) {
      if (state.t > 2.5e6) showToast("Nothing of tonight's figures is left to compare with this far ahead");
      on = false;
    }
    if (on && !compareHinted) {
      compareHinted = true;
      showToast("Gold: tonight's figures. Each line runs from where a star is tonight to where it is now");
    }
    if (on) interaction("compare");
    state.compare = on;
    compareBtn.classList.toggle("active", on);
    document.body.classList.toggle("comparing", on);
  };
  compareBtn.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    compareBtn.setPointerCapture(e.pointerId);
    setCompare(true);
  });
  for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) compareBtn.addEventListener(ev, () => setCompare(false));
  compareBtn.addEventListener("contextmenu", (e) => e.preventDefault()); // a long press on a phone is a hold, not a menu

  // Click the date to type one: 12000, 1.5M, 50k, 3 Myr, AD 3000, year 14000.
  const readTEl = $("#read-t");
  readTEl.addEventListener("click", () => {
    interaction("type-date");
    if (readTEl.querySelector("input")) return;
    endIntro();
    exitStory();
    setPlaying(false);
    const input = document.createElement("input");
    input.className = "year-input";
    input.placeholder = "12000 · 1.5M · AD 3000";
    input.setAttribute("aria-label", "Years from now, or a calendar year");
    readTEl.textContent = "";
    readTEl.dataset.html = "";
    readTEl.appendChild(input);
    input.focus();
    let done = false;
    const finish = (apply: boolean) => {
      if (done) return;
      done = true;
      const t = apply ? parseWhen(input.value) : null;
      input.remove();
      readTEl.dataset.html = "_"; // force the readout to redraw
      if (apply && t === null && input.value.trim()) showToast("Try 12000, 1.5M, 50k or AD 3000");
      if (t !== null) timeAnim = { from: state.t, to: t, start: clockNow, dur: 1.8 };
    };
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") finish(true);
      if (e.key === "Escape") finish(false);
    });
    input.addEventListener("blur", () => finish(true));
  });
  function parseWhen(raw: string): number | null {
    const s = raw.trim().toLowerCase().replace(/[,\s_']/g, "");
    if (!s) return null;
    const cal = s.match(/^(?:ad|ce|year)?(\d+(?:\.\d+)?)(?:ad|ce)?$/);
    const isCal = /^(ad|ce|year)|(ad|ce)$/.test(s);
    if (cal && isCal) return clamp(+cal[1] - NOW_YEAR, 0, T_MAX);
    const m = s.match(/^\+?(\d+(?:\.\d+)?)(k|kyr|thousand|m|myr|million|mio|yr|yrs|years?|y)?$/);
    if (!m) return null;
    const mult = !m[2] || /^(yr|yrs|years?|y)$/.test(m[2]) ? 1 : /^k/.test(m[2]) || m[2] === "thousand" ? 1e3 : 1e6;
    return clamp(+m[1] * mult, 0, T_MAX);
  }

  // Keyboard. Escape closes whatever is open, innermost first.
  window.addEventListener("keydown", (e) => {
    if ((e.target as HTMLElement).tagName === "INPUT") return;
    // Cmd/Ctrl/Alt combinations belong to the browser (copy, reload, address bar): they are not our shortcuts.
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === "escape") {
      if (!about.classList.contains("hidden")) return setAbout(false);
      if (!storiesPanel.classList.contains("hidden")) return void storiesPanel.classList.add("hidden");
      if (!speedMenu.classList.contains("hidden")) return void speedMenu.classList.add("hidden");
      if (loc.isOpen) return loc.toggle(false);
      if (story) return void exitStory();
      if (selected) return void select(null);
      if (state.intro) return void (endIntro(true), showChoices());
      return;
    }
    if (story) {
      if (k === "arrowright" || k === "enter") return void (e.preventDefault(), storyNext());
      if (k === "arrowleft") return void (e.preventDefault(), storyGo(story.i - 1));
      if (k === " ") return void (e.preventDefault(), setStoryPause(!story.paused));
    }
    if (k === "c") {
      if (!e.repeat) setCompare(true);
      return;
    }
    if (k === " ") {
      e.preventDefault();
      playBtn.click();
    } else if (k === "home") goToNow();
    else if (k === "r") setReverse(!state.reverse);
    else if (k === "l") toggles.lines();
    else if (k === "n") toggles.names();
    else if (k === "m") toggles.milkyway();
    else if (k === "f") toggles.frame();
    else if (k === "t") toggles.trails();
    else if (k === "u") toggles.uncertainty();
    else if (k === "[" || k === "]") {
      const cur = state.speed < 0 ? autoSpeed(state.t) : state.speed;
      setSpeed(cur + (k === "]" ? 1 : -1));
    }
    else if (k === "arrowright" || k === "arrowleft") {
      endIntro();
      timeAnim = null;
      const u = tToU(state.t) + (k === "arrowright" ? 1 : -1) * (e.shiftKey ? 0.05 : 0.01);
      state.t = uToT(clamp(u, 0, 1));
    } else return;
    syncToggles();
  });
  window.addEventListener("keyup", (e) => {
    if (e.key.toLowerCase() === "c") setCompare(false);
  });
  window.addEventListener("blur", () => setCompare(false));

  // Look around: drag the sky, scroll or pinch to zoom. A click or tap that does not drag picks a star.
  // Touch: one finger turns the sky, two fingers pinch to zoom (and turn it by their midpoint).
  let drag: { id: number; x: number; y: number; x0: number; y0: number; moved: boolean; touch: boolean } | null = null;
  const fingers = new Map<number, { x: number; y: number }>();
  let pinch: { d: number; fov: number; mx: number; my: number } | null = null;
  const lookAround = () => {
    endIntro();
    setFocus(null); // looking around takes the camera back
    if (story) story.free = true; // the visitor looks around; the story keeps time but stops steering
  };
  const turnBy = (dx: number, dy: number, fling = true) => {
    const k = state.fov / window.innerWidth;
    state.az -= dx * k;
    state.alt = clamp(state.alt + dy * k, -10 * DEG, 89 * DEG);
    vel.az = fling ? -dx * k * 0.6 : 0;
    vel.alt = fling ? dy * k * 0.6 : 0;
  };
  const span = () => {
    const [a, b] = [...fingers.values()];
    return { d: Math.max(Math.hypot(a.x - b.x, a.y - b.y), 1), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  };
  canvas.addEventListener("pointerdown", (e) => {
    canvas.setPointerCapture(e.pointerId);
    if (e.pointerType === "touch") {
      interaction("touch");
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (fingers.size === 2) {
        // A second finger: from now on this gesture zooms; it is never a tap.
        const s = span();
        pinch = { ...s, fov: state.fov };
        if (drag) drag.moved = true;
        lookAround();
        interaction("pinch");
        return;
      }
      if (fingers.size > 2) return;
    }
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, moved: false, touch: e.pointerType === "touch" };
    canvas.classList.add("grabbing");
  });
  canvas.addEventListener("pointermove", (e) => {
    if (fingers.has(e.pointerId)) fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && fingers.size >= 2) {
      const s = span();
      state.fov = clamp((pinch.fov * pinch.d) / s.d, 18 * DEG, 190 * DEG);
      turnBy(s.mx - pinch.mx, s.my - pinch.my, false);
      pinch.mx = s.mx;
      pinch.my = s.my;
      return;
    }
    if (!drag) {
      // Hint that stars are clickable (a mouse only: fingers do not hover).
      if (e.pointerType === "mouse") canvas.classList.toggle("over-star", pickStar(e.clientX, e.clientY, true) !== null);
      return;
    }
    if (e.pointerId !== drag.id) return;
    // A finger wobbles more than a mouse: it must travel further before a tap becomes a drag.
    if (!drag.moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < (drag.touch ? 10 : 4)) return;
    if (!drag.moved) {
      drag.moved = true;
      lookAround();
    }
    turnBy(e.clientX - drag.x, e.clientY - drag.y);
    drag.x = e.clientX;
    drag.y = e.clientY;
  });
  const endDrag = (e: PointerEvent) => {
    fingers.delete(e.pointerId);
    if (pinch) {
      if (fingers.size >= 2) {
        const s = span(); // a third finger lifted: carry on with the two left
        pinch = { ...s, fov: state.fov };
        return;
      }
      pinch = null;
      // One finger still down: it carries on turning the sky (and is not a tap).
      const [rest] = [...fingers.entries()];
      drag = rest ? { id: rest[0], x: rest[1].x, y: rest[1].y, x0: rest[1].x, y0: rest[1].y, moved: true, touch: true } : null;
      if (!drag) canvas.classList.remove("grabbing");
      return;
    }
    if (!drag || e.pointerId !== drag.id) return;
    const tap = !drag.moved && e.type === "pointerup", touch = drag.touch;
    drag = null;
    canvas.classList.remove("grabbing");
    if (tap) {
      const hit = pickStar(e.clientX, e.clientY, false, touch);
      if (hit) {
        endIntro();
        select(hit);
      } else if (selected) select(null);
      else endIntro();
    }
  };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);
  // Safari zooms the whole page on a pinch unless its own gesture events are cancelled.
  for (const ev of ["gesturestart", "gesturechange", "gestureend"]) document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      endIntro();
      state.fov = clamp(state.fov * Math.exp(e.deltaY * 0.0012), 18 * DEG, 190 * DEG);
    },
    { passive: false },
  );
  window.addEventListener("resize", () => sky.resize());

  // ---------------------------------------------------------------- captions
  const capEl = $("#caption");
  let capKey = "";
  let capHideAt = 0;
  let capTimer = 0;
  /** A caption above the sky. `eyebrow` is a small line above the title; `actions` become buttons. */
  function showCaption(title: string, sub: string, holdSeconds = 0, note = "", opts: { eyebrow?: string; actions?: [string, () => void][] } = {}) {
    if (FILM) return; // the film has its own captions
    capHideAt = holdSeconds ? performance.now() + holdSeconds * 1000 : 0;
    const key = title + sub + note + (opts.eyebrow ?? "");
    if (key === capKey) return;
    capKey = key;
    capEl.classList.remove("show");
    clearTimeout(capTimer);
    capTimer = window.setTimeout(() => {
      capEl.innerHTML =
        (opts.eyebrow ? `<div class="cap-eyebrow">${opts.eyebrow}</div>` : "") +
        `<div class="cap-title">${title}</div>` +
        (sub ? `<div class="cap-sub">${sub}</div>` : "") +
        (note ? `<div class="cap-note">${note}</div>` : "") +
        (opts.actions ? `<div class="cap-actions">${opts.actions.map(([l], i) => `<button data-a="${i}" class="pill${i === 0 ? " primary" : ""}">${l}</button>`).join("")}</div>` : "");
      capEl.querySelectorAll<HTMLButtonElement>("[data-a]").forEach((b) =>
        b.addEventListener("click", () => {
          hideCaption();
          opts.actions![Number(b.dataset.a)][1]();
        }),
      );
      capEl.classList.toggle("has-actions", !!opts.actions);
      capEl.classList.add("show");
      setTimeout(refreshBlockers, 0); // (deferred: captions can be shown before the label code below is set up)
    }, 450);
  }
  function hideCaption() {
    capKey = "";
    capHideAt = 0;
    clearTimeout(capTimer);
    capEl.classList.remove("show", "has-actions");
    setTimeout(refreshBlockers, 0);
  }
  /** The end of the intro: three ways in. */
  function showChoices() {
    showCaption("The stars are moving.", "Discover what your night sky will become.", 14, "", {
      actions: [
        ["Explore the sky", () => {}],
        ["Watch a star explode", () => {
          const b = supernovae.find((e) => e.name === "Betelgeuse");
          if (b) watchSupernova(b.t);
        }],
        ["Your star sign", () => {
          storiesPanel.classList.remove("hidden");
          storiesPanel.querySelector(".zodiac")?.scrollIntoView({ block: "nearest" });
          storiesPanel.querySelector(".zodiac")?.classList.add("pulse");
        }],
      ],
    });
  }

  // ---------------------------------------------------------------- labels
  const pool: HTMLElement[] = [];
  let poolUsed = 0;
  // Keep sky labels out from under the interface panels.
  let blockers: DOMRect[] = [];
  const refreshBlockers = () =>
    (blockers = ["#top-left", "#actions", "#story-bar", "#facts", "#star-card", "#toggles", "#readout", "#dial-wrap", "#play", "#film-cap", "#caption", "#layers-btn"]
      .map((s) => $(s))
      .filter((el) => el && getComputedStyle(el).visibility !== "hidden" && getComputedStyle(el).display !== "none" && (!FILM || el.id !== "film-cap" || +el.style.opacity > 0.02))
      // On a phone's small screen, names under a caption make both unreadable; desktop has room for both.
      .filter((el) => el.id !== "caption" || (document.body.classList.contains("phone") && el.classList.contains("show")))
      .map((el) => el.getBoundingClientRect()));
  refreshBlockers();
  window.addEventListener("resize", refreshBlockers);
  setInterval(refreshBlockers, 1000);
  const blocked = (x: number, y: number) =>
    blockers.some((r) => x > r.left - 16 && x < r.right + 16 && y > r.top - 12 && y < r.bottom + 12);
  // Sky labels claim a box; a later label that would overlap one already placed is skipped.
  let placed: number[] = [];
  const label = (x: number, y: number, text: string, cls: string, opacity = 1, avoid = false, centred = false) => {
    const w = text.length * (cls.includes("con") || cls.includes("pole") ? 8.2 : 6.6) + 6, h = 15;
    // Both ends of the text must be clear of panels and captions, not just where it starts.
    if (blocked(x, y) || (text && blocked(centred ? x + w / 2 : x + w, y)) || (text && centred && blocked(x - w / 2, y))) return;
    if (avoid) {
      const x0 = centred ? x - w / 2 : x, y0 = centred ? y - h / 2 : y - 4;
      for (let k = 0; k < placed.length; k += 4)
        if (x0 < placed[k + 2] && x0 + w > placed[k] && y0 < placed[k + 3] && y0 + h > placed[k + 1]) return;
      placed.push(x0, y0, x0 + w, y0 + h);
    }
    let el = pool[poolUsed];
    if (!el) {
      el = document.createElement("div");
      labelsEl.appendChild(el);
      pool.push(el);
    }
    poolUsed++;
    if (el.textContent !== text) el.textContent = text;
    if (el.className !== cls) el.className = cls;
    const tr = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`, op = opacity.toFixed(2);
    if (el.dataset.tr !== tr) (el.dataset.tr = tr), (el.style.transform = tr);
    if (el.dataset.op !== op) (el.dataset.op = op), (el.style.opacity = op);
    if (el.style.display) el.style.display = "";
  };

  // ---------------------------------------------------------------- star sources
  // Facts and labels read stars from the same model the GPU draws: straight lines (catalogue), or orbits (chapter).
  interface Source {
    key: string;
    n: number;
    pos(i: number, out: V3): boolean;
    absmag(i: number): number;
    name(i: number): string | null; // proper name, if any
    label(i: number): string;
    synthetic(i: number): boolean;
  }
  let evolution: Evolution | null = null;
  let supernovae: Supernova[] = [];
  const linearSource = (tJ: number): Source => ({
    key: "linear",
    n: cat.count,
    pos: (i, out) => (evolution ? evoStage(evolution, i, tJ - EPOCH_OFFSET) >= 0 : true) && (cat.pos(i, tJ, out), true),
    absmag: (i) => cat.data[i * 8 + 6] + (evolution ? evolution.dmag[i] * Math.max(0, evoStage(evolution, i, tJ - EPOCH_OFFSET)) : 0),
    name: (i) => cat.names.get(i) ?? null,
    label: (i) => cat.label(i),
    synthetic: () => false,
  });
  const orbitSource = (ch: Chapter, t: number): Source => ({
    key: ch.name,
    n: ch.n,
    pos: (i, out) => evoStage(ch.evo, i, t) >= 0 && ch.pos(i, t, out),
    absmag: (i) => ch.absmag[i] + ch.evo.dmag[i] * Math.max(0, evoStage(ch.evo, i, t)),
    name: (i) => (ch.id[i] >= 0 ? cat.names.get(ch.id[i]) ?? null : null),
    label: (i) => (ch.id[i] >= 0 ? cat.label(ch.id[i]) : ch.id[i] === ID_SYNTHETIC ? "A statistical star" : "An uncatalogued star"),
    // For the readout, a real star whose radial velocity had to be drawn counts as statistical too.
    synthetic: (i) => (ch.flags[i] & 3) !== 0,
  });

  // ---------------------------------------------------------------- facts (recomputed a few times a second)
  let facts = {
    src: linearSource(EPOCH_OFFSET) as Source,
    brightest: -1, brightMag: 0, nearest: -1, nearDist: 0, pole: -1, poleSep: 0, named: [] as number[], statShare: 0,
    tJ: -1e9, poleSign: 1,
  };
  let factsAt = -1;
  // The facts scan walks every star (up to ~90,000 in deep time). It runs in slices of a few milliseconds per
  // frame, so slow computers never stall; the panel updates when a full pass completes.
  type Scan = {
    src: Source; tJ: number; pole: V3; poleSign: number; i: number;
    bi: number; bm: number; ni: number; nd: number; pi: number; ps: number; eye: number; eyeStat: number;
    bright: { i: number; m: number }[];
  };
  let scan: Scan | null = null;
  function startScan(tJ: number, pole: V3, src: Source, poleSign: number) {
    scan = { src, tJ, pole, poleSign, i: 0, bi: -1, bm: 99, ni: -1, nd: 1e9, pi: -1, ps: 1e9, eye: 0, eyeStat: 0, bright: [] };
  }
  function stepScan(budgetMs: number) {
    if (!scan) return;
    const S = scan, { src, pole } = S, p: V3 = [0, 0, 0];
    const deadline = performance.now() + budgetMs;
    while (S.i < src.n) {
      const end = Math.min(src.n, S.i + 2000);
      for (let i = S.i; i < end; i++) {
        if (!src.pos(i, p)) continue;
        const d = Math.hypot(p[0], p[1], p[2]);
        const m = src.absmag(i) + 5 * Math.log10(Math.max(d, 1e-3) / 10);
        if (m < S.bm) (S.bm = m), (S.bi = i);
        if (d < S.nd) (S.nd = d), (S.ni = i);
        if (m < 6.5) {
          S.eye++;
          if (src.synthetic(i)) S.eyeStat++;
        }
        if (m < 3.4) {
          const sep = Math.acos(clamp((p[0] * pole[0] + p[1] * pole[1] + p[2] * pole[2]) / d, -1, 1));
          if (sep < S.ps) (S.ps = sep), (S.pi = i);
        }
        if (m < 1.75) S.bright.push({ i, m });
      }
      S.i = end;
      if (performance.now() > deadline) return;
    }
    scan = null;
    finishFacts(S);
  }
  function finishFacts(S: Scan) {
    const { src, tJ, bright } = S;
    bright.sort((a, b) => a.m - b.m);
    facts = {
      src, brightest: S.bi, brightMag: S.bm, nearest: S.ni, nearDist: S.nd, pole: S.pi, poleSep: S.ps,
      named: bright.slice(0, 22).map((b) => b.i).filter((i, k) => src.name(i) !== null || bright[k].m < 0.6),
      statShare: S.eye ? S.eyeStat / S.eye : 0,
      tJ, poleSign: S.poleSign,
    };
    for (const c of cons) {
      // Shape change = how unevenly the figure's segments have stretched (uniform scaling keeps the shape).
      // A figure fades once most of its segments have stretched differently from the whole.
      const logs: number[] = [];
      for (let k = 0; k < c.segs.length; k += 2)
        logs.push(Math.log(Math.max(angBetween(c.segs[k], c.segs[k + 1], tJ), 1e-6) / Math.max(c.rest[k / 2], 1e-5)));
      if (logs.length) {
        const med = [...logs].sort((a, b) => a - b)[logs.length >> 1];
        // Fraction of segments whose stretch departs clearly from the figure as a whole.
        c.deform = logs.filter((x) => Math.abs(x - med) > 0.3).length / logs.length;
      } else c.deform = 0;
    }
  }

  const factPole = $("#fact-pole"), factPoleSub = $("#fact-pole-sub"), factsPeek = $("#facts-peek");
  const factBright = $("#fact-bright"), factBrightSub = $("#fact-bright-sub");
  const factNear = $("#fact-near"), factNearSub = $("#fact-near-sub");
  const readT = $("#read-t"), readYear = $("#read-year"), readZone = $("#read-zone"), loadingChip = $("#loading");
  const nearEyebrow = $("#fact-near-eyebrow");
  const precNote = $("#prec-note");

  const fmtLy = (pc: number) => {
    const ly = pc * 3.26156;
    return ly < 100 ? `${ly.toFixed(ly < 10 ? 2 : 1)} light-years` : `${Math.round(ly).toLocaleString("en-US")} light-years`;
  };

  function updateHud(tJ: number) {
    const t = state.t;
    if (readT.querySelector("input")) return; // the visitor is typing a date
    if (t < 0.5) {
      setHTML(readT, "Tonight");
      setText(readYear, `Year ${NOW_YEAR}`);
    } else if (t < 1e6) {
      setHTML(readT, `<span class="plus">+</span>${Math.round(t).toLocaleString("en-US")}<span class="unit"> ${Math.round(t) === 1 ? "year" : "years"}</span>`);
      setText(readYear, `Year ${calYear(Math.round(NOW_YEAR + t))}`);
    } else {
      const v = String(+(t / 1e6).toFixed(t < 1e7 ? 2 : 1));
      setHTML(readT, `<span class="plus">+</span>${v}<span class="unit"> million years</span>`);
      setText(readYear, `Year ${v} million`);
    }
    if (t <= MEASURED_MAX * 1.001) {
      setText(readZone, "Projected from measurements");
      setClass(readZone, "zone-chip");
    } else if (t < HANDOVER_YR) {
      setText(readZone, "Modelled · straight-line motion");
      setClass(readZone, "zone-chip warm");
    } else if (t <= MODELLED_MAX * 1.001) {
      setText(readZone, "Modelled · orbits through the Galaxy");
      setClass(readZone, "zone-chip warm");
    } else {
      setText(readZone, `Statistical · ${Math.round(facts.statShare * 100)}% of bright stars drawn from a model`);
      setClass(readZone, "zone-chip rose");
    }
    setText(nearEyebrow, facts.src.key === "linear" ? "Nearest star" : "Nearest bright-class star");
    precNote.classList.toggle("hidden", prec.valid(tJ));

    if (facts.pole >= 0) {
      const sep = facts.poleSep / DEG;
      if (sep < 6) {
        setText(factPole, facts.src.label(facts.pole));
        setText(factPoleSub, `${sep.toFixed(1)}° from the ${facts.poleSign > 0 ? "north" : "south"} celestial pole`);
      } else {
        setText(factPole, "None");
        setText(factPoleSub, `Nearest bright star: ${facts.src.label(facts.pole)}, ${sep.toFixed(0)}° away`);
      }
    }
    if (facts.brightest >= 0) {
      setText(factsPeek, `Brightest: ${facts.src.label(facts.brightest)}`); // the phone's one-line summary
      setText(factBright, facts.src.label(facts.brightest));
      setText(factBrightSub, `magnitude ${facts.brightMag.toFixed(2).replace("-", "−")}`);
    }
    if (facts.nearest >= 0) {
      setText(factNear, facts.src.label(facts.nearest));
      setText(factNearSub, fmtLy(facts.nearDist));
    }
  }

  // ---------------------------------------------------------------- stories
  const GAL2EQ: M3 = [-0.0548755604, 0.4941094279, -0.867666149, -0.8734370902, -0.44482963, -0.1980763734, -0.4838350155, 0.7469822445, 0.4559837762];
  const nameIndex = new Map(cat.meta.names.map((x) => [x.name, x.i]));
  const consByAbbr = new Map(cons.map((c) => [c.abbr, c]));
  type StoryRun = {
    def: Story; i: number; start: number; fromT: number; free: boolean;
    /** Arrival text shown (it waits for the facts of the destination moment). */
    arrived: boolean;
    /** The story plays on by itself: the moment a step arrives, the journey to the next one begins. */
    travel: number; paused: boolean;
    /** Where the visitor was before the story moved them, to go back afterwards. */
    home: { place: Place; theta: number; frame: "sky" | "earth" } | null;
  };
  let story: StoryRun | null = null;
  let clockNow = 0;

  const ctx: StoryContext = {
    conName: (a) => consByAbbr.get(a)?.name ?? a,
    deform: (a) => consByAbbr.get(a)?.deform ?? 0,
    dead: (a, t) => {
      const c = consByAbbr.get(a);
      if (!c) return { dead: 0, total: 0 };
      const dead = evolution ? c.stars.filter((i) => evolution!.tDeath[i] < t).length : 0;
      return { dead, total: c.stars.length };
    },
    poleStar: () => (facts.pole >= 0 && facts.poleSep < 6 * DEG ? facts.src.label(facts.pole) : "no bright star"),
    statShare: () => facts.statShare,
  };

  /** Chapter-local index of a catalogue star (cached per chapter). */
  const chIndex = new WeakMap<Chapter, Map<number, number>>();
  const indexIn = (ch: Chapter, i: number) => {
    let m = chIndex.get(ch);
    if (!m) {
      m = new Map();
      for (let j = 0; j < ch.n; j++) if (ch.id[j] >= 0) m.set(ch.id[j], j);
      chIndex.set(ch, m);
    }
    return m.get(i);
  };
  /**
   * Position (pc, J2000, from the Sun) of a catalogue star at t years from now, from the model drawn on screen.
   * Null when the era's orbits do not hold the star at that moment: an era stores a star only while it is
   * brighter than magnitude 7.75, and a straight line would be the wrong model that far ahead.
   */
  function catPos(i: number, t: number, out: V3): V3 | null {
    const name = deep.chapterFor(t);
    const ch = name ? deep.loaded.get(name) : null;
    if (ch) {
      const j = indexIn(ch, i);
      return j !== undefined && ch.pos(j, t, out) ? out : null;
    }
    // Before the hand-over, and while an era is still loading, straight lines are what the screen shows.
    return cat.pos(i, t + EPOCH_OFFSET, out);
  }

  /** Direction (J2000 unit vector) of a story target at t years from now. */
  function targetDir(target: Target, t: number, P: M3): V3 | null {
    const tJ = t + EPOCH_OFFSET;
    const p: V3 = [0, 0, 0];
    if ("star" in target) {
      const i = nameIndex.get(target.star);
      if (i === undefined) return null;
      const q = catPos(i, t, p);
      return q ? norm(q) : null;
    }
    if ("con" in target) {
      const c = consByAbbr.get(target.con);
      if (!c) return null;
      const sum: V3 = [0, 0, 0];
      for (const i of c.stars) {
        const d = norm(cat.pos(i, tJ, p));
        sum[0] += d[0]; sum[1] += d[1]; sum[2] += d[2];
      }
      return norm(sum);
    }
    if ("pole" in target) {
      const s = state.place.lat >= 0 ? 1 : -1;
      return [s * P[6], s * P[7], s * P[8]];
    }
    const l = sunAt(deep.meta, t).lgc;
    return mulv(GAL2EQ, [Math.cos(l), Math.sin(l), 0]);
  }

  const storyBar = $("#story-bar"), storyCount = $("#story-count"), storyTitle = $("#story-name");
  const storyPrev = $<HTMLButtonElement>("#story-prev"), storyNextBtn = $<HTMLButtonElement>("#story-next");
  const storyPauseBtn = $<HTMLButtonElement>("#story-pause");
  const cityPlace = (n: string): Place => {
    const c = CITIES.find((x) => x[0] === n)!;
    return { name: c[0], lat: c[2], lon: c[3] };
  };

  async function startStory(def: Story, i = 0, fromLink = false) {
    interaction(`story/${def.id}`);
    endIntro();
    exitStory();
    setPlaying(false);
    select(null);
    setFocus(null);
    timeAnim = null;
    const home = { place: { ...state.place }, theta: theta0, frame: state.frame };
    // Choose a sky rotation that puts the story's anchor target on the meridian, and, if it never rises
    // high from here, a place on Earth where it does.
    const anchor = def.steps[def.anchor ?? 0];
    const first = anchor.target ?? def.steps.find((s) => s.target)?.target;
    const P = prec.at(EPOCH_OFFSET);
    if (first && !fromLink) {
      const ch = deep.chapterFor(anchor.t);
      // The anchor moment is in deep time: use the integrated orbit (if it cannot be had, straight lines will do).
      if (ch) await deep.ensure(ch).catch(() => {});
      const dir = targetDir(first, anchor.t, P);
      if (dir) {
        const v = mulv(P0, dir);
        const dec = Math.asin(clamp(v[2], -1, 1)) / DEG;
        const lat = state.place.lat;
        // The pole story is about the northern pole stars (Polaris, Vega): it needs a northern sky.
        const needMove = "pole" in first ? lat < 22 : 90 - Math.abs(lat - dec) < 22;
        if (needMove) {
          const ref = cityPlace(dec >= 0 || "pole" in first ? "Zürich" : "Paranal (VLT)");
          setPlace(ref, false);
          showToast("pole" in first
            ? `Viewing from ${ref.name}: the northern pole stars are hidden from ${home.place.name || "here"}`
            : `Viewing from ${ref.name}, where this part of the sky rises high`);
        }
        if (!("pole" in first)) theta0 = Math.atan2(v[1], v[0]);
      }
    }
    if (def.frame) state.frame = def.frame;
    syncToggles();
    storyClockPrev = clockNow;
    story = { def, i: 0, start: clockNow, fromT: state.t, free: false, arrived: false, travel: 0, paused: false, home: fromLink ? null : home };
    syncStoryPause();
    storyBar.classList.remove("hidden");
    storyTitle.textContent = def.title;
    document.body.classList.add("in-story");
    storyGo(i);
  }

  /** Go to step i. `auto`: the story moving on by itself, so the caption just shown stays up during the journey. */
  function storyGo(i: number, auto = false) {
    if (!story) return;
    i = clamp(i, 0, story.def.steps.length - 1);
    const st = story.def.steps[i];
    const far = Math.abs(Math.log10(1 + st.t) - Math.log10(1 + state.t)) > 0.02;
    // A step at the moment we are already at only needs the camera to turn: no waiting before the story starts.
    const travel = Math.abs(st.t - state.t) < 1 ? Math.min(st.travel, 1) : st.travel;
    Object.assign(story, { i, start: clockNow, fromT: state.t, free: false, arrived: false, travel });
    const name = deep.chapterFor(st.t);
    if (name) deep.ensure(name);
    const nextT = story.def.steps[i + 1]?.t;
    if (nextT !== undefined) {
      const nn = deep.chapterFor(nextT);
      if (nn) deep.ensure(nn);
    }
    // Departure. Playing on, the last caption stays up while we travel, so there is time to read it. A jump the
    // visitor asked for (Next, Back) says where we are going instead. The step's own text waits for arrival.
    capKey = "";
    if (far && !auto) showCaption(cap(fmtAhead(st.t)), "", 0, "", { eyebrow: st.t > state.t ? "Travelling forward in time" : "Travelling back towards tonight" });
    storyCount.textContent = `${i + 1} / ${story.def.steps.length}`;
    storyPrev.disabled = i === 0;
    storyNextBtn.textContent = i === story.def.steps.length - 1 ? "Finish" : "Next";
  }
  const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

  function storyNext() {
    if (!story) return;
    if (story.i >= story.def.steps.length - 1) exitStory();
    else storyGo(story.i + 1);
  }

  function exitStory() {
    if (!story) return;
    const home = story.home;
    story = null;
    storyBar.classList.add("hidden");
    document.body.classList.remove("in-story");
    hideCaption();
    // Take the visitor back where they were standing.
    if (home && (home.place.lat !== state.place.lat || home.place.lon !== state.place.lon)) {
      setPlace(home.place, false);
      showToast(`Back in ${home.place.name || "your place"}`);
    }
    if (home) {
      theta0 = home.theta;
      state.frame = home.frame;
      syncToggles();
    }
  }

  /** Carry time towards the step's moment (in log space, so long jumps feel even). */
  function storyTime(clock: number, srcKey: string) {
    if (!story) return;
    // A pause holds everything: the journey through time and the reading clock.
    if (story.paused) story.start += clock - storyClockPrev;
    storyClockPrev = clock;
    const st = story.def.steps[story.i];
    const p = clamp((clock - story.start) / Math.max(story.travel, 0.01), 0, 1);
    const e = easeInOut(p);
    const a = Math.log10(1 + story.fromT), b = Math.log10(1 + st.t);
    state.t = Math.pow(10, a + (b - a) * e) - 1;
    // Arrival: the text is computed from the simulation, so wait until the facts describe this very moment.
    const fresh = !scan && facts.src.key === srcKey && Math.abs(facts.tJ - (state.t + EPOCH_OFFSET)) < 1;
    if (p >= 1 && !story.arrived && (fresh || typeof st.text === "string")) {
      const text = typeof st.text === "string" ? st.text : st.text(ctx);
      story.arrived = true;
      capKey = "";
      showCaption(esc(st.title), esc(text), 0, esc(st.note ?? ""));
    }
    // Play on: as soon as a step arrives the next journey begins (its caption stays up meanwhile, to be read).
    // The last step waits for "Finish". "Next" fills as each journey runs.
    const last = story.i >= story.def.steps.length - 1;
    const shown = (Math.round(p * 100) / 100).toFixed(2);
    if (storyNextBtn.style.getPropertyValue("--p") !== shown) storyNextBtn.style.setProperty("--p", shown);
    if (!last && story.arrived && !story.paused) storyGo(story.i + 1, true);
  }
  let storyClockPrev = 0;
  /** Pause or resume a playing story (Space, or the button in the story bar). */
  function setStoryPause(on: boolean) {
    if (!story) return;
    story.paused = on;
    syncStoryPause();
  }
  function syncStoryPause() {
    const on = !!story?.paused;
    storyPauseBtn.classList.toggle("paused", on);
    storyPauseBtn.setAttribute("aria-label", on ? "Resume the story" : "Pause the story");
    storyPauseBtn.title = on ? "Resume (Space)" : "Pause (Space)";
  }

  function storyCamera(eq2hor: M3, P: M3, tJ: number) {
    if (!story || story.free) return;
    const st = story.def.steps[story.i];
    if (st.fov) state.fov += (st.fov * DEG * fovK() - state.fov) * 0.04;
    if (!st.target) return;
    const dir = targetDir(st.target, tJ - EPOCH_OFFSET, P);
    if (!dir) return;
    aimAt(eq2hor, dir, 0.06, 86);
  }
  /** Glide the camera towards a direction. */
  function aimAt(eq2hor: M3, dir: V3, k: number, maxAlt = 80) {
    const { alt, az } = altAz(mulv(eq2hor, dir));
    let dAz = az - state.az;
    dAz = Math.atan2(Math.sin(dAz), Math.cos(dAz));
    state.az += dAz * k;
    state.alt += (clamp(alt + 2 * DEG, 14 * DEG, maxAlt * DEG) - state.alt) * k;
  }

  storyPrev.addEventListener("click", () => story && storyGo(story.i - 1));
  storyPauseBtn.addEventListener("click", () => story && setStoryPause(!story.paused));
  storyNextBtn.addEventListener("click", storyNext);
  $("#story-exit").addEventListener("click", exitStory);

  // Stories panel.
  const list = storiesPanel.querySelector(".story-list")!;
  list.innerHTML =
    STORIES.map((s) =>
      `<button class="story-card" data-id="${esc(s.id)}"><span class="sc-title">${esc(s.title)}</span><span class="sc-blurb">${esc(s.blurb)}</span>` +
      (s.by ? `<span class="sc-by">by @${esc(s.by)}</span>` : "") + `</button>`).join("") +
    `<div class="story-card zodiac"><span class="sc-title">Your star sign in a million years</span><span class="sc-blurb">Pick your sign and watch its stars drift apart.</span><div class="signs">${ZODIAC.map(([a, n]) => `<button data-sign="${a}">${n}</button>`).join("")}</div></div>` +
    `<button class="replay-intro">↺ Replay the introduction</button>` +
    `<a class="write-story" href="https://github.com/VladUZH/deep-sky-time-machine/blob/main/CONTRIBUTING.md#write-a-story" target="_blank" rel="noopener">✎ Write your own story <span>→</span></a>`;
  list.querySelectorAll<HTMLButtonElement>("[data-id]").forEach((b) =>
    b.addEventListener("click", () => {
      storiesPanel.classList.add("hidden");
      startStory(storyById(b.dataset.id!)!);
    }),
  );
  list.querySelectorAll<HTMLButtonElement>("[data-sign]").forEach((b) =>
    b.addEventListener("click", () => {
      storiesPanel.classList.add("hidden");
      startStory(zodiacStory(b.dataset.sign!));
    }),
  );
  list.querySelector(".write-story")!.addEventListener("click", () => interaction("write-story"));
  list.querySelector(".replay-intro")!.addEventListener("click", () => {
    storiesPanel.classList.add("hidden");
    replayIntro();
  });
  $("#stories-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    storiesPanel.classList.toggle("hidden");
    storiesPanel.querySelector(".zodiac")?.classList.remove("pulse");
  });
  document.addEventListener("pointerdown", (e) => {
    if (!storiesPanel.contains(e.target as Node) && !(e.target as HTMLElement).closest("#stories-btn")) storiesPanel.classList.add("hidden");
  });

  function replayIntro() {
    exitStory();
    select(null);
    setFocus(null);
    setPlaying(false);
    timeAnim = null;
    state.t = 0;
    state.reverse = false;
    syncSpeed();
    state.intro = true;
    introStart = clockNow;
    document.body.classList.remove("interactive");
    document.body.classList.add("in-intro");
    hideCaption();
    syncPlay();
  }

  // Share: copy a link to exactly this sky.
  const toastEl = $("#toast");
  let toastTimer = 0;
  function showToast(msg: string) {
    if (FILM) return;
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toastEl.classList.remove("show"), 3600);
  }
  $("#share-btn").addEventListener("click", async () => {
    interaction("share");
    const url = viewUrl(theta0, story ? { id: story.def.id, step: story.i } : undefined);
    history.replaceState(null, "", url);
    try {
      await navigator.clipboard.writeText(url);
      showToast(story ? "Link copied: it opens this chapter of the story" : "Link copied: anyone who opens it lands on this exact sky");
    } catch {
      // Clipboard refused (permissions): the address bar always holds the same link.
      showToast("Copy the link from the address bar: it always points to this exact sky");
    }
  });

  // ---------------------------------------------------------------- camera and time helpers
  /** Something the camera keeps in view (a followed star, an explosion about to happen). */
  let focus: { dir: () => V3 | null; until: number } | null = null;
  function setFocus(f: typeof focus) {
    focus = f;
  }
  /** Smooth glides of time and of the sky's rotation (instead of jumps). */
  let timeAnim: { from: number; to: number; start: number; dur: number } | null = null;
  let thetaAnim: { from: number; to: number; start: number; dur: number } | null = null;

  /**
   * Make sure a direction can be seen: turn the sky to the hour when it stands highest (in "sky held still"
   * the orientation is a free choice of the hour), or, for events that must be seen, move to a place where it rises.
   */
  function bringIntoView(dir: V3, name: string, relocate: boolean) {
    const M = state.frame === "sky" ? P0 : prec.at(state.t + EPOCH_OFFSET);
    const v = mulv(M, dir);
    const dec = Math.asin(clamp(v[2], -1, 1)) / DEG;
    const altNow = altAz(mulv(eqToHorizon(M, state.place.lat * DEG, theta0), dir)).alt / DEG;
    if (altNow > 15) return;
    const transit = 90 - Math.abs(state.place.lat - dec);
    if (transit < 18) {
      if (!relocate) {
        showToast(`${name} never rises high from ${state.place.name || "here"}`);
        return;
      }
      const ref = cityPlace(dec >= 0 ? "Zürich" : "Paranal (VLT)");
      if (!story && !moved) moved = { place: { ...state.place }, theta: theta0 };
      setPlace(ref, false);
      showToast(`Moved to ${ref.name}, where ${name} stands high. Your own place is one click away in the top left`);
    } else showToast(`Turned the sky to the hour when ${name} stands highest`);
    const ra = Math.atan2(v[1], v[0]);
    const d = Math.atan2(Math.sin(ra - theta0), Math.cos(ra - theta0));
    thetaAnim = { from: theta0, to: theta0 + d, start: clockNow, dur: 1.8 };
  }
  let moved: { place: Place; theta: number } | null = null;

  /** Jump to just before a supernova, point at it, and play slowly through it. */
  function watchSupernova(t: number) {
    interaction("supernova");
    const e = supernovae.find((x) => x.t === t);
    endIntro();
    exitStory();
    select(null);
    timeAnim = null;
    state.reverse = false;
    const lead = Math.max(800, t * 0.004);
    state.t = Math.max(0, t - lead);
    tHist.length = 0; // a jump, not motion: no trails across the sky
    sky.trailSpan = 0;
    prevTJump = state.t;
    setSpeed(t < 2e5 ? 0 : t < 2e6 ? 1 : 2);
    setPlaying(true);
    if (!e) return;
    const d = Math.hypot(...e.pos);
    const dir: V3 = [e.pos[0] / d, e.pos[1] / d, e.pos[2] / d];
    const name = snName(e);
    bringIntoView(dir, name, true);
    setFocus({ dir: () => dir, until: e.t + lead });
    state.fov = Math.min(state.fov, 90 * DEG * fovK());
    showCaption(`Watching ${name}`, `${cap(fmtSpan(lead))} before it explodes${e.ref ? ", by the published estimate" : ", by this model's estimate"}. Keep your eyes here.`, 6, "", { eyebrow: "Supernova ahead" });
  }

  // ---------------------------------------------------------------- the star card
  type Sel = { cat: number; ch?: string; j?: number }; // catalogue index, or a chapter-only (statistical) star
  let selected: Sel | null = null;
  let following = false;
  const card = $("#star-card");
  const scName = $("#sc-name"), scEyebrow = $("#sc-eyebrow"), scKind = $("#sc-kind"), scRows = $("#sc-rows");
  const scFollow = $<HTMLButtonElement>("#sc-follow"), scFuture = $<HTMLButtonElement>("#sc-future");
  const noRv = new Set(cat.meta.noRv);
  const conOfStar = new Map<number, string>();
  for (const c of cons) for (const i of c.stars) if (!conOfStar.has(i)) conOfStar.set(i, c.name);
  let spreadRates: Float32Array | null = null;
  let cardFuture: (() => void) | null = null;
  let cardAt = 0;

  /** Where the selected star is (pc from the Sun) at t, or null once it has died / left the model. */
  function selPos(t: number, out: V3): V3 | null {
    if (!selected) return null;
    if (selected.cat >= 0) {
      if (evolution && evolution.tDeath[selected.cat] < t) return null;
      return catPos(selected.cat, t, out);
    }
    const ch = deep.loaded.get(selected.ch!);
    return ch && evoStage(ch.evo, selected.j!, t) >= 0 && ch.pos(selected.j!, t, out) ? out : null;
  }
  const selDir = () => {
    const p = selPos(state.t, [0, 0, 0]);
    return p ? norm(p) : null;
  };

  function select(s: Sel | null, opts: { follow?: boolean; reveal?: boolean } = {}) {
    selected = s;
    following = false;
    if (focus && focus.dir === selDir) setFocus(null);
    card.classList.toggle("hidden", !s);
    document.body.classList.toggle("has-card", !!s);
    setTimeout(refreshBlockers, 380);
    if (!s) return;
    if (!FILM) interaction("star");
    const dir = selDir();
    if (opts.reveal && dir) bringIntoView(dir, starName(s), false);
    if (opts.follow) setFollow(true);
    cardAt = 0;
    updateCard(true);
  }
  function setFollow(on: boolean) {
    following = on && !!selected;
    scFollow.textContent = following ? "Following" : "Follow";
    scFollow.classList.toggle("active", following);
    setFocus(following ? { dir: selDir, until: Infinity } : null);
  }
  scFollow.addEventListener("click", () => setFollow(!following));
  scFuture.addEventListener("click", () => cardFuture?.());
  card.querySelector(".close")!.addEventListener("click", () => select(null));

  const starName = (s: Sel) => (s.cat >= 0 ? cat.label(s.cat) : s.ch && (deep.loaded.get(s.ch)?.flags[s.j!] ?? 0) & 1 ? "A statistical star" : "An uncatalogued star");
  const colourWord = (bv: number) =>
    bv < -0.1 ? "Blue-white" : bv < 0.25 ? "White" : bv < 0.55 ? "Yellow-white" : bv < 0.85 ? "Yellow" : bv < 1.6 ? "Orange" : "Red";
  /** Giant or dwarf, from how much brighter the star is than a main-sequence star of its colour. */
  const sizeWord = (absmag: number, bv: number) => {
    const ms = bv < 0 ? 1 + 6 * bv : 1 + 5.4 * Math.min(bv, 1.6);
    const x = ms - absmag;
    return x > 5 ? "supergiant" : x > 2 ? "giant" : bv > 0.4 ? "dwarf" : "star";
  };
  /** "about 1.2 million years": two significant figures, for anything that is an estimate. */
  const fmtAbout = (y: number) => {
    if (y < 1000) return `${Math.max(10, Math.round(y / 10) * 10).toLocaleString("en-US")} years`;
    const p = Math.pow(10, Math.floor(Math.log10(y)) - 1);
    const r = Math.round(y / p) * p;
    return r < 1e6 ? `${r.toLocaleString("en-US")} years` : `${+(r / 1e6).toPrecision(2)} million years`;
  };
  const fmtMag = (m: number) => (Math.abs(m) < 0.05 ? "0.0" : m.toFixed(1).replace("-", "−"));

  function updateCard(force = false) {
    if (!selected || (!force && clockNow - cardAt < 0.25)) return;
    cardAt = clockNow;
    const s = selected, t = state.t;
    const synthetic = s.cat < 0;
    const ch = synthetic ? deep.loaded.get(s.ch!) : null;
    if (synthetic && !ch) return select(null); // its era was unloaded
    const p: V3 = [0, 0, 0], p0: V3 = [0, 0, 0], pa: V3 = [0, 0, 0], pb: V3 = [0, 0, 0];
    const alive = selPos(t, p) !== null;
    const absmag = synthetic ? ch!.absmag[s.j!] : cat.data[s.cat * 8 + 6];
    const evo = synthetic ? ch!.evo : evolution;
    const ei = synthetic ? s.j! : s.cat;
    const dmag = evo ? evo.dmag[ei] * Math.max(0, evoStage(evo, ei, t)) : 0;
    const bv = synthetic ? ch!.ci[s.j!] : cat.data[s.cat * 8 + 7];
    const appMag = (q: V3, dm = 0) => absmag + dm + 5 * Math.log10(Math.max(Math.hypot(...q), 1e-3) / 10);

    setText(scName, starName(s));
    setText(scEyebrow, synthetic ? "Not a catalogued star" : conOfStar.get(s.cat) ?? "Star");
    const stage = evo ? evoStage(evo, ei, t) : 0;
    setText(scKind, synthetic
      ? "One possible neighbour, drawn to match today's measured stars. Not a real, catalogued star."
      : stage > 0.5 ? `Swollen into a ${colourWord(evo!.bvPost[ei] || bv).toLowerCase()} giant` : `${colourWord(bv)} ${sizeWord(absmag, bv)}`);

    const rows: [string, string][] = [];
    cardFuture = null;
    if (!synthetic) selPos(0, p0);
    if (alive) {
      const d = Math.hypot(...p);
      rows.push(["Distance", t < 0.5 || synthetic ? fmtLy(d) : `${fmtLy(d)}<small>${fmtLy(Math.hypot(...p0))} tonight</small>`]);
      rows.push(["Brightness", `magnitude ${fmtMag(appMag(p, dmag))}${t >= 0.5 && !synthetic ? `<small>${fmtMag(appMag(p0))} tonight</small>` : ""}${appMag(p, dmag) > 6.5 ? "<small>too faint for the naked eye</small>" : ""}`]);
      // Motion from the model itself, by finite difference.
      const h = 500, ta = Math.max(0, t - h);
      if (selPos(ta, pa) && selPos(ta + 2 * h, pb)) {
        const v: V3 = [(pb[0] - pa[0]) / (2 * h), (pb[1] - pa[1]) / (2 * h), (pb[2] - pa[2]) / (2 * h)];
        const kms = Math.hypot(...v) * 977792;
        const radial = (v[0] * p[0] + v[1] * p[1] + v[2] * p[2]) / d;
        const unknownRv = !synthetic && noRv.has(s.cat) && t < HANDOVER_YR;
        rows.push(["Motion", unknownRv
          ? `${Math.round(kms)} km/s across the sky<small>no radial velocity measured: distance change unknown</small>`
          : `${Math.round(kms)} km/s<small>${radial < 0 ? "approaching" : "receding"} at ${Math.abs(Math.round(radial * 977792))} km/s</small>`]);
        // Closest pass, by extending today's motion in a straight line.
        const vv = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
        const tc = vv > 0 ? -(p[0] * v[0] + p[1] * v[1] + p[2] * v[2]) / vv : -1;
        if (!unknownRv && tc > 100 && t + tc < T_MAX) {
          const dmin = Math.hypot(p[0] + v[0] * tc, p[1] + v[1] * tc, p[2] + v[2] * tc);
          rows.push(["Closest to us", `in about ${fmtAbout(tc)}<small>${fmtLy(dmin)}${t + tc > HANDOVER_YR ? ", straight-line estimate" : ""}</small>`]);
          if (dmin < d * 0.75) {
            scFuture.textContent = "Go to closest approach →";
            cardFuture = () => {
              timeAnim = { from: state.t, to: t + tc, start: clockNow, dur: 2.5 };
              setPlaying(false);
              setFollow(true);
            };
          }
        } else if (!unknownRv && radial > 0) rows.push(["Closest to us", "now: it is moving away"]);
      }
    }
    // Fate.
    if (evo) {
      const tD = evo.tDeath[ei];
      const sn = evo.sn[ei] === 1;
      const ev = !synthetic ? supernovae.find((x) => x.id === s.cat) : undefined;
      const basis = ev?.ref ? `${ev.basis === "published" ? "published estimate" : "based on published mass and age"}: ${ev.ref}` : "model estimate, uncertain by tens of percent";
      if (tD >= 1e9) rows.push(["Fate", "Outlives this 100-million-year view"]);
      else if (tD < t) rows.push(["Fate", `${sn ? "Exploded as a supernova" : "Became a white dwarf, too faint to see"} about ${fmtAbout(t - tD)} ago<small>${basis}</small>`]);
      else {
        rows.push(["Fate", `${sn ? "Explodes as a supernova" : "Fades into a white dwarf"} in about ${fmtAbout(tD - t)}<small>${basis}</small>`]);
        if (!cardFuture || tD < t + 2e6) {
          scFuture.textContent = sn ? "Watch it explode →" : "Watch it fade →";
          cardFuture = sn && ev ? () => watchSupernova(ev.t) : () => {
            timeAnim = { from: state.t, to: tD * 0.97, start: clockNow, dur: 2.5 };
            setPlaying(false);
            setFollow(true);
          };
        }
      }
    }
    // Uncertainty of its position, from the measurement errors.
    if (alive && !synthetic && spreadRates && t > 1000) {
      const sig = (spreadRates[s.cat] * t) / DEG;
      if (sig > 0.02) rows.push(["Position", `uncertain by ±${sig < 1 ? sig.toFixed(sig < 0.1 ? 2 : 1) : Math.round(sig)}° by now<small>from the errors in its measured distance and motion</small>`]);
    }
    // Alive, but no longer part of this era's orbits: say so instead of extrapolating.
    if (!alive && !(evo && evo.tDeath[ei] < t))
      rows.unshift(["Now", "Too faint to follow<small>below magnitude 7.75 by now, so this era does not track its orbit</small>"]);
    if (!alive && !rows.length) rows.push(["Now", "This star is no longer shining"]);
    if (alive) {
      const h = mulv(lastEq2Hor, norm(p));
      const { alt, az } = altAz(h);
      if (alt < skyline.altAt(az)) {
        const M = state.frame === "sky" ? P0 : prec.at(t + EPOCH_OFFSET);
        const dec = Math.asin(clamp(mulv(M, norm(p))[2], -1, 1)) / DEG;
        const transit = 90 - Math.abs(state.place.lat - dec);
        rows.push(["From here", transit > 3 ? `below the horizon now<small>it rises at another hour of the night</small>` : `never rises<small>seen from ${state.place.name || "this latitude"}</small>`]);
      }
    }
    setHTML(scRows, rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join(""));
    scFuture.classList.toggle("hide", !cardFuture);
  }

  /** The star under the cursor, if any (the brightest one near it wins). */
  let lastEq2Hor: M3 = [1, 0, 0, 0, 1, 0, 0, 0, 1], lastHor2Cam: M3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  let lastSrc: Source | null = null, lastHover = 0;
  function pickStar(x: number, y: number, hover = false, finger = false): Sel | null {
    const src = lastSrc;
    if (!src) return null;
    if (hover) {
      const now = performance.now();
      if (now - lastHover < 90) return canvas.classList.contains("over-star") ? ({ cat: 0 } as Sel) : null;
      lastHover = now;
    }
    const W = window.innerWidth, H = window.innerHeight;
    const scale = 1 / Math.tan(state.fov / 4), aspect = W / H;
    const lim = Math.min(7.5, 6.2 + 2.2 * Math.log10(Math.max(1, 120 / (state.fov / DEG))));
    const p: V3 = [0, 0, 0];
    let best = -1, bestScore = 1e9;
    for (let i = 0; i < src.n; i++) {
      if (!src.pos(i, p)) continue;
      const d = Math.hypot(p[0], p[1], p[2]);
      const m = src.absmag(i) + 5 * Math.log10(Math.max(d, 1e-3) / 10);
      if (m > lim) continue;
      const dir: V3 = [p[0] / d, p[1] / d, p[2] / d];
      const h = mulv(lastEq2Hor, dir);
      const c = mulv(lastHor2Cam, h);
      if (c[2] < -0.2) continue;
      const k = scale / (1 + c[2]);
      const sx = (c[0] * k + 1) * 0.5 * W, sy = (1 - c[1] * k * aspect) * 0.5 * H;
      const dist = Math.hypot(sx - x, sy - y);
      const reach = (finger ? 22 : 10) + Math.max(0, 3 - m) * 3; // a fingertip covers far more than a cursor
      if (dist > reach) continue;
      const { alt, az } = altAz(h);
      if (alt < skyline.altAt(az)) continue;
      const score = dist - (lim - m) * 2.5;
      if (score < bestScore) (bestScore = score), (best = i);
    }
    if (best < 0) return null;
    return srcSel(src, best);
  }
  /** Turn an index into a star source into a selection that survives era changes. */
  function srcSel(src: Source, i: number): Sel {
    if (src.key === "linear") return { cat: i };
    const ch = deep.loaded.get(src.key)!;
    return ch.id[i] >= 0 ? { cat: ch.id[i] } : { cat: -1, ch: src.key, j: i };
  }

  // The facts panel doubles as navigation: click a fact to find that star or event.
  document.querySelectorAll<HTMLElement>("[data-fact]").forEach((el) => {
    el.setAttribute("role", "button");
    el.tabIndex = 0;
    const go = () => {
      endIntro();
      const k = el.dataset.fact;
      if (k === "sn") {
        const next = supernovae[snAfter(state.t)];
        if (next) watchSupernova(next.t);
        return;
      }
      const i = k === "pole" ? facts.pole : k === "bright" ? facts.brightest : facts.nearest;
      if (i < 0) return;
      select(srcSel(facts.src, i), { follow: true, reveal: true });
    };
    el.addEventListener("click", go);
    el.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), go()));
  });

  // ---------------------------------------------------------------- frame loop
  const start = performance.now();
  let last = start;
  let faintRequested = false;
  const INTRO_T_END = 100000;
  const INTRO_LEN = 16;
  // The intro follows the Big Dipper: five of its stars travel together, the two ends do not.
  const dipper = cons.find((c) => c.abbr === "UMa")!;
  const dipperStars = ["Dubhe", "Merak", "Phecda", "Megrez", "Alioth", "Mizar", "Alkaid"]
    .map((n) => cat.meta.names.find((x) => x.name === n)?.i)
    .filter((i): i is number => i !== undefined);
  const trackStars = dipperStars.length ? dipperStars : dipper.stars;
  // The Orion films ("?film=v3", "v4") outline Orion; everything else outlines the Big Dipper.
  const orionFilm = FILM && ["v3", "v4", "v5"].includes(new URLSearchParams(location.search).get("film") ?? "");
  if (orionFilm) {
    const ori = cat.meta.constellations.find((c) => c.abbr === "Ori")!.segs;
    sky.addHighlight(cat, ori);
    sky.addGhostConstellations(cat, EPOCH_OFFSET, ori);
  } else if (dipperStars.length === 7) {
    const [du, me, ph, mg, al, mi, ak] = dipperStars;
    sky.addHighlight(cat, [ak, mi, mi, al, al, mg, mg, ph, ph, me, me, du, du, mg]);
    if (FILM) sky.addGhostConstellations(cat, EPOCH_OFFSET, [ak, mi, mi, al, al, mg, mg, ph, ph, me, me, du, du, mg]);
  }

  const perf = { cpu: 0, n: 0, frames: [] as number[] };
  let filmHighlight: number | null = null;
  const filmCompareOne = FILM; // the film compares the Big Dipper alone
  let filmTrailLim: number | null = null;
  let filmGhost: number | null = null, filmConDim: number | null = null;
  let filmLabels: { stars: string[]; pole: boolean; compass: boolean } | null = null;
  if (import.meta.env.DEV)
    (window as any).__dstm = {
      sky, state, perf, cons, deep,
      select: (name: string) => {
        const i = nameIndex.get(name);
        if (i !== undefined) select({ cat: i });
      },
    };

  const tHist: [number, number][] = [];
  let timeRate = 0; // years of simulated time per second of real time

  // ---------------------------------------------------------------- supernovae
  const flashes: { e: Supernova; start: number; dur: number; scale: number; glow: boolean; seed: number }[] = [];
  let prevT = state.t;
  // (set by dial jumps so the explosion is not counted as already crossed)
  prevTJump = -1;
  const fmtSpan = (y: number) =>
    y < 1e6 ? `${(Math.round(y / (y < 1e4 ? 10 : 1000)) * (y < 1e4 ? 10 : 1000)).toLocaleString("en-US")} years` : `${(y / 1e6).toFixed(y < 1e7 ? 2 : 1)} million years`;
  const snName = (e: Supernova) => e.name ?? (e.id === ID_SYNTHETIC ? "A simulated star" : e.id >= 0 ? cat.label(e.id) : "An unnamed star");
  const snCompare = (m: number) =>
    m < -11 ? "brighter than the half Moon" : m < -8 ? "bright enough to cast shadows and to be seen by day"
    : m < -4 ? "as bright as Venus" : m < -1 ? "outshining every star in the sky" : "a new bright star";
  /** Index of the first supernova after t (list is sorted by time). */
  const snAfter = (t: number) => {
    let lo = 0, hi = supernovae.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (supernovae[mid].t <= t) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  let markersSet = false;
  let snPolicy: SnPolicy | null = null;
  const factSn = $("#fact-sn"), factSnSub = $("#fact-sn-sub");

  function updateSupernovae(clock: number, eq2hor: M3) {
    const aboveHorizon = (e: Supernova) => {
      const d = Math.hypot(...e.pos);
      const { alt, az } = altAz(mulv(eq2hor, [e.pos[0] / d, e.pos[1] / d, e.pos[2] / d]));
      return alt > skyline.altAt(az);
    };
    if (!supernovae.length) return;
    if (!markersSet) {
      markersSet = true;
      dial.setMarkers(
        supernovae
          .filter((e) => e.name && e.peak < -4)
          .sort((a, b) => a.peak - b.peak)
          .map((e) => ({
            t: e.t,
            html: `<b>${e.name}</b><span>Explodes in about ${fmtAbout(e.t)}</span><span>${e.ref ? `${e.basis === "published" ? "Published estimate" : "From published mass and age"}: ${e.ref}` : "Model estimate, uncertain by tens of percent"}</span><span>Peak magnitude ${fmtMag(e.peak)}: ${snCompare(e.peak)}</span><em>Click to watch →</em>`,
          })),
      );
    }
    if (prevTJump >= 0) {
      prevT = prevTJump;
      prevTJump = -1;
    }
    // How fast time is flowing (years per second of real time) decides how much of each explosion to show.
    // A supernova flash lasts months; at millions of years per second dozens happen every second, so
    // showing each one in full would wash the sky out. The faster time runs, the briefer and fewer the flashes.
    const rate = timeRate;
    const pace = story || rate < 2e4 ? "slow" : rate < 3e5 ? "medium" : "fast";
    const seedOf = (e: Supernova) => (FILM ? (e.t * 0.000618) % 6.28 : Math.random() * 6.28);
    if (FILM && snPolicy && state.t > prevT) {
      // Film: the script decides which explosions are shown, and how.
      const P = snPolicy;
      const crossed = supernovae.slice(snAfter(prevT), snAfter(state.t)).filter((e) => (!P.only || (e.name && P.only.has(e.name))) && aboveHorizon(e));
      crossed.sort((a, b) => a.peak - b.peak);
      const room = Math.max(0, 6 - flashes.length);
      const st = P.style === "hero" ? { dur: 4.5, scale: 1, glow: true, max: 1 }
        : P.style === "medium" ? { dur: 2.4, scale: 0.8, glow: true, max: 2 }
        : P.style === "large" ? { dur: 3.2, scale: 0.92, glow: true, max: 2 }
        : P.style === "sparkle" ? { dur: 0.5, scale: 0.35, glow: false, max: 2 } : null;
      if (st) crossed.filter((e) => P.style !== "sparkle" || e.peak < -5).slice(0, Math.min(st.max, room))
        .forEach((e) => flashes.push({ e, start: clock, dur: st.dur, scale: st.scale, glow: st.glow, seed: seedOf(e) }));
    } else if (state.t > prevT) {
      const crossed = supernovae.slice(snAfter(prevT), snAfter(state.t)).filter(aboveHorizon);
      crossed.sort((a, b) => a.peak - b.peak);
      const fast = crossed.length > 2 || pace !== "slow";
      const room = Math.max(0, 6 - flashes.length);
      if (pace === "slow") {
        crossed.slice(0, Math.min(3, room)).forEach((e, k) =>
          flashes.push({ e, start: clock, dur: k === 0 ? 4.5 : 1.5, scale: k === 0 ? 1 : 0.5, glow: k === 0, seed: seedOf(e) }));
      } else if (pace === "medium") {
        crossed.slice(0, Math.min(1, room)).forEach((e) =>
          flashes.push({ e, start: clock, dur: 1.4, scale: 0.6, glow: true, seed: seedOf(e) }));
      } else {
        crossed.filter((e) => e.peak < -5).slice(0, Math.min(2, room)).forEach((e) =>
          flashes.push({ e, start: clock, dur: 0.5, scale: 0.35, glow: false, seed: seedOf(e) }));
      }
      const star = crossed[0];
      if (star && !state.intro && !story && (star.name || star.peak < -6) && !fast)
        showCaption(
          star.id === ID_SYNTHETIC ? "A simulated supernova" : `Supernova · ${snName(star)}`,
          `Peak magnitude ${star.peak.toFixed(1).replace("-", "−")}: ${snCompare(star.peak)}, for a few months. Shown slowed down.`,
          9,
          star.ref
            ? `Timing ${star.basis === "published" ? "from published estimates" : "derived from published mass and age"}: ${star.ref}. Range: ${fmtSpan(star.lo!)} to ${fmtSpan(star.hi!)} from today.`
            : star.id === ID_SYNTHETIC
              ? "One possible event in this model of the future sky: the star itself is drawn from today's population, not catalogued."
              : "Timing is a model estimate, uncertain by tens of percent.",
        );
    }
    prevT = state.t;

    const quads: SNQuad[] = [];
    let glow = 0;
    const pr = sky.renderer.getPixelRatio();
    for (let k = flashes.length - 1; k >= 0; k--) {
      const f = flashes[k], tau = clock - f.start;
      if (tau > f.dur) {
        flashes.splice(k, 1);
        continue;
      }
      const rise = Math.min(0.12, f.dur * 0.2);
      const I = tau < rise ? tau / rise : Math.exp(-(tau - rise) / (f.dur * 0.3));
      const strength = clamp(0.4 + 0.11 * -f.e.peak, 0.45, 1.8) * (0.6 + 0.4 * f.scale);
      const d = Math.hypot(...f.e.pos);
      quads.push({ dir: [f.e.pos[0] / d, f.e.pos[1] / d, f.e.pos[2] / d], kind: 0, size: pr * f.scale * clamp(90 + 45 * (-f.e.peak - 2), 90, 620), intensity: I * strength, seed: f.seed });
      // The sky lights up for the brightest flash only (glows do not add up), and never washes out.
      if (f.glow) glow = Math.max(glow, I * clamp(Math.pow(10, -0.4 * (f.e.peak + 7)), 0, 1) * f.scale);
    }
    sky.flash = Math.min(glow, 0.7);
    // Remnants live ~150,000 years: at high speed they would only flicker, so they fade out as time speeds up.
    const remnantVis = FILM && snPolicy?.remnants !== undefined ? snPolicy.remnants : story ? 1 : 1 - smooth(3e4, 3e5, rate);
    // Remnants: an expanding shell (R ~ 2 pc x (age / 1000 yr)^0.55) that fades over ~150,000 years.
    for (let k = snAfter(state.t - 1.5e5); k < supernovae.length && supernovae[k].t <= state.t; k++) {
      const e = supernovae[k], age = state.t - e.t;
      const d = Math.hypot(...e.pos);
      const R = 2 * Math.pow(Math.max(age, 50) / 1000, 0.55);
      const ang = Math.max(Math.atan(R / d) / 0.72, 0.003);
      const I = clamp(Math.pow(10, -0.4 * (e.peak + 8)), 0.12, 1) * (1 - smooth(4e4, 1.5e5, age)) * smooth(0, 200, age) * remnantVis;
      if (I > 0.01 && quads.length < 40) quads.push({ dir: [e.pos[0] / d, e.pos[1] / d, e.pos[2] / d], kind: 1, size: ang, intensity: I * 0.8, seed: (k * 0.618) % 1 });
    }
    sky.supernovae.update(quads);
    // Next supernova fact.
    const next = supernovae[snAfter(state.t)];
    if (next) {
      const dt = next.t - state.t;
      setText(factSn, snName(next));
      setText(factSnSub, `${dt < 50 ? "any moment now" : `in about ${fmtAbout(dt)}`} · peak magnitude ${next.peak.toFixed(1).replace("-", "−")}` +
        (next.ref ? ` · ${next.basis === "published" ? "published" : "literature-based"} estimate` : next.id === ID_SYNTHETIC ? " · one possible event" : " · model estimate") +
        (aboveHorizon(next) ? "" : " · below your horizon now"));
      const tip = next.ref ?? "Model estimate from the star's colour, brightness and spectral type";
      if (factSn.title !== tip) factSn.title = tip;
    }
  }

  // Frame budget: full rate only while something moves; a calm sky (twinkling only) needs far less, and a
  // window in the background less still. Rendering every display refresh (120 Hz) kept the GPU busy for nothing.
  let lastRender = 0, lastInput = 0, lastT = -1, lastPrune = 0;
  // Adaptive quality: remembered per browser; steps down only if moving frames stay below ~25 fps.
  const QKEY = "dstm-quality-v1";
  // Each visit starts one level better than last time, so a single bad moment never sticks for good.
  let storedQuality = 0;
  try { storedQuality = Number(localStorage.getItem(QKEY) ?? 0) || 0; } catch { /* storage blocked */ }
  sky.setQuality(Math.max(0, storedQuality - 1));
  let slowSamples: number[] = [], qualityHoldUntil = 0;
  for (const ev of ["pointerdown", "pointermove", "wheel", "keydown"]) window.addEventListener(ev, () => (lastInput = performance.now()), { passive: true });

  function frame(now: number) {
    const busy =
      state.intro || state.playing || !!story || !!drag || flashes.length > 0 || sky.trailOpacity > 0.01 ||
      !!timeAnim || !!thetaAnim || !!focus || state.compare || sky.ghost > 0.01 ||
      Math.abs(vel.az) + Math.abs(vel.alt) > 1e-5 || now - lastInput < 1500 || state.t !== lastT || sky.fade < 1;
    const fps = busy ? 60 : document.hasFocus() ? 30 : 15;
    if (!FILM && now - lastRender < 1000 / fps - 2) {
      requestAnimationFrame(frame);
      return;
    }
    const interval = now - lastRender;
    lastRender = now;
    if (!FILM && busy && document.hasFocus() && document.visibilityState === "visible" && interval < 500 && now > qualityHoldUntil) {
      slowSamples.push(interval);
      if (slowSamples.length >= 90) {
        const median = [...slowSamples].sort((a, b) => a - b)[45];
        slowSamples = [];
        if (median > 40 && sky.quality < 2) {
          sky.setQuality(sky.quality + 1);
          try { localStorage.setItem(QKEY, String(sky.quality)); } catch { /* storage blocked */ }
          qualityHoldUntil = now + 3000;
          showToast(sky.quality === 1 ? "Lowered resolution to keep the motion smooth on this computer" : "Simplified the faint stars to keep the motion smooth");
        }
      }
    }
    const cpu0 = performance.now();
    perf.frames.push(now);
    if (perf.frames.length > 240) perf.frames.shift();
    const dt = FILM ? 1 / 60 : Math.min(0.05, (now - last) / 1000);
    last = now;
    const clock = (now - start) / 1000;
    clockNow = clock;

    // Intro choreography: the sky fades in, then time starts flowing at once.
    if (state.intro) {
      const s = clock - introStart - 0.6;
      state.t = s <= 0 ? 0 : uToT(tToU(INTRO_T_END) * easeInOut(clamp(s / INTRO_LEN, 0, 1)));
      const where = state.place.name ? `, from ${state.place.name}` : "";
      // Returning visitors see the same journey with fewer words.
      if (s < 3.2) showCaption(`Tonight${where}`, returning ? "" : "Every point of light is a sun on its own path through the Galaxy");
      else if (returning) { if (state.t < INTRO_T_END * 0.97) hideCaption(); }
      else if (state.t < 3000) showCaption("Time is speeding up", "Each second now carries you across centuries");
      else if (state.t < 25000) showCaption("The pole is wandering", "Earth's axis traces a slow circle. Polaris gives up its role");
      else if (state.t < INTRO_T_END * 0.97) showCaption("The Big Dipper is coming apart", "Five of its stars travel together. Dubhe and Alkaid do not");
      if (s > INTRO_LEN + 0.6) {
        endIntro(true);
        showChoices();
        interaction("intro-finished");
      }
    } else if (story) {
      storyTime(clock, lastSrc?.key ?? "linear");
    } else if (timeAnim) {
      // A glide to a chosen moment (typed date, "Tonight", a star's closest approach), in log time.
      const p = clamp((clock - timeAnim.start) / timeAnim.dur, 0, 1), e = easeInOut(p);
      const a = Math.log10(1 + timeAnim.from), b = Math.log10(1 + timeAnim.to);
      state.t = Math.pow(10, a + (b - a) * e) - 1;
      if (p >= 1) (state.t = timeAnim.to), (timeAnim = null);
    } else {
      if (state.playing) {
        // Steady rate: the same number of years every second, so motion stays readable.
        const rate = SPEEDS[state.speed < 0 ? autoSpeed(state.t) : state.speed];
        if (state.reverse) {
          state.t = Math.max(0, state.t - rate * dt);
          if (state.t <= 0) {
            setPlaying(false);
            state.reverse = false;
            syncSpeed();
          }
        } else {
          state.t = Math.min(T_MAX, state.t + rate * dt);
          if (state.t >= T_MAX) setPlaying(false);
        }
      }
      if (state.speed < 0 && !state.playing) syncSpeed();
      if (!drag || !drag.moved) {
        state.az += vel.az;
        state.alt = clamp(state.alt + vel.alt, -10 * DEG, 89 * DEG);
        vel.az *= 0.92;
        vel.alt *= 0.92;
      }
    }

    sky.fade = smooth(0, 1.4, clock);
    cons.forEach((c, ci) => {
      const target = 1 - smooth(0.35, 0.7, c.deform);
      sky.conAlpha[ci] += (target - sky.conAlpha[ci]) * 0.12;
    });
    sky.highlight += ((filmHighlight ?? (state.intro ? 1 : 0)) - sky.highlight) * 0.03;
    if (state.compare) sky.conDim += (0.35 - sky.conDim) * 0.12; // today's figures step back while comparing
    else sky.conDim += ((filmConDim ?? (state.intro ? 0.45 : 1)) - sky.conDim) * 0.03;
    // Constellation figures are a human pattern of today's sky; by a couple of million years none survive.
    const figuresAlive = 1 - smooth(1e6, 2.5e6, state.t);
    sky.linesOpacity += ((state.showLines ? figuresAlive : 0) - sky.linesOpacity) * 0.12;
    sky.milkyWay += ((state.showMilkyWay ? 1 : 0) - sky.milkyWay) * 0.08;

    // Frames.
    if (thetaAnim) {
      const p = clamp((clock - thetaAnim.start) / thetaAnim.dur, 0, 1);
      theta0 = thetaAnim.from + (thetaAnim.to - thetaAnim.from) * easeInOut(p);
      if (p >= 1) thetaAnim = null;
    }
    const tJ = state.t + EPOCH_OFFSET;
    const P = prec.at(tJ);
    const eq2hor: M3 = eqToHorizon(state.frame === "sky" ? P0 : P, state.place.lat * DEG, theta0);

    // Trails cover where each star was during the last ~0.8 s of time travel, then retract.
    tHist.push([clock, tJ]);
    while (tHist.length > 2 && clock - tHist[0][0] > 0.8) tHist.shift();
    const span = tJ - tHist[0][1];
    timeRate = Math.abs(span) / Math.max(clock - tHist[0][0], 0.05);
    // At millions of years per second, 0.8 s of motion is a streak across half the sky: keep trails short.
    const tail = Math.sign(span) * Math.min(Math.abs(span), 1.5e5);
    // Comparing: each star's whole path since tonight, and tonight's figures as a golden outline.
    sky.trailSpan += ((state.compare ? state.t : tail) - sky.trailSpan) * (state.compare ? 0.12 : 0.25);
    const moving = Math.abs(sky.trailSpan) > 0.5;
    sky.trailOpacity += ((state.compare || (state.showTrails && moving) ? 1 : 0) - sky.trailOpacity) * 0.1;
    sky.ghost += ((state.compare && !filmCompareOne ? 1 : 0) - sky.ghost) * 0.12;
    sky.ghostOne += ((filmGhost ?? (state.compare && filmCompareOne ? 1 : 0)) - sky.ghostOne) * 0.12;
    sky.trailLim = filmTrailLim ?? (state.compare || sky.ghost > 0.02 || sky.ghostOne > 0.02 ? 3.8 : 99);
    sky.trailTaper = 1 - Math.max(sky.ghost, sky.ghostOne);
    if (state.compare && (state.t < 500 || state.t > 2.5e6)) setCompare(false);
    if (state.intro) {
      // Glide the camera after the Big Dipper as the sky turns beneath it.
      const sum: V3 = [0, 0, 0], p: V3 = [0, 0, 0];
      for (const i of trackStars) {
        const d = norm(cat.pos(i, tJ, p));
        sum[0] += d[0]; sum[1] += d[1]; sum[2] += d[2];
      }
      const { alt, az } = altAz(mulv(eq2hor, norm(sum)));
      const k = clock - introStart < 1 ? 1 : 0.05;
      let dAz = az - state.az;
      dAz = Math.atan2(Math.sin(dAz), Math.cos(dAz));
      state.az += dAz * k;
      state.alt += (clamp(alt + (upright ? 16 : 1) * DEG, 18 * DEG, 66 * DEG) - state.alt) * k;
      state.fov += (100 * DEG * fovK() - state.fov) * (clock - introStart < 1 ? 1 : 0.02);
    }
    // Deep time: from 0.5 Myr, stars follow integrated orbits (loaded per chapter as you travel).
    const deepName = deep.chapterFor(state.t);
    const deepCh = deepName ? deep.loaded.get(deepName) ?? null : null;
    if (deepName && !deepCh) deep.ensure(deepName);
    // Prefetch the next era once past the middle of this one.
    // The first era (about 5 MB) loads only once the visitor is on the way there, past 150,000 years: fetching
    // it for everyone halved how many visits the free hosting can serve. A drag straight into deep time shows
    // the straight-line stars (and "Loading orbits") for the second or two it takes to arrive.
    if (!deepName && state.t > 1.5e5) deep.ensure("B");
    if (deepName && deepName !== "MC") {
      const order = ["B", "C", "D", "E"], k = order.indexOf(deepName), r = deep.meta.chapters[deepName].range;
      if (order[k + 1] && Math.log10(state.t) > (Math.log10(r[0] * 1e6) + Math.log10(r[1] * 1e6)) / 2) deep.ensure(order[k + 1]);
    }
    loadingChip.classList.toggle("hidden", !(deepName && !deepCh));
    if (deepName === "B") deep.ensure("MC");
    // Keep only the current era and its neighbours in memory (the clouds travel with the first era).
    if (!FILM && now - lastPrune > 2000) {
      lastPrune = now;
      const order = ["B", "C", "D", "E"];
      const ci = deepName ? order.indexOf(deepName) : 0;
      for (const name of [...deep.loaded.keys()]) {
        const k = name === "MC" ? 0 : order.indexOf(name);
        if (Math.abs(k - ci) > 1 || (name === "MC" && ci > 1)) {
          const c = deep.unload(name);
          if (c) sky.removeOrbitLayer(c);
        }
      }
    }
    sky.orbitMCReady = deep.loaded.has("MC") ? 1 : 0;
    for (const L of sky.orbitLayers)
      L.opacity = L.chapter.name === "MC" ? (deepCh?.name === "B" ? 1 : 0) : L.chapter === deepCh ? 1 : 0;
    sky.cloud += ((state.showUncertainty ? 1 : 0) - sky.cloud) * 0.08;
    // Explain the clouds once, the first time they become clearly visible.
    if (!cloudHintShown && !state.intro && !story && state.showUncertainty && sky.linearMCReady && state.t > 2.5e5 && !capHideAt) {
      cloudHintShown = true;
      showCaption(
        "Stars are dissolving into clouds",
        "Each cloud shows where a star could be, given the errors in its measured distance and motion. Errors grow with time. Press U to hide them.",
        9,
      );
    }
    // Straight-line layers hand over: bright stars go to the orbit layer, the faint texture fades by 10 Myr.
    const timeFade = 1 - smooth(3e6, 1e7, state.t);
    sky.linearOpacity = state.t < HANDOVER_YR ? 1 : timeFade;
    sky.linearMagMin = deepCh ? 7.75 : -99;
    sky.orbitRealMagMax = timeFade > 0.001 ? 7.75 : 99;
    sky.linearTrails = deepCh && !state.compare ? 0 : 1;
    // The Milky Way turns as the Sun orbits the Galaxy, and tilts as it bobs through the disk.
    const sun = sunAt(deep.meta, state.t);
    sky.lgc = sun.lgc;
    sky.bshift = -Math.atan((sun.z - z0) / 1500);

    updateSupernovae(clock, eq2hor);
    if (capHideAt && performance.now() > capHideAt && !state.intro) {
      capHideAt = 0;
      hideCaption();
    }
    if (story) storyCamera(eq2hor, P, tJ);
    else if (focus && !state.intro && !(drag && drag.moved)) {
      const dir = focus.dir();
      if (!dir || state.t > focus.until) setFocus(null);
      else aimAt(eq2hor, dir, 0.05);
    }
    lastEq2Hor = eq2hor;
    const hor2cam = horizonToCamera(state.az, state.alt);
    lastHor2Cam = hor2cam;
    if (!FILM && now - lastUrl > 600 && !state.intro) {
      lastUrl = now;
      const url = viewUrl(theta0, story ? { id: story.def.id, step: story.i } : undefined);
      if (url !== location.href) history.replaceState(null, "", url);
    }
    sky.render({ eq2hor, hor2cam, fovH: state.fov, timeJ2000: tJ, clock });

    if (!faintRequested && clock > 1) {
      faintRequested = true;
      // Four independent downloads: one failing must not take the others with it. Each is retried, and a
      // file that cannot be had at all is reported instead of silently leaving the sky incomplete.
      const missing = (what: string) => (e: unknown) => {
        console.error(e);
        showToast(`Could not load ${what}. Reload to try again`);
      };
      const faintLayer = retry(loadFaint).then((d) => sky.addStars(d, d.length / 8, { lim: 6.4, offset: cat.count, role: "faint" }));
      faintLayer.catch(missing("the faintest stars"));
      retry(() => loadEvolution(cat.count + cat.meta.faintCount)).then((e) => {
        evolution = e;
        sky.applyEvolution(e);
      }).catch(missing("how the stars age"));
      retry(loadSupernovae).then((list) => (supernovae = list)).catch(missing("the supernovae"));
      // Uncertainty: spread rates for every star, Monte Carlo clouds for the bright ones.
      retry(() => Promise.all([loadSpreadRates(), loadMonteCarlo()])).then(async ([rates, mc]) => {
        await faintLayer.catch(() => {}); // layers are always created in the same order
        spreadRates = rates;
        sky.applyUncertainty(rates, new Set(mc.idx));
        sky.addStars(mc.samples, mc.n * mc.K, { lim: 6.4, offset: 0, owner: mc.idx, mcK: mc.K, role: "mc" });
        sky.linearMCReady = 1;
      }).catch(missing("the uncertainty clouds"));
    }

    // Facts and labels.
    // The visible celestial pole: north for northern observers, south otherwise.
    const ps = state.place.lat >= 0 ? 1 : -1;
    const pole: V3 = [ps * P[6], ps * P[7], ps * P[8]];
    const src = deepCh ? orbitSource(deepCh, state.t) : linearSource(tJ);
    lastSrc = src;
    const srcChanged = src.key !== (scan ?? facts).src.key || ps !== (scan ?? facts).poleSign;
    if (!scan || srcChanged) {
      if ((Math.abs(tJ - factsAt) > 0.5 || factsAt < 0 || srcChanged) && (now - lastFacts > 120 || srcChanged)) {
        startScan(tJ, pole, src, ps);
        factsAt = tJ;
        lastFacts = now;
      }
    }
    stepScan(FILM ? 1e6 : 3);
    updateHud(tJ);
    updateCard();
    const showNow = state.t > 0.5 && !state.intro && !story;
    toNowBtn.classList.toggle("hide", !showNow);
    compareBtn.classList.toggle("hide", !(showNow && state.t > 500 && state.t < 2.5e6));

    const W = window.innerWidth, H = window.innerHeight;
    const scale = 1 / Math.tan(state.fov / 4), aspect = W / H;
    const toScreen = (h: V3): [number, number] | null => {
      const c = mulv(hor2cam, h);
      if (c[2] < -0.2) return null;
      const k = scale / (1 + c[2]);
      const x = (c[0] * k + 1) * 0.5 * W, y = (1 - c[1] * k * aspect) * 0.5 * H;
      if (x < -50 || x > W + 50 || y < -50 || y > H + 50) return null;
      return [x, y];
    };
    const visible = (h: V3) => {
      const { alt, az } = altAz(h);
      return alt > skyline.altAt(az) + 0.3 * DEG;
    };
    poolUsed = 0;
    placed = [];
    if (FILM) refreshBlockers(); // captions come and go every few seconds of film time
    const fade = sky.fade;
    // The selected star: a ring around it.
    if (selected) {
      const p = selPos(state.t, [0, 0, 0]);
      const h = p ? mulv(eq2hor, norm(p)) : null;
      const s = h && visible(h) ? toScreen(h) : null;
      if (s) {
        label(s[0], s[1], "", "sel-ring", fade);
        placed.push(s[0] - 14, s[1] - 14, s[0] + 14, s[1] + 14);
      }
    }

    if (FILM && filmLabels) {
      // Film: only the stars the story is about, named large; constellation names only if asked for.
      const p: V3 = [0, 0, 0];
      for (const name of filmLabels.stars) {
        const i = nameIndex.get(name);
        if (i === undefined || (evolution && evolution.tDeath[i] < state.t)) continue;
        const q = catPos(i, state.t, p);
        if (!q) continue;
        const h = mulv(eq2hor, norm(q));
        if (!visible(h)) continue;
        const s = toScreen(h);
        if (s) label(s[0] + 14, s[1] + 6, name, "lbl star film-name", fade);
      }
    }
    if (state.showNames && !(FILM && filmLabels)) {
      const p: V3 = [0, 0, 0];
      if (facts.src.key === src.key)
        for (const i of facts.named) {
          if (!src.pos(i, p)) continue;
          const h = mulv(eq2hor, norm(p));
          if (!visible(h)) continue;
          const s = toScreen(h);
          if (s) label(s[0] + 9, s[1] + 4, src.label(i), "lbl star", fade * 0.9, true);
        }
      for (const [ci, c] of cons.entries()) {
        if (!c.stars.length) continue;
        const sum: V3 = [0, 0, 0];
        for (const i of c.stars) {
          const d = norm(cat.pos(i, tJ, p));
          sum[0] += d[0];
          sum[1] += d[1];
          sum[2] += d[2];
        }
        const h = mulv(eq2hor, norm(sum));
        if (!visible(h)) continue;
        const s = toScreen(h);
        const op = sky.conAlpha[ci] * fade * sky.linesOpacity;
        if (op < 0.02) continue;
        if (s && op > 0.02) label(s[0], s[1], c.name.toUpperCase(), "lbl con", op * 0.75, true, true);
      }
    }
    // Celestial pole marker.
    if (!FILM || !filmLabels || filmLabels.pole) {
      const h = mulv(eq2hor, pole);
      const s = visible(h) ? toScreen(h) : null;
      if (s) label(s[0], s[1], "", "pole-mark", fade);
      if (s) label(s[0] + 12, s[1] - 18, state.place.lat >= 0 ? "North celestial pole" : "South celestial pole", "lbl pole", fade * 0.7);
    }
    // Compass points on the horizon.
    const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
    for (let k = 0; k < 8; k++) {
      if (FILM && filmLabels && !filmLabels.compass) break;
      const az = k * 45 * DEG;
      const a = skyline.altAt(az) + 1.6 * DEG;
      const s = toScreen([Math.sin(az) * Math.cos(a), Math.cos(az) * Math.cos(a), Math.sin(a)]);
      if (s) label(s[0], s[1], dirs[k], k % 2 ? "lbl compass minor" : "lbl compass", fade);
    }
    for (let i = poolUsed; i < pool.length; i++) if (pool[i].style.display !== "none") pool[i].style.display = "none";

    dial.set(state.t);
    ui.classList.toggle("visible", clock > 0.4);
    lastT = state.t;
    perf.cpu += performance.now() - cpu0;
    perf.n++;
    if (!FILM) requestAnimationFrame(frame);
  }
  let lastFacts = 0;
  let lastUrl = 0;
  if (state.story && !FILM) {
    const def = storyById(state.story);
    if (def) setTimeout(() => startStory(def, Math.min(state.storyStep, def.steps.length - 1), true), 300);
  }
  if (!FILM) {
    requestAnimationFrame(frame);
    return;
  }

  // ---------------------------------------------------------------- film mode: hooks for the director
  document.body.classList.add("film", "interactive");
  sky.setQuality(0);
  const dipperDir = (t: number): V3 => {
    const sum: V3 = [0, 0, 0], p: V3 = [0, 0, 0];
    for (const i of trackStars) {
      const d = norm(cat.pos(i, t + EPOCH_OFFSET, p));
      sum[0] += d[0]; sum[1] += d[1]; sum[2] += d[2];
    }
    return norm(sum);
  };
  const hooks: FilmHooks = {
    state,
    sky,
    // Video second 0 is clock 4 s: the warm-up before it fades the sky in and starts the deferred loads.
    frame: (videoSec) => frame(start + (4 + videoSec) * 1000),
    dirOf: (spec, t) => (spec === "dipper" ? dipperDir(t) : targetDir(spec, t, prec.at(t + EPOCH_OFFSET))),
    eq2hor: () => eqToHorizon(state.frame === "sky" ? P0 : prec.at(state.t + EPOCH_OFFSET), state.place.lat * DEG, theta0),
    deathOf: (name) => {
      const i = nameIndex.get(name);
      return i !== undefined && evolution ? evolution.tDeath[i] : Infinity;
    },
    decOf: (dir) => Math.asin(clamp(mulv(P0, dir)[2], -1, 1)) / DEG,
    raOf: (dir) => {
      const v = mulv(P0, dir);
      return Math.atan2(v[1], v[0]);
    },
    setTheta: (th) => ((theta0 = th), (thetaAnim = null)),
    setPlace: (p) => setPlace(p, false),
    setSn: (p) => (snPolicy = p),
    setHighlight: (v) => (filmHighlight = v),
    setTrailLim: (v) => (filmTrailLim = v),
    setGhost: (v) => (filmGhost = v),
    setConDim: (v) => (filmConDim = v),
    setLabels: (v) => (filmLabels = v),
    setHighlightColor: (rgb) => sky.highlightMat?.uniforms.uColor.value.setRGB(rgb[0], rgb[1], rgb[2]),
    setGhostStyle: (width, alpha) => sky.setGhostOneStyle(width, alpha),
    screenOf: (dir) => {
      const c = mulv(lastHor2Cam, mulv(lastEq2Hor, dir));
      if (c[2] < -0.2) return null;
      const W = window.innerWidth, H = window.innerHeight, k = 1 / Math.tan(state.fov / 4) / (1 + c[2]);
      return [(c[0] * k + 1) * 0.5 * W, (1 - c[1] * k * (W / H)) * 0.5 * H];
    },
    setCompare: (on) => setCompare(on),
    select: (name) => {
      if (!name) return select(null);
      const i = nameIndex.get(name);
      if (i !== undefined) select({ cat: i });
    },
    resetMotion: () => {
      tHist.length = 0;
      sky.trailSpan = 0;
      flashes.length = 0;
      prevTJump = state.t;
    },
    ready: async (warmFrames: (sec: number) => void) => {
      // Warm up: fade the sky in and trigger the deferred loads, then wait for every era and the Milky Way bake.
      for (let k = 0; k < 150; k++) warmFrames(-3 + k / 60);
      await Promise.all(["B", "C", "D", "E", "MC"].map((n) => deep.ensure(n)));
      for (let k = 0; k < 600 && !(evolution && supernovae.length && sky.linearMCReady && sky.baked && spreadRates); k++) {
        warmFrames(-0.5);
        await new Promise((r) => setTimeout(r, 50));
      }
    },
  };
  const { runFilm } = await import("./film");
  runFilm(hooks);
}

export interface FilmHooks {
  state: typeof state;
  sky: SkyRenderer;
  frame(videoSec: number): void;
  dirOf(spec: Target | "dipper", t: number): V3 | null;
  eq2hor(): M3;
  raOf(dir: V3): number;
  /** Declination in degrees, in today's equatorial frame (the frame of "sky held still"). */
  decOf(dir: V3): number;
  /** Years from now at which a named star dies (Infinity if it outlives the model). */
  deathOf(name: string): number;
  setTheta(theta: number): void;
  setPlace(p: Place): void;
  setSn(p: SnPolicy | null): void;
  setHighlight(v: number | null): void;
  setTrailLim(v: number | null): void;
  /** Opacity target of tonight's gold Big Dipper (null: follows "compare"). */
  setGhost(v: number | null): void;
  /** Brightness of the ordinary constellation lines (null: the app's own rule). */
  setConDim(v: number | null): void;
  /** Which sky labels to draw (null: the app's own labels). */
  setLabels(v: { stars: string[]; pole: boolean; compass: boolean } | null): void;
  setHighlightColor(rgb: [number, number, number]): void;
  setGhostStyle(widthCss: number, alpha: number): void;
  /** Screen position (CSS px) of a direction, as drawn in the last frame. */
  screenOf(dir: V3): [number, number] | null;
  setCompare(on: boolean): void;
  select(name: string | null): void;
  resetMotion(): void;
  ready(warm: (sec: number) => void): Promise<void>;
}

/** A calm full-screen message instead of a broken page. */
function showFatal(title: string, text: string, reload = false) {
  if (document.querySelector(".fatal")) return;
  document.body.insertAdjacentHTML(
    "beforeend",
    `<div class="fatal"><div class="fatal-card"><div class="eyebrow">Deep Sky Time Machine</div><h2>${title}</h2><p>${text}</p>${
      reload ? `<button class="ghost" onclick="location.reload()">Reload</button>` : ""
    }</div></div>`,
  );
}

function webgl2Available() {
  try {
    const c = document.createElement("canvas");
    return !!c.getContext("webgl2");
  } catch {
    return false;
  }
}

/** Tiny desktop windows: say so kindly, and let people look anyway. */
function smallScreenNotice() {
  if (PHONE || FILM) return; // phones have their own layouts, upright and sideways
  if (window.innerWidth >= 760 && window.innerHeight >= 480) return;
  document.body.insertAdjacentHTML(
    "beforeend",
    `<div class="small-screen"><div class="fatal-card"><div class="eyebrow">Deep Sky Time Machine</div><h2>Made for a bigger sky</h2><p>This journey through 100 million years of the night sky is designed for a computer screen. Open it on a laptop or desktop for the full experience.</p><div class="row"><button class="ghost" id="ss-go">Look anyway</button></div></div></div>`,
  );
  document.getElementById("ss-go")!.addEventListener("click", () => document.querySelector(".small-screen")?.remove());
}

if (!webgl2Available()) {
  showFatal(
    "This browser can't draw the sky",
    "The time machine renders 100,000 moving stars on your graphics card and needs WebGL 2. Please open it in a current version of Chrome, Edge, Firefox or Safari (15 or later) on a desktop computer.",
  );
} else {
  smallScreenNotice();
  main().catch((e) => {
    console.error(e);
    showFatal("The sky failed to load", `Something went wrong while starting up (${String(e).slice(0, 160)}). Reloading usually helps.`, true);
  });
}

