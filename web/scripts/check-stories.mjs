// Checks every story in web/stories/ before it can be merged: run `npm run check-stories`.
// It checks the format (story.schema.json), and that every star and constellation named actually exists in
// the catalogue the app ships with, so a story can never point the camera at nothing.
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const web = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(web, "stories");
const meta = JSON.parse(readFileSync(join(web, "public/data/meta.json"), "utf8"));
const stars = new Set(meta.names.map((n) => n.name));
const cons = new Set(meta.constellations.map((c) => c.abbr));
const schema = JSON.parse(readFileSync(join(dir, "story.schema.json"), "utf8"));

const errors = [];
const seen = new Map();
const files = readdirSync(dir).filter((f) => f.endsWith(".json") && f !== "story.schema.json").sort();

/** A small checker for exactly the parts of JSON Schema that story.schema.json uses. */
function check(v, s, path, out) {
  if (s.oneOf) {
    const ok = s.oneOf.filter((alt) => { const e = []; check(v, alt, path, e); return !e.length; });
    if (ok.length !== 1) out.push(`${path}: must be exactly one of ${s.oneOf.map((a) => `{ "${a.required[0]}": … }`).join(", ")}`);
    return;
  }
  if (s.const !== undefined && v !== s.const) return out.push(`${path}: must be ${JSON.stringify(s.const)}`);
  if (s.enum && !s.enum.includes(v)) return out.push(`${path}: must be one of ${s.enum.map((x) => JSON.stringify(x)).join(", ")}`);
  const type = Array.isArray(v) ? "array" : v === null ? "null" : Number.isInteger(v) ? "integer" : typeof v;
  if (s.type && !(s.type === type || (s.type === "number" && type === "integer"))) return out.push(`${path}: must be ${s.type === "integer" ? "a whole number" : `a ${s.type}`}`);
  if (type === "string") {
    if (s.minLength !== undefined && v.length < s.minLength) out.push(`${path}: at least ${s.minLength} characters`);
    if (s.maxLength !== undefined && v.length > s.maxLength) out.push(`${path}: at most ${s.maxLength} characters (now ${v.length})`);
    if (s.pattern && !new RegExp(s.pattern).test(v)) out.push(`${path}: "${v}" is not in the expected form (${s.description ?? s.pattern})`);
  }
  if (type === "number" || type === "integer") {
    if (s.minimum !== undefined && v < s.minimum) out.push(`${path}: at least ${s.minimum}`);
    if (s.maximum !== undefined && v > s.maximum) out.push(`${path}: at most ${s.maximum}`);
  }
  if (type === "array") {
    if (s.minItems !== undefined && v.length < s.minItems) out.push(`${path}: at least ${s.minItems} items`);
    if (s.maxItems !== undefined && v.length > s.maxItems) out.push(`${path}: at most ${s.maxItems} items`);
    if (s.items) v.forEach((x, i) => check(x, s.items, `${path}[${i}]`, out));
  }
  if (type === "object") {
    for (const k of s.required ?? []) if (!(k in v)) out.push(`${path}: "${k}" is missing`);
    for (const [k, x] of Object.entries(v)) {
      if (s.properties?.[k]) check(x, s.properties[k], `${path}.${k}`, out);
      else if (s.additionalProperties === false) out.push(`${path}: unknown field "${k}"`);
    }
  }
}

for (const f of files) {
  const out = [];
  let st;
  try {
    st = JSON.parse(readFileSync(join(dir, f), "utf8"));
  } catch (e) {
    errors.push(`${f}: not valid JSON (${e.message})`);
    continue;
  }
  check(st, schema, "story", out);
  // The checks beyond the format run anyway, so every problem is reported at once.
  if (st && typeof st === "object" && !Array.isArray(st)) {
    const id = typeof st.id === "string" ? st.id : "";
    if (`${id}.json` !== f) out.push(`story.id: must match the file name ("${f.replace(/\.json$/, "")}")`);
    if (seen.has(id)) out.push(`story.id: "${id}" is already used by ${seen.get(id)}`);
    if (id.startsWith("zodiac")) out.push(`story.id: ids starting with "zodiac" are reserved`);
    seen.set(id, f);
    if (st.order === undefined && !st.by) out.push(`story.by: add your GitHub username, so the story is credited to you`);
    if (st.order !== undefined && st.by) out.push(`story.order: only built-in stories have an order`);
    const steps = Array.isArray(st.steps) ? st.steps : [];
    if (st.anchor !== undefined && st.anchor >= steps.length) out.push(`story.anchor: there is no step ${st.anchor}`);
    steps.forEach((s, i) => {
      if (!s || typeof s !== "object") return;
      const p = `story.steps[${i}]`;
      if (s.target?.star && !stars.has(s.target.star))
        out.push(`${p}.target.star: no star called "${s.target.star}" in the catalogue (names are as in the app's labels, e.g. "Betelgeuse", "Gliese 710", "Rigil Kentaurus")`);
      if (s.target?.con && !cons.has(s.target.con)) out.push(`${p}.target.con: "${s.target.con}" is not a constellation abbreviation (e.g. "Ori", "UMa", "Cru")`);
      for (const k of ["title", "text", "note"]) {
        const v = s[k];
        if (typeof v !== "string") continue;
        if (/[<>]/.test(v)) out.push(`${p}.${k}: plain text only (no < or >)`);
        for (const m of v.matchAll(/\{([^}]*)\}/g)) {
          const [key, con] = m[1].split(":");
          const okKey = ["dead", "total"].includes(key) ? cons.has(con) : ["poleStar", "statShare"].includes(key) && con === undefined;
          if (!okKey || k !== "text") out.push(`${p}.${k}: unknown placeholder {${m[1]}} (allowed in text: {dead:Ori}, {total:Ori}, {poleStar}, {statShare})`);
        }
      }
    });
    for (const k of ["title", "blurb"]) if (typeof st[k] === "string" && /[<>]/.test(st[k])) out.push(`story.${k}: plain text only (no < or >)`);
  }
  for (const e of out) errors.push(`${f}: ${e}`);
}

if (errors.length) {
  console.error(`Stories: ${errors.length} problem${errors.length > 1 ? "s" : ""}\n` + errors.map((e) => `  ✗ ${e}`).join("\n"));
  process.exit(1);
}
console.log(`Stories: all ${files.length} look good (${files.map((f) => f.replace(/\.json$/, "")).join(", ")})`);
