"""Build the M1 data files for the web app.

Inputs (downloaded once into pipeline/cache/):
  * HYG v4.1 star catalogue (CC BY-SA 4.0, astronexus)
  * Stellarium "modern" sky culture, constellation lines (CC BY-SA)

Outputs (written to web/public/data/):
  * stars.pack, stars_faint.pack   8 values per star (packed, see pack.py; full precision in cache/*.bin):
                x, y, z [pc]  heliocentric J2000 equatorial (ICRS axes)
                vx, vy, vz [pc/yr]  recomputed from parallax, proper motion and RV
                absmag [V], ci [B-V]
  * meta.json   star count, HIP ids, names, RV flags, constellation segments,
                and a long-term precession table (Vondrak et al. 2011 via ERFA).

Run:  pipeline/.venv/bin/python pipeline/build_m1.py
"""

from __future__ import annotations

import csv
import json
import math
import struct
import time
import urllib.parse
import urllib.request
from pathlib import Path

import erfa
import numpy as np

from evolution import FAMOUS, NEVER, apply_famous, evolve, star_u
from pack import pack_table

ROOT = Path(__file__).resolve().parent
CACHE = ROOT / "cache"
OUT = ROOT.parent / "web" / "public" / "data"

HYG_URL = "https://raw.githubusercontent.com/astronexus/HYG-Database/main/hyg/CURRENT/hygdata_v41.csv"
SKYCULTURE_URL = "https://raw.githubusercontent.com/Stellarium/stellarium/master/skycultures/modern/index.json"

# Selection: everything visible to the naked eye (and a bit fainter, for texture),
# plus every nearby star, because nearby faint stars can brighten as they approach.
MAG_LIMIT = 7.5
NEAR_PC = 25.0
MAX_SPEED_KMS = 600.0
YOUNG_MAX_KMS = 80.0  # see the O/B binary note in main()
FAR_PC = 2000.0  # stand-in distance for stars without a parallax  # above this the velocity comes from a bad parallax; keep the star, drop its motion

KMS_TO_PCYR = 1.0227121650537077e-6  # 1 km/s in pc/yr
K_PM = 4.740470446  # km/s per (arcsec/yr * pc)

# Gaia DR3 radial velocities for Hipparcos stars (via the archive's Hipparcos-2 best-neighbour table).
GAIA_TAP = "https://gea.esac.esa.int/tap-server/tap/async"
GAIA_RV_QUERY = (
    "SELECT b.original_ext_source_id AS hip, g.source_id, g.radial_velocity, g.radial_velocity_error, "
    "g.rv_nb_transits FROM gaiadr3.hipparcos2_best_neighbour AS b "
    "JOIN gaiadr3.gaia_source AS g ON g.source_id = b.source_id WHERE g.radial_velocity IS NOT NULL"
)
GAIA_RV_MAX_ERR = 5.0  # km/s; noisier values are not used

# Known catalogue defects. HYG caps proper motions at 9999.99 mas/yr.
# Values from Gaia DR3 (Gaia Collaboration 2023).
OVERRIDES = {
    87937: dict(pmra=-801.551, pmdec=10362.394, rv=-110.6),  # Barnard's Star
    # Gliese 710: Hipparcos proper motion (~2.7 mas/yr) is far off Gaia's; the flyby depends on it entirely.
    # Gaia DR3 4270814637616488064: parallax 52.3963 mas, pm (-0.4141, -0.1085) mas/yr, RV -14.42 km/s.
    89825: dict(pmra=-0.4141, pmdec=-0.1085, rv=-14.42, dist=1000 / 52.3963),
}

# Precession table: 0 .. +200 kyr (validity range of Vondrak et al. 2011).
PREC_T_MAX = 200_000.0
PREC_DT = 200.0


def fetch(url: str, name: str) -> Path:
    CACHE.mkdir(exist_ok=True)
    path = CACHE / name
    if not path.exists():
        print(f"downloading {url}")
        urllib.request.urlretrieve(url, path)
    return path


def fetch_gaia_rv() -> dict[int, tuple[float, float]]:
    """HIP -> (radial velocity, error) in km/s from Gaia DR3. Cached after the first run."""
    path = CACHE / "gaia_dr3_hip_rv.csv"
    if not path.exists():
        print("querying the Gaia archive for DR3 radial velocities")
        body = urllib.parse.urlencode(
            dict(REQUEST="doQuery", LANG="ADQL", FORMAT="csv", PHASE="RUN", MAXREC="500000", QUERY=GAIA_RV_QUERY)
        ).encode()
        job = urllib.request.urlopen(urllib.request.Request(GAIA_TAP, data=body)).geturl()
        for _ in range(120):
            phase = urllib.request.urlopen(f"{job}/phase").read().decode().strip()
            if phase == "COMPLETED":
                break
            if phase in ("ERROR", "ABORTED"):
                raise RuntimeError(f"Gaia query {phase}: {urllib.request.urlopen(job + '/error').read()[:500]!r}")
            time.sleep(3)
        else:
            raise TimeoutError("Gaia query did not finish")
        urllib.request.urlretrieve(f"{job}/results/result", path)
    out: dict[int, tuple[float, float]] = {}
    with path.open(newline="") as f:
        for r in csv.DictReader(f):
            hip, rv, err = int(r["hip"]), float(r["radial_velocity"]), float(r["radial_velocity_error"] or 99)
            if hip not in out or err < out[hip][1]:
                out[hip] = (rv, err)
    return out


def num(s: str, default: float = 0.0) -> float:
    try:
        return float(s)
    except ValueError:
        return default


def main() -> None:
    hyg = fetch(HYG_URL, "hygdata_v41.csv")
    sky = json.loads(fetch(SKYCULTURE_URL, "stellarium_modern_index.json").read_text())
    gaia_rv = fetch_gaia_rv()

    # HIP ids used by constellation lines must be kept regardless of magnitude.
    line_hips: set[int] = set()
    for con in sky["constellations"]:
        for poly in con["lines"]:
            line_hips.update(int(h) for h in poly if isinstance(h, int))

    rows = []
    with hyg.open(newline="") as f:
        for r in csv.DictReader(f):
            if r["proper"] == "Sol":
                continue
            dist = num(r["dist"], 1e9)
            hip = int(r["hip"]) if r["hip"] else 0
            mag = num(r["mag"], 99)
            if dist <= 0 or dist >= 100000:
                # No usable parallax. Keep it only if a constellation line needs it:
                # place it far away (fixed direction, no motion, today's brightness).
                if hip not in line_hips:
                    continue
                dist = -FAR_PC
            rows.append((r, hip, dist))

    # Keep one entry per HIP (HYG can list components separately).
    seen: set[int] = set()
    stars = []
    stats = dict(no_rv=0, fast=0, overrides=0, no_plx=0, gaia_rv=0, young_rv_dropped=0)
    for r, hip, dist in sorted(rows, key=lambda t: num(t[0]["mag"], 99)):
        if hip and hip in seen:
            continue
        no_plx = dist < 0
        dist = abs(dist)
        if hip:
            seen.add(hip)
        ra = num(r["ra"]) * 15.0 * math.pi / 180.0
        dec = num(r["dec"]) * math.pi / 180.0
        pmra, pmdec, rv = num(r["pmra"]), num(r["pmdec"]), num(r["rv"])
        if hip in OVERRIDES:
            o = OVERRIDES[hip]
            pmra, pmdec, rv = o["pmra"], o["pmdec"], o["rv"]
            dist = o.get("dist", dist)
            stats["overrides"] += 1
        # HYG stores a missing RV as 0. Fill it from Gaia DR3 when Gaia's value is precise enough.
        rv_src = "hyg" if rv != 0.0 else ""
        if not rv_src and hip in gaia_rv and gaia_rv[hip][1] <= GAIA_RV_MAX_ERR:
            rv, rv_src = gaia_rv[hip][0], "gaia"
            stats["gaia_rv"] += 1
        has_rv = bool(rv_src)
        if not has_rv:
            stats["no_rv"] += 1

        ca, sa, cd, sd = math.cos(ra), math.sin(ra), math.cos(dec), math.sin(dec)
        rhat = np.array([cd * ca, cd * sa, sd])
        ahat = np.array([-sa, ca, 0.0])
        dhat = np.array([-sd * ca, -sd * sa, cd])
        v_kms = rv * rhat + (K_PM * pmra / 1000.0 * dist) * ahat + (K_PM * pmdec / 1000.0 * dist) * dhat
        # Massive young stars (O, B0-B2) are mostly binaries, and a single catalogue RV is often an orbital
        # phase, not the systemic motion. Young disk stars rarely move > 80 km/s relative to the Sun, so
        # such values are treated as unreliable: keep the measured proper motion, drop the RV.
        sp = (r["spect"] or "").strip()
        if has_rv and (sp.startswith("O") or sp[:2] in ("B0", "B1", "B2")) and np.linalg.norm(v_kms) > YOUNG_MAX_KMS:
            v_kms = v_kms - rv * rhat
            rv, rv_src, has_rv = 0.0, "", False
            stats["young_rv_dropped"] += 1
            stats["no_rv"] += 1
        if no_plx:
            v_kms[:] = 0.0
            stats["no_plx"] += 1
        elif np.linalg.norm(v_kms) > MAX_SPEED_KMS:
            v_kms[:] = 0.0
            stats["fast"] += 1
        pos = rhat * dist
        vel = v_kms * KMS_TO_PCYR

        stars.append(
            dict(
                hip=hip,
                pos=pos,
                vel=vel,
                absmag=(num(r["mag"]) - 5 * math.log10(dist / 10.0))
                if (no_plx or "dist" in OVERRIDES.get(hip, {}))
                else num(r["absmag"], 99),
                no_plx=no_plx,
                ci=num(r["ci"], 0.6),
                mag=num(r["mag"], 99),
                name=r["proper"] or "",
                bayer=r["bayer"] or "",
                con=r["con"] or "",
                gl=(r["gl"] or "").strip(),
                spect=(r["spect"] or "").strip(),
                key=hip or int(r["id"]) + 10_000_000,
                has_rv=has_rv,
                rv_src=rv_src,
            )
        )

    # Split: the main file (naked-eye, nearby and constellation stars) loads first;
    # the faint remainder of the catalogue streams in after the first frame.
    def is_main(s: dict) -> bool:
        return s["mag"] <= MAG_LIMIT or np.linalg.norm(s["pos"]) <= NEAR_PC or s["hip"] in line_hips

    faint = [s for s in stars if not is_main(s)]
    stars = [s for s in stars if is_main(s)]
    hip_index = {s["hip"]: i for i, s in enumerate(stars) if s["hip"]}

    def pack(items: list[dict]) -> bytes:
        out = bytearray()
        for s in items:
            out += struct.pack("<8f", *s["pos"], *s["vel"], s["absmag"], s["ci"])
        return bytes(out)

    OUT.mkdir(parents=True, exist_ok=True)
    buf = pack(stars)
    # Full precision for the later pipeline steps; packed (see pack.py) for the browser.
    for name, raw in (("stars", buf), ("stars_faint", pack(faint))):
        (CACHE / f"{name}.bin").write_bytes(raw)
        (OUT / f"{name}.pack").write_bytes(pack_table(np.frombuffer(raw, "<f4").reshape(-1, 8)))

    # Stellar evolution (M3). Sparse: only stars that change within the next 200 Myr.
    #   u32 n, then idx u32[n] (main stars first, then faint), t_post f32[n], t_death f32[n] (years from now),
    #   dmag_post f32[n], bv_post f32[n], flags u8[n] (bit 0: dies as a supernova)
    evo_rows = []
    n_sn = n_wd = 0
    for gi, st in enumerate(stars + faint):
        if st.get("no_plx"):
            continue  # no reliable distance, so no reliable luminosity: leave unchanged
        e = evolve(st["absmag"], st["ci"], st["spect"], star_u(st["key"]))
        if st["hip"] in FAMOUS:  # published estimates replace the model's draws
            e = apply_famous(st["hip"], e, st["ci"], st["absmag"], st["spect"])
        if e.t_post < 2e8 or e.t_death < 2e8:
            evo_rows.append((gi, e))
            if e.t_death < 1e8:
                n_sn += e.supernova
                n_wd += not e.supernova
    ev = bytearray(struct.pack("<I", len(evo_rows)))
    ev += np.array([g for g, _ in evo_rows], "<u4").tobytes()
    for field in ("t_post", "t_death", "dmag_post", "bv_post"):
        ev += np.array([min(getattr(e, field), NEVER) for _, e in evo_rows], "<f4").tobytes()
    ev += np.array([1 if e.supernova else 0 for _, e in evo_rows], "u1").tobytes()
    (OUT / "stars_evo.bin").write_bytes(bytes(ev))
    print(f"evolution: {len(evo_rows)} stars change within 200 Myr; within 100 Myr {n_sn} explode, {n_wd} become white dwarfs")
    # Pipeline-only: spectral types of main stars (templates for statistical stars in build_m2).
    (CACHE / "main_spect.json").write_text(json.dumps([st["spect"] for st in stars]))
    # Pipeline-only: HIP numbers of the faint stars (for their astrometric errors in build_m4).
    (CACHE / "faint_hip.json").write_text(json.dumps([st["hip"] for st in faint]))

    constellations = []
    missing = 0
    for con in sky["constellations"]:
        abbr = con["id"].split()[-1]
        segs: list[int] = []
        for poly in con["lines"]:
            hips = [h for h in poly if isinstance(h, int)]
            for a, b in zip(hips, hips[1:]):
                if a in hip_index and b in hip_index:
                    segs += [hip_index[a], hip_index[b]]
                else:
                    missing += 1
        name = con.get("common_name", {}).get("native") or abbr
        constellations.append(dict(abbr=abbr, name=name, segs=segs))

    # Long-term precession, Vondrak, Capitaine & Wallace (2011), via ERFA eraLtp.
    # For each epoch we store the rotation matrix J2000 -> mean equator/equinox of date (row-major).
    ts = np.arange(0.0, PREC_T_MAX + PREC_DT / 2, PREC_DT)
    mats = []
    for t in ts:
        m = erfa.ltp(2000.0 + t)
        mats.append([round(float(x), 7) for x in m.flatten()])

    greek = dict(Alp="α", Bet="β", Gam="γ", Del="δ", Eps="ε", Zet="ζ", Eta="η", The="θ", Iot="ι", Kap="κ",
                 Lam="λ", Mu="μ", Nu="ν", Xi="ξ", Omi="ο", Pi="π", Rho="ρ", Sig="σ", Tau="τ", Ups="υ",
                 Phi="φ", Chi="χ", Psi="ψ", Ome="ω")

    def display_name(s: dict) -> str:
        if s["name"]:
            return s["name"]
        b = s["bayer"]
        if b and s["con"]:
            letter = b.rstrip("0123456789-")
            suffix = b[len(letter):].lstrip("-")
            if letter in greek:
                return f"{greek[letter]}{suffix} {s['con']}"
        if s["gl"].startswith("Gl "):  # Gliese catalogue, e.g. "Gl 710" -> "Gliese 710"
            return "Gliese " + s["gl"][3:].strip()
        return ""

    names = [dict(i=i, name=n) for i, s in enumerate(stars) if (n := display_name(s))]
    meta = dict(
        count=len(stars),
        faintCount=len(faint),
        stride=8,
        source="HYG v4.1 (CC BY-SA 4.0); Stellarium modern sky culture (CC BY-SA)",
        epoch=2000.0,
        hip=[s["hip"] for s in stars],
        noRv=[i for i, s in enumerate(stars) if not s["has_rv"]],
        noPlx=[i for i, s in enumerate(stars) if s["no_plx"]],
        gaiaRv=[i for i, s in enumerate(stars) if s["rv_src"] == "gaia"],
        names=names,
        constellations=constellations,
        precession=dict(model="Vondrak et al. 2011 (ERFA ltp)", t0=0.0, dt=PREC_DT, mats=mats),
    )
    (OUT / "meta.json").write_text(json.dumps(meta, separators=(",", ":")))
    # Pipeline-only data (not shipped to the browser): which faint stars lack a radial velocity.
    (CACHE / "faint_no_rv.json").write_text(json.dumps([i for i, s in enumerate(faint) if not s["has_rv"]]))

    print(f"faint stars: {len(faint)}  ({(OUT / 'stars_faint.pack').stat().st_size / 1e6:.2f} MB)")
    print(f"young O/B stars with an implausible RV (likely binary phase), RV dropped: {stats['young_rv_dropped']}")
    print(f"Gaia DR3 RVs available: {len(gaia_rv)}, used to fill gaps: {stats['gaia_rv']} (all stars)")
    main_no_rv = sum(1 for s in stars if not s["has_rv"])
    print(f"main file: {len(stars)} stars, still without RV: {main_no_rv} ({100 * main_no_rv / len(stars):.1f}%)")
    print(f"stars: {len(stars)}  (no RV: {stats['no_rv']}, motion dropped: {stats['fast']}, overrides: {stats['overrides']}, no parallax: {stats['no_plx']})")
    print(f"constellations: {len(constellations)}  segments: {sum(len(c['segs']) // 2 for c in constellations)}  missing: {missing}")
    print(f"stars.bin (cache): {len(buf) / 1e6:.2f} MB   meta.json: {(OUT / 'meta.json').stat().st_size / 1e6:.2f} MB")


if __name__ == "__main__":
    main()
