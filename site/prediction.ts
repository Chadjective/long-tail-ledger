/**
 * A prediction recorded on Solana before its outcome is known, and how it is checked.
 *
 * Cohort: the study's tokens that had not collapsed by the snapshot (3 Dec 2026).
 * Baseline: the last full UTC day before recording. A token that collapsed between the
 * snapshot and the baseline, or has no close in the 7 days up to it, is left out and listed.
 * Each remaining token gets a chance of collapsing within 14 and 30 days: the study's own
 * measured rate for tokens of the same age band and the same distance below their peak.
 * The expected count is the sum of those chances; the range is the central 80% of the exact
 * distribution of the count (tokens treated as independent).
 *
 * "Collapse": a daily close at or below 10% of the highest daily close up to that day.
 */
import type { DailySeries } from "../engine/src/series.js";

export const COLLAPSE = 0.1;
export const STALE_DAYS = 7;
export const HORIZONS = [14, 30] as const;
export const FROM_PEAK_BANDS: [number, number][] = [[-0.9, -0.75], [-0.75, -0.5], [-0.5, -0.25], [-0.25, 0.0001]];
export const AGE_BANDS: [number, number][] = [[0, 180], [180, 365], [365, 1e9]];

const DAY = 86_400_000;
export const addDays = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * DAY).toISOString().slice(0, 10);
const between = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

export interface RateCell { n: number; collapsed: number; rate: number }
export type RateTable = Record<string, Record<string, Record<string, RateCell>>>;
export const bandKey = (b: [number, number]) => `${b[0]}..${b[1]}`;
export const ageKey = (a: [number, number]) => (a[1] >= 1e9 ? `${a[0]}+` : `${a[0]}..${a[1]}`);

/**
 * Collapse rates from the study's training panel (data/training/panel.csv): rows not yet
 * collapsed, with the outcome observable for the whole horizon.
 */
export function collapseRates(panelCsv: string): RateTable {
  const lines = panelCsv.trim().split("\n");
  const ix = Object.fromEntries(lines[0]!.split(",").map((k, i) => [k, i]));
  const rows = lines.slice(1).map((l) => l.split(","));
  const table: RateTable = {};
  for (const b of FROM_PEAK_BANDS) {
    table[bandKey(b)] = {};
    for (const a of AGE_BANDS) {
      table[bandKey(b)]![ageKey(a)] = {};
      for (const h of HORIZONS) {
        let n = 0, c = 0;
        for (const r of rows) {
          const fpS = r[ix.from_peak_so_far!]!, dtc = r[ix.days_to_collapse!]!, obs = Number(r[ix.days_observed_after!]);
          if (fpS === "") continue;
          const fp = Number(fpS), age = Number(r[ix.age_days!]);
          if (!(fp > b[0] && fp <= b[1]) || age < a[0] || age >= a[1]) continue;
          if (dtc !== "" && Number(dtc) <= 0) continue;
          if (obs < h && (dtc === "" || Number(dtc) > obs)) continue;
          n++;
          if (dtc !== "" && Number(dtc) <= h) c++;
        }
        table[bandKey(b)]![ageKey(a)]![String(h)] = { n, collapsed: c, rate: n ? Math.round((c / n) * 1e6) / 1e6 : 0 };
      }
    }
  }
  return table;
}

const sortedDays = (s: DailySeries) => [...s.keys()].sort();

/** The first day at or below 10% of the highest close so far, among days up to `until`. */
export function firstCollapse(price: DailySeries, until: string, after = ""): string | null {
  let peak = 0;
  for (const d of sortedDays(price)) {
    if (d > until) break;
    const v = price.get(d)!;
    if (v > peak) peak = v;
    if (d > after && peak > 0 && v <= peak * COLLAPSE) return d;
  }
  return null;
}

export function hasRecentClose(price: DailySeries, day: string): boolean {
  const from = addDays(day, -(STALE_DAYS - 1));
  return sortedDays(price).some((d) => d >= from && d <= day);
}

export interface Assessed { status: "in" | "collapsed_before_baseline" | "no_recent_price"; fromPeak: number | null; ageDays: number | null; collapseDay?: string }
/** `since`: the study snapshot day. The study already found no collapse up to it; only later days count here. */
export function assess(price: DailySeries, baseline: string, since: string): Assessed {
  const days = sortedDays(price).filter((d) => d <= baseline);
  if (!days.length) return { status: "no_recent_price", fromPeak: null, ageDays: null };
  const c = firstCollapse(price, baseline, since);
  if (c) return { status: "collapsed_before_baseline", fromPeak: null, ageDays: null, collapseDay: c };
  if (!hasRecentClose(price, baseline)) return { status: "no_recent_price", fromPeak: null, ageDays: null };
  const peak = Math.max(...days.map((d) => price.get(d)!));
  const last = price.get(days[days.length - 1]!)!;
  return { status: "in", fromPeak: Math.round((last / peak - 1) * 1e4) / 1e4, ageDays: between(days[0]!, baseline) };
}

export function chanceFor(rates: RateTable, fromPeak: number, ageDays: number, horizon: number): number {
  const b = FROM_PEAK_BANDS.find((x) => fromPeak > x[0] && fromPeak <= x[1]);
  const a = AGE_BANDS.find((x) => ageDays >= x[0] && ageDays < x[1]);
  if (!b || !a) return 0;
  return rates[bandKey(b)]![ageKey(a)]![String(horizon)]!.rate;
}

/** Exact distribution of the number of collapses (independent tokens). */
export function countDistribution(ps: number[]): number[] {
  let dist = [1];
  for (const p of ps) {
    const next = new Array(dist.length + 1).fill(0);
    for (let k = 0; k < dist.length; k++) { next[k] += dist[k]! * (1 - p); next[k + 1] += dist[k]! * p; }
    dist = next;
  }
  return dist;
}
/** Central range holding at least `mass` of the distribution: [lowest k with cdf > tail, lowest k with cdf >= 1 - tail]. */
export function centralRange(dist: number[], mass = 0.8): [number, number] {
  const tail = (1 - mass) / 2;
  let cdf = 0, lo = -1, hi = dist.length - 1;
  for (let k = 0; k < dist.length; k++) {
    cdf += dist[k]!;
    if (lo < 0 && cdf > tail) lo = k;
    if (cdf >= 1 - tail - 1e-12) { hi = k; break; }
  }
  return [Math.max(lo, 0), hi];
}

export interface Expectation { horizon: number; checkpoint: string; expected: number; range80: [number, number] }
export function expectation(ps: number[], horizon: number, baseline: string): Expectation {
  const expected = Math.round(ps.reduce((a, b) => a + b, 0) * 10) / 10;
  return { horizon, checkpoint: addDays(baseline, horizon), expected, range80: centralRange(countDistribution(ps)) };
}

/** At a checkpoint: collapsed after the baseline, not collapsed, or no data (no close in the last 7 days). */
export function resolveToken(price: DailySeries, baseline: string, checkpoint: string): "collapsed" | "not_collapsed" | "no_data" {
  if (firstCollapse(price, checkpoint, baseline)) return "collapsed";
  return hasRecentClose(price, checkpoint) ? "not_collapsed" : "no_data";
}

export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().filter((k) => (v as any)[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonicalJson((v as any)[k])}`).join(",")}}`;
  return JSON.stringify(v);
}

export const MEMO_PREFIX = "long-tail-ledger-prediction:v1";
export const memoFor = (date: string, sha: string) => `${MEMO_PREFIX}:${date}:${sha}`;
