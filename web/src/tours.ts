// Guided stories. Each step flies the camera to a target and carries time to a moment, with a caption.
// Text can be computed from the simulation itself (what has happened to a constellation by then).

export type Target =
  | { star: string }
  | { con: string } // constellation abbreviation, aimed at its centroid
  | { pole: true } // the celestial pole of the date (wanders with precession)
  | { galacticCenter: true }; // direction of the Galactic centre (swings as the Sun orbits)

export interface StoryContext {
  conName(abbr: string): string;
  /** Fraction of a constellation's line segments that no longer keep its shape (0 intact .. 1 gone). */
  deform(abbr: string): number;
  /** How many of a constellation's stars have died by time t. */
  dead(abbr: string, t: number): { dead: number; total: number };
  poleStar(): string;
  statShare(): number;
}

export interface Step {
  t: number; // years from now
  travel: number; // seconds to get there from the previous step
  target?: Target;
  fov?: number; // degrees
  title: string;
  text: string | ((c: StoryContext) => string);
  note?: string;
}

export interface Story {
  id: string;
  title: string;
  blurb: string;
  steps: Step[];
  frame?: "sky" | "earth";
  /** Step whose target should stand high on the meridian (default: the first). */
  anchor?: number;
}

export const STORIES: Story[] = [
  {
    id: "orion",
    title: "The fall of Orion",
    blurb: "The hunter's brightest stars are massive, and massive stars die young.",
    steps: [
      { t: 0, travel: 2.5, target: { con: "Ori" }, fov: 72, title: "Orion, tonight",
        text: "Betelgeuse, Rigel and the three belt stars are among the most massive stars you can see. They burn fast and will not last." },
      { t: 99_000, travel: 6, target: { star: "Betelgeuse" }, fov: 64, title: "100,000 years from now",
        text: "Betelgeuse, a red supergiant 20 times the Sun's mass, is burning helium in its core. That phase is nearly over.",
        note: "Published estimate: Joyce et al. 2020 (~100,000 years). Some studies argue it could be far sooner." },
      { t: 101_500, travel: 7, target: { star: "Betelgeuse" }, fov: 64, title: "Betelgeuse explodes",
        text: "For a few months it outshines the half Moon and casts shadows. Shown slowed down." },
      { t: 160_000, travel: 6, target: { con: "Ori" }, fov: 72, title: "A nebula where the shoulder was",
        text: "The blast wave sweeps up gas into a glowing shell that grows for tens of thousands of years." },
      { t: 760_000, travel: 8, target: { con: "Ori" }, fov: 72, title: "The belt breaks, then Rigel",
        text: "Alnilam, the middle of the belt, and then Rigel follow within a million years.",
        note: "Timings derived from published masses and ages; uncertain by tens of percent." },
      { t: 1_400_000, travel: 8, target: { con: "Ori" }, fov: 76, title: "Orion is gone",
        text: (c) => `Saiph, Alnitak and the rest go too. ${c.dead("Ori", 1_400_000).dead} of the ${c.dead("Ori", 1_400_000).total} stars that drew Orion have died.` },
    ],
  },
  {
    id: "pole",
    title: "A new pole star",
    blurb: "Earth's axis wobbles like a spinning top. Polaris is only a temporary guide.",
    steps: [
      { t: 0, travel: 2.5, target: { pole: true }, fov: 80, title: "Polaris marks north, for now",
        text: "Earth's axis points within a degree of Polaris. Sailors have steered by it for centuries." },
      { t: 4_000, travel: 6, target: { pole: true }, fov: 80, title: "The pole drifts away",
        text: (c) => `Earth's axis traces a slow circle every 26,000 years. In the year 6000 the pole star is ${c.poleStar()}.` },
      { t: 11_500, travel: 7, target: { pole: true }, fov: 80, title: "Vega takes over",
        text: (c) => `Around the year 13,500 the pole swings within about 6° of Vega, the brightest pole star of the whole cycle. Pole star now: ${c.poleStar()}.` },
      { t: 26_000, travel: 8, target: { pole: true }, fov: 80, title: "Full circle",
        text: (c) => `After one precession cycle the pole returns near Polaris, but the stars themselves have moved. Pole star now: ${c.poleStar()}.`,
        note: "Precession: Vondrák, Capitaine & Wallace (2011)." },
    ],
  },
  {
    id: "gliese710",
    title: "A visitor from the dark",
    blurb: "In 1.3 million years a small star passes through the Sun's comet cloud.",
    anchor: 2, // it sweeps across the sky at closest approach: make sure that moment is high in the sky
    steps: [
      { t: 0, travel: 2.5, target: { star: "Gliese 710" }, fov: 50, title: "Gliese 710, tonight",
        text: "A faint orange dwarf in Serpens, 62 light-years away, too dim to see without a telescope. It is heading our way." },
      { t: 1_200_000, travel: 8, target: { star: "Gliese 710" }, fov: 60, title: "1.2 million years from now",
        text: "Now only about five light-years away, it has brightened enough to see with the naked eye, and it is still coming." },
      { t: 1_294_000, travel: 12, target: { star: "Gliese 710" }, fov: 90, title: "Closest approach",
        text: "It passes about 10,700 times the Earth–Sun distance from us, inside the Oort cloud of comets, and shines at magnitude −3.",
        note: "Gaia DR3 astrometry, integrated through the Galaxy: 0.052 pc at 1.29 Myr." },
      { t: 1_400_000, travel: 8, target: { star: "Gliese 710" }, fov: 60, title: "And away again",
        text: "It recedes in the opposite part of the sky. Some of the comets it disturbed may fall towards the inner Solar System." },
    ],
  },
  {
    id: "galaxy",
    title: "Around the Galaxy",
    blurb: "The Sun orbits the Milky Way. In 100 million years the sky is a different place.",
    steps: [
      { t: 0, travel: 2.5, target: { galacticCenter: true }, fov: 110, title: "The heart of the Milky Way",
        text: "The Galactic centre lies behind the star clouds of Sagittarius, 26,000 light-years away. The Sun circles it at about 240 km/s." },
      { t: 10_000_000, travel: 9, target: { galacticCenter: true }, fov: 110, title: "10 million years",
        text: "Every star near the Sun is on its own orbit. The neighbours we know drift away; new ones arrive." },
      { t: 50_000_000, travel: 10, target: { galacticCenter: true }, fov: 110, title: "50 million years",
        text: (c) => `The Sun has travelled about a quarter of the way round. ${Math.round(c.statShare() * 100)}% of the bright stars are now statistical: today's catalogue cannot see who our neighbours will be.` },
      { t: 100_000_000, travel: 10, target: { galacticCenter: true }, fov: 110, title: "100 million years",
        text: "The Sun is almost halfway round the Galaxy, and its centre has swung far across the sky. Not one of tonight's stars is where we left it.",
        note: "Orbits: galpy, MWPotential2014. The Milky Way glow is a painted model." },
    ],
  },
];

export const ZODIAC: [string, string][] = [
  ["Ari", "Aries"], ["Tau", "Taurus"], ["Gem", "Gemini"], ["Cnc", "Cancer"], ["Leo", "Leo"], ["Vir", "Virgo"],
  ["Lib", "Libra"], ["Sco", "Scorpius"], ["Sgr", "Sagittarius"], ["Cap", "Capricornus"], ["Aqr", "Aquarius"], ["Psc", "Pisces"],
];

/** "Your star sign in a million years": built for one zodiac constellation. */
export function zodiacStory(abbr: string): Story {
  const name = ZODIAC.find(([a]) => a === abbr)?.[1] ?? abbr;
  // d: fraction of the figure's lines that no longer keep their shape. Nearby stars move fastest, so figures
  // made of close stars (Leo, Cassiopeia) distort early; distant ones (Taurus, Aries) hold together.
  const shape = (d: number, final = false) =>
    d < 0.2 ? "Its stars have barely moved: the figure is still easy to recognise."
    : d < 0.5 ? "It is bending out of shape as its nearer stars drift away."
    : final ? "Its stars have scattered: the figure has come apart."
    : "Its pattern is breaking up: some of its stars are close to us and move fast across the sky.";
  return {
    id: `zodiac-${abbr}`,
    title: `${name} in a million years`,
    blurb: "",
    steps: [
      { t: 0, travel: 2.5, target: { con: abbr }, fov: 70, title: `${name}, tonight`,
        text: "The constellations look eternal, but each star moves on its own path through the Galaxy." },
      { t: 50_000, travel: 6, target: { con: abbr }, fov: 70, title: "50,000 years from now", text: (c) => shape(c.deform(abbr)) },
      { t: 250_000, travel: 7, target: { con: abbr }, fov: 75, title: "250,000 years", text: (c) => shape(c.deform(abbr)) },
      { t: 1_000_000, travel: 8, target: { con: abbr }, fov: 80, title: "One million years",
        text: (c) => {
          const { dead, total } = c.dead(abbr, 1_000_000);
          const d = c.deform(abbr);
          return `${shape(d, true)}${dead ? ` ${dead} of its ${total} stars have died.` : ""}${d >= 0.5 ? ` No one would draw ${name} here any more.` : ""}`;
        } },
    ],
  };
}

export function storyById(id: string): Story | null {
  // Only the twelve signs: the id can come from a link, and the name ends up in a caption.
  if (id.startsWith("zodiac-")) return ZODIAC.some(([a]) => a === id.slice(7)) ? zodiacStory(id.slice(7)) : null;
  return STORIES.find((s) => s.id === id) ?? null;
}
