// Location picker: a dotted globe you can spin and click, plus a city search.
import { geoEquirectangular, geoGraticule10, geoOrthographic, geoPath, GeoPermissibleObjects } from "d3-geo";
import { feature } from "topojson-client";
import type { Topology } from "topojson-specification";
import land110 from "world-atlas/land-110m.json";
import { ALIASES, CITIES, fold } from "./cities";

export interface Place {
  name: string;
  lat: number;
  lon: number;
}

const fmtCoord = (lat: number, lon: number) =>
  `${Math.abs(lat).toFixed(1)}°${lat >= 0 ? "N" : "S"}  ${Math.abs(lon).toFixed(1)}°${lon >= 0 ? "E" : "W"}`;

export class LocationPicker {
  readonly chip: HTMLButtonElement;
  private panel: HTMLElement;
  private canvas: HTMLCanvasElement;
  private rotate: [number, number] = [0, 0];
  private place: Place;
  private land: GeoPermissibleObjects;
  private dots: [number, number][] = [];
  onChange: (p: Place) => void = () => {};

  constructor(parent: HTMLElement, initial: Place) {
    this.place = initial;
    this.rotate = [-initial.lon, -initial.lat * 0.6];
    this.land = feature(land110 as unknown as Topology, (land110 as any).objects.land) as unknown as GeoPermissibleObjects;


    this.chip = document.createElement("button");
    this.chip.className = "chip place";
    parent.appendChild(this.chip);

    this.panel = document.createElement("div");
    this.panel.className = "panel location hidden";
    this.panel.innerHTML = `
      <canvas width="560" height="560"></canvas>
      <div class="loc-side">
        <div class="eyebrow">Observe from</div>
        <input type="text" placeholder="Search a place…" spellcheck="false" />
        <ul class="results"></ul>
        <div class="loc-actions"><button class="ghost locate">Use my location</button><button class="ghost done">Done</button></div>
        <p class="hint">Drag the globe to spin it. Click anywhere to stand there, or type coordinates such as 47.4, 8.5.</p>
      </div>`;
    parent.appendChild(this.panel);
    this.canvas = this.panel.querySelector("canvas")!;

    this.chip.addEventListener("click", (e) => {
      e.stopPropagation();
      this.toggle();
    });
    document.addEventListener("pointerdown", (e) => {
      if (!this.panel.contains(e.target as Node) && e.target !== this.chip) this.toggle(false);
    });
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") this.toggle(false);
    });

    const input = this.panel.querySelector("input")!;
    const results = this.panel.querySelector(".results")!;
    // Search folds accents and case ("zurich" finds Zürich) and knows other spellings (Москва, Bombay).
    const index = CITIES.map((c) => ({ c, keys: [c[0], c[1], ...(ALIASES[c[0]] ?? [])].map(fold) }));
    const parseCoords = (q: string): [number, number] | null => {
      const m = q.trim().match(/^(-?\d+(?:[.,]\d+)?)\s*°?\s*([nsNS])?\s*[,;\s]\s*(-?\d+(?:[.,]\d+)?)\s*°?\s*([ewEW])?$/);
      if (!m) return null;
      let lat = parseFloat(m[1].replace(",", ".")), lon = parseFloat(m[3].replace(",", "."));
      if (m[2] && /s/i.test(m[2])) lat = -Math.abs(lat);
      if (m[4] && /w/i.test(m[4])) lon = -Math.abs(lon);
      return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lat, lon] : null;
    };
    const renderResults = () => {
      const raw = input.value.trim(), q = fold(raw);
      type Hit = { name: string; sub: string; lat: number; lon: number; named: boolean };
      let hits: Hit[] = [];
      const coords = parseCoords(raw);
      if (coords) hits.push({ name: `Go to ${fmtCoord(coords[0], coords[1])}`, sub: "Coordinates", lat: coords[0], lon: coords[1], named: false });
      if (q && !coords) {
        const scored = index
          .map(({ c, keys }) => ({ c, s: Math.min(...keys.map((k) => (k === q ? 0 : k.startsWith(q) ? 1 : k.includes(q) ? 2 : 9))) }))
          .filter((x) => x.s < 9)
          .sort((a, b) => a.s - b.s);
        hits = scored.slice(0, 7).map(({ c: [n, c, la, lo] }) => ({ name: n, sub: `${c} · ${fmtCoord(la, lo)}`, lat: la, lon: lo, named: true }));
      }
      results.innerHTML = hits.length
        ? hits.map((h, i) => `<li data-i="${i}"><span>${h.name}</span><small>${h.sub}</small></li>`).join("")
        : q ? `<li class="empty">No place by that name here. Try a nearby city, click the globe, or type coordinates like 47.4, 8.5</li>` : "";
      results.querySelectorAll<HTMLElement>("li[data-i]").forEach((li) =>
        li.addEventListener("click", () => {
          const h = hits[Number(li.dataset.i)];
          this.set({ name: h.named ? h.name : "", lat: h.lat, lon: h.lon }, true);
          input.value = "";
          renderResults();
          this.toggle(false);
        }),
      );
    };
    input.addEventListener("input", renderResults);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") (results.querySelector("li[data-i]") as HTMLElement | null)?.click();
      if (e.key === "Escape") this.toggle(false);
      e.stopPropagation();
    });

    this.panel.querySelector(".done")!.addEventListener("click", () => this.toggle(false));
    this.panel.querySelector(".locate")!.addEventListener("click", () => {
      navigator.geolocation?.getCurrentPosition((pos) =>
        // Kept to ~10 km: enough for the sky, and it never puts a home address into a shared link.
        this.set({ name: "Your location", lat: Math.round(pos.coords.latitude * 10) / 10, lon: Math.round(pos.coords.longitude * 10) / 10 }, true),
      );
    });

    // Globe interaction: drag to spin, click to choose.
    let down: { x: number; y: number; r: [number, number] } | null = null;
    let moved = false;
    this.canvas.addEventListener("pointerdown", (e) => {
      down = { x: e.clientX, y: e.clientY, r: [...this.rotate] as [number, number] };
      moved = false;
      this.canvas.setPointerCapture(e.pointerId);
    });
    this.canvas.addEventListener("pointermove", (e) => {
      if (!down) return;
      const dx = e.clientX - down.x, dy = e.clientY - down.y;
      if (Math.hypot(dx, dy) > 3) moved = true;
      this.rotate = [down.r[0] + dx * 0.45, Math.max(-80, Math.min(80, down.r[1] - dy * 0.45))];
      this.draw();
    });
    this.canvas.addEventListener("pointerup", (e) => {
      if (down && !moved) {
        const r = this.canvas.getBoundingClientRect();
        const s = this.canvas.width / r.width;
        const ll = this.projection().invert?.([(e.clientX - r.left) * s, (e.clientY - r.top) * s]);
        if (ll) this.set({ name: "", lat: ll[1], lon: ll[0] }, true);
      }
      down = null;
    });

    this.updateChip();
  }

  /** Land dots on a regular lat/lon lattice, found by sampling a rasterised land mask (fast). */
  private buildDots() {
    const W = 720, H = 360;
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    const ctx = c.getContext("2d", { willReadFrequently: true })!;
    const path = geoPath(geoEquirectangular().scale(W / (2 * Math.PI)).translate([W / 2, H / 2]), ctx);
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    path(this.land);
    ctx.fill();
    const px = ctx.getImageData(0, 0, W, H).data;
    for (let lat = -86; lat <= 86; lat += 2.2) {
      const step = 2.2 / Math.max(0.2, Math.cos((lat * Math.PI) / 180));
      for (let lon = -180; lon < 180; lon += step) {
        const x = Math.floor(((lon + 180) / 360) * W), y = Math.floor(((90 - lat) / 180) * H);
        if (px[(y * W + x) * 4] > 128) this.dots.push([lon, lat]);
      }
    }
  }

  private projection() {
    const w = this.canvas.width;
    return geoOrthographic().scale(w * 0.46).translate([w / 2, w / 2]).rotate([this.rotate[0], this.rotate[1]]).clipAngle(90);
  }

  private draw() {
    if (!this.dots.length) this.buildDots();
    const ctx = this.canvas.getContext("2d")!;
    const w = this.canvas.width;
    const proj = this.projection();
    const path = geoPath(proj, ctx);
    ctx.clearRect(0, 0, w, w);

    const g = ctx.createRadialGradient(w * 0.42, w * 0.38, w * 0.05, w / 2, w / 2, w * 0.47);
    g.addColorStop(0, "rgba(60,80,140,0.35)");
    g.addColorStop(1, "rgba(10,14,30,0.9)");
    ctx.beginPath();
    path({ type: "Sphere" });
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = "rgba(160,190,255,0.25)";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.beginPath();
    path(geoGraticule10());
    ctx.strokeStyle = "rgba(160,190,255,0.06)";
    ctx.lineWidth = 1;
    ctx.stroke();

    const [rl, rp] = proj.rotate();
    const center: [number, number] = [-rl, -rp];
    for (const d of this.dots) {
      // Only draw dots on the visible hemisphere.
      const cosc =
        Math.sin((center[1] * Math.PI) / 180) * Math.sin((d[1] * Math.PI) / 180) +
        Math.cos((center[1] * Math.PI) / 180) * Math.cos((d[1] * Math.PI) / 180) * Math.cos(((d[0] - center[0]) * Math.PI) / 180);
      if (cosc < 0.02) continue;
      const p = proj(d);
      if (!p) continue;
      ctx.fillStyle = `rgba(190,210,255,${0.25 + 0.55 * cosc})`;
      ctx.beginPath();
      ctx.arc(p[0], p[1], 1.9, 0, Math.PI * 2);
      ctx.fill();
    }

    const p = proj([this.place.lon, this.place.lat]);
    if (p) {
      ctx.beginPath();
      ctx.arc(p[0], p[1], 16, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(255,190,120,0.18)";
      ctx.fill();
      ctx.beginPath();
      ctx.arc(p[0], p[1], 6, 0, Math.PI * 2);
      ctx.fillStyle = "#ffc98a";
      ctx.fill();
    }
  }

  get isOpen() {
    return !this.panel.classList.contains("hidden");
  }

  toggle(open = this.panel.classList.contains("hidden")) {
    this.panel.classList.toggle("hidden", !open);
    if (open) {
      this.draw();
      (this.panel.querySelector("input") as HTMLInputElement).focus({ preventScroll: true });
    }
  }

  set(p: Place, fromUser = false) {
    if (!p.name) {
      // Name a clicked point after the nearest gazetteer entry if it is close.
      let best = "", bd = 1e9;
      for (const [n, , la, lo] of CITIES) {
        const d = Math.hypot(la - p.lat, (lo - p.lon) * Math.cos((p.lat * Math.PI) / 180));
        if (d < bd) (bd = d), (best = n);
      }
      p.name = bd < 3 ? `Near ${best}` : "";
    }
    this.place = p;
    this.updateChip();
    if (!this.panel.classList.contains("hidden")) this.draw();
    if (fromUser) this.onChange(p);
  }

  private updateChip() {
    const { name, lat, lon } = this.place;
    this.chip.innerHTML = `<svg viewBox="0 0 16 16" class="pin"><circle cx="8" cy="8" r="6.2"/><path d="M1.8 8h12.4M8 1.8c2 2 2 10.4 0 12.4M8 1.8c-2 2-2 10.4 0 12.4"/></svg>
      <span class="pname"></span><span class="pcoord">${fmtCoord(lat, lon)}</span>`;
    this.chip.querySelector(".pname")!.textContent = name || "Somewhere on Earth"; // a name is text, never markup
  }
}
