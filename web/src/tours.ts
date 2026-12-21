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
  /** GitHub username of a community author (built-in stories have none). */
  by?: string;
  /** Built-in stories: their place at the top of the list. */
  order?: number;
}

/**
 * The stories are files in web/stories/ (one JSON file each; see CONTRIBUTING.md), checked by
 * `npm run check-stories` and bundled at build time. A caption can quote the simulation through placeholders:
 *   {dead:Ori} / {total:Ori}  stars of a constellation that have died by the step's moment / that drew it
 *   {poleStar}                the pole star at that moment ("no bright star" if none)
 *   {statShare}               percentage of the bright stars that are statistical
 */
type StoryFile = Omit<Story, "steps"> & { steps: (Omit<Step, "text"> & { text: string })[] };
const files = import.meta.glob<StoryFile>(["../stories/*.json", "!../stories/story.schema.json"], { eager: true, import: "default" });

/** Fill a caption's placeholders from the simulation at the step's moment. */
function filled(text: string, t: number): Step["text"] {
  if (!/\{[a-zA-Z]+(:[A-Za-z]{3})?\}/.test(text)) return text;
  return (c) =>
    text.replace(/\{([a-zA-Z]+)(?::([A-Za-z]{3}))?\}/g, (all, key: string, con?: string) => {
      if (key === "dead" && con) return String(c.dead(con, t).dead);
      if (key === "total" && con) return String(c.dead(con, t).total);
      if (key === "poleStar") return c.poleStar();
      if (key === "statShare") return String(Math.round(c.statShare() * 100));
      return all;
    });
}

/** Built-in stories first (in their set order), then the community's, by title. */
export const STORIES: Story[] = Object.values(files)
  .filter((f) => Array.isArray(f.steps))
  .map((f) => ({ ...f, steps: f.steps.map((st) => ({ ...st, text: filled(st.text, st.t) })) }))
  .sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9) || a.title.localeCompare(b.title));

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
