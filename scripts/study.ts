/**
 * npm run study — lifecycle, event study and signal study, computed from the
 * same responses the snapshot pulled (cache hits). Writes derived results only:
 * data/results/*.json and data/thresholds.json for Sentinel.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { Datasets, pool, seededShuffle, SAMPLE_SEED, type Token } from "./lib/datasets.js";
import { lifecycle, type Lifecycle } from "../engine/src/lifecycle.js";
import { studyEvent, windowReturn } from "../engine/src/eventStudy.js";
import { summarize, median, quantile, MIN_GROUP } from "../engine/src/stats.js";
import { addDays, daysBetween } from "../engine/src/dates.js";
import { firstDay, lastDay, pctChange, valueOnOrBefore, type DailySeries } from "../engine/src/series.js";

const ds = new Datasets();
const r4 = (x: number | null | undefined) => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x * 1e4) / 1e4);
const manifest = JSON.parse(readFileSync("data/snapshot-manifest.json", "utf8"));
const asOf = manifest.snapshotDate as string;

// ---------- Load ----------
const universe: Token[] = await ds.universe();
const price = new Map<string, DailySeries>();
const volume = new Map<string, DailySeries>();
await pool([...universe.map((t) => t.id), "solana"], ds.concurrency, async (id) => {
  const c = await ds.chart(id); if (c) { price.set(id, c.price); volume.set(id, c.volume); }
});
const sol = price.get("solana")!;
const selection = JSON.parse(readFileSync("data/deep-selection.json", "utf8"));

// ---------- 1. Lifecycle ----------
const MIN_DAYS = 14;
const lc = new Map<string, Lifecycle>();
for (const t of universe) {
  const s = price.get(t.id); if (!s || s.size < MIN_DAYS) continue;
  const l = lifecycle(s); if (l) lc.set(t.id, l);
}
const all = [...lc.values()];
const down90 = all.filter((l) => l.fromPeak <= -0.9).length;
const collapsed = all.filter((l) => l.collapseDay);
const stale = all.filter((l) => daysBetween(l.lastDay, asOf) > 7).length;
const peaksByMonth: Record<string, number> = {};
for (const l of all) peaksByMonth[l.peakDay.slice(0, 7)] = (peaksByMonth[l.peakDay.slice(0, 7)] ?? 0) + 1;
const fromPeakBands = [[-1.01, -0.99], [-0.99, -0.9], [-0.9, -0.75], [-0.75, -0.5], [-0.5, 0.0001]].map(([lo, hi]) => ({ from: lo, to: hi, n: all.filter((l) => l.fromPeak > lo! && l.fromPeak <= hi!).length }));
const lifecycleOut = {
  asOf, method: "Daily closing prices from CoinGecko. Peak = highest daily price. Collapse = first day after the peak at or below 10% of it. 'First price' is when CoinGecko's history starts, not the true launch.",
  universe: universe.length, withHistory: all.length, excludedShortHistory: universe.length - all.length,
  down90FromPeak: { n: down90, share: r4(down90 / all.length) },
  collapsed: { n: collapsed.length, share: r4(collapsed.length / all.length) },
  noPriceInLast7Days: stale,
  daysFirstToPeak: summarize(all.map((l) => l.daysFirstToPeak)),
  daysPeakToCollapse: summarize(collapsed.map((l) => l.daysPeakToCollapse!)),
  fromPeakBands, peaksByMonth,
  tokens: universe.filter((t) => lc.has(t.id)).map((t) => { const l = lc.get(t.id)!; return { id: t.id, symbol: t.symbol, name: t.name, mint: t.mint, firstDay: l.firstDay, peakDay: l.peakDay, collapseDay: l.collapseDay, lastDay: l.lastDay, fromPeak: r4(l.fromPeak) }; }),
};

// ---------- 2. Event study ----------
const reviewed = existsSync("scripts/categorise/categories.json");
const cats: { id: string; category: string; confidence: string }[] = JSON.parse(readFileSync(reviewed ? "scripts/categorise/categories.json" : "scripts/categorise/categories.agent.json", "utf8"));
const events: { id: string; slug: string; coingecko_id: string; date: string; event: string; source_url: string | null }[] = JSON.parse(readFileSync("scripts/categorise/events.json", "utf8"));
const catOf = new Map(cats.map((c) => [c.id, c.category]));
const seen = new Set<string>();
const rows = [];
for (const e of events) {
  const category = catOf.get(e.id) ?? "uncategorised";
  const key = `${e.coingecko_id}|${e.date}|${category}`;
  const duplicate = seen.has(key); seen.add(key);
  const s = price.get(e.coingecko_id);
  const inHistory = !!s && e.date >= (firstDay(s) ?? "9999") && e.date <= (lastDay(s) ?? "0000");
  const r = s && inHistory ? studyEvent(s, sol, e.date) : null;
  rows.push({ ...e, category, duplicate, inHistory, excluded: category === "price_milestone" || category === "background" || duplicate || !inHistory,
    after: r?.after.map((w) => ({ days: w.days, token: r4(w.token), sol: r4(w.benchmark), abnormal: r4(w.abnormal) })) ?? null,
    before7: r ? r4(r.before7.abnormal) : null });
}
const used = rows.filter((r) => !r.excluded);
const byCategory: Record<string, unknown> = {};
for (const c of [...new Set(used.map((r) => r.category))].sort()) {
  const g = used.filter((r) => r.category === c);
  const pick = (d: number) => g.map((r) => r.after!.find((w) => w.days === d)?.abnormal).filter((x): x is number => x !== null && x !== undefined);
  byCategory[c] = { n: g.length, after1: summarize(pick(1)), after7: summarize(pick(7)), after30: summarize(pick(30)), before7: summarize(g.map((r) => r.before7).filter((x): x is number => x !== null)), cases: g.map((r) => r.id) };
}
const eventOut = { asOf, categoriesReviewedByPerson: reviewed, method: "abnormal_n = P(t+n)/P(t) - S(t+n)/S(t), daily closes, S = SOL. Medians. Groups under 5 show cases, not a typical figure. Price milestones, duplicates and events outside the price history are excluded.", totalEvents: rows.length, used: used.length, byCategory, events: rows };

// ---------- 3. Signal study ----------
const LEAD = 7, WIN = 14;
/** A rule is handed to Sentinel only if its hit rate beats its false-alarm rate by at least this much. */
const MIN_SEPARATION = 0.25;
type Measure = { key: string; label: string; value: (id: string, end: string) => number | null; group: "all" | "deep" };
const meanBetween = (s: DailySeries, from: string, to: string) => { const v = [...s].filter(([d]) => d >= from && d <= to).map(([, x]) => x); return v.length >= 3 ? v.reduce((a, b) => a + b, 0) / v.length : null; };
const holders = new Map<string, DailySeries>();
const deepIds: string[] = [...new Set<string>([...selection.living, ...selection.sample])];
const mintOf = new Map(universe.map((t) => [t.id, t.mint]));
await pool(deepIds, ds.concurrency, async (id) => { const m = mintOf.get(id); if (m) { const o = await ds.onchain(m); if (o.holders.size) holders.set(id, o.holders); } });
const measures: Measure[] = [
  { key: "price_vs_sol_14d", label: "Price move against SOL over 14 days", group: "all", value: (id, end) => windowReturn(price.get(id)!, sol, addDays(end, -WIN), WIN).abnormal },
  { key: "from_peak_so_far", label: "Price compared with its highest price so far", group: "all", value: (id, end) => { const s = price.get(id)!; let pk = -Infinity; for (const [d, v] of s) if (d <= end && v > pk) pk = v; const p = valueOnOrBefore(s, end, 1); return p && pk > 0 ? p.value / pk - 1 : null; } },
  { key: "volume_trend_7d", label: "Trading volume, last 7 days against the 7 before", group: "all", value: (id, end) => { const s = volume.get(id); if (!s) return null; const a = meanBetween(s, addDays(end, -13), addDays(end, -7)); const b = meanBetween(s, addDays(end, -6), end); return a && b !== null && a > 0 ? b / a - 1 : null; } },
  { key: "holders_14d", label: "Holder count change over 14 days", group: "deep", value: (id, end) => { const h = holders.get(id); return h ? pctChange(h, end, WIN, 7) : null; } },
];
// Collapse windows: the 14 days ending 7 days before the collapse day.
const collapseWindows = [...lc].filter(([, l]) => l.collapseDay).map(([id, l]) => ({ id, end: addDays(l.collapseDay!, -LEAD) }));
// Control windows: 3 seeded random windows from tokens that never fell to 10% of their peak.
const controlWindows: { id: string; end: string }[] = [];
for (const [id, l] of [...lc].filter(([, l]) => !l.collapseDay).sort(([a], [b]) => a.localeCompare(b))) {
  const span = daysBetween(l.firstDay, l.lastDay) - WIN - 30; if (span < 1) continue;
  const offsets = seededShuffle(Array.from({ length: span }, (_, i) => i), SAMPLE_SEED + id.length).slice(0, 3);
  for (const o of offsets) controlWindows.push({ id, end: addDays(l.firstDay, WIN + o) });
}
const sampleSet = new Set<string>(selection.sample), livingSet = new Set<string>(selection.living);
function evaluate(m: Measure) {
  const cw = m.group === "deep" ? collapseWindows.filter((w) => sampleSet.has(w.id)) : collapseWindows;
  const kw = m.group === "deep" ? controlWindows.filter((w) => livingSet.has(w.id)) : controlWindows;
  const cv = cw.map((w) => m.value(w.id, w.end)).filter((x): x is number => x !== null && Number.isFinite(x));
  const kv = kw.map((w) => m.value(w.id, w.end)).filter((x): x is number => x !== null && Number.isFinite(x));
  let best = { threshold: null as number | null, direction: "below" as "below" | "above", hitRate: 0, falseAlarmRate: 0, score: -1 };
  if (cv.length >= MIN_GROUP && kv.length >= MIN_GROUP) {
    for (let q = 0.05; q <= 0.951; q += 0.05) {
      const thr = quantile([...cv, ...kv], q)!;
      for (const direction of ["below", "above"] as const) {
        const hit = (x: number) => (direction === "below" ? x <= thr : x >= thr);
        const h = cv.filter(hit).length / cv.length, f = kv.filter(hit).length / kv.length;
        if (h - f > best.score) best = { threshold: thr, direction, hitRate: h, falseAlarmRate: f, score: h - f };
      }
    }
  }
  return { key: m.key, label: m.label, population: m.group === "deep" ? "collapsed sample vs living tokens (on-chain holder history)" : "all tokens with price history",
    collapseWindows: cv.length, controlWindows: kv.length, collapseMedian: r4(median(cv)), controlMedian: r4(median(kv)),
    threshold: r4(best.threshold), direction: best.direction, hitRate: r4(best.hitRate), falseAlarmRate: r4(best.falseAlarmRate), separation: r4(best.score), enough: cv.length >= MIN_GROUP && kv.length >= MIN_GROUP };
}
const signals = measures.map(evaluate);
const signalOut = { asOf, method: `For each token that collapsed, the measure over the ${WIN} days ending ${LEAD} days before the collapse day, compared with 3 random ${WIN}-day windows from each token that never collapsed. The threshold is the one that best separates the two (hit rate minus false-alarm rate); both rates are published.`, leadDays: LEAD, windowDays: WIN, signals };

// ---------- Write ----------
mkdirSync("data/results", { recursive: true });
writeFileSync("data/results/lifecycle.json", JSON.stringify(lifecycleOut, null, 1));
writeFileSync("data/results/event-study.json", JSON.stringify(eventOut, null, 1));
writeFileSync("data/results/signals.json", JSON.stringify(signalOut, null, 1));
writeFileSync("data/thresholds.json", JSON.stringify({
  version: 1, asOf, source: "long-tail-ledger signal study (data/results/signals.json)", attribution: "Data provided by CoinGecko (https://www.coingecko.com/en/api)",
  leadDays: LEAD, windowDays: WIN,
  minSeparation: MIN_SEPARATION,
  notUsed: signals.filter((s) => !(s.enough && s.threshold !== null && (s.separation ?? 0) >= MIN_SEPARATION)).map((s) => ({ key: s.key, label: s.label, hitRate: s.hitRate, falseAlarmRate: s.falseAlarmRate, reason: !s.enough ? "too few cases" : "does not separate collapses from healthy tokens well enough" })),
  liquidity: "Not studied: CoinGecko liquidity events reach back only to late June 2026, after most collapses in the data. Sentinel reports recent removals as a fact without a threshold.",
  rules: Object.fromEntries(signals.filter((s) => s.enough && s.threshold !== null && (s.separation ?? 0) >= MIN_SEPARATION).map((s) => [s.key, { label: s.label, fireWhen: `${s.direction} ${s.threshold}`, threshold: s.threshold, direction: s.direction, hitRate: s.hitRate, falseAlarmRate: s.falseAlarmRate, cases: { collapsed: s.collapseWindows, control: s.controlWindows } }])),
}, null, 1));

console.log(JSON.stringify({ universe: universe.length, withHistory: all.length, down90: lifecycleOut.down90FromPeak, collapsed: lifecycleOut.collapsed, daysFirstToPeak: lifecycleOut.daysFirstToPeak.median, daysPeakToCollapse: lifecycleOut.daysPeakToCollapse.median, holdersSeries: holders.size, eventsUsed: used.length, categories: Object.fromEntries(Object.entries(byCategory).map(([k, v]: any) => [k, { n: v.n, med7: r4(v.after7.median), med30: r4(v.after30.median) }])), signals: signals.map((s) => ({ k: s.key, thr: s.threshold, dir: s.direction, hit: s.hitRate, fa: s.falseAlarmRate, n: [s.collapseWindows, s.controlWindows] })) }, null, 1));
