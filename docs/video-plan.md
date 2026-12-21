# Launch video plan

**Format:** 16:9, 1920×1080, 60 fps, **74 seconds**. Made to work with the sound off; music is optional.
**Idea in one line:** *The stars we call fixed are moving.* It is one continuous journey forward in time, from tonight to
100 million years, then a fast rewind home.
**Rule:** the date readout and the dial with its confidence zone (Projected, Modelled, Statistical) stay in frame in
every shot, so every moment carries its own honesty label.

## Shot list (as built in `web/src/film.ts`)

| # | Video | Sim time | Place · view | What happens | On-screen text |
|---|---|---|---|---|---|
| 1 | 0:00–0:05 | tonight; starts moving at 0:03 | Zürich, December midnight · Big Dipper outlined in gold | Fade in from black; time begins to run | **Tonight, from Zürich.** · *Every star is moving.* |
| 2 | 0:05–0:13 | → 12,000 yr (reached at 0:09.5, then holds) | Camera on the pole, **"Earth's axis" view** (the pole stays put, the sky turns) | Polaris leaves, Vega arrives beside the pole | 0:05 **Earth's axis wobbles like a spinning top** → 0:10 *Year 14,000* **The pole now points near Vega** |
| 3 | 0:13–0:24 | 12,000 → 100,000 yr | Sky-fixed view, Big Dipper | The figure bends apart; from 0:21 tonight's Dipper appears in gold | **The Big Dipper comes apart** → **In gold: the Big Dipper as we know it** |
| 4 | 0:24–0:34 | 99,200 → 101,160 yr (200 yr/s); flash at 0:28.2 | Orion, centred on Betelgeuse | Hero flash and remnant shell | *100,000 years from now* **Orion** → **Betelgeuse explodes** + published-estimate note |
| 5 | 0:34–0:44 | → 1.25 Myr | Orion, trails off | Alnilam, Rigel, Saiph and Alnitak explode; uncertainty clouds bloom; figure lines fade | **Four more of Orion's giants follow** + uncertainty note |
| 6 | 0:44–0:54 | → 1.294 Myr (0:48.4), **holds** to 0:51.6, then on | Site chosen automatically (Atacama), Gliese 710 on the meridian | It brightens to −3.1; its star card shows 0.17 ly at the closest pass | *1.29 million years from now* **Gliese 710 passes 0.17 light-years from the Sun** |
| 7 | 0:54–1:06 | → 100 Myr (reached at 1:01.5) | Atacama, wide view high in the south | Milky Way swings, statistical share climbs, brief sparkles | **New neighbours arrive** → *100 million years from now* **The Sun is almost halfway round the Galaxy** + 99% note |
| 8 | 1:06–1:14 | 100 Myr → tonight (by 1:10.2) | Zürich, where the Dipper will be | Time rewinds; the figures re-form; end card from 1:10.6 | Title, URL (`?url=` sets it; placeholder github.com/VladUZH), credits |

**Why shot 2 uses the "Earth's axis" view:** at a December midnight in the sky-fixed view, Vega in the year 14,000 is
below Zürich's northern horizon. Along Earth's real axis, the pole stays where it is and Vega rises to meet it, which is
also the physically correct sky for that calendar night.

## Rendering

```bash
cd web && npm run dev            # in one terminal
npm run film                     # 74 s master → video/deep-sky-time-machine.mp4
npm run film -- --stills 9,29.5  # check single frames → video/stills/
npm run film -- --from 13 --to 34 --out ../video/teaser.mp4
```

Film mode (`?film`) drives the app from a virtual clock, one frame at a time:
- Every era and the Milky Way bake are loaded before frame 0.
- CSS transitions are off.
- Captions and fades are computed per frame.

The result is the same on every run. Headless Chrome on the Mac's GPU renders about 50 frames per second.

## Checked facts behind each claim

The app's own data was read on 21 Dec 2026.

| Claim | Value in the app | Source / note |
|---|---|---|
| Pole near Vega | Closest about **6°** around year 14,000; the facts panel says "None · nearest bright star: Vega, 6°" | Say **"near Vega"**, never "Vega becomes the pole star" |
| Big Dipper | Five stars co-move (Ursa Major moving group); clearly distorted at 100 kyr | Screenshot verified |
| Betelgeuse | 100,000 yr, peak −11.1, 505 ly | Joyce et al. 2020; the app notes that Saio et al. 2023 argue it could be sooner |
| Orion: four more | Alnilam 0.4, Rigel 0.7, Saiph 1.0, Alnitak 1.2 Myr | Mintaka (3.3 Myr) and Bellatrix survive, so do **not** say "Orion is gone" |
| Gliese 710 | 0.17 ly (0.052 pc ≈ 10,700 AU) at 1.29 Myr, magnitude −3.1 | Sirius today is −1.44. Sweep rate ≈16° per 1,000 yr at closest approach, so about 100° over shot 6 |
| Sun's orbit | 18° by 10 Myr, 86° (24%) by 50 Myr, **157° (44%) by 100 Myr** | Galaxy story text corrected from "a fifth" to "a quarter" |
| Statistical share | 81% at 25 Myr, 95% at 50, 99% at 100 | Readout chip |
| Visibility | Betelgeuse 50° and Big Dipper 82° high from Zürich; Antares only 16°, so the south uses Atacama (Galactic centre 86°) | Transit altitudes |
| **Not claimed** | "Built on Gaia DR4" | DR4 is not ingested yet (that is M6) |

