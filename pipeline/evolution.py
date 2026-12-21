"""A deliberately simple stellar evolution model for the sky time machine (M3).

For every star we estimate, from its colour, absolute magnitude and spectral type:
  * its effective temperature, luminosity and mass,
  * where it is in its life (main sequence, giant, supergiant, white dwarf),
  * when it leaves the main sequence (it then swells into a giant or supergiant: redder, and for most
    stars brighter), and when it dies: as a supernova if its initial mass is >= 8 solar masses,
    otherwise it sheds its envelope and fades to a white dwarf, invisible at these distances.

Individual stellar ages are poorly known, so where the data cannot pin a star's age down we draw it
(deterministically, per star) from what its position on the HR diagram allows. Every death time is
therefore an estimate, uncertain by tens of percent, and the app says so.

Sources for the relations used:
  * Bolometric corrections: Flower (1996) with the corrected coefficients of Torres (2010).
  * Main-sequence mass-luminosity relation: standard piecewise power laws (e.g. Duric 2004).
  * Lifetimes: interpolated from the total lifetimes of solar-metallicity stellar models
    (Schaller et al. 1992; Ekström et al. 2012), to about 10-20%.
  * Supernova peak brightness: type II-P plateau, M_V ~ -17 (Richardson et al. 2014).
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass

import numpy as np

NEVER = 1e12  # years: "does not happen in any time range we show"
SN_MASS = 8.0
SN_PEAK_ABSMAG = -17.0

# Total stellar lifetime [yr] vs initial mass [Msun], solar metallicity (Schaller 1992 / Ekstrom 2012).
_LIFE_M = np.array([0.8, 1.0, 1.5, 2.0, 3.0, 5.0, 7.0, 9.0, 12.0, 15.0, 20.0, 25.0, 40.0, 60.0, 120.0])
_LIFE_T = np.array([25e9, 10e9, 2.9e9, 1.2e9, 3.5e8, 1.0e8, 5.0e7, 3.0e7, 1.8e7, 1.3e7, 9.0e6, 7.5e6, 5.0e6, 4.0e6, 3.0e6])
POST_MS_FRACTION = 0.10  # giant/supergiant phases last ~10% of the main-sequence life

# Effective temperature by spectral type (dwarfs), Pecaut & Mamajek (2013)-like values.
_SP_T = {
    "O": [(5, 42000), (7, 37000), (9, 33000)],
    "B": [(0, 31000), (2, 20600), (5, 15700), (8, 12500)],
    "A": [(0, 9700), (2, 8840), (5, 8080), (7, 7800)],
    "F": [(0, 7220), (2, 6810), (5, 6510), (8, 6170)],
    "G": [(0, 5920), (2, 5770), (5, 5660), (8, 5490)],
    "K": [(0, 5280), (2, 5040), (5, 4450), (7, 4050)],
    "M": [(0, 3850), (2, 3560), (4, 3210), (6, 2850)],
}
_SPECT_RE = re.compile(r"^\s*([OBAFGKM])\s*(\d(?:\.\d)?)?:?\s*((?:Ia|Iab|Ib|III|II|IV|VI|V|I)?)")


def bolometric_correction(teff: float) -> float:
    x = math.log10(teff)
    if x < 3.70:
        c = [-0.190537291496456e5, 0.155144866764412e5, -0.421278819301717e4, 0.381476328422343e3]
    elif x < 3.90:
        c = [-0.370510203809015e5, 0.385672629965804e5, -0.150651486316025e5, 0.261724637119416e4, -0.170623810323864e3]
    else:
        c = [-0.118115450538963e6, 0.137145973583929e6, -0.636233812100225e5, 0.147412923562646e5,
             -0.170587278406872e4, 0.788731721804990e2]
    return sum(ci * x ** i for i, ci in enumerate(c))


def teff_from_bv(bv: float) -> float:
    bv = min(max(bv, -0.35), 2.0)
    return 4600 * (1 / (0.92 * bv + 1.7) + 1 / (0.92 * bv + 0.62))


def parse_spect(sp: str):
    """(Teff from type or None, luminosity class or '')."""
    m = _SPECT_RE.match(sp or "")
    if not m:
        return None, ""
    letter, sub, lum = m.group(1), m.group(2), m.group(3)
    table = _SP_T[letter]
    s = float(sub) if sub else table[len(table) // 2][0]
    xs, ts = [p[0] for p in table], [p[1] for p in table]
    teff = float(np.interp(s, xs, ts))
    if lum.startswith("I") and lum not in ("IV",) and letter in "GKM":
        teff *= 0.93  # giants and supergiants are a little cooler than dwarfs of the same type
    return teff, lum


def lifetime(mass: float) -> float:
    return float(np.exp(np.interp(np.log(max(mass, 0.8)), np.log(_LIFE_M), np.log(_LIFE_T))))


def ms_luminosity(mass: float) -> float:
    if mass < 0.43:
        return 0.23 * mass ** 2.3
    if mass < 2:
        return mass ** 4
    if mass < 55:
        return 1.4 * mass ** 3.5
    return 32000 * mass


def ms_mass(lum: float) -> float:
    if lum < 0.23 * 0.43 ** 2.3:
        return (lum / 0.23) ** (1 / 2.3)
    if lum < 16:
        return lum ** 0.25
    if lum < 1.4 * 55 ** 3.5:
        return (lum / 1.4) ** (1 / 3.5)
    return lum / 32000


def ms_absmag_at(bv: float) -> float:
    """Approximate main-sequence absolute V magnitude at a given B-V (for classifying unlabelled stars)."""
    pts = [(-0.30, -4.0), (-0.20, -1.6), (0.0, 0.6), (0.3, 2.6), (0.6, 4.4), (0.8, 5.9), (1.0, 6.7), (1.4, 9.0), (1.8, 12.5)]
    return float(np.interp(bv, [p[0] for p in pts], [p[1] for p in pts]))


@dataclass
class Evolution:
    mass: float
    stage: str          # "ms", "giant", "supergiant", "wd", "unknown"
    t_post: float       # years from now when it leaves the main sequence (<= 0: already has)
    t_death: float      # years from now when it dies
    dmag_post: float    # change in absolute V magnitude once evolved (negative = brighter)
    bv_post: float      # B-V once evolved
    supernova: bool


def evolve(absmag: float, bv: float, spect: str, u: float) -> Evolution:
    """u: a per-star uniform random number in [0, 1) used where the age is not constrained by the data."""
    sp_teff, lum_class = parse_spect(spect)
    teff = sp_teff if sp_teff and (bv is None or bv < 0.2 or sp_teff < 8000) else teff_from_bv(bv)
    if not (absmag < 30):
        return Evolution(1, "unknown", NEVER, NEVER, 0, bv, False)
    bc = bolometric_correction(teff)
    lum = 10 ** (-0.4 * (absmag + bc - 4.74))

    if (spect or "").startswith("D") or absmag > ms_absmag_at(bv) + 4:
        return Evolution(0.6, "wd", NEVER, NEVER, 0, bv, False)

    if lum_class in ("Ia", "Iab", "Ib", "I") or absmag < -4.5:
        stage = "supergiant"
    elif teff > 10000 and lum_class in ("II", "III"):
        # A hot "giant" (B II-III) is a massive star near the end of its main sequence, not a red giant.
        stage = "ms"
        lum_class = "IV"
    elif lum_class in ("II", "III") or (not lum_class and absmag < ms_absmag_at(bv) - 1.8 and bv > 0.5):
        stage = "giant"
    else:
        stage = "ms"

    if stage == "ms":
        # Hot stars: mass from temperature and from luminosity; the smaller is more robust (luminosity
        # overshoots for fast rotators and stars late in their main-sequence life).
        m_teff = (teff / 5772) ** (1 / 0.6) if teff > 7000 else ms_mass(lum)
        mass = min(ms_mass(lum), m_teff)
        life = lifetime(mass)
        t_ms = life * (1 - POST_MS_FRACTION)
        # How far along the main sequence: a star brightens by ~2.5x over its main-sequence life, so
        # compare its luminosity with a zero-age star of the same temperature; where that is uninformative
        # (cool, slowly evolving stars) draw it.
        lzams = ms_luminosity(m_teff)
        frac = math.log(max(lum / lzams, 1.0)) / math.log(2.5) if teff > 7000 else u
        if lum_class == "IV":
            frac = 0.9 + 0.1 * u
        frac = min(max(frac, 0.02), 0.98)
        t_post = (1 - frac) * t_ms
        t_death = t_post + life * POST_MS_FRACTION
        if mass >= SN_MASS:  # becomes a red supergiant, about as luminous
            bv_post, l_post = 1.75, lum * 1.5
        else:  # becomes a red giant
            bv_post, l_post = 1.15, max(lum * 3, 60 * mass)
        dmag = -2.5 * math.log10(l_post / lum) + bc - bolometric_correction(teff_from_bv(bv_post))
        return Evolution(mass, stage, t_post, t_death, dmag, bv_post, mass >= SN_MASS)

    if stage == "supergiant":
        mass = (lum / 3) ** (1 / 3.5)
        life = lifetime(mass)
        t_death = u * POST_MS_FRACTION * life
        sn = mass >= SN_MASS
        if bv < 1.0:  # blue/yellow supergiant: will cross to the red before it dies
            bv_post = 1.75
            dmag = bc - bolometric_correction(teff_from_bv(bv_post))
            return Evolution(mass, stage, 0.3 * t_death, t_death, dmag, bv_post, sn)
        return Evolution(mass, stage, NEVER, t_death, 0.0, bv, sn)

    # Giants: ~1-5 solar masses, somewhere in their (comparatively long) giant phases.
    mass = min(max((lum / 60) ** 0.4, 0.9), 7.0)
    life = lifetime(mass)
    t_death = u * 0.12 * life
    return Evolution(mass, stage, NEVER, t_death, 0.0, bv, False)


def star_u(key: int, salt: int = 0) -> float:
    """Deterministic per-star uniform number (stable across pipeline runs)."""
    x = (key * 2654435761 + salt * 40503 + 12345) & 0xFFFFFFFF
    x ^= x >> 16
    x = (x * 0x45D9F3B) & 0xFFFFFFFF
    x ^= x >> 16
    return x / 2 ** 32


# ---------------------------------------------------------------------------------------------------
# Famous stars: published estimates replace the model's draws.
#
#   t_death       years from now (central value);  lo / hi: the published (or derived) range
#   t_post        when it leaves the main sequence / turns into a red supergiant (None: keep as is)
#   red           True: becomes a red supergiant before dying
#   sn            fate: True supernova, False white dwarf
#   basis         "published" when a paper states the time to explosion directly; "derived" when it is
#                 the model lifetime for the published mass minus the published age
#   ref           short citation shown in the app
#
# Remaining lifetimes are uncertain by tens of percent at best; the app shows the range.
FAMOUS = {
    27989: dict(name="Betelgeuse", t_death=1.0e5, lo=1e3, hi=1.5e5, t_post=None, red=False, sn=True, basis="published",
                ref="Joyce et al. 2020 (core helium burning, ~100,000 yr); Saio et al. 2023 argue it could be far sooner"),
    80763: dict(name="Antares", t_death=1.2e6, lo=1.0e6, hi=1.4e6, t_post=None, red=False, sn=True, basis="published",
                ref="Neuhäuser et al. 2022: 1.0–1.4 Myr until core collapse (15–16 solar masses)"),
    24436: dict(name="Rigel", t_death=7e5, lo=2e5, hi=1.7e6, t_post=3e5, red=True, sn=True, basis="derived",
                ref="~20 solar masses, age 8 ± 1 Myr (published estimates vary); expected type II supernova"),
    102098: dict(name="Deneb", t_death=1.5e6, lo=5e5, hi=3e6, t_post=6e5, red=True, sn=True, basis="derived",
                 ref="19 ± 4 solar masses (Schiller & Przybilla 2008), recently left the main sequence; 'a few million years'"),
    65474: dict(name="Spica", t_death=3e6, lo=1.5e6, hi=7.5e6, t_post=1.5e6, red=True, sn=True, basis="derived",
                ref="Spica A: 11.4 solar masses, age 12.5 ± 1 Myr, near the end of its main sequence (Tkachenko et al. 2016)"),
    62434: dict(name="Mimosa", t_death=2.5e6, lo=7e5, hi=3.8e6, t_post=1.2e6, red=True, sn=True, basis="derived",
                ref="14.5 solar masses, age 9.7–12.8 Myr from asteroseismology (Cotton et al. 2022)"),
    60718: dict(name="Acrux", t_death=2.5e6, lo=5e5, hi=4.5e6, t_post=1.3e6, red=True, sn=True, basis="derived",
                ref="Acrux Aa: 17.2 ± 1.2 solar masses, age 7–11 Myr"),
    68702: dict(name="Hadar", t_death=6e6, lo=4e6, hi=8e6, t_post=4e6, red=True, sn=True, basis="derived",
                ref="Twin 10.7 and 10.3 solar-mass stars, age 14.1 ± 0.6 Myr (interferometric and spectroscopic orbit, A&A 2006)"),
    26311: dict(name="Alnilam", t_death=4e5, lo=5e4, hi=1e6, t_post=None, red=False, sn=True, basis="derived",
                ref="Initial ~41 solar masses, age ~5.7 Myr (Orion OB1); too massive to become a red supergiant"),
    26727: dict(name="Alnitak", t_death=1.2e6, lo=5e5, hi=2e6, t_post=9e5, red=True, sn=True, basis="derived",
                ref="Alnitak Aa: 33 ± 10 solar masses, age ~6.4 Myr (Hummel et al. 2013); red supergiant in ~1 Myr, then supernova"),
    27366: dict(name="Saiph", t_death=1.0e6, lo=1e5, hi=2e6, t_post=5e5, red=True, sn=True, basis="derived",
                ref="15.5 solar masses at 11 Myr, or 28 solar masses at 6 Myr (studies disagree); expected supernova"),
    25930: dict(name="Mintaka", t_death=3.3e6, lo=2e6, hi=5e6, t_post=2.4e6, red=True, sn=True, basis="derived",
                ref="Mintaka Aa1: ~22 solar masses at an age of ~5 Myr (A&A 2023 study of δ Ori; age from Caballero & Solano 2008)"),
    39429: dict(name="Naos", t_death=9e5, lo=3e5, hi=1.5e6, t_post=None, red=False, sn=True, basis="derived",
                ref="~56 solar masses, age ~3.2 Myr (2017 runaway-star study); one of the hottest naked-eye stars"),
    39953: dict(name="γ² Velorum", t_death=3e5, lo=3e4, hi=5e5, t_post=None, red=False, sn=True, basis="derived",
                ref="Wolf-Rayet star WR 11 (~9 solar masses now, ~35 at birth); the Wolf-Rayet phase lasts a few 100,000 yr; type Ib supernova expected"),
    25336: dict(name="Bellatrix", t_death=9e6, lo=7e6, hi=1.2e7, t_post=7e6, red=True, sn=False, basis="derived",
                ref="8.4–8.6 solar masses, right at the supernova threshold; core hydrogen runs out in ~7 Myr. Fate uncertain; white dwarf shown"),
    30438: dict(name="Canopus", t_death=3e6, lo=1e6, hi=5e6, t_post=None, red=False, sn=False, basis="derived",
                ref="~9–10 solar masses, age 25–34 Myr; most studies expect a massive white dwarf, a supernova is not excluded"),
}


def apply_famous(hip: int, e: Evolution, bv_now: float, absmag: float, spect: str) -> Evolution:
    """Replace the model's timeline with the published one for famous stars (see FAMOUS)."""
    f = FAMOUS.get(hip)
    if not f:
        return e
    t_post = f["t_post"] if f["t_post"] is not None else NEVER
    if f["red"] and bv_now < 1.2:
        sp_teff, _ = parse_spect(spect)
        teff = sp_teff or teff_from_bv(bv_now)
        bv_post = 1.75
        dmag = bolometric_correction(teff) - bolometric_correction(teff_from_bv(bv_post))
    else:
        bv_post, dmag = bv_now, 0.0
        if f["t_post"] is None:
            t_post = NEVER
    return Evolution(e.mass, e.stage, t_post, f["t_death"], dmag, bv_post, f["sn"])
