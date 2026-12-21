# Deep Sky Time Machine — project brief

Working title. Handed off from a Claude chat on 20 Dec 2026 to continue in Claude Code.

## The idea

A public website where anyone can drag a time dial and watch the night sky seen from Earth change over
1,000 years, 10,000 years, 1 million years, 10 million years and beyond. Constellations bend and
break apart, bright stars move away, stars die, new neighbours arrive.

## Who it is for and the quality bar

- The general public, AI and space hobbyists, and LinkedIn and Hacker News readers. It should get attention
  and be shared.
- It must be **entertaining the moment the page loads**. There must be motion and a "wow" within the
  first 3 seconds, with nothing static and nothing that waits on a click first.
- **Desktop only.** Everything fits on one screen with no vertical scrolling. Mobile is out of scope.
- The look must be **beautiful and polished**. No emoji as UI, no flat clip-art maps, no default-looking
  widgets. Think planetarium or Apple keynote, not a dashboard.
- It will be open source on GitHub (VladUZH), so it needs a good README with a GIF or video.

## What already exists (research from 20 Dec 2026)

| Tool | What it does | Where it stops |
|---|---|---|
| Chronosphere (chronosphere.smeingast.eu) | **Closest competitor.** Single-file web app built on the HYG v4.1 database. Moves stars in 3-D using real velocities, with inverse-square brightness and a Galactic-tide correction (MWPotential2014). Has constellation lines, star dossiers and a "fly to closest approach" feature | Turns amber beyond ±100 kyr. No stellar evolution, supernovae or precession. No observer location |
| Sky Atlas (globalsystemslab.com/sky-atlas) | **Strong competitor.** 3D map of 327,702 stars (AT-HYG v3.2, Gaia DR3 distances for 91%, radial velocities for 87%). Time slider ±2 Myr, close encounters with the Sun, "stand on a star", tonight's sky with planets, HR diagram, PNG/CSV export. Part of a suite of simulators | **±2 Myr cap.** A 3D-map/research-tool feel (light theme, form controls, many panels) rather than a cinematic "sky from Earth" experience. Stellar evolution not mentioned |
| Known Universe (blanpa.github.io/known-universe) | **Strong competitor.** Beautiful dark 3D map of everything: Solar System, HYG and Gaia stars (1.6M within 150 pc), galaxies, quasars, plus live space weather, launches and flybys. One time slider: planets within ±100 yr, then stars on straight-line velocities to ±2 Myr. Close-encounter list (Gliese 710 at +1.30 Myr, about 10,200 AU) | **±2 Myr, straight lines only.** Time is a side panel, not the product. A map viewed from outside, not the sky as seen from Earth |
| Stellarium (desktop and web) | Dates ±200,000 yr (since v25.3) | Linear proper motion only. The far range exists only for proper motion and precession |
| ESA Gaia videos | 2M stars over 5 Myr (2017). 40k stars within 100 pc over 1.6 Myr (EDR3, 2020) | Videos only, not interactive |
| ESA Star Mapper (2016) | About 60k Hipparcos stars moved over millions of years | Old data, research-style UI |
| Gaia Sky (desktop) | Simulates proper motion when time warp is turned up | Research tool, heavy install |
| TheSky, SkyView and other consumer apps | Time travel | Only to about 10,000 AD |

**The gap we fill:** no tool covers 1 kyr to 10+ Myr (and Gyr as scenarios) in one smooth,
interactive and honest experience, with stellar evolution, visible uncertainty and shareable story moments.
Chronosphere, Sky Atlas and Known Universe already cover 0–2 Myr with straight-line motion, so that range is
**table stakes, not a differentiator**. Our edge must be:
1. **Beyond 2 Myr.** Orbit integration, stars aging and dying, and the sky being replaced. Nobody goes there.
2. **The sky as seen from Earth is the product**, not a 3D map with a time panel. This means a cinematic
   first-person dome with the time dial as the hero control.
3. **Polish and stories** that people share.

## Timing hook

- **Gaia DR4 was released on 2 Dec 2026** (66 months of data, about 2.8 billion sources). The launch line is
  "the first sky time machine built on Gaia DR4".
- Gaia DR3 had radial velocities for 33,812,183 stars, and DR4 was expected to have about 100M. Radial
  velocities are needed for full 3-D motion. Check what DR4 actually contains before relying on it.

## Product concept

### The time dial (main control)
A logarithmic scale running from now through 1 kyr, 10 kyr, 100 kyr, 1 Myr, 10 Myr and 100 Myr, with a separate "deep future" zone for Gyr.
The dial is split into **confidence zones**, which the UI shows openly:

1. **0 to 100 kyr: measured.** 3-D motion plus Earth's axial precession (so the pole star changes, e.g. Vega
   becomes the pole star). High confidence.
2. **100 kyr to about 10 Myr: modelled.** Orbits are integrated in a Milky Way potential. Brightness comes from the
   changing distance. Stellar evolution applies: massive stars live only a few Myr, so O/B supergiants
   (Rigel, Deneb, Betelgeuse, Antares and others) evolve, explode or fade.
3. **10 Myr and beyond: statistical.** Stars that are far away today become neighbours, so confidence shading
   fades, and the sky can be partly filled with a statistically drawn population, clearly labelled.
4. **Gyr: scenarios.** The Sun brightens and grows. The Milky Way and Andromeda have about a 50/50 chance of
   merging within 10 Gyr (Sawala et al., Nature Astronomy 2025), shown as **two branches** the user picks between.

### Uncertainty as a feature
Each star is sampled from its astrometric errors (Monte Carlo), so stars blur or spread into clouds as
time goes on. This is honest, and it also looks beautiful.

### Story moments (the entertainment layer)
- "Your zodiac sign in the year 1,000,000"
- The day Orion's Belt breaks apart, and the Big Dipper losing its shape (from about 50 kyr)
- **Gliese 710 flyby:** about 1.35 Myr from now it passes within about 13,500 AU (roughly 0.05–0.06 pc) of the Sun and
  becomes one of the brightest stars in the sky
- New pole stars as precession turns the axis (Vega around 12–14 kyr)
- Supernova events as massive stars die
- Barnard's Star, Alpha Centauri and Sirius drifting visibly, even over 1–10 kyr
- The Andromeda fork at Gyr scale

## Science model (initial plan)

- **Base catalogue for v1:** HYG v4.1 (Hipparcos plus Gaia, includes radial velocities where known), naked-eye stars
  and down to about mag 8. Move to a Gaia DR3/DR4 extract (stars with radial velocities, plus bright stars from Hipparcos) in a
  later milestone.
- **Motion:**
  - Below 100 kyr: straight-line 3-D motion from parallax, proper motion and radial velocity, converted to Galactocentric coordinates.
  - From 100 kyr: orbit integration with `galpy` (MWPotential2014, or McMillan17) for both the stars **and the Sun**.
    The sky is the view from the Sun's future position.
- **Brightness:** absolute magnitude plus distance modulus at each time. Extinction is ignored in v1 (to be noted).
- **Stellar evolution:** MIST or PARSEC isochrones. Estimate each star's mass and age from its colour and
  absolute magnitude (crude is fine for v1), then evolve its luminosity and colour and kill it at the end of its lifetime.
  Massive stars become supernova events.
- **Precession:** use the long-term precession model of Vondrák et al. (2011), which is valid for about ±200 kyr.
  Beyond that range, show the ecliptic or galactic frame and say so.
- **Constellation lines:** Stellarium "modern" sky culture (CC BY-SA). Lines connect the same HIP stars,
  so they stretch and tear as the stars move.
- **Milky Way backdrop:** make it from the star density, or use a licensed panorama (ESO/S. Brunier, check the licence).
  It should shift slowly as the Sun moves.

## Architecture

- `pipeline/` (Python, run offline): fetch catalogues, cross-match, compute orbits and evolution, then write
  **precomputed snapshots** on a log time grid as compact binary files (Float32 positions, magnitudes and colours
  per star per keyframe, with interpolation in the browser).
- `web/`: static site with a WebGL renderer (three.js or regl), custom shaders for star glow, twinkle
  and colour, and a GPU-driven point cloud. It should load in under 2 s.
- Deploy as a static site (Vercel is connected to Vladimir's account).
- No backend in v1.

## Milestones

1. **M1, prototype:** HYG bright stars, straight-line 3-D motion plus precession, log dial from now to 1 Myr, constellation
   lines bending, a polished dark UI and an auto-play intro animation on load.
2. **M2, deep time:** galpy orbit integration for the stars and the Sun, extended to 10–100 Myr, plus confidence zones.
3. **M3, stars age and die:** isochrone evolution and supernova events.
4. **M4, uncertainty clouds:** Monte Carlo sampling from the astrometric errors.
5. **M5, story moments:** guided "tours" and shareable links with a time and view in the URL, plus image and video export.
6. **M6, Gaia DR4 ingest:** a larger catalogue with "Built on Gaia DR4" branding.
7. **Launch:** GitHub README with GIF, LinkedIn post and Hacker News.

## Rules

- **Never fake precision.** Every view shows its confidence zone. Anything statistical or scenario-based is labelled.
- Cite data sources and licences in the app and the README (Gaia DPAC credit line, HYG licence, Stellarium
  sky culture CC BY-SA).
- Desktop only and one screen. Polish comes before feature count.

## Open questions for Vladimir

- Final name and domain
- Observer location in v1 (a fixed latitude, or the full sphere with a horizon toggle)
- Whether the Gyr "scenario" zone belongs in v1 or comes later
