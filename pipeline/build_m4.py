"""M4: uncertainty. Every measurement has an error bar, and errors in motion grow with time.

Writes to web/public/data/:
  stars_sigma.bin   per star (main, then faint): how fast its position becomes uncertain, as an angular
                    rate (rad/yr), from the Hipparcos errors in proper motion and parallax.
                    u32 n, then u16[n] codes: rate = 10^(code / 4096 - 16)
  mc_linear.pack    Monte Carlo clouds for the bright stars, straight-line era (to 0.5 Myr):
                    u32 nStars, u32 K, idx u32[nStars] (main index), rate f32[nStars],
                    then nStars*K samples of 8 values, packed as in pack.py (x y z pc, vx vy vz pc/yr, absmag, B-V); sample 0 is nominal
  deep_MC.bin       the same samples integrated through the Galaxy for 0.5-10 Myr (chapter format DST5;
                    flags bit 3 = Monte Carlo sample, bit 2 = nominal sample)

Errors: Hipparcos new reduction (van Leeuwen 2007), via the Gaia archive. Radial velocity errors: Gaia DR3 where
the RV came from Gaia, otherwise max(1 km/s, 5%); stars without any measured RV get a broad 20 km/s spread.

Run after build_m1.py and build_m2.py:  pipeline/.venv/bin/python pipeline/build_m4.py
"""

from __future__ import annotations

import csv
import json
import struct
import time
import urllib.parse
import urllib.request

import numpy as np

import build_m2 as m2
from build_m2 import CACHE_DIR, DATA, EPOCH_OFFSET_YR, KMS_TO_PCYR
from pack import pack_table

K_SAMPLES = 24
MC_MAG = 4.5  # stars brighter than this today get a Monte Carlo cloud
HIP_TAP = "https://gea.esac.esa.int/tap-server/tap/async"
HIP_QUERY = "SELECT hip, plx, e_plx, e_pm_ra, e_pm_de FROM public.hipparcos_newreduction"
RNG = np.random.default_rng(4242)
# Catalogue fixes taken from Gaia DR3 (see build_m1 OVERRIDES): Gaia-sized errors.
GAIA_FIXED = {87937: (0.03, 0.04), 89825: (0.02, 0.02)}  # hip: (e_plx mas, e_pm mas/yr)


def fetch_hipparcos_errors() -> dict[int, tuple[float, float, float, float]]:
    path = CACHE_DIR / "hipparcos_newreduction_errors.csv"
    if not path.exists():
        print("querying the Gaia archive for Hipparcos (new reduction) errors")
        body = urllib.parse.urlencode(
            dict(REQUEST="doQuery", LANG="ADQL", FORMAT="csv", PHASE="RUN", MAXREC="500000", QUERY=HIP_QUERY)
        ).encode()
        job = urllib.request.urlopen(urllib.request.Request(HIP_TAP, data=body)).geturl()
        for _ in range(120):
            phase = urllib.request.urlopen(f"{job}/phase").read().decode().strip()
            if phase == "COMPLETED":
                break
            if phase in ("ERROR", "ABORTED"):
                raise RuntimeError(f"Hipparcos query {phase}")
            time.sleep(3)
        urllib.request.urlretrieve(f"{job}/results/result", path)
    out = {}
    with path.open(newline="") as f:
        for r in csv.DictReader(f):
            out[int(r["hip"])] = (float(r["plx"]), float(r["e_plx"]), float(r["e_pm_ra"]), float(r["e_pm_de"]))
    return out


def basis(pos):
    d = np.linalg.norm(pos, axis=-1, keepdims=True)
    rhat = pos / d
    ra = np.arctan2(rhat[..., 1], rhat[..., 0])
    dec = np.arcsin(np.clip(rhat[..., 2], -1, 1))
    ahat = np.stack([-np.sin(ra), np.cos(ra), np.zeros_like(ra)], -1)
    dhat = np.stack([-np.sin(dec) * np.cos(ra), -np.sin(dec) * np.sin(ra), np.cos(dec)], -1)
    return d[..., 0], rhat, ahat, dhat


def main() -> None:
    t0 = time.time()
    meta, main_s, faint_s = m2.load_catalogue()
    stars = np.concatenate([main_s, faint_s])
    n_main = len(main_s)
    hips = list(meta["hip"]) + json.loads((CACHE_DIR / "faint_hip.json").read_text())
    no_rv = set(meta["noRv"]) | {n_main + i for i in json.loads((CACHE_DIR / "faint_no_rv.json").read_text())}
    no_plx = set(meta["noPlx"])
    gaia_rv = set(meta["gaiaRv"])
    errs = fetch_hipparcos_errors()
    print(f"Hipparcos errors for {len(errs)} stars")

    pos, vel, absmag, ci = stars[:, :3], stars[:, 3:6], stars[:, 6], stars[:, 7]
    d, rhat, ahat, dhat = basis(pos)
    plx = 1000 / d
    vr = (vel * rhat).sum(1)  # pc/yr
    vt = vel - vr[:, None] * rhat
    mu = np.linalg.norm(vt, axis=1) / KMS_TO_PCYR / (4.740470446 * d) * 1000  # mas/yr

    e_plx = np.empty(len(stars))
    e_pa = np.empty(len(stars))
    e_pd = np.empty(len(stars))
    for i, h in enumerate(hips):
        if h in GAIA_FIXED:
            e_plx[i], e_pa[i] = GAIA_FIXED[h]
            e_pd[i] = e_pa[i]
        elif h in errs:
            _, e_plx[i], e_pa[i], e_pd[i] = errs[h]
        else:  # no Hipparcos entry (Gliese/Yale-only stars): conservative defaults
            e_plx[i], e_pa[i], e_pd[i] = max(1.0, 0.1 * plx[i]), 2.0, 2.0
    e_plx = np.clip(e_plx, 0.05, None)
    frac_d = np.clip(e_plx / plx, 0, 0.5)

    # Transverse velocity uncertainty -> how fast the direction to the star becomes uncertain.
    sig_vt_kms = 4.740470446 * d / 1000 * np.sqrt(e_pa**2 + e_pd**2 + (mu * frac_d) ** 2)
    rate = sig_vt_kms * KMS_TO_PCYR / d  # rad / yr
    rate[list(no_plx)] = 0.0
    code = np.clip(np.round((np.log10(np.maximum(rate, 1e-16)) + 16) * 4096), 0, 65535).astype("<u2")
    (DATA / "stars_sigma.bin").write_bytes(struct.pack("<I", len(stars)) + code.tobytes())
    print(f"spread rates: median {np.median(rate[:n_main]) * 206265 * 1e3:.1f} arcsec per 1,000 yr (main stars)")

    # ---------------------------------------------------------------- Monte Carlo clouds for the bright stars
    mag_now = absmag[:n_main] + 5 * np.log10(d[:n_main] / 10)
    mc = [i for i in range(n_main) if mag_now[i] < MC_MAG and i not in no_plx]
    n, K = len(mc), K_SAMPLES
    samples = np.zeros((n, K, 8))
    for j, i in enumerate(mc):
        pm_a = (vt[i] @ ahat[i]) / KMS_TO_PCYR / (4.740470446 * d[i]) * 1000
        pm_d = (vt[i] @ dhat[i]) / KMS_TO_PCYR / (4.740470446 * d[i]) * 1000
        rv = vr[i] / KMS_TO_PCYR
        if i in no_rv:
            s_rv = 20.0  # no measurement: a broad spread around the catalogue's zero
        elif i in gaia_rv:
            s_rv = 1.0
        else:
            s_rv = max(1.0, 0.05 * abs(rv))
        for k in range(K):
            if k == 0:
                p_s, a_s, d_s, r_s = plx[i], pm_a, pm_d, rv
            else:
                p_s = max(RNG.normal(plx[i], e_plx[i]), 0.3 * plx[i])
                a_s = RNG.normal(pm_a, e_pa[i])
                d_s = RNG.normal(pm_d, e_pd[i])
                r_s = RNG.normal(rv, s_rv)
            dist = 1000 / p_s
            v = (r_s * rhat[i] + 4.740470446 * dist / 1000 * (a_s * ahat[i] + d_s * dhat[i])) * KMS_TO_PCYR
            samples[j, k, :3] = rhat[i] * dist
            samples[j, k, 3:6] = v
            samples[j, k, 6] = absmag[i] + 5 * np.log10(d[i] / dist)  # same apparent magnitude today
            samples[j, k, 7] = ci[i]
    head = struct.pack("<II", n, K) + np.asarray(mc, "<u4").tobytes() + rate[mc].astype("<f4").tobytes()
    (DATA / "mc_linear.pack").write_bytes(head + pack_table(samples.reshape(-1, 8)))
    print(f"Monte Carlo clouds: {n} stars x {K} samples ({(len(head) + samples.size * 3) / 1e6:.2f} MB)")

    # ---------------------------------------------------------------- the same samples on Galactic orbits, 0.5-10 Myr
    flat = samples.reshape(-1, 8)
    now = flat[:, :3] + flat[:, 3:6] * EPOCH_OFFSET_YR
    vxvv = m2.to_radec(now, flat[:, 3:6])
    frames = list(m2.CHAPTERS["B"]["frames"])
    sun_p, sun_v = m2.sun_orbit(np.concatenate([[0.0], frames]))
    g0, _ = m2.galcen_now(vxvv)
    R = m2.fit_frame(g0 - sun_p[0], now)
    gp, gv = m2.integrate(vxvv, frames)
    rel_p = np.einsum("ij,nfj->nfi", R, (gp - sun_p[None, 1:]) * 1000)
    rel_v = np.einsum("ij,nfj->nfi", R, gv - sun_v[None, 1:]) * KMS_TO_PCYR
    owner = np.repeat(np.asarray(mc), K)
    evo_all = m2.load_evolution(len(stars))
    evo = {k: v[owner] for k, v in evo_all.items()}
    flags = np.where(np.tile(np.arange(K), n) == 0, 8 | 4, 8)
    size = m2.write_chapter(
        "MC", dict(range=(0.5, 10.0), frames=frames), np.asarray(frames, float), rel_p, rel_v,
        flat[:, 6], flat[:, 7], owner, np.zeros(len(flat)), flags, evo,
    )
    print(f"Monte Carlo orbits: {size[0]} sample tracks kept, {size[3] / 1e6:.2f} MB")

    dm = json.loads((DATA / "deep_meta.json").read_text())
    dm["uncertainty"] = dict(samples=K, mc_mag=MC_MAG, stars=n, errors="Hipparcos new reduction (van Leeuwen 2007)")
    (DATA / "deep_meta.json").write_text(json.dumps(dm, separators=(",", ":")))
    print(f"done in {time.time() - t0:.0f} s")


if __name__ == "__main__":
    main()
