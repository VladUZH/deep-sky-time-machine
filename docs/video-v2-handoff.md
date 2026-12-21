# Landscape v2 · handoff

**File:** `video/deep-sky-time-machine-landscape-v2.mp4`. H.264, 1920×1080, 60 fps, 55 s, silent.
**Cover frame:** `video/cover-v2.png`, the opening line over the highlighted Big Dipper (frame 0).
**Original:** `video/deep-sky-time-machine.mp4` is untouched.
**Source:** `web/src/film-v2.ts` holds the script; the engine is `web/src/film.ts`. The app's everyday UI is
unchanged, apart from one small fix: clicking the time dial no longer leaves a blue focus box around it.

## The cut

| Time | Scene | What is real |
|---|---|---|
| 0:00–0:03 | Opening line over the seven highlighted stars (white), with tonight's outline faintly in gold | The pointer takes hold of the **real dial** at 0:00.9 |
| 0:03–0:08 | "Even the North Star changes." The pole marker slides along its arc and settles next to Vega (labelled) | The **real drag** carries time to 12,000 years; released at 0:05.4 |
| 0:08–0:16 | "The Big Dipper comes apart." Steady camera; from 0:12.9 the key **Gold · Tonight / White · In ~100,000 years** holds for 3 s | Gold = the outline frozen at tonight; white = the same seven stars at +99,200 years |
| 0:16–0:20 | "Watch Orion's shoulder." Betelgeuse labelled | Same night in Zürich, earlier hour (Orion due south) |
| 0:20–0:24 | "Betelgeuse goes supernova." / "One possible future. The timing is uncertain." / "Shown in slow motion" | No camera move during the flash; remnant shell grows |
| 0:24–0:28 | "More of Orion's giants follow." + uncertainty note | Alnilam, Rigel, Saiph, Alnitak flash in turn |
| 0:28–0:31 | The pointer opens the **location menu**, types "Paranal" and picks **Paranal (VLT)** | Real menu, typing and selection |
| 0:31–0:36 | Gliese 710 brightens; the pointer **clicks the star**; its card shows **0.17 light-years · magnitude −3.1**; the pointer closes the card | Real pick and real card (enlarged; only the two facts shown) |
| 0:36–0:45 | Time accelerates; lines dissolve; Milky Way and trails stay; holds at 100 Myr for 3.4 s with "The Sun has travelled nearly halfway around the Galaxy." + "Most stars here are simulated statistically." | — |
| 0:45–0:50 | Fast rewind; hard cut to Zürich at the opening framing; the seven stars fall back into place; "Tonight" holds | — |
| 0:50–0:55 | Title, invitation, "Try it yourself", credits; timeline and corner branding fade out | — |

Time never runs backwards except in the deliberate rewind. The +100,000 → +99,200 jump in v1 is gone: the comparison
holds at +99,200 ("~100,000"), and the Betelgeuse scene continues from there.

## Decisions and flags

- **Pointer.** Headless capture has no system cursor, so the pointer is drawn. Every action it shows is real browser
  input at the same spot: the dial drag, the location menu, the typing, the star click and closing the card. No control
  is faked.
- **Place name.** The location menu's real entry is **"Paranal (VLT)"** (the ESO observatory in the Atacama Desert),
  not "Atacama Desert, Chile".
- **Same mountains.** The horizon silhouette is generated, and it is the same everywhere. The move to Paranal therefore
  shows as a new sky and a new location chip, not new mountains.
- **Two hours of the same night.** The Big Dipper and pole scenes use a pre-dawn hour, when the Dipper is high and
  Vega's region is up. The Orion scenes use midnight. The cut at 0:16 hides the change; nothing on screen claims one
  hour.

## Missing inputs (not invented)

1. **Public link.** There is no live app and no public repository yet; the project isn't a git repository. Per the
   brief, the end card shows the title and the invitation without an address. Once there is a URL, add it to the
   end-card HTML in `film-v2.ts` and re-render (about 3 minutes).
2. **Music.** No cleared score was available, so this is the silent cut. Suggested cues:

| Time | Cue |
|---|---|
| 0:00.0 | Quiet sustained tone, present from the first frame |
| 0:08.5 | Simple melodic phrase enters as the Big Dipper changes |
| 0:20.0 | One low, restrained accent on Betelgeuse's flash (no explosion effect) |
| 0:36.3 | Gradual build as time accelerates |
| 0:41.6 | Peak as the timeline reaches 100 million years; sustain to 0:45 |
| 0:45.0 | Pull back during the rewind |
| 0:48.6 | One soft piano note as the sky returns to tonight |
| 0:50.2–0:55 | Tail fades through the title card |

Add the track's credit and licence to the post if music is used.

## Credits

On the end card: Hipparcos · Gaia DR3 (ESA/Gaia/DPAC) · HYG v4.1 (CC BY-SA 4.0) · galpy · Stellarium sky culture
(CC BY-SA). Repeat them in the LinkedIn post.

## Re-render

```bash
cd web && npm run dev                                   # keep running
npm run film -- --cut v2                                # → video/deep-sky-time-machine-landscape-v2.mp4 (~3 min)
npm run film -- --cut v2 --stills 0,14.5 --out ../video/stills-v2
```
