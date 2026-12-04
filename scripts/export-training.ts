/**
 * npm run export-training — tables for fitting a warning model to the study's signs.
 *
 * Reads the same cached responses as `npm run study` (run `npm run snapshot` first if the
 * cache is older than 24 hours) and writes derived values only, no prices or volumes, to
 * data/training/ (git-ignored):
 *
 *   study-windows.csv  the exact windows the signal study scored (reproduces thresholds.json)
 *   panel.csv          every token, one row every 7 days of its life until it collapses, with
 *                      what happened next, for training and testing split by token and by time
 *   tokens.csv         one row per token: lifecycle dates and which holder group it is in
 *   thresholds.json    copy of the current rules
 *   COLUMNS.md         what each column means
 *
 * Every series is cut at the study's snapshot date (data/snapshot-manifest.json).
 * Before writing, it recomputes each published rule's hit and false-alarm rate from
 * study-windows rows, writes the comparison to reproduction-check.txt, and stops if any
 * is more than 1 point (hit) or 2 points (false alarm) away from data/thresholds.json.
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { Datasets, pool, seededShuffle, SAMPLE_SEED, type Token } from "./lib/datasets.js";
import { lifecycle, type Lifecycle } from "../engine/src/lifecycle.js";
import { windowReturn } from "../engine/src/eventStudy.js";
import { addDays, daysBetween } from "../engine/src/dates.js";
import { pctChange, valueOnOrBefore, type DailySeries } from "../engine/src/series.js";

const OUT = "data/training";
const LEAD = 7, WIN = 14, STEP = 7, MIN_DAYS = 14;
const ds = new Datasets();
const r6 = (x: number | null | undefined) => (x === null || x === undefined || !Number.isFinite(x) ? "" : String(Math.round(x * 1e6) / 1e6));

// Cut every series at the study's snapshot date, so later days (and the random control
// windows that depend on each token's history length) match the published study.
const asOf: string = JSON.parse(readFileSync("data/snapshot-manifest.json", "utf8")).snapshotDate;
const upTo = (m: DailySeries): DailySeries => new Map([...m].filter(([d]) => d <= asOf));
const universe: Token[] = await ds.universe();
const price = new Map<string, DailySeries>();
const volume = new Map<string, DailySeries>();
await pool([...universe.map((t) => t.id), "solana"], ds.concurrency, async (id) => {
  const c = await ds.chart(id); if (c) { price.set(id, upTo(c.price)); volume.set(id, upTo(c.volume)); }
});
const sol = price.get("solana")!;
const selection = JSON.parse(readFileSync("data/deep-selection.json", "utf8"));
const sampleSet = new Set<string>(selection.sample), livingSet = new Set<string>(selection.living);
const mintOf = new Map(universe.map((t) => [t.id, t.mint]));
const holders = new Map<string, DailySeries>();
await pool([...new Set<string>([...selection.living, ...selection.sample])], ds.concurrency, async (id) => {
  const m = mintOf.get(id); if (m) { const o = await ds.onchain(m); if (o.holders.size) holders.set(id, upTo(o.holders)); }
});

const lc = new Map<string, Lifecycle>();
for (const t of universe) { const s = price.get(t.id); if (!s || s.size < MIN_DAYS) continue; const l = lifecycle(s); if (l) lc.set(t.id, l); }

// The four measures, exactly as in scripts/study.ts.
const meanBetween = (s: DailySeries, from: string, to: string) => { const v = [...s].filter(([d]) => d >= from && d <= to).map(([, x]) => x); return v.length >= 3 ? v.reduce((a, b) => a + b, 0) / v.length : null; };
const features = {
  price_vs_sol_14d: (id: string, end: string) => windowReturn(price.get(id)!, sol, addDays(end, -WIN), WIN).abnormal,
  from_peak_so_far: (id: string, end: string) => { const s = price.get(id)!; let pk = -Infinity; for (const [d, v] of s) if (d <= end && v > pk) pk = v; const p = valueOnOrBefore(s, end, 1); return p && pk > 0 ? p.value / pk - 1 : null; },
  volume_trend_7d: (id: string, end: string) => { const s = volume.get(id); if (!s) return null; const a = meanBetween(s, addDays(end, -13), addDays(end, -7)); const b = meanBetween(s, addDays(end, -6), end); return a && b !== null && a > 0 ? b / a - 1 : null; },
  holders_14d: (id: string, end: string) => { const h = holders.get(id); return h ? pctChange(h, end, WIN, 7) : null; },
};
type Key = keyof typeof features;
const KEYS = Object.keys(features) as Key[];
const featureRow = (id: string, end: string) => KEYS.map((k) => r6(features[k](id, end)));

// ---------- study-windows.csv (same windows and seed as the study) ----------
const collapseWindows = [...lc].filter(([, l]) => l.collapseDay).map(([id, l]) => ({ id, end: addDays(l.collapseDay!, -LEAD), label: 1 }));
const controlWindows: { id: string; end: string; label: number }[] = [];
for (const [id, l] of [...lc].filter(([, l]) => !l.collapseDay).sort(([a], [b]) => a.localeCompare(b))) {
  const span = daysBetween(l.firstDay, l.lastDay) - WIN - 30; if (span < 1) continue;
  const offsets = seededShuffle(Array.from({ length: span }, (_, i) => i), SAMPLE_SEED + id.length).slice(0, 3);
  for (const o of offsets) controlWindows.push({ id, end: addDays(l.firstDay, WIN + o), label: 0 });
}
const studyRows = [...collapseWindows, ...controlWindows].map((w) => {
  const holdersPop = w.label === 1 ? sampleSet.has(w.id) : livingSet.has(w.id);
  return { ...w, holdersPop, f: Object.fromEntries(KEYS.map((k) => [k, features[k](w.id, w.end)])) as Record<Key, number | null> };
});

// Self-check against the published rules.
const thresholds = JSON.parse(readFileSync("data/thresholds.json", "utf8"));
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
const checks: string[] = [];
for (const [key, rule] of Object.entries<any>(thresholds.rules)) {
  const rows = studyRows.filter((r) => (key === "holders_14d" ? r.holdersPop : true) && r.f[key as Key] !== null && Number.isFinite(r.f[key as Key]!));
  const fire = (x: number) => (rule.direction === "below" ? x <= rule.threshold : x >= rule.threshold);
  const pos = rows.filter((r) => r.label === 1), neg = rows.filter((r) => r.label === 0);
  const hit = r4(pos.filter((r) => fire(r.f[key as Key]!)).length / pos.length), fa = r4(neg.filter((r) => fire(r.f[key as Key]!)).length / neg.length);
  const ok = pos.length === rule.cases.collapsed && neg.length === rule.cases.control && Math.abs(hit - rule.hitRate) <= 0.0002 && Math.abs(fa - rule.falseAlarmRate) <= 0.0002;
  checks.push(`${ok ? "ok  " : "DIFF"} ${key}: hit ${hit} (published ${rule.hitRate}), false alarm ${fa} (published ${rule.falseAlarmRate}), cases ${pos.length}/${neg.length} (published ${rule.cases.collapsed}/${rule.cases.control})`);
}
console.log(checks.join("\n"));
// Small differences are expected when the data was fetched later than the study's snapshot:
// CoinGecko revises its most recent daily closes, which can move a token's collapse day or
// the length of its history. Anything beyond that means the code has drifted from the study.
const drift = (c: string) => { const m = c.match(/hit ([\d.]+) \(published ([\d.]+)\), false alarm ([\d.]+) \(published ([\d.]+)\)/); return !m || Math.abs(+m[1]! - +m[2]!) > 0.01 || Math.abs(+m[3]! - +m[4]!) > 0.02; };
if (checks.some(drift)) { console.error("Training export is too far from data/thresholds.json; nothing written."); process.exit(1); }

mkdirSync(OUT, { recursive: true });
writeFileSync(`${OUT}/reproduction-check.txt`, `Rates at the published thresholds, recomputed from study-windows.csv (data cut at ${asOf}),\nagainst data/thresholds.json. "DIFF" lines differ only because the data was fetched after the study.\n\n${checks.join("\n")}\n`);
const csv = (head: string[], rows: string[][]) => [head.join(","), ...rows.map((r) => r.join(","))].join("\n") + "\n";
writeFileSync(`${OUT}/study-windows.csv`, csv(
  ["token_id", "window_end", "label", "in_holders_population", ...KEYS],
  studyRows.map((r) => [r.id, r.end, String(r.label), r.holdersPop ? "1" : "0", ...KEYS.map((k) => r6(r.f[k]))]),
));

// ---------- panel.csv ----------
const panel: string[][] = [];
for (const [id, l] of [...lc].sort(([a], [b]) => a.localeCompare(b))) {
  const stop = l.collapseDay ?? addDays(l.lastDay, 1);
  for (let end = addDays(l.firstDay, WIN); end < stop && end <= l.lastDay; end = addDays(end, STEP)) {
    panel.push([id, end, String(daysBetween(l.firstDay, end)), ...featureRow(id, end),
      l.collapseDay ? String(daysBetween(end, l.collapseDay)) : "", String(daysBetween(end, l.lastDay))]);
  }
}
writeFileSync(`${OUT}/panel.csv`, csv(["token_id", "window_end", "age_days", ...KEYS, "days_to_collapse", "days_observed_after"], panel));

// ---------- tokens.csv ----------
const byId = new Map(universe.map((t) => [t.id, t]));
writeFileSync(`${OUT}/tokens.csv`, csv(
  ["token_id", "mint", "symbol", "first_day", "peak_day", "collapse_day", "last_day", "holders_group"],
  [...lc].sort(([a], [b]) => a.localeCompare(b)).map(([id, l]) => {
    const t = byId.get(id)!;
    const group = sampleSet.has(id) ? "collapsed_sample" : livingSet.has(id) ? "living" : "";
    return [id, t.mint ?? "", `"${(t.symbol ?? "").replace(/"/g, '""')}"`, l.firstDay, l.peakDay, l.collapseDay ?? "", l.lastDay, group];
  }),
));
copyFileSync("data/thresholds.json", `${OUT}/thresholds.json`);
copyFileSync("scripts/training-columns.md", `${OUT}/COLUMNS.md`);
console.log(`Wrote ${OUT}: study-windows ${studyRows.length} rows, panel ${panel.length} rows, tokens ${lc.size} rows.`);
