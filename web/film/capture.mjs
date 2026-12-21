// Renders the film frame by frame in headless Chrome (GPU) and pipes the frames to ffmpeg.
//   node film/capture.mjs [--cut v1|v2] [--from 0] [--to 74] [--out ../video/deep-sky.mp4] [--fps 60] [--scale 1]
//                         [--app http://localhost:5173/] [--stills 0,28.5,52]   (stills: PNGs instead of a video)
//                         [--png]   lossless frames: ~13x slower to capture (≈440 ms vs 35 ms a frame), no visible gain after H.264
// The dev server (npm run dev) or `npm run preview` must be running. Nothing depends on wall-clock time:
// frame i is the same picture on every run, however long it takes to render.
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { chromium } from "playwright-core";

const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const app = arg("app", "http://localhost:5173/");
const from = Number(arg("from", 0));
// v5 is vertical (1080×1920): a 540×960 window at double density, so stars, lines and type are phone-sized.
const tall = arg("cut") === "v5";
const VW = tall ? 540 : 1920, VH = tall ? 960 : 1080;
const scale = Number(arg("scale", tall ? 2 : 1));
const stills = arg("stills", "");
const out = resolve(arg("out", stills ? "../video/stills" : process.argv.includes("--cut") && arg("cut") === "v2" ? "../video/deep-sky-time-machine-landscape-v2.mp4" : "../video/deep-sky-time-machine.mp4"));
const png = process.argv.includes("--png");
const W = Math.round(VW * scale), H = Math.round(VH * scale);

const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--hide-scrollbars"] });
const page = await browser.newPage({ viewport: { width: VW, height: VH }, deviceScaleFactor: scale });
page.on("console", (m) => m.type() === "error" && console.error("[page]", m.text()));
page.on("pageerror", (e) => console.error("[page error]", e.message));
const url = new URL(app);
const cut = arg("cut", "v1");
url.searchParams.set("film", cut);
if (arg("url")) url.searchParams.set("url", arg("url"));
await page.goto(url.toString(), { waitUntil: "load" });
await page.waitForFunction(() => window.__film, null, { timeout: 60000 });
await page.evaluate(async () => {
  await document.fonts.ready;
  await window.__film.ready;
});
/** Frame i: first the real mouse and keyboard input the film asks for, then the render. */
async function doFrame(i) {
  const actions = await page.evaluate((k) => window.__film.input(k), i);
  for (const a of actions) {
    if (a.type === "move") await page.mouse.move(a.x, a.y);
    else if (a.type === "down") await page.mouse.down();
    else if (a.type === "up") await page.mouse.up();
    else if (a.type === "type") await page.keyboard.type(a.text);
  }
  await page.evaluate((k) => window.__film.render(k), i);
}
const { fps: appFps, duration } = await page.evaluate(() => ({ fps: window.__film.fps, duration: window.__film.duration }));
const fps = Number(arg("fps", appFps));
const to = Number(arg("to", duration));
const step = appFps / fps; // render every n-th film frame for quick previews
const first = Math.round(from * appFps), last = Math.round(to * appFps);
console.log(`film ${duration}s · rendering ${from}–${to}s at ${fps} fps, ${W}×${H}`);

// The director is stateful (camera smoothing): run silently from the start of the shot window up to `from`.
const warmFrom = Math.max(0, first - 4 * appFps);
for (let i = warmFrom; i < first; i++) await doFrame(i);

if (stills) {
  mkdirSync(out, { recursive: true });
  const want = stills.split(",").map(Number).sort((a, b) => a - b);
  let i = 0;
  for (const s of want) {
    const target = Math.round(s * appFps);
    // Stills further on still need every frame in between (camera and flashes evolve frame by frame).
    for (; i <= target; i++) await doFrame(i);
    const file = `${out}/still-${String(s).replace(".", "_")}s.png`;
    writeFileSync(file, await page.screenshot({ type: "png" }));
    console.log("wrote", file);
  }
  await browser.close();
  process.exit(0);
}

mkdirSync(dirname(out), { recursive: true });
const ff = spawn("ffmpeg", [
  "-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", String(fps), "-c:v", png ? "png" : "mjpeg", "-i", "-",
  // JPEG frames are full-range; convert to standard TV range, which every player and re-encoder expects.
  "-vf", "scale=in_range=full:out_range=limited,format=yuv420p", "-color_range", "tv",
  "-c:v", "libx264", "-preset", "slow", "-crf", "16", "-pix_fmt", "yuv420p", "-tune", "film",
  "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", "-movflags", "+faststart", out,
], { stdio: ["pipe", "inherit", "inherit"] });
const t0 = Date.now();
let n = 0;
for (let f = first; f < last; f += step) {
  // Intermediate frames still run (state evolves per film frame), only every step-th is kept.
  for (let k = Math.ceil(f - step + 1); k < Math.round(f); k++) if (k >= first) await doFrame(k);
  await doFrame(Math.round(f));
  const img = await page.screenshot(png ? { type: "png" } : { type: "jpeg", quality: 95 });
  if (!ff.stdin.write(img)) await new Promise((r) => ff.stdin.once("drain", r));
  if (++n % 60 === 0) {
    const el = (Date.now() - t0) / 1000, total = (last - first) / step;
    console.log(`${n}/${Math.round(total)} frames · ${(n / el).toFixed(1)} fps · ~${Math.round((total - n) / (n / el))} s left`);
  }
}
ff.stdin.end();
await new Promise((r) => ff.on("close", r));
await browser.close();
console.log("wrote", out, `in ${Math.round((Date.now() - t0) / 1000)} s`);
