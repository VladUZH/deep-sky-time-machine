# Contributing

Thank you for helping. The easiest and most welcome contribution is a **story**: a short guided journey
through the future sky that anyone can watch on the site. Bug reports and ideas are welcome too, as issues.

## Write a story

A story is one small JSON file in [`web/stories/`](web/stories). When your pull request is merged it appears
in the app's Stories panel for everyone, credited to you ("by @yourname"), under
[CC BY-SA 4.0](LICENSE-CC-BY-SA-4.0).

### 1. Find your moments in the app

Open the site, pick a place, drag the time dial and click stars. You are looking for 2 to 10 moments worth
seeing: a constellation coming apart, a star exploding, a new pole star, a stranger passing close. For each,
note the **time** (years from now, shown in the big readout), what the camera should look at, and what you
want to say. Clicking a star shows its name exactly as a story must spell it.

### 2. Write the file

Copy this into `web/stories/<your-id>.json`, where `<your-id>` is short, lower-case, with hyphens
(`scorpius-loses-its-heart`), and the same as the `id` inside:

```json
{
  "$schema": "./story.schema.json",
  "id": "scorpius-loses-its-heart",
  "title": "Scorpius loses its heart",
  "blurb": "Antares, the red heart of the scorpion, has about a million years left.",
  "by": "your-github-username",
  "steps": [
    {
      "t": 0, "travel": 2.5, "target": { "con": "Sco" }, "fov": 70,
      "title": "Scorpius, tonight",
      "text": "The red star at the scorpion's heart is Antares, a supergiant 700 times wider than the Sun."
    },
    {
      "t": 1200000, "travel": 9, "target": { "star": "Antares" }, "fov": 60,
      "title": "1.2 million years from now",
      "text": "Antares explodes. For a few months it is brighter than the half Moon.",
      "note": "Published estimate: Neuhäuser et al. 2022 (1.0 to 1.4 million years)."
    }
  ]
}
```

Each step:

| Field | What it is |
|---|---|
| `t` | Years from now: `0` is tonight, up to `100000000` (100 million). |
| `travel` | Seconds the journey to this moment takes, 1 to 20. Long jumps read better slowly (6 to 10 s). |
| `target` | Where to look: `{ "star": "Vega" }`, `{ "con": "Ori" }` (IAU abbreviation), `{ "pole": true }` or `{ "galacticCenter": true }`. Optional. |
| `fov` | Field of view in degrees, 20 (zoomed in) to 140 (wide). Optional. |
| `title` | The caption heading, up to 60 characters. |
| `text` | The caption, up to 240 characters. Plain text. |
| `note` | Optional small print: your source, or how certain the moment is. |

The story plays by itself: it travels to each step, shows its caption, and goes straight on to the next, so
the caption is read during the following journey. Keep captions short enough to read in that time.

Captions can quote the simulation, so they stay true even if the data improves:

| Placeholder | Becomes |
|---|---|
| `{dead:Ori}` / `{total:Ori}` | How many of a constellation's stars have died by that step / how many drew it |
| `{poleStar}` | The pole star at that moment ("no bright star" if none) |
| `{statShare}` | The percentage of bright stars that are statistical rather than catalogued |

Optional for the whole story: `"frame": "earth"` follows Earth's real, precessing axis (the default holds
tonight's orientation so you watch the stars themselves move), and `"anchor": 2` makes step 2's target the one
the app puts high in the sky, moving the viewer to another latitude if it never rises from theirs.

### 3. Try it

```bash
cd web
npm install
npm run check-stories
npm run dev
```

Then open `http://localhost:5173/?story=<your-id>`. The check explains anything it does not accept: an unknown
star name, a missing field, a caption that is too long.

No computer set up for this? Edit the file directly on GitHub (Add file → Create new file in `web/stories/`).
The same check runs on your pull request, and a preview of the site with your story appears on the pull
request once a maintainer has approved the build.

### 4. Open a pull request

One story per pull request. The check must pass, and a maintainer will watch it in the preview before merging.

### What makes a good story

- **It is true to the model.** The app moves real stars by measured motions, and labels everything modelled
  or statistical. Say "about", give a source in `note`, and do not promise more than the data knows: dates
  of supernovae are uncertain by tens of percent, and beyond 10 million years most stars are statistical.
- **It shows something.** Each step should be visible on screen: aim the camera at it.
- **It is short.** Two to six steps usually work best.
- **It is kind.** No advertising, no personal data, nothing hateful. Stories are reviewed before they go online.

Not ready to write JSON? [Suggest a story idea](../../issues/new?template=story-idea.yml) and someone may write it.

## Everything else

- **Bugs:** open an issue with your browser, what you did, and a screenshot or the link from the Share button.
- **Code:** the app is in `web/` (Vite, TypeScript, three.js), the data pipeline in `pipeline/` (Python). See the
  README for how to run both. Run `npm run build` in `web/` before opening a pull request.

## Licences

By contributing you agree that your contribution is published under this repository's licences: code under
[MIT](LICENSE), stories under [CC BY-SA 4.0](LICENSE-CC-BY-SA-4.0), credited to you by your `by` field.
