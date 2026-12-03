/**
 * Builds the website's summary from the published study files. Nothing here
 * calls CoinGecko: it only reads data/results/*.json, data/thresholds.json,
 * data/celebrity-coins.json, data/avoid-matches.json, data/deep-selection.json
 * and data/snapshot-manifest.json, and derives the figures the pages show.
 * Every number on the site comes from this function or from those files.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { daysBetween } from "../engine/src/dates.js";
import { MIN_GROUP, type Summary } from "../engine/src/stats.js";
import { replayTokens } from "./replay.js";
import { CATEGORIES, SAMPLE_SEED, SAMPLE_SIZE, SAMPLE_COLLAPSE_FROM } from "../scripts/lib/datasets.js";

export const SITE_URLS = {
  avoid: (slug: string) => `https://avoid.net/${encodeURIComponent(slug)}`,
  sentinel: (mint: string) => `https://avoid-sentinel-production.up.railway.app/#/?mint=${encodeURIComponent(mint)}`,
  sentinelHome: "https://avoid-sentinel-production.up.railway.app/",
  coingecko: (id: string) => `https://www.coingecko.com/en/coins/${encodeURIComponent(id)}`,
};

// ---------- Input shapes (as written by scripts/study.ts and scripts/snapshot.ts) ----------
export interface LifecycleToken { id: string; symbol: string; name: string; mint: string | null; firstDay: string; peakDay: string; collapseDay: string | null; lastDay: string; fromPeak: number }
export interface LifecycleFile {
  asOf: string; method: string; universe: number; withHistory: number; excludedShortHistory: number;
  down90FromPeak: { n: number; share: number }; collapsed: { n: number; share: number }; noPriceInLast7Days: number;
  daysFirstToPeak: Summary; daysPeakToCollapse: Summary; fromPeakBands: { from: number; to: number; n: number }[];
  peaksByMonth: Record<string, number>; tokens: LifecycleToken[];
}
export interface EventRow { id: string; slug: string; coingecko_id: string; date: string; event: string; source_url: string | null; category: string; duplicate: boolean; inHistory: boolean; excluded: boolean; after: { days: number; token: number | null; sol: number | null; abnormal: number | null }[] | null; before7: number | null }
export interface EventFile { asOf: string; categoriesReviewedByPerson: boolean; method: string; totalEvents: number; used: number; byCategory: Record<string, { n: number; after1: Summary; after7: Summary; after30: Summary; before7: Summary; cases: string[] }>; events: EventRow[] }
export interface SignalRow { key: string; label: string; population: string; collapseWindows: number; controlWindows: number; collapseMedian: number | null; controlMedian: number | null; threshold: number | null; direction: "below" | "above"; hitRate: number; falseAlarmRate: number; separation: number; enough: boolean }
export interface SignalFile { asOf: string; method: string; leadDays: number; windowDays: number; signals: SignalRow[] }
export interface ThresholdFile { asOf: string; leadDays: number; windowDays: number; minSeparation: number; notUsed: { key: string; label: string; hitRate: number; falseAlarmRate: number; reason: string }[]; liquidity: string; rules: Record<string, { threshold: number; direction: string; hitRate: number; falseAlarmRate: number }> }
export interface CelebrityFile { note: string; tokens: { coingecko_id: string; person: string; symbol: string; mint: string; avoid_slug: string | null; avoid_match?: string }[] }
export interface MatchFile { note: string; confirmed: { slug: string; entity: string; coingecko_id: string; mint: string; matched_by: string }[]; rejected: { slug: string; reason: string }[]; name_rejected: { slug: string; reason: string }[] }
export interface SelectionFile { rules: { living: string; sample: string }; living: string[]; collapsedEligible: number; sample: string[]; matched: string[] }
export interface Receipt { source: string; endpoint: string; url: string; fetchedAt: string; bodySha256: string }
export interface ManifestFile { snapshotDate: string; startedAt: string; finishedAt: string; coingeckoCallsThisRun: number | null; responses: number; fingerprint: string; note: string; receipts: Receipt[] }

export interface SurvivalFile {
  asOf: string; method: string;
  definitions: { leftLaunchStage: string; stillTrades: string; activelyTraded: string; notSupported: string };
  thresholds: { window: number; tradesMinVolume: number; activeMinVolume: number };
  population: { pumpFunCategory: number; withHistory: number; noHistory: number };
  evidence: { bondingCurveDex: string; deepSampleTokens: number; withPoolOutsideBondingCurve: number; onlyBondingCurve: number };
  horizons: { days: number; followed: number; trading: number; share: number | null; active: { followed: number; trading: number; share: number | null } }[];
  curve: { day: number; followed: number; trades: number | null; active: number | null }[];
}

export interface Inputs { lifecycle: LifecycleFile; events: EventFile; signals: SignalFile; thresholds: ThresholdFile; celebrities: CelebrityFile; matches: MatchFile; selection: SelectionFile; manifest: ManifestFile; survival: SurvivalFile }

/** The files the site publishes under /data/, relative to the repository root. */
export const PUBLISHED_FILES: Record<string, string> = {
  "results/lifecycle.json": "data/results/lifecycle.json",
  "results/event-study.json": "data/results/event-study.json",
  "results/signals.json": "data/results/signals.json",
  "thresholds.json": "data/thresholds.json",
  "celebrity-coins.json": "data/celebrity-coins.json",
  "avoid-matches.json": "data/avoid-matches.json",
  "deep-selection.json": "data/deep-selection.json",
  "results/pumpfun-survival.json": "data/results/pumpfun-survival.json",
  "snapshot-manifest.json": "data/snapshot-manifest.json",
};

export function loadInputs(root: string): Inputs {
  const read = (rel: string) => JSON.parse(readFileSync(join(root, rel), "utf8"));
  return {
    lifecycle: read("data/results/lifecycle.json"),
    events: read("data/results/event-study.json"),
    signals: read("data/results/signals.json"),
    thresholds: read("data/thresholds.json"),
    celebrities: read("data/celebrity-coins.json"),
    matches: read("data/avoid-matches.json"),
    selection: read("data/deep-selection.json"),
    manifest: read("data/snapshot-manifest.json"),
    survival: read("data/results/pumpfun-survival.json"),
  };
}

// ---------- Plain-language category names (text only; every figure comes from the study) ----------
export const CATEGORY_TEXT: Record<string, { label: string; about: string }> = {
  listing: { label: "Exchange listing or delisting", about: "A major exchange starts (or stops) trading the token, e.g. a Binance or Coinbase spot listing." },
  legal: { label: "Lawsuits and regulators", about: "Court cases, class actions, regulator statements or prosecutors acting on the token or its promoters." },
  team: { label: "Team or product news", about: "Something the team did: a product launch, a token burn, a partnership, tokens moved to market makers." },
  insider: { label: "Insider-buying reports", about: "Reports that wallets linked to the launch bought early or before an announcement." },
  hack: { label: "Hacks and hijacked accounts", about: "A drained treasury or a hijacked official social account." },
  exchange_warning: { label: "Exchange warning labels", about: "An exchange puts a caution or monitoring tag on the token." },
  promotion: { label: "Promotion by a famous name", about: "A public figure or well-known account launches or endorses the token." },
  other: { label: "Other news", about: "Events that fit none of the above, such as commentary, launches without an endorsement, or mixed news." },
  price_milestone: { label: "Price milestones (left out)", about: "All-time highs and lows. Left out because the price move is the event itself." },
  background: { label: "Background (left out)", about: "Context entries with no single dated event." },
};

// ---------- Small helpers ----------
const share = (n: number, d: number) => (d > 0 ? n / d : null);
/** Whole-percent text for a share in [0, 1]. */
export const pctText = (x: number | null | undefined) => (x === null || x === undefined || !Number.isFinite(x) ? "—" : `${Math.round(x * 100)}%`);
const countText = (n: number) => n.toLocaleString("en-US");

/** Every month from the earliest to the latest key (YYYY-MM), so gaps show as zero. */
export function monthRange(keys: string[]): string[] {
  const k = [...keys].sort();
  if (!k.length) return [];
  const out: string[] = [];
  let [y, m] = k[0]!.split("-").map(Number) as [number, number];
  const last = k[k.length - 1]!;
  for (;;) {
    const cur = `${y}-${String(m).padStart(2, "0")}`;
    out.push(cur);
    if (cur >= last) break;
    m++; if (m > 12) { m = 1; y++; }
  }
  return out;
}

export interface Bin { label: string; from: number; to: number; n: number }
/** Count values into [from, to] inclusive integer bins. */
export function histogram(values: number[], edges: [number, number, string][]): Bin[] {
  return edges.map(([from, to, label]) => ({ label, from, to, n: values.filter((v) => v >= from && v <= to).length }));
}

export const PEAK_BINS: [number, number, string][] = [
  [0, 0, "Same day"], [1, 1, "1 day"], [2, 3, "2–3 days"], [4, 7, "4–7 days"], [8, 14, "1–2 weeks"],
  [15, 30, "2–4 weeks"], [31, 90, "1–3 months"], [91, 365, "3–12 months"], [366, Number.MAX_SAFE_INTEGER, "Over a year"],
];

/**
 * Share of tokens that had collapsed within d days of their peak, for d = 0..maxDays.
 * Only tokens we could follow for at least d days after the peak (or that collapsed
 * within d days) count at day d, so recent peaks do not drag the curve down.
 */
export function collapseCurve(tokens: LifecycleToken[], maxDays: number): { day: number; share: number | null; followed: number }[] {
  const rows = tokens.map((t) => ({ toCollapse: t.collapseDay ? daysBetween(t.peakDay, t.collapseDay) : null, followed: daysBetween(t.peakDay, t.lastDay) }));
  const out = [];
  for (let d = 0; d <= maxDays; d++) {
    let hit = 0, n = 0;
    for (const r of rows) {
      if (r.toCollapse !== null && r.toCollapse <= d) { hit++; n++; }
      else if (r.followed >= d) n++;
    }
    out.push({ day: d, share: share(hit, n), followed: n });
  }
  return out;
}

const bandLabel = (b: { from: number; to: number }) => {
  const lo = Math.round(-b.to * 100), hi = Math.round(-b.from * 100);
  if (hi > 100) return `More than ${lo}% below`;
  if (lo <= 0) return `Less than ${hi}% below`;
  return `${lo}–${hi}% below`;
};

function receiptIndex(manifest: ManifestFile) {
  const chartOf = new Map<string, Receipt>(), avoidOf = new Map<string, Receipt>();
  for (const r of manifest.receipts) {
    const m = r.url.match(/\/coins\/([^/]+)\/market_chart/);
    if (r.endpoint === "coin_market_chart" && m) chartOf.set(decodeURIComponent(m[1]!), r);
    const a = r.url.match(/\/investigations\/([^/?]+)/);
    if (r.endpoint === "avoid_investigation" && a) avoidOf.set(decodeURIComponent(a[1]!), r);
  }
  return { chartOf, avoidOf };
}

// ---------- The summary ----------
export function buildSummary(inp: Inputs) {
  const { lifecycle: lc, events: ev, signals: sg, thresholds: th, celebrities: cc, matches, selection, manifest, survival } = inp;
  const { chartOf, avoidOf } = receiptIndex(manifest);
  const receipts: Record<string, Receipt> = {};
  const keepReceipt = (r: Receipt | undefined) => { if (!r) return null; const k = r.bodySha256.slice(0, 12); receipts[k] = r; return k; };

  // Lifecycle
  const peakDays = lc.tokens.map((t) => daysBetween(t.firstDay, t.peakDay));
  const curve = collapseCurve(lc.tokens, 365);
  const lifecycle = {
    method: lc.method, universe: lc.universe, withHistory: lc.withHistory, excludedShortHistory: lc.excludedShortHistory,
    collapsed: lc.collapsed, down90: lc.down90FromPeak, noPriceInLast7Days: lc.noPriceInLast7Days,
    daysFirstToPeak: lc.daysFirstToPeak, daysPeakToCollapse: lc.daysPeakToCollapse,
    peakHistogram: histogram(peakDays, PEAK_BINS),
    collapseCurve: curve,
    fromPeakBands: lc.fromPeakBands.map((b) => ({ ...b, label: bandLabel(b), share: share(b.n, lc.withHistory) })),
    peaksByMonth: monthRange(Object.keys(lc.peaksByMonth)).map((month) => ({ month, n: lc.peaksByMonth[month] ?? 0 })),
  };

  // Event study
  const eventById = new Map(ev.events.map((e) => [e.id, e]));
  const solReceipt = keepReceipt(chartOf.get("solana"));
  const nameOf = new Map(lc.tokens.map((t) => [t.id, t]));
  const caseOf = (e: EventRow) => ({
    id: e.id, date: e.date, event: e.event, source_url: e.source_url, slug: e.slug, coingecko_id: e.coingecko_id,
    symbol: nameOf.get(e.coingecko_id)?.symbol ?? null, name: nameOf.get(e.coingecko_id)?.name ?? null,
    after: Object.fromEntries((e.after ?? []).map((w) => [w.days, { token: w.token, sol: w.sol, abnormal: w.abnormal }])),
    before7: e.before7,
    receipts: [keepReceipt(chartOf.get(e.coingecko_id)), solReceipt, keepReceipt(avoidOf.get(e.slug))].filter(Boolean),
  });
  const categories = Object.entries(ev.byCategory).map(([key, g]) => ({
    key, label: CATEGORY_TEXT[key]?.label ?? key, about: CATEGORY_TEXT[key]?.about ?? "",
    n: g.n, enough: g.n >= MIN_GROUP, after1: g.after1, after7: g.after7, after30: g.after30, before7: g.before7,
    cases: g.cases.map((id) => eventById.get(id)).filter((e): e is EventRow => !!e).map(caseOf),
  })).sort((a, b) => b.n - a.n);
  const excl = ev.events.filter((e) => e.excluded);
  const events = {
    method: ev.method, totalEvents: ev.totalEvents, used: ev.used, minGroup: MIN_GROUP, categoriesReviewedByPerson: ev.categoriesReviewedByPerson,
    tokensCovered: new Set(ev.events.filter((e) => !e.excluded).map((e) => e.coingecko_id)).size,
    left: {
      price_milestone: excl.filter((e) => e.category === "price_milestone").length,
      background: excl.filter((e) => e.category === "background").length,
      duplicate: excl.filter((e) => e.duplicate && e.category !== "price_milestone" && e.category !== "background").length,
      outsideHistory: excl.filter((e) => !e.inHistory && !e.duplicate && e.category !== "price_milestone" && e.category !== "background").length,
    },
    categories,
    leftOutText: { price_milestone: CATEGORY_TEXT.price_milestone, background: CATEGORY_TEXT.background },
  };

  // Signals
  const signals = {
    method: sg.method, leadDays: sg.leadDays, windowDays: sg.windowDays, minSeparation: th.minSeparation, liquidity: th.liquidity,
    rows: sg.signals.map((s) => {
      const nu = th.notUsed.find((x) => x.key === s.key);
      return { ...s, phrase: signalPhrase(s.key, s.threshold, s.direction), usedBySentinel: !!th.rules[s.key], notUsedReason: nu?.reason ?? null };
    }),
  };

  // Celebrity coins
  const celebrities = cc.tokens.map((c) => {
    const t = nameOf.get(c.coingecko_id);
    const r = chartOf.get(c.coingecko_id);
    return {
      person: c.person, symbol: c.symbol.toUpperCase(), coingecko_id: c.coingecko_id, mint: c.mint,
      inStudy: !!t,
      notInStudyReason: t ? null : r ? "Price history too short to measure" : "Not in the study: CoinGecko did not list it in the Solana meme or pump.fun categories on the snapshot day",
      name: t?.name ?? null, firstDay: t?.firstDay ?? null, peakDay: t?.peakDay ?? null, collapseDay: t?.collapseDay ?? null, lastDay: t?.lastDay ?? null,
      daysToPeak: t ? daysBetween(t.firstDay, t.peakDay) : null,
      daysPeakToCollapse: t?.collapseDay ? daysBetween(t.peakDay, t.collapseDay) : null,
      fromPeak: t?.fromPeak ?? null,
      avoid: c.avoid_slug ? { slug: c.avoid_slug, url: SITE_URLS.avoid(c.avoid_slug), match: c.avoid_match ?? null } : null,
      sentinelUrl: SITE_URLS.sentinel(c.mint), coingeckoUrl: SITE_URLS.coingecko(c.coingecko_id),
      receipt: keepReceipt(r),
    };
  });
  const celebIn = celebrities.filter((c) => c.inStudy);
  const celebCollapsed = celebIn.filter((c) => c.collapseDay);
  const celebSummary = {
    note: cc.note, listed: celebrities.length, inStudy: celebIn.length, collapsed: celebCollapsed.length,
    medianDaysPeakToCollapse: medianOf(celebCollapsed.map((c) => c.daysPeakToCollapse!)),
    leastFromPeak: celebIn.length ? Math.max(...celebIn.map((c) => c.fromPeak!)) : null,
    withAvoidPage: celebrities.filter((c) => c.avoid).length,
  };

  // Method & receipts
  const byEndpoint = new Map<string, { source: string; endpoint: string; count: number; example: string }>();
  for (const r of manifest.receipts) {
    const k = `${r.source}|${r.endpoint}`;
    const e = byEndpoint.get(k) ?? { source: r.source, endpoint: r.endpoint, count: 0, example: r.url };
    e.count++; byEndpoint.set(k, e);
  }
  const method = {
    snapshot: { date: manifest.snapshotDate, startedAt: manifest.startedAt, finishedAt: manifest.finishedAt, coingeckoCalls: manifest.coingeckoCallsThisRun, responses: manifest.responses, fingerprint: manifest.fingerprint, note: manifest.note },
    endpoints: [...byEndpoint.values()].sort((a, b) => b.count - a.count),
    universe: { categories: [...CATEGORIES], tokens: lc.universe, withHistory: lc.withHistory, excludedShortHistory: lc.excludedShortHistory },
    deep: { rules: selection.rules, living: selection.living.length, sample: selection.sample.length, sampleSize: SAMPLE_SIZE, collapsedEligible: selection.collapsedEligible, matched: selection.matched.length, seed: SAMPLE_SEED, collapseFrom: SAMPLE_COLLAPSE_FROM },
    matches: { note: matches.note, confirmed: matches.confirmed.length, rejected: matches.rejected.length + matches.name_rejected.length },
    lifecycleMethod: lc.method, eventMethod: ev.method, signalMethod: sg.method, liquidity: th.liquidity,
    files: Object.keys(PUBLISHED_FILES).map((p) => `/data/${p}`),
  };

  const base = {
    asOf: lc.asOf,
    headline: { tokens: lc.withHistory, title: `What happens to Solana meme tokens: ${countText(lc.withHistory)} tokens, measured.` },
    lifecycle, events, signals, celebrities, celebSummary, method, receipts,
    survival,
    replay: replayTokens(inp),
    links: { sentinel: SITE_URLS.sentinelHome, repo: "https://github.com/Chadjective/long-tail-ledger", sentinelRepo: "https://github.com/Chadjective/avoid-sentinel", coingeckoApi: "https://www.coingecko.com/en/api", avoid: "https://avoid.net" },
  };
  return { ...base, findings: findings(base) };
}

function medianOf(v: number[]): number | null {
  const s = [...v].sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Threshold as a plain percentage, one decimal under 10%. */
export function thresholdText(x: number): string {
  const v = Math.abs(x) * 100;
  return `${v < 10 ? v.toFixed(1) : Math.round(v)}%`;
}

/** What it means, in words, when a sign fires. */
export function signalPhrase(key: string, threshold: number | null, direction: "below" | "above"): string {
  if (threshold === null) return "—";
  const t = thresholdText(threshold);
  if (direction === "below") {
    if (key === "price_vs_sol_14d") return `price fell ${t} or more against SOL over 14 days`;
    if (key === "from_peak_so_far") return `price ${t} or more below its highest so far`;
    if (key === "volume_trend_7d") return `trading volume in the last 7 days ${t} or more below the 7 days before`;
    if (key === "holders_14d") return `holder count fell ${t} or more over 14 days`;
  }
  return `${direction} ${threshold}`;
}

export interface Finding { key: string; route: string; text: string; detail: string }

type Base = {
  lifecycle: { withHistory: number; collapsed: { n: number; share: number }; daysFirstToPeak: Summary; daysPeakToCollapse: Summary; fromPeakBands: { n: number; label: string; share: number | null }[] };
  events: { used: number; totalEvents: number; categories: { label: string; n: number; enough: boolean; after30: Summary }[] };
  signals: { rows: (SignalRow & { usedBySentinel: boolean })[] };
  celebSummary: { inStudy: number; collapsed: number; medianDaysPeakToCollapse: number | null; leastFromPeak: number | null };
};

/** The headline findings, written from the computed figures. */
export function findings(s: Base): Finding[] {
  const out: Finding[] = [];
  const L = s.lifecycle;
  const worst = L.fromPeakBands[0];
  out.push({ key: "collapse", route: "lifecycle",
    text: `${countText(L.collapsed.n)} of ${countText(L.withHistory)} tokens (${pctText(L.collapsed.share)}) fell to a tenth of their peak price or lower.`,
    detail: worst ? `${countText(worst.n)} (${pctText(worst.share)}) are ${worst.label.toLowerCase()} their peak today.` : "" });
  out.push({ key: "peak", route: "lifecycle",
    text: `Half of them peaked within ${L.daysFirstToPeak.median} days of their first CoinGecko price.`,
    detail: `Three in four had peaked by day ${L.daysFirstToPeak.p75}.` });
  out.push({ key: "collapse-time", route: "lifecycle",
    text: `For tokens that collapsed, the typical (median) time from peak to collapse was ${L.daysPeakToCollapse.median} days.`,
    detail: `A quarter collapsed within ${L.daysPeakToCollapse.p25} days of peaking.` });
  const enough = s.events.categories.filter((c) => c.enough && c.after30.median !== null);
  const low = [...enough].sort((a, b) => a.after30.median! - b.after30.median!)[0];
  if (low) {
    const m = low.after30.median!;
    out.push({ key: "news", route: "news",
      text: `After ${low.label.toLowerCase()} (${low.n} events), the median token did ${pctText(Math.abs(m))} ${m < 0 ? "worse" : "better"} than SOL over the next 30 days.`,
      detail: `${s.events.used} of ${s.events.totalEvents} AVOID.NET events could be measured. Every group is small, so read these as cases, not rules.` });
  }
  const best = [...s.signals.rows].filter((r) => r.usedBySentinel).sort((a, b) => b.separation - a.separation)[0];
  if (best) {
    out.push({ key: "signs", route: "signs",
      text: `The clearest warning sign (${signalPhrase(best.key, best.threshold, best.direction)}) showed up a week before ${pctText(best.hitRate)} of collapses.`,
      detail: `It also showed up on ${pctText(best.falseAlarmRate)} of tokens that never collapsed.` });
  }
  const c = s.celebSummary;
  out.push({ key: "celebrity", route: "celebrity",
    text: `${c.collapsed === c.inStudy ? `All ${c.inStudy}` : `${c.collapsed} of the ${c.inStudy}`} celebrity coins in the study collapsed${c.medianDaysPeakToCollapse !== null ? `, half of them within ${Math.round(c.medianDaysPeakToCollapse)} days of peaking` : ""}.`,
    detail: c.leastFromPeak !== null ? `The one closest to its peak is still ${pctText(-c.leastFromPeak)} below it today.` : "" });
  return out;
}

export type SiteSummary = ReturnType<typeof buildSummary>;
