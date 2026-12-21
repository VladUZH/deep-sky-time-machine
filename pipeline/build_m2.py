"""M2: deep time. Integrate every star (and the Sun) through the Galaxy with galpy.

Reads the M1 outputs (web/public/data/stars*.bin, meta.json) and writes:

  deep_B.bin, deep_C.bin   orbit keyframes for 2-20 Myr and 20-100 Myr (only stars that are
                           ever visible in that range, real and statistical)
  deep_meta.json           frame times, the Sun's galactic motion, population statistics

Model
  * Potential: MWPotential2014 (Bovy 2015), scaled to R0 = 8.122 kpc (GRAVITY 2018),
    vc = 229 km/s (Eilers et al. 2019), z_sun = 20.8 pc (Bennett & Bovy 2019),
    solar peculiar motion from Schoenrich, Binney & Dehnen (2010).
  * Stars and the Sun are integrated in the same potential. The sky is the view from the Sun's
    future position, along fixed (inertial, ICRS-aligned) axes.
  * Statistical stars: the catalogue only reaches a few hundred parsecs, so it cannot know which
    stars will be our neighbours in 10-100 Myr. We draw synthetic stars that match today's measured
    density, luminosity and velocity distribution near the Sun, place them at their future closest
    approach, and integrate them backwards to today. They are flagged and labelled as statistical.

Run:  pipeline/.venv/bin/python pipeline/build_m2.py
"""

from __future__ import annotations

import json
import math
import struct
import time
from pathlib import Path

import astropy.units as u
import numpy as np
from galpy.orbit import Orbit
from galpy.potential import MWPotential2014

from evolution import FAMOUS, NEVER, SN_PEAK_ABSMAG, evolve

ROOT = Path(__file__).resolve().parent
DATA = ROOT.parent / "web" / "public" / "data"
CACHE_DIR = ROOT / "cache"

GALPY = dict(ro=8.122, vo=229.0, zo=0.0208, solarmotion="schoenrich")
POT = MWPotential2014
EPOCH_OFFSET_YR = 26.0  # catalogue epoch J2000 -> "now" (2026); negligible at Myr scales

# Straight lines are used up to 0.5 Myr (orbits differ by < 0.05 pc there); orbits take over after.
# Each chapter loads only when the dial reaches it.
CHAPTERS = {
    "B": dict(range=(0.5, 10.0), frames=[0.4, 0.5, 1, 2, 3.5, 5, 7.5, 10, 12.5]),
    "C": dict(range=(10.0, 40.0), frames=[7.5, 10, 15, 20, 25, 30, 35, 40, 45]),
    "D": dict(range=(40.0, 70.0), frames=[35, 40, 50, 60, 70, 80]),
    "E": dict(range=(70.0, 100.0), frames=[60, 70, 80, 90, 100, 110]),
}
ALL_FRAMES = sorted({f for c in CHAPTERS.values() for f in c["frames"]})  # Myr
MAG_SELECT = 7.75            # real stars
MAG_SELECT_SYNTHETIC = 7.25  # statistical stars (texture below this comes from real faint stars)  # a star is shipped in a chapter if it is ever brighter than this there

# Statistical population
COMPLETE_MAG = 7.5  # catalogue treated as complete to this apparent magnitude
VISIBLE_MAG = 7.0   # synthetic stars are drawn if they come this close (brightness-wise)
ABSMAG_RANGE = (-7.0, 4.0)
# One calibration factor on the statistical rates, chosen so the far-future naked-eye star count matches
# today's (a statistically stationary neighbourhood). Without it the model runs ~25% low, mainly because
# the catalogue's completeness limit is only approximately known.
CALIBRATION = 1.35
TAU_RANGE = (1.5, 110.0)  # Myr, time of closest approach

K_PM = 4.740470446
KMS_TO_PCYR = 1.0227121650537077e-6
RNG = np.random.default_rng(20261220)

# ICRS -> galactic rotation (IAU)
EQ2GAL = np.array([
    [-0.0548755604, -0.8734370902, -0.4838350155],
    [0.4941094279, -0.4448296300, 0.7469822445],
    [-0.8676661490, -0.1980763734, 0.4559837762],
])


def load_catalogue():
    meta = json.loads((DATA / "meta.json").read_text())
    main = np.frombuffer((CACHE_DIR / "stars.bin").read_bytes(), dtype="<f4").reshape(-1, 8)
    faint = np.frombuffer((CACHE_DIR / "stars_faint.bin").read_bytes(), dtype="<f4").reshape(-1, 8)
    return meta, main.astype(np.float64), faint.astype(np.float64)


def to_radec(pos_pc: np.ndarray, vel_pcyr: np.ndarray) -> np.ndarray:
    """Heliocentric ICRS cartesian -> galpy radec vxvv [ra, dec, d(kpc), pmra*, pmdec (mas/yr), vlos (km/s)]."""
    d = np.linalg.norm(pos_pc, axis=1)
    rhat = pos_pc / d[:, None]
    ra = np.arctan2(rhat[:, 1], rhat[:, 0])
    dec = np.arcsin(np.clip(rhat[:, 2], -1, 1))
    ahat = np.column_stack([-np.sin(ra), np.cos(ra), np.zeros_like(ra)])
    dhat = np.column_stack([-np.sin(dec) * np.cos(ra), -np.sin(dec) * np.sin(ra), np.cos(dec)])
    v = vel_pcyr / KMS_TO_PCYR
    vlos = (v * rhat).sum(1)
    pmra = (v * ahat).sum(1) / (K_PM * d) * 1000
    pmdec = (v * dhat).sum(1) / (K_PM * d) * 1000
    return np.column_stack([np.degrees(ra) % 360, np.degrees(dec), d / 1000, pmra, pmdec, vlos])


def integrate(vxvv: np.ndarray, frames_myr: list[float], batch: int = 40000):
    """Galactocentric positions [kpc] and velocities [km/s] at each frame, shape (N, F, 3)."""
    ts = np.concatenate([[0.0], frames_myr]) * u.Myr
    pos = np.empty((len(vxvv), len(frames_myr), 3))
    vel = np.empty_like(pos)
    for s in range(0, len(vxvv), batch):
        o = Orbit(vxvv[s:s + batch], radec=True, **GALPY)
        o.integrate(ts, POT, method="dop853_c")
        t = ts[1:]
        pos[s:s + batch] = np.stack([o.x(t), o.y(t), o.z(t)], -1)
        vel[s:s + batch] = np.stack([o.vx(t), o.vy(t), o.vz(t)], -1)
    return pos, vel


def galcen_now(vxvv: np.ndarray):
    o = Orbit(vxvv, radec=True, **GALPY)
    return np.column_stack([o.x(), o.y(), o.z()]), np.column_stack([o.vx(), o.vy(), o.vz()])


def sun_orbit(times_myr):
    """The Sun's galactocentric position [kpc] and velocity [km/s] at the given times (first must be 0)."""
    sun = Orbit([0.0, 0.0, 1e-9, 0.0, 0.0, 0.0], radec=True, **GALPY)
    ts = np.asarray(times_myr, float) * u.Myr
    sun.integrate(ts, POT, method="dop853_c")
    p = np.column_stack([sun.x(ts), sun.y(ts), sun.z(ts)])
    v = np.column_stack([sun.vx(ts), sun.vy(ts), sun.vz(ts)])
    return p, v


def fit_frame(rel_gal_kpc: np.ndarray, icrs_pc: np.ndarray) -> np.ndarray:
    """Linear map from galpy galactocentric axes to ICRS axes (a rotation, possibly improper)."""
    M, *_ = np.linalg.lstsq(rel_gal_kpc * 1000, icrs_pc, rcond=None)
    return M.T  # icrs = R @ gal


def sample_synthetic(stars: np.ndarray, no_rv: set[int], R: np.ndarray, sun_p, sun_v, sun_frames):
    """Draw statistical stars at their future closest approach. Returns radec vxvv at t=0 + photometry."""
    pos, vel, absmag, ci = stars[:, :3], stars[:, 3:6], stars[:, 6], stars[:, 7]
    dist = np.linalg.norm(pos, axis=1)
    zgal = (pos @ EQ2GAL.T)[:, 2]
    has_rv = np.array([i not in no_rv for i in range(len(stars))])

    d_complete = lambda M: np.minimum(10 ** ((COMPLETE_MAG - M) / 5 + 1), 1500.0)
    d_visible = lambda M: np.minimum(10 ** ((VISIBLE_MAG - M) / 5 + 1), 1500.0)

    def v_eff(d, h):
        z = np.linspace(-d, d, 4001)
        return np.trapezoid(np.pi * (d * d - z * z) * np.exp(-np.abs(z) / h), z)

    out_vx, out_abs, out_ci, out_tmpl, out_tau, report = [], [], [], [], [], []
    Rinv = np.linalg.inv(R)
    sun_frames = np.asarray(sun_frames)
    bins = np.arange(ABSMAG_RANGE[0], ABSMAG_RANGE[1] + 1e-9, 1.0)
    for M0 in bins:
        Mc = M0 + 0.5
        h = 100.0 if Mc < -2 else 200.0 if Mc < 1 else 300.0
        dc, dv = float(d_complete(Mc)), float(d_visible(Mc))
        sel = (absmag >= M0) & (absmag < M0 + 1) & (dist < dc)
        tmpl = np.where(sel & has_rv)[0]
        n_all = int(sel.sum())
        if n_all < 3 or len(tmpl) < 3:
            continue
        n_mid = n_all / v_eff(dc, h)  # stars per pc^3 at the mid-plane
        speeds = np.linalg.norm(vel[tmpl], axis=1) * 1e6  # pc/Myr
        rate = CALIBRATION * n_mid * math.pi * dv * dv * speeds.mean()  # crossings per Myr (before vertical weighting)
        n_draw = RNG.poisson(rate * (TAU_RANGE[1] - TAU_RANGE[0]))
        # Pick templates in proportion to speed: fast stars cross the neighbourhood more often.
        pick = RNG.choice(tmpl, size=n_draw, p=speeds / speeds.sum())
        tau = RNG.uniform(*TAU_RANGE, size=n_draw)
        # Relative velocity, rotated with the Sun's progress around the Galaxy.
        dv_gal = (Rinv @ vel[pick].T).T / KMS_TO_PCYR  # km/s in galactocentric axes
        dphi = np.interp(tau, sun_frames, sun_phi_unwrapped(sun_p)) - sun_phi_unwrapped(sun_p)[0]
        c, s = np.cos(dphi), np.sin(dphi)
        rot = lambda a: np.column_stack([c * a[:, 0] - s * a[:, 1], s * a[:, 0] + c * a[:, 1], a[:, 2]])
        dv_gal = rot(dv_gal)
        # Impact point: uniform in a disc of radius dv perpendicular to the relative velocity.
        vhat = dv_gal / np.linalg.norm(dv_gal, axis=1)[:, None]
        e1 = np.cross(vhat, [0.0, 0.0, 1.0])
        e1 /= np.linalg.norm(e1, axis=1)[:, None]
        e2 = np.cross(vhat, e1)
        r = dv * np.sqrt(RNG.uniform(size=n_draw))
        th = RNG.uniform(0, 2 * np.pi, size=n_draw)
        b = (r * np.cos(th))[:, None] * e1 + (r * np.sin(th))[:, None] * e2  # pc, galactocentric axes
        # Vertical structure: thin the population away from the mid-plane.
        sun_z_tau = np.interp(tau, sun_frames, sun_p[:, 2]) * 1000
        keep = RNG.uniform(size=n_draw) < np.exp(-np.abs(sun_z_tau + b[:, 2]) / h)
        report.append(dict(M=float(Mc), templates=int(len(tmpl)), n_mid=n_mid, drawn=int(n_draw), kept=int(keep.sum())))
        if not keep.any():
            continue
        pick, tau, b, dv_gal = pick[keep], tau[keep], b[keep], dv_gal[keep]
        sun_pt = np.column_stack([np.interp(tau, sun_frames, sun_p[:, k]) for k in range(3)])
        sun_vt = np.column_stack([np.interp(tau, sun_frames, sun_v[:, k]) for k in range(3)])
        X = sun_pt + b / 1000  # kpc
        V = sun_vt + dv_gal
        # Integrate each back to today, grouped by approach time (1 Myr bins share a time grid).
        groups = np.round(tau).astype(int)
        for g in np.unique(groups):
            m = groups == g
            vxvv = galcen_to_vxvv(X[m], V[m])
            o = Orbit(vxvv, **GALPY)
            o.integrate(np.array([0.0, -float(g)]) * u.Myr, POT, method="dop853_c")
            t = -float(g) * u.Myr
            p0 = np.column_stack([o.x(t), o.y(t), o.z(t)])
            v0 = np.column_stack([o.vx(t), o.vy(t), o.vz(t)])
            rel = (R @ ((p0 - sun_p[0]) * 1000).T).T  # pc, ICRS
            relv = (R @ (v0 - sun_v[0]).T).T * KMS_TO_PCYR
            # Anything already within the catalogue's complete volume today is a real, catalogued star.
            far = np.linalg.norm(rel, axis=1) > dc
            if not far.any():
                continue
            out_vx.append(to_radec(rel[far], relv[far]))
            out_abs.append(absmag[pick[m][far]] + RNG.normal(0, 0.15, far.sum()))
            out_ci.append(ci[pick[m][far]])
            out_tmpl.append(pick[m][far])
            out_tau.append(tau[m][far])
    if not out_vx:
        return np.zeros((0, 6)), np.zeros(0), np.zeros(0), np.zeros(0, int), np.zeros(0), report
    return (np.concatenate(out_vx), np.concatenate(out_abs), np.concatenate(out_ci), np.concatenate(out_tmpl),
            np.concatenate(out_tau), report)


def sun_phi_unwrapped(sun_p):
    return np.unwrap(np.arctan2(sun_p[:, 1], sun_p[:, 0]))


def galcen_to_vxvv(X_kpc: np.ndarray, V_kms: np.ndarray) -> np.ndarray:
    """galpy galactocentric cartesian -> galpy cylindrical vxvv [R, vR, vT, z, vz, phi] (physical units)."""
    x, y, z = X_kpc.T
    vx, vy, vz = V_kms.T
    R = np.hypot(x, y)
    phi = np.arctan2(y, x)
    vR = (x * vx + y * vy) / R
    vT = (x * vy - y * vx) / R
    ro, vo = GALPY["ro"], GALPY["vo"]
    # Plain numbers are read in galpy's natural units (lengths / ro, velocities / vo).
    return np.column_stack([R / ro, vR / vo, vT / vo, z / ro, vz / vo, phi])


def hermite(p0, v0, p1, v1, h, s):
    s2, s3 = s * s, s * s * s
    return (2 * s3 - 3 * s2 + 1) * p0 + (s3 - 2 * s2 + s) * h * v0 + (-2 * s3 + 3 * s2) * p1 + (s3 - s2) * h * v1


def interval_min_mag(rel_p, rel_v, absmag, frames_yr, sub=16):
    """Minimum apparent magnitude inside each keyframe interval, shape (N, F-1), sampling the Hermite curves."""
    out = np.full((len(absmag), len(frames_yr) - 1), 99.0)
    for k in range(len(frames_yr) - 1):
        h = frames_yr[k + 1] - frames_yr[k]
        for s in np.linspace(0, 1, sub):
            p = hermite(rel_p[:, k], rel_v[:, k], rel_p[:, k + 1], rel_v[:, k + 1], h, s)
            d = np.maximum(np.linalg.norm(p, axis=1), 1e-3)
            out[:, k] = np.minimum(out[:, k], absmag + 5 * np.log10(d / 10))
    return out


def load_evolution(n_real: int):
    """Per-star evolution of the real catalogue (main + faint), written by build_m1 (sparse)."""
    buf = (DATA / "stars_evo.bin").read_bytes()
    n = struct.unpack_from("<I", buf)[0]
    o = 4
    idx = np.frombuffer(buf, "<u4", n, o); o += 4 * n
    cols = {}
    for f in ("t_post", "t_death", "dmag", "bv_post"):
        cols[f] = np.frombuffer(buf, "<f4", n, o); o += 4 * n
    sn = np.frombuffer(buf, "u1", n, o)
    evo = dict(t_post=np.full(n_real, NEVER), t_death=np.full(n_real, NEVER), dmag=np.zeros(n_real),
               bv_post=np.zeros(n_real), sn=np.zeros(n_real, bool))
    for f in ("t_post", "t_death", "dmag", "bv_post"):
        evo[f][idx] = cols[f]
    evo["sn"][idx] = sn.astype(bool)
    return evo


def write_chapter(name, ch, frames_all, rel_p, rel_v, absmag, ci, ids, synthetic, flags, evo):
    """Each star stores only the keyframes spanning the part of the chapter where it is visible."""
    cols = [list(frames_all).index(f) for f in ch["frames"]]
    fr = np.asarray(ch["frames"], float)
    P_all, V_all = rel_p[:, cols], rel_v[:, cols]
    mins = interval_min_mag(P_all, V_all, absmag, fr * 1e6)
    lo, hi = ch["range"]
    in_range = (fr[1:] > lo) & (fr[:-1] < hi)  # intervals that overlap the chapter's time range
    limit = np.where(synthetic == 1, MAG_SELECT_SYNTHETIC, MAG_SELECT)[:, None]
    rel = (mins < limit) & in_range[None, :]
    idx = np.where(rel.any(1))[0]
    first = np.array([np.argmax(rel[i]) for i in idx])
    last = np.array([len(in_range) - 1 - np.argmax(rel[i][::-1]) for i in idx]) + 1  # frame index
    count = last - first + 1
    n, F = len(idx), len(fr)
    pscale = np.empty(n)
    vscale = np.empty(n)
    chunks = []
    for j, i in enumerate(idx):
        P = P_all[i, first[j]:last[j] + 1]
        V = V_all[i, first[j]:last[j] + 1]
        pscale[j] = max(np.abs(P).max(), 1e-6) / 32767
        vscale[j] = max(np.abs(V).max(), 1e-12) / 32767
        q = np.empty((len(P), 6), dtype="<i2")
        q[:, :3] = np.round(P / pscale[j])
        q[:, 3:] = np.round(V / vscale[j])
        chunks.append(q.tobytes())
    # Layout (little-endian): header, then per-star arrays, then the keyframe records.
    #   id i32 (catalogue index; -1 uncatalogued faint star; -2 statistical star)
    #   pscale f32, vscale f32, absmag i16 (x1000), ci i16 (x1000), first u8, count u8, flags u8,
    #   keys i16[count*6]
    star_id = np.where(synthetic[idx] == 1, -2, ids[idx])
    head = struct.pack("<4sII", b"DST5", n, F) + fr.astype("<f4").tobytes()
    # Evolution block (sparse, at the end): u32 m, local idx u32[m], t_post f32[m], t_death f32[m],
    # dmag f32[m], bv_post f32[m], supernova u8[m]
    ev_local = np.where((evo["t_post"][idx] < 2e8) | (evo["t_death"][idx] < 2e8))[0]
    ev_glob = idx[ev_local]
    evo_block = b"".join([
        struct.pack("<I", len(ev_local)),
        ev_local.astype("<u4").tobytes(),
        *[np.minimum(evo[f][ev_glob], NEVER).astype("<f4").tobytes() for f in ("t_post", "t_death", "dmag", "bv_post")],
        evo["sn"][ev_glob].astype("u1").tobytes(),
    ])
    body = b"".join([
        np.asarray(star_id, "<i4").tobytes(),
        pscale.astype("<f4").tobytes(),
        vscale.astype("<f4").tobytes(),
        np.round(np.asarray(absmag[idx]) * 1000).astype("<i2").tobytes(),
        np.round(np.clip(ci[idx], -1, 3) * 1000).astype("<i2").tobytes(),
        first.astype("u1").tobytes(),
        count.astype("u1").tobytes(),
        np.asarray(flags[idx], "u1").tobytes(),
        b"".join(chunks),
        evo_block,
    ])
    (DATA / f"deep_{name}.bin").write_bytes(head + body)
    return n, int(synthetic[idx].sum()), int(count.sum()), len(head) + len(body)


def main() -> None:
    t_start = time.time()
    meta, main_s, faint_s = load_catalogue()
    stars = np.concatenate([main_s, faint_s])
    n_main = len(main_s)
    ids = np.concatenate([np.arange(n_main), np.full(len(faint_s), -1)])
    no_rv = set(meta["noRv"])
    print(f"catalogue: {len(stars)} stars ({n_main} main)")

    frames = np.array(ALL_FRAMES, dtype=float)
    sun_p, sun_v = sun_orbit(np.concatenate([[0.0], frames]))  # rows: today, then frames
    fine_t = np.arange(0.0, 120.01, 0.25)
    fine_p, fine_v = sun_orbit(fine_t)

    # Real stars, now (frame fit) and at every keyframe.
    vxvv = to_radec(stars[:, :3] + stars[:, 3:6] * EPOCH_OFFSET_YR, stars[:, 3:6])
    g0_fit, _ = galcen_now(vxvv)

    # Stars without a measured radial velocity: over tens of Myr the unknown line-of-sight motion dominates
    # where they go, so "zero" would be a strong, wrong assumption. Draw it instead from measured stars of
    # similar luminosity (their full velocity projected on this star's line of sight), and flag the star.
    no_rv_all = np.zeros(len(stars), bool)
    no_rv_all[list(no_rv)] = True
    no_rv_all[n_main + np.asarray(json.loads((ROOT / "cache" / "faint_no_rv.json").read_text()), int)] = True
    has = ~no_rv_all
    vel_kms = stars[:, 3:6] / KMS_TO_PCYR
    order = np.argsort(stars[has, 6])
    tmpl_abs, tmpl_v = stars[has, 6][order], vel_kms[has][order]
    rhat = stars[:, :3] / np.linalg.norm(stars[:, :3], axis=1)[:, None]
    for i in np.where(no_rv_all)[0]:
        j = np.searchsorted(tmpl_abs, stars[i, 6])
        k = int(np.clip(j + RNG.integers(-200, 200), 0, len(tmpl_abs) - 1))
        vxvv[i, 5] = float(tmpl_v[k] @ rhat[i])
    print(f"radial velocity drawn statistically for {int(no_rv_all.sum())} stars without one")
    g0 = g0_fit
    R = fit_frame(g0 - sun_p[0], stars[:, :3] + stars[:, 3:6] * EPOCH_OFFSET_YR)
    resid = np.abs((R @ ((g0 - sun_p[0]) * 1000).T).T - (stars[:, :3] + stars[:, 3:6] * EPOCH_OFFSET_YR)).max()
    print(f"galactocentric -> ICRS map: det {np.linalg.det(R):+.4f}, max residual {resid:.2e} pc")

    t0 = time.time()
    gp, gv = integrate(vxvv, list(frames))
    print(f"integrated {len(stars)} real orbits in {time.time() - t0:.1f} s")

    # Validation: orbit vs straight line at the first keyframe, and Gliese 710's flyby.
    rel_p = np.einsum("ij,nfj->nfi", R, (gp - sun_p[None, 1:]) * 1000)
    rel_v = np.einsum("ij,nfj->nfi", R, gv - sun_v[None, 1:]) * KMS_TO_PCYR
    lin = stars[:, None, :3] + stars[:, None, 3:6] * (frames[None, :, None] * 1e6 + EPOCH_OFFSET_YR)
    near = np.linalg.norm(stars[:, :3], axis=1) < 200
    dev = np.linalg.norm(rel_p - lin, axis=2)
    for k, f in enumerate(frames[:4]):
        print(f"  orbit vs straight line at {f:>5} Myr: median {np.median(dev[near, k]):.3f} pc (stars < 200 pc)")

    # Statistical population.
    t0 = time.time()
    syn_vx, syn_abs, syn_ci, syn_tmpl, syn_tau, report = sample_synthetic(main_s, no_rv, R, fine_p, fine_v, fine_t)
    for r in report:
        print(f"  M={r['M']:+.1f}: {r['templates']:5d} templates, n={r['n_mid']:.2e}/pc^3, drawn {r['drawn']}, kept {r['kept']}")
    print(f"statistical stars: {len(syn_vx)} (sampled in {time.time() - t0:.1f} s)")
    if len(syn_vx):
        sp, sv = integrate(syn_vx, list(frames))
        s_rel_p = np.einsum("ij,nfj->nfi", R, (sp - sun_p[None, 1:]) * 1000)
        s_rel_v = np.einsum("ij,nfj->nfi", R, sv - sun_v[None, 1:]) * KMS_TO_PCYR
        rel_p = np.concatenate([rel_p, s_rel_p])
        rel_v = np.concatenate([rel_v, s_rel_v])
    absmag = np.concatenate([stars[:, 6], syn_abs])
    ci = np.concatenate([stars[:, 7], syn_ci])
    ids = np.concatenate([ids, np.full(len(syn_vx), -1)])
    synthetic = np.concatenate([np.zeros(len(stars)), np.ones(len(syn_vx))])
    # Flags: bit 0 statistical star, bit 1 real star whose radial velocity was drawn statistically.
    flags = np.concatenate([np.where(no_rv_all, 2, 0), np.ones(len(syn_vx))]).astype(int)

    # Stellar evolution: real stars from build_m1; statistical stars get their template's physics and a
    # random age (they represent a steady population, so stars of every age are present). Their clock starts
    # at their closest approach, when they are in view, not today: counted from today, a third of them would
    # have died before they ever arrived, and the far-future sky would have no luminous short-lived stars.
    evo_real = load_evolution(len(stars))
    spect = json.loads((ROOT / "cache" / "main_spect.json").read_text())
    n_syn = len(syn_vx)
    evo = {k: np.concatenate([v, np.full(n_syn, NEVER if k.startswith("t_") else 0, dtype=v.dtype)]) for k, v in evo_real.items()}
    for j in range(n_syn):
        e = evolve(float(syn_abs[j]), float(syn_ci[j]), spect[int(syn_tmpl[j])], float(RNG.uniform()))
        k = len(stars) + j
        shift = float(syn_tau[j]) * 1e6
        evo["t_post"][k], evo["t_death"][k], evo["dmag"][k], evo["bv_post"][k], evo["sn"][k] = (
            e.t_post + shift if e.t_post < NEVER else NEVER, e.t_death + shift if e.t_death < NEVER else NEVER,
            e.dmag_post, e.bv_post, e.supernova)
    n_sn = int((evo["sn"] & (evo["t_death"] <= 1e8)).sum())
    print(f"supernovae within 100 Myr: {n_sn} ({int((evo['sn'][:len(stars)] & (evo['t_death'][:len(stars)] <= 1e8)).sum())} catalogued)")

    # Supernova events: where each star is when it explodes, and how bright the explosion looks from here.
    frames_yr = frames * 1e6
    events = []
    names = {d["i"]: d["name"] for d in meta["names"]}
    for i in np.where(evo["sn"] & (evo["t_death"] <= 1e8))[0]:
        T = float(evo["t_death"][i])
        if T < frames_yr[0]:
            if i < len(stars):
                p = stars[i, :3] + stars[i, 3:6] * (T + EPOCH_OFFSET_YR)
            else:
                p = rel_p[i, 0] + rel_v[i, 0] * (T - frames_yr[0])
        else:
            k = min(np.searchsorted(frames_yr, T) - 1, len(frames_yr) - 2)
            h = frames_yr[k + 1] - frames_yr[k]
            p = hermite(rel_p[i, k], rel_v[i, k], rel_p[i, k + 1], rel_v[i, k + 1], h, (T - frames_yr[k]) / h)
        d = max(float(np.linalg.norm(p)), 1e-3)
        peak = SN_PEAK_ABSMAG + 5 * math.log10(d / 10)
        cid = int(ids[i]) if i < len(stars) else -2
        name = names.get(cid) if cid >= 0 else None
        f = FAMOUS.get(meta["hip"][cid]) if cid >= 0 else None
        extra = [f["ref"], f["lo"], f["hi"], f["basis"]] if f else []
        events.append([round(T, 1), *[round(float(x), 3) for x in p], round(peak, 2), name, cid, *extra])
    events.sort(key=lambda e: e[0])
    (DATA / "supernovae.json").write_text(json.dumps(events, separators=(",", ":")))
    print(f"supernova events written: {len(events)}; brightest peak {min(e[4] for e in events):.1f} mag; "
          f"named: {', '.join(f'{e[5]} ({e[0] / 1e6:.2f} Myr)' for e in events if e[5])[:400]}")

    # Population check: naked-eye counts at each keyframe (today's real sky has ~9,000 stars to mag 6.5).
    d_all = np.maximum(np.linalg.norm(rel_p, axis=2), 1e-3)
    mags = absmag[:, None] + 5 * np.log10(d_all / 10)
    for k, f in enumerate(frames):
        vis = (mags[:, k] < 6.5) & (evo["t_death"] > f * 1e6)  # still shining at that time
        print(f"  {f:>5} Myr: {vis.sum():6d} naked-eye stars, {int((vis & (synthetic == 1)).sum()):6d} statistical")
    out = dict(frames=list(map(float, frames)), chapters={})
    for name, ch in CHAPTERS.items():
        n, n_syn, n_keys, size = write_chapter(name, ch, frames, rel_p, rel_v, absmag, ci, ids, synthetic, flags, evo)
        out["chapters"][name] = dict(range=ch["range"], frames=ch["frames"], count=n, synthetic=n_syn, keys=n_keys, bytes=size)
        print(f"chapter {name} {ch['range']} Myr: {n} stars ({n_syn} statistical), {n_keys / n:.1f} keys/star, {size / 1e6:.2f} MB")

    # The Sun's progress around the Galaxy: direction of the Galactic centre and height above the plane.
    fine = np.arange(0.0, 110.01, 0.5)
    sun = Orbit([0.0, 0.0, 1e-9, 0.0, 0.0, 0.0], radec=True, **GALPY)
    sun.integrate(fine * u.Myr, POT, method="dop853_c")
    sp = np.column_stack([sun.x(fine * u.Myr), sun.y(fine * u.Myr), sun.z(fine * u.Myr)])
    gc_icrs = (R @ (-sp).T).T
    gc_gal = gc_icrs @ EQ2GAL.T
    l_gc = np.unwrap(np.arctan2(gc_gal[:, 1], gc_gal[:, 0]))
    out["sun"] = dict(
        t=list(map(float, fine)),
        lgc=[round(float(x), 5) for x in l_gc - l_gc[0]],
        z=[round(float(x) * 1000, 2) for x in sp[:, 2]],
    )
    out["model"] = dict(
        potential="MWPotential2014 (Bovy 2015)", ro_kpc=GALPY["ro"], vo_kms=GALPY["vo"], zo_kpc=GALPY["zo"],
        solarmotion="Schoenrich, Binney & Dehnen 2010",
        handover_myr=0.5, calibration=CALIBRATION,
    )
    out["population"] = report
    (DATA / "deep_meta.json").write_text(json.dumps(out, separators=(",", ":")))
    print(f"done in {time.time() - t_start:.0f} s")


if __name__ == "__main__":
    main()
