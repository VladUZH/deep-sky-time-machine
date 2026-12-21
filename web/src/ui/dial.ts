// The time dial: a gently curved logarithmic scale from now to 100 million years.

export const DECADES = 8;
export const T_MAX = 1e8;
export const MEASURED_MAX = 1e5; // straight-line motion from measured astrometry
export const MODELLED_MAX = 1e7; // orbits of catalogued stars; beyond, mostly statistical

/** Dial position u in [0,1] <-> years from now. */
export const uToT = (u: number) => Math.pow(10, DECADES * Math.max(0, Math.min(1, u))) - 1;
export const tToU = (t: number) => Math.log10(1 + Math.max(0, t)) / DECADES;

const W = 1000;
const X0 = 40, X1 = 960;
const BASE = 96;
const SAG = 34; // how much the arc bows upward at the centre

const xOf = (u: number) => X0 + u * (X1 - X0);
const yOf = (x: number) => BASE - SAG * (1 - Math.pow((x - W / 2) / ((X1 - X0) / 2), 2));
/** Point on the arc for time t, in the SVG's own units (viewBox 1000 × 150). Used by film mode to drag the knob. */
export const dialPoint = (t: number): [number, number] => {
  const x = xOf(tToU(t));
  return [x, yOf(x)];
};
const normalAt = (x: number): [number, number] => {
  const dy = (SAG * 2 * (x - W / 2)) / Math.pow((X1 - X0) / 2, 2);
  const n = Math.hypot(1, dy);
  return [dy / n, -1 / n];
};

function arcPath(u0: number, u1: number, steps = 64, offset = 0) {
  let d = "";
  for (let i = 0; i <= steps; i++) {
    const x = xOf(u0 + ((u1 - u0) * i) / steps);
    const [nx, ny] = normalAt(x);
    d += `${i ? "L" : "M"}${(x + nx * offset).toFixed(2)},${(yOf(x) + ny * offset).toFixed(2)}`;
  }
  return d;
}

export class Dial {
  readonly el: HTMLElement;
  private svg: SVGSVGElement;
  private head: SVGGElement;
  private fill: SVGPathElement;
  private dragging = false;
  onInput: (t: number) => void = () => {};
  onGrab: () => void = () => {};
  onJump: (t: number) => void = () => {};
  /** Text for the hover preview at a given time. */
  describe: (t: number) => string = (t) => String(Math.round(t));
  private tip!: HTMLElement;
  private markers: { t: number; html: string; x: number }[] = [];

  constructor(parent: HTMLElement) {
    this.el = document.createElement("div");
    this.el.className = "dial";
    const ticks: string[] = [];
    const labels: string[] = [];
    const names = ["Now", "10 yr", "100 yr", "1,000", "10,000", "100,000", "1 Myr", "10 Myr", "100 Myr"];
    for (let k = 0; k <= DECADES; k++) {
      const u = k === 0 ? 0 : tToU(Math.pow(10, k));
      const x = xOf(u), [nx, ny] = normalAt(x), y = yOf(x);
      ticks.push(`<line class="major" x1="${x - nx * 2}" y1="${y - ny * 2}" x2="${x + nx * 13}" y2="${y + ny * 13}"/>`);
      // Every other label can be dropped on narrow screens (class "odd").
      labels.push(`<text class="tick-label${k % 2 ? " odd" : ""}" x="${x + nx * 30}" y="${y + ny * 30}" text-anchor="middle">${names[k]}</text>`);
      if (k < DECADES)
        for (let m = 2; m <= 9; m++) {
          const um = tToU(m * Math.pow(10, k));
          const xm = xOf(um), [mx, my] = normalAt(xm), ym = yOf(xm);
          ticks.push(`<line class="minor" x1="${xm}" y1="${ym}" x2="${xm + mx * 6}" y2="${ym + my * 6}"/>`);
        }
    }
    const uM = tToU(MEASURED_MAX), uS = tToU(MODELLED_MAX);
    this.el.innerHTML = `
      <svg viewBox="0 0 ${W} 150" preserveAspectRatio="xMidYMid meet">
        <defs>
          <linearGradient id="gMeasured" x1="0" x2="1">
            <stop offset="0" stop-color="#9fc2ff" stop-opacity="0.15"/>
            <stop offset="1" stop-color="#cfe0ff" stop-opacity="0.9"/>
          </linearGradient>
          <linearGradient id="gModel" x1="0" x2="1">
            <stop offset="0" stop-color="#ffd8a8" stop-opacity="0.9"/>
            <stop offset="1" stop-color="#ffc98a" stop-opacity="0.85"/>
          </linearGradient>
          <linearGradient id="gStat" x1="0" x2="1">
            <stop offset="0" stop-color="#ffb08a" stop-opacity="0.8"/>
            <stop offset="1" stop-color="#e98aa8" stop-opacity="0.7"/>
          </linearGradient>
          <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="3"/>
          </filter>
        </defs>
        <path class="track" d="${arcPath(0, 1)}"/>
        <path class="fill" d=""/>
        <path class="zone measured" d="${arcPath(0, uM, 48, -9)}"/>
        <path class="zone model" d="${arcPath(uM, uS, 24, -9)}"/>
        <path class="zone stat" d="${arcPath(uS, 1, 16, -9)}"/>
        <text class="zone-label" x="${xOf(uM * 0.8)}" y="${yOf(xOf(uM * 0.8)) - 16}" text-anchor="middle">PROJECTED</text>
        <text class="zone-label warm" x="${xOf((uM + uS) / 2)}" y="${yOf(xOf((uM + uS) / 2)) - 16}" text-anchor="middle">MODELLED ORBITS</text>
        <text class="zone-label rose" x="${xOf(uS + 0.28 * (1 - uS))}" y="${yOf(xOf(uS + 0.28 * (1 - uS))) - 16}" text-anchor="middle">STATISTICAL</text>
        ${ticks.join("")}
        ${labels.join("")}
        <g class="head">
          <circle r="16" class="halo" filter="url(#glow)"/>
          <circle r="7" class="knob"/>
        </g>
        <rect class="hit" x="0" y="20" width="${W}" height="130" fill="transparent"/>
        <g class="markers"></g>
      </svg>`;
    this.el.insertAdjacentHTML("beforeend", `<div class="dial-tip"></div>`);
    parent.appendChild(this.el);
    this.tip = this.el.querySelector(".dial-tip")!;
    this.svg = this.el.querySelector("svg")!;
    // A real slider for keyboards and screen readers.
    this.svg.setAttribute("role", "slider");
    this.svg.setAttribute("tabindex", "0");
    this.svg.setAttribute("aria-label", "Time from now");
    this.svg.setAttribute("aria-valuemin", "0");
    this.svg.setAttribute("aria-valuemax", String(T_MAX));
    this.head = this.el.querySelector(".head")!;
    this.fill = this.el.querySelector(".fill")!;

    const toU = (e: PointerEvent) => {
      const r = this.svg.getBoundingClientRect();
      const scale = W / r.width;
      const x = (e.clientX - r.left) * scale;
      return Math.max(0, Math.min(1, (x - X0) / (X1 - X0)));
    };
    this.svg.addEventListener("pointerdown", (e) => {
      this.dragging = true;
      this.svg.setPointerCapture(e.pointerId);
      this.onGrab();
      this.onInput(uToT(toU(e)));
    });
    this.svg.addEventListener("pointermove", (e) => {
      if (this.dragging) this.onInput(uToT(toU(e)));
      this.hover(e, toU(e));
    });
    this.svg.addEventListener("pointerleave", (e) => e.pointerType === "mouse" && this.tip.classList.remove("show"));
    // Touch: a marker's story stays up until the next tap somewhere else.
    document.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" || (e.target as Element).closest?.(".sn-mark")) return;
      this.armed = -1;
      this.tip.classList.remove("show");
    }, true);
    const end = (e: PointerEvent) => {
      this.dragging = false;
      // (A marker armed by a tap stays armed: lifting that finger is part of the tap.)
      if (e.pointerType !== "mouse" && !this.tip.classList.contains("rich")) this.tip.classList.remove("show");
    };
    this.svg.addEventListener("pointerup", end);
    this.svg.addEventListener("pointercancel", end);
  }

  /** Hover preview: the date under the cursor, or the full story of a supernova marker. */
  private hover(e: PointerEvent, u: number) {
    const r = this.svg.getBoundingClientRect();
    const scale = r.width / W;
    const x = X0 + u * (X1 - X0);
    const near = this.markers.find((m) => Math.abs(m.x - x) * scale < 12 && !this.dragging);
    // A finger only shows the date while it drags the knob (no hover, and marker stories come from a tap).
    if (e.pointerType !== "mouse" && !this.dragging) return;
    this.showTip(near ? near.html : `<b>${this.describe(uToT(u))}</b>`, near ? near.x : x, !!near);
  }
  /** Marker armed by a first tap (touch): a second tap on it jumps there. */
  private armed = -1;
  private showTip(html: string, x: number, rich: boolean) {
    const r = this.svg.getBoundingClientRect();
    if (this.tip.dataset.html !== html) (this.tip.dataset.html = html), (this.tip.innerHTML = html);
    const half = rich ? Math.min(145, r.width / 2) : 90;
    this.tip.style.left = `${Math.max(half, Math.min(r.width - half, x * (r.width / W)))}px`;
    this.tip.classList.toggle("rich", rich);
    this.tip.classList.add("show");
  }

  /** Small bursts above the arc where named stars explode; list is ordered by importance. */
  setMarkers(list: { t: number; html: string }[]) {
    const g = this.el.querySelector(".markers")!;
    const kept: { t: number; html: string; x: number }[] = [];
    for (const m of list) {
      const x = xOf(tToU(m.t));
      if (kept.every((k) => Math.abs(k.x - x) > 18)) kept.push({ ...m, x });
      if (kept.length >= 14) break;
    }
    this.markers = kept;
    g.innerHTML = kept
      .map(({ t, x }) => {
        const [nx, ny] = normalAt(x), y = yOf(x);
        return `<g class="sn-mark" data-t="${t}" transform="translate(${x - nx * 21},${y - ny * 21})"><circle r="11" class="hitc"/><circle r="2.6"/><circle r="5.5" class="ring"/></g>`;
      })
      .join("");
    // Fingers cannot hover: the first tap on a marker shows its story, a second tap on it jumps there.
    const coarse = matchMedia("(pointer: coarse)").matches;
    if (coarse) g.querySelectorAll<SVGCircleElement>(".sn-mark .hitc").forEach((c) => c.setAttribute("r", "20"));
    g.querySelectorAll<SVGGElement>(".sn-mark").forEach((m) =>
      m.addEventListener("pointerdown", (e) => {
        e.stopPropagation();
        const t = Number(m.dataset.t);
        if (e.pointerType !== "mouse" && this.armed !== t) {
          this.armed = t;
          const mk = this.markers.find((k) => k.t === t);
          if (mk) this.showTip(mk.html, mk.x, true);
          return;
        }
        this.armed = -1;
        this.tip.classList.remove("show");
        this.onJump(t);
      }),
    );
  }

  private lastU = -1;
  set(t: number) {
    const u = tToU(t);
    if (Math.abs(u - this.lastU) < 1e-5) return; // nothing moved: skip the SVG rewrite
    this.lastU = u;
    const x = xOf(u);
    this.head.setAttribute("transform", `translate(${x},${yOf(x)})`);
    this.fill.setAttribute("d", u > 0.001 ? arcPath(0, u, Math.max(2, Math.round(u * 64))) : "");
    this.el.classList.toggle("in-model", t > MEASURED_MAX * 1.001);
    this.el.classList.toggle("in-stat", t > MODELLED_MAX * 1.001);
    this.svg.setAttribute("aria-valuenow", String(Math.round(t)));
    this.svg.setAttribute("aria-valuetext", this.describe(t));
  }
}
