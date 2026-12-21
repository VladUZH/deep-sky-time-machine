# "Orion" cut · handoff

**File:** `video/deep-sky-time-machine-orion.mp4`. H.264, 1920×1080, 60 fps, 46 s, standard (TV) colour range, silent.
**Cover frame:** `video/cover-orion.png`, the opening line over tonight's Orion (frame 0).
**Source:** `web/src/film-v3.ts`. Re-render with `npm run film -- --cut v3 --out ../video/deep-sky-time-machine-orion.mp4`
(the dev server must be running). It takes about 2 minutes. Earlier cuts (v1, v2) are untouched.

## The film (revised)

The camera stays locked on where Orion is tonight, seen from Zürich at a December midnight.
- **Lines:** the app's ordinary thin constellation lines only, with no highlighted figure.
- **Text:** the captions and the name "Betelgeuse", nothing else to read.
- **Gold outline:** tonight's Orion appears faintly in gold only in the final hold, to show where it was.
- **"Live" sky:** past 1 million years, time runs fast enough that the stars visibly drift.

| Time | Event (model dates) | On screen |
|---|---|---|
| 0:00 | Tonight | **The constellations you know will disappear.** · *Orion · Tonight* · "Betelgeuse" |
| 0:04 | Time starts | **Watch Orion's shoulder.** |
| 0:09.0 | Betelgeuse explodes (~100,000 yr; Joyce et al. 2020); its shell then grows for ~3 s | at 0:10.8 **Betelgeuse explodes.** · *Shown in slow motion. The timing is uncertain.* |
| 0:17.0 · 0:19.3 · 0:21.4 · 0:23.2 | Alnilam (0.4 Myr), Rigel (0.7), Saiph (1.0), Alnitak (1.2) | flashes only; then **Within 1.2 million years, five of Orion's seven brightest stars are gone.** |
| 0:25–0:33 | The sky comes alive. Mintaka (3.3 Myr), π⁴ Ori, Meissa, π⁵ Ori explode; Bellatrix fades out at 9 Myr | (no text) |
| 0:33–0:37 | Hold at 9.5 Myr; tonight's Orion faintly in gold | *9 million years from now* **None of the seven remain.** + *Gold: Orion tonight · Dates are model and published estimates, uncertain by tens of percent* |
| 0:37–0:41 | Rewind to tonight; Orion re-forms | (no text) |
| 0:41–0:46 | End card | **Look at Orion tonight.** · *It won't always be there.* · Deep Sky *Time Machine* · *Try it yourself* · credits |

## Missing inputs

- **No link** on the end card: there is no public site or repository yet. Add it in `film-v3.ts` and re-render.
- **No music.** Suggested cues:

| Time | Cue |
|---|---|
| 0:00 | Quiet sustained tone |
| 0:09.0 | One low accent on Betelgeuse |
| 0:17–0:33 | Soft pulse on each star's death, building as the sky comes alive |
| 0:33 | Hold, near-silence |
| 0:37 | Rising phrase during the rewind |
| 0:41 | Resolve on the end card; fade out by 0:46 |
