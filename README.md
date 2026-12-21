# Deep Sky Time Machine

Stand anywhere on Earth and drag a dial to watch the night sky change over the next 100 million years.
Stars drift, constellations bend and come apart, Earth's axis wanders from Polaris to Vega, and new
neighbours arrive.

> Working title. Milestones M1–M5 done: prototype, Galactic orbits, stars that age and die, uncertainty clouds,
> stories and shareable links. Desktop only.

<p align="center">
  <a href="https://deep-sky-time-machine.vercel.app">
    <img src="docs/hero.gif" width="100%" alt="Orion seen from Zürich: Betelgeuse explodes about 100,000 years from now, then more of Orion's giants follow within a million years, while the time dial runs along the bottom.">
  </a>
</p>

<p align="center">
  <b><a href="https://deep-sky-time-machine.vercel.app">▶ Open the live sky: deep-sky-time-machine.vercel.app</a></b><br>
  Free, no sign-up, in any desktop browser. · <a href="CONTRIBUTING.md#write-a-story">Write your own story</a>
</p>

## Run it

```bash
cd web && npm install && npm run dev
```

Open http://localhost:5173. The address bar always holds a link to exactly what you see (the **Share**
button copies it). Parameters:

| Parameter | Meaning | Example |
|---|---|---|
| `t` | years from now (0 – 100,000,000) | `t=50000` |
| `lat`, `lon`, `place` | observer location | `lat=-24.6&lon=-70.4&place=Paranal` |
| `az`, `alt`, `fov` | view direction and field of view, degrees | `az=180&alt=30&fov=120` |
| `hour` | hours after local midnight tonight | `hour=-3` |
| `lst` | sky rotation (local sidereal angle, degrees); overrides `hour` | `lst=82.8` |
| `frame=earth` | show the real tilt of Earth's axis instead of holding the sky still | |
| `story`, `step` | open a guided story at a step | `story=orion&step=3` |
| `intro=0` | skip the opening animation | |

Keys: `Space` play, `[` / `]` playback speed (100 years to 10 million years per second), `←/→` step through
time (`Shift` for bigger steps), `L` lines, `N` names, `M` Milky Way, `T` motion trails, `U` uncertainty clouds,
`F` frame (sky held still, or Earth's axis).

## Rebuild the data

```bash
python3 -m venv pipeline/.venv && pipeline/.venv/bin/pip install pyerfa numpy galpy astropy scipy
pipeline/.venv/bin/python pipeline/build_m1.py   # catalogue, ~1 min the first time
pipeline/.venv/bin/python pipeline/build_m2.py   # Galactic orbits, ~30 s
```

The pipeline downloads HYG v4.1 and the Stellarium "modern" sky culture into `pipeline/cache/`,
queries the Gaia archive once for DR3 radial velocities of Hipparcos stars (through
`gaiadr3.hipparcos2_best_neighbour`), fills HYG's missing radial velocities with them where the Gaia
error is at most 5 km/s, recomputes every star's 3-D velocity, and writes
`web/public/data/`:

- `stars.pack`: naked-eye, nearby (< 25 pc) and constellation stars (27k, loads first)
- `stars_faint.pack`: the rest of the catalogue (82k, streams in after the first frame)
- `meta.json`: names, constellation segments, and a long-term precession table (ERFA `ltp`)

`build_m2.py` then integrates every star, the Sun and a statistical population through the Galaxy and
writes `deep_B…E.bin` (orbit keyframes for 0.5–10, 10–40, 40–70 and 70–100 Myr, 3–4 MB each, loaded
only when the dial reaches them) and `deep_meta.json` (keyframe times, the Sun's Galactic path,
population statistics).

## How it works

- **Motion, 0–0.5 Myr.** Straight-line 3-D motion in the heliocentric J2000 frame: position + velocity × t,
  evaluated on the GPU for every star and every constellation line. Brightness follows the changing
  distance (absolute magnitude + distance modulus).
- **Motion, 0.5–100 Myr: Galactic orbits.** Every star and the Sun are integrated with
  [galpy](https://github.com/jobovy/galpy) in `MWPotential2014`, scaled to R0 = 8.122 kpc and
  vc = 229 km/s, with z☉ = 20.8 pc and the Schönrich (2010) solar motion. The sky is the view from the Sun's
  future position along fixed (ICRS-aligned) axes. Orbits are stored as sparse keyframes (position and
  velocity relative to the Sun, int16) and evaluated on the GPU with cubic Hermite interpolation, which
  is exact for straight passes. The hand-over at 0.5 Myr moves stars by a median 0.04 pc (invisible).
  Check: Gliese 710 passes 0.052 pc (10,700 AU) from the Sun in 1.29 Myr, matching Gaia DR3 analyses.
- **Statistical stars (mostly beyond 10 Myr).** The catalogue only reaches a few hundred parsecs, so it
  cannot know who our neighbours will be in 50 Myr. The pipeline measures today's density per absolute
  magnitude (within each magnitude's completeness distance), the vertical scale height, and the velocity
  distribution, then draws synthetic stars at their future closest approach and integrates them
  backwards to today along real orbits. One calibration factor (1.35, in `deep_meta.json`) keeps the
  far-future naked-eye count equal to today's, ~8,500 stars. Stars without a measured radial velocity get
  one drawn from measured stars of similar luminosity for their deep-time orbits; the readout counts both
  as statistical.
- **Stars age and die (M3, `pipeline/evolution.py`).** From colour, absolute magnitude and spectral type
  the pipeline estimates each star's temperature (Pecaut & Mamajek-like scale), luminosity (Flower 1996
  bolometric corrections, Torres 2010 coefficients), mass (main-sequence mass–luminosity and
  temperature–mass relations; separate relations for giants and supergiants) and stage. Lifetimes come
  from solar-metallicity stellar models (Schaller et al. 1992; Ekström et al. 2012). Where the HR position
  does not pin a star's age down, it is drawn deterministically per star. Stars leave the main sequence
  (redder; brighter or, for supergiants, the same luminosity but fainter in V), then die: below 8 M☉ as
  white dwarfs (invisible at these distances), above as type II supernovae peaking at M_V ≈ −17.
  Check against well-studied stars: Betelgeuse 24 M☉ (published ~16–20) exploding in ~160 kyr; Spica,
  Acrux, Mimosa, Antares and Deneb go supernova; Polaris, Achernar, Vega and Sirius end as white dwarfs.
  Within 100 Myr: 1,222 supernovae (499 of catalogued stars), written with their positions at the moment
  of explosion to `supernovae.json`. Stars without a usable parallax are left unchanged.
- **Famous stars use published estimates** (`FAMOUS` in `pipeline/evolution.py`), not model draws:
  Betelgeuse (~100 kyr, Joyce et al. 2020; Saio et al. 2023 argue sooner), Antares (1.0–1.4 Myr,
  Neuhäuser et al. 2022), and timings derived from published masses and ages for Rigel, Deneb, Spica
  (Tkachenko et al. 2016), Mimosa (Cotton et al. 2022), Acrux, Hadar, Alnilam, Alnitak (Hummel et al. 2013),
  Saiph, Mintaka, Naos and γ² Velorum. Bellatrix and Canopus sit at the ~8 M☉ threshold; most studies
  expect white dwarfs, which is what is shown. The app labels each timing "published" or "derived" and
  shows its source and range. η Carinae is missing: HYG has no parallax for it.
- **Supernovae in the app.** Crossing an explosion in time triggers a flash (slowed down: the real
  outburst lasts months) that lights up the sky, a caption with its peak brightness, then a remnant
  nebula that expands (R ≈ 2 pc × (age/1000 yr)^0.55) and fades over ~150 kyr. Markers on the dial jump to
  the brightest named ones; the panel shows the next supernova.
- **Uncertainty clouds (M4, `pipeline/build_m4.py`).** Every star gets its astrometric errors from the
  Hipparcos new reduction (van Leeuwen 2007, via the Gaia archive); Gaia DR3 for the two stars patched
  from Gaia; radial-velocity errors from Gaia DR3 or max(1 km/s, 5%), and a broad 20 km/s where no RV
  was measured. The 903 stars brighter than magnitude 4.5 are each drawn as 24 Monte Carlo samples
  (sample 0 nominal), moved in straight lines to 0.5 Myr and integrated with galpy to 10 Myr
  (`mc_linear.pack`, `deep_MC.bin`). A cloud carries its star's light on the nominal sample until the
  samples visibly separate, then shares it, so today's sky is unchanged and total brightness is
  conserved. Every other star blurs into a fainter disc at its angular spread rate (transverse velocity
  error / distance, `stars_sigma.bin`). Clouds are mostly streaks along the direction of motion: the
  dominant error is distance, which scales the sideways speed. Toggle with `U`.
- **Stories (M5, `web/stories/*.json`, loaded by `web/src/tours.ts`).** Guided journeys that fly the camera and carry time from moment
  to moment: *The fall of Orion* (Betelgeuse's supernova, then the belt and Rigel), *A new pole star*
  (Polaris → Vega → Polaris), *A visitor from the dark* (Gliese 710 through the Oort cloud), *Around the
  Galaxy* (100 Myr) and *Your star sign in a million years* (any zodiac constellation). Captions that
  describe the sky are computed from the simulation at that moment (how far a figure has deformed, how
  many of its stars have died, the current pole star). Each story picks a sky rotation that puts its
  key moment on the meridian, and moves the viewer to Zürich or Paranal if that moment never rises high
  from where they are. A story plays by itself, each step leading straight into the next; Space pauses,
  arrow keys step, Esc exits, and every step has its own link. **Anyone can add a story:** see
  [CONTRIBUTING.md](CONTRIBUTING.md#write-a-story).
- **The Milky Way turns.** As the Sun travels ~170° around the Galaxy in 100 Myr, the Galactic centre's
  direction swings across the sky, and the band shifts as the Sun bobs ±100 pc through the disk.
  The Magellanic Clouds and Andromeda stay put.
- **Precession.** Vondrák, Capitaine & Wallace (2011), tabulated with ERFA. It is valid to ±200 kyr. Beyond
  that the pole keeps turning uniformly around the ecliptic pole, and the app labels it approximate.
- **Sky from the ground.** J2000 → mean equator of date → local horizon (latitude + sidereal
  angle). Stereographic projection, like a wide-angle lens. A procedural three-layer mountain skyline
  hides stars behind it. Atmospheric extinction and reddening near the horizon, scintillation.
- **Frames.** *Sky held still* (default) freezes tonight's orientation of the sky, so the only motion
  you see is the stars' own. Earth's precessing axis shows as the celestial-pole marker wandering
  along its 26,000-year circle. *Earth's axis* shows the real view on the same calendar night: the whole
  sky tilts and turns as the axis precesses (in 13,000 years Orion is a summer constellation).
- **Playback.** Steady rates (100 to 100,000 years per second) rather than a speed that keeps growing,
  so motion stays readable. Bright and nearby stars leave short fading trails while time runs.
- **Constellations come apart.** Each line knows its length today. Lines that stretch warm to amber,
  and fade once torn. A whole figure fades once most of its segments have deformed.
- **Milky Way.** A painted model in galactic coordinates (disk, bulge, Great Rift, nebulae at their
  real positions, Magellanic Clouds, Andromeda). It is not data and does not move yet.

## Using it

The sky is the interface; controls appear only when they mean something.

- **Click any star** for a card with its distance, brightness and motion (tonight and at the chosen time), closest pass,
  fate (supernova or white dwarf, with the published source where there is one) and how uncertain its position has become.
  *Follow* keeps the camera on it; the second button jumps to its next big moment.
- **Click a fact** (pole star, brightest, nearest, next supernova) to find that star or watch that event. Events that would
  happen below your horizon turn the sky to the right hour, or move you to a place where they rise, and say so.
- **Hold C** (or "Hold to compare") to see tonight's constellation figures in gold and each bright star's path since tonight.
- **Click the date** to type one: `12000`, `50k`, `1.5M`, `AD 3000`. **Home** or "↺ Tonight" glides back to the present.
- **Speed menu** (click the speed): automatic or fixed rates, and *play backwards* (R) to watch figures re-form.
- **Hover the dial** for the date under the cursor, or for the full story of a supernova marker.
- **Stories** play by themselves, hide the controls they do not need, show their text only on arrival (computed
  from the simulation at that moment), and return you to your own place afterwards.
- **Shared links** carry time, place, view, frame, layers, speed and direction. Locations found by the browser's location
  service are rounded to ~10 km. The chosen place is remembered between visits; returning visitors get a shorter intro.
- Keys: Space play/pause · ←/→ scrub · [ ] speed · R reverse · C compare · L N M T U F layers · Home tonight · Esc closes.
- Works down to about 1024×640; phones get a polite note and can look anyway.

## Performance and robustness

- **Frame budget:** 60 fps while anything moves, 30 fps for a calm (twinkling) sky, 15 fps in a background
  window. The DOM is only written when a value changes; no backdrop blurs or full-screen blend layers.
- **Weak machines:** the Milky Way texture is baked in 32 tiles over the first frames (no single long GPU
  draw that a Windows driver would reset); deep-time files are fetched and decoded in a Web Worker; the
  facts scan runs in slices of ≤3 ms per frame; only the current era and its neighbours stay in memory.
- **Adaptive quality:** if moving frames stay under ~25 fps, the app lowers resolution, then hides the
  faint-star texture and the uncertainty clouds, and says so. The level is remembered per browser but each
  visit starts one level better, so a bad moment never sticks.
- **Fallbacks:** a clear message if the browser lacks WebGL 2, and a reload screen if the GPU is reset.
- **Supernovae at speed:** the faster time runs, the briefer and fewer the flashes; the sky glow tracks
  only the brightest one and is capped; remnant nebulae fade out at high speed; trails are capped at
  150,000 years of motion.

## Honesty (what M1 does *not* do yet)

- Monte Carlo clouds cover the 903 brightest stars to 10 Myr; fainter stars use an analytic blur, and
  beyond 10 Myr (the statistical era) no clouds are drawn. Uncertainty in the Galactic potential is not included.
- Spiral arms, molecular clouds and passing stars do not perturb the orbits (smooth axisymmetric potential).
- Radial velocities: HYG's compilation plus 63,370 gaps filled from Gaia DR3. 17% of the main
  catalogue (mostly fainter stars) still has none, so those stars only move across the sky.
- Stellar ages and therefore death times are model estimates (tens of percent). Binaries, rotation and
  mass loss are ignored; stars are not born (the statistical population stands in for new stars).
  No dust extinction, so distant supernovae look brighter than they would.
- Catalogue fixes, all sourced from Gaia DR3: Barnard's Star proper motion, Gliese 710 astrometry. 19
  massive O/B stars whose single-epoch RV implies > 80 km/s (likely a binary phase) have their RV dropped.

## Repo layout

```
pipeline/        offline Python: catalogue ingest, velocities, precession table
  build_m1.py
web/             static site (Vite + TypeScript + three.js)
  public/data/   generated binary catalogue + metadata
  src/
    astro.ts     frames, precession, photometry, star colours
    shaders.ts   GLSL: stars, constellation lines, sky / Milky Way / terrain
    sky.ts       WebGL scene, GPU buffers
    landscape.ts procedural skyline (shared by GPU and label code)
    data.ts      catalogue loader
    main.ts      state, camera, intro, HUD, labels
    ui/          time dial, location picker (dotted globe + gazetteer)
```

### Tech choices

- **three.js over regl.** We use it as a thin WebGL layer: custom `ShaderMaterial`s, a custom
  stereographic projection and no scene graph magic. It buys mature buffer and uniform handling and
  easy post-processing later (bloom, video export), at a modest bundle cost.
- **All motion on the GPU.** One uniform (time) moves 110k stars and every constellation line, so
  scrubbing a million years is instant.
- **galpy for M2.** Integrate the Sun and every star in `MWPotential2014` (and `McMillan17` as a
  check), starting from the Galactocentric phase space (astropy `Galactocentric`, R0 = 8.122 kpc,
  z☉ = 20.8 pc). Sample on a log time grid to 100 Myr and ship keyframes as Float32 (the browser
  interpolates), replacing the straight lines beyond about 100 kyr.

## Data and licences

- Star data: [HYG Database v4.1](https://codeberg.org/astronexus/hyg) by astronexus, CC BY-SA 4.0
  (Hipparcos, Yale Bright Star, Gliese, with Gaia data). Barnard's Star proper motion replaced with
  Gaia DR3 values (HYG caps it at 9999.99 mas/yr).
- Radial velocities: ESA Gaia DR3 (Gaia Collaboration, Vallenari et al. 2023). This work has made use of
  data from the European Space Agency (ESA) mission Gaia, processed by the Gaia Data Processing and
  Analysis Consortium (DPAC).
- Constellation figures: Stellarium "modern" sky culture, CC BY-SA.
- Orbits: galpy (Bovy 2015, ApJS 216, 29), MWPotential2014.
- Precession: IAU SOFA via ERFA (pyerfa).
- Coastlines: Natural Earth via `world-atlas`.

**Licences.** Code: [MIT](LICENSE), covering everything except the two folders below.
Stories (`web/stories/`, each by the author in its `by` field; the built-in ones by VladUZH and contributors)
and the generated star data (`web/public/data/`, derived from HYG v4.1, the Stellarium figures and Gaia DR3):
[CC BY-SA 4.0](LICENSE-CC-BY-SA-4.0), as the catalogue and figures they are built from require. Reusing the
data or a story means crediting it and sharing changes under the same licence.

## Hosting and analytics

The site is a static Vite build of `web/`, hosted on Vercel (Hobby, free; project `deep-sky-time-machine`,
root directory `web`). Every push to `main` deploys the live site; every pull request gets its own preview
link (a maintainer approves the build for pull requests from forks). GitHub Actions runs the story check and
the build on each pull request (`.github/workflows/check.yml`).

Visits are counted with Vercel Web Analytics (cookieless). The free plan counts page views only, so the app
sends each kind of interaction once per visit as a virtual page, `/i/<name>` (`/i/play`, `/i/star`,
`/i/story/orion`, …); the dashboard's Pages panel shows how many visits used each feature. The address's query
string (time, latitude, longitude) is stripped before anything is sent, and film mode is never counted. See
`web/src/analytics.ts`. Free-plan limits: 50,000 page views a month, data guaranteed for one month.
