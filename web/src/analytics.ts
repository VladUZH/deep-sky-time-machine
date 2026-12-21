// Anonymous visit counting with Vercel Web Analytics (no cookies, no personal data).
//
// The free plan counts page views only (custom events need a paid plan), so each kind of interaction is sent
// once per visit as a virtual page, "/i/<name>": the dashboard's Pages panel then shows how many visits played
// time, opened a story, clicked a star, and so on. The app's own URL carries the view (time, latitude and
// longitude) in its query string; that is stripped, so no location ever reaches the analytics.
import { inject, pageview } from "@vercel/analytics";

const ON = import.meta.env.PROD && !new URLSearchParams(location.search).has("film");
const sent = new Set<string>(); // what reached the analytics
const asked = new Set<string>(); // what the app asked to count (before the script has loaded, too)

export function startAnalytics() {
  if (!ON) return;
  inject({
    mode: "production",
    disableAutoTrack: true, // the app rewrites its address several times a second; those are not new pages
    beforeSend: (e) => {
      if (e.type !== "pageview") return null;
      const u = new URL(e.url);
      if (sent.has(u.pathname)) return null; // each page and each interaction once per visit
      sent.add(u.pathname);
      return { ...e, url: u.origin + u.pathname };
    },
  });
  pageview({ route: "/", path: "/" });
  // Links we post carry "?from=reddit" and the like: counted as "/from/reddit", so we can see which posts people
  // came from (apps often hide the referrer). The app drops the tag when it rewrites its address.
  const from = (new URLSearchParams(location.search).get("from") ?? "").toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 24);
  if (from) pageview({ route: `/from/${from}`, path: `/from/${from}` });
}

/** Count that this visit did something ("play", "story/orion", ...). Only the first time per visit is sent. */
export function interaction(name: string) {
  if (!ON) return;
  const path = `/i/${name.replace(/[^a-z0-9/-]/gi, "").slice(0, 40)}`;
  if (asked.has(path)) return;
  asked.add(path);
  pageview({ route: path, path });
}
