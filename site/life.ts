/**
 * "Where is my token in its life?": one token's age and distance below its peak, placed
 * next to the study's record for tokens in the same spot.
 *
 * The token's price comes from CoinGecko at request time (the listed coin's daily chart,
 * found through the on-chain token's CoinGecko coin id). Only derived figures are returned
 * and kept, in memory, for at most six hours; nothing is written to disk.
 *
 * Measured at the last full UTC day's close, the same way as the study and the prediction:
 *   age          days since CoinGecko's first daily price (not the true launch)
 *   from peak    last close against the highest close so far
 *   collapsed    a daily close at or below 10% of the highest close up to that day
 * The record for "tokens like this" is the study's training panel (data/training/panel.csv):
 * the share of not-yet-collapsed tokens in the same age band and distance-below-peak band
 * that collapsed within 14 and 30 days (the same rates the recorded prediction uses).
 */
import type { CoinGecko } from "../engine/src/coingecko.js";
import { HttpError } from "../engine/src/http.js";
import { fromMarketChart, type DailySeries } from "../engine/src/series.js";
import type { Receipt } from "../engine/src/receipts.js";
import { addDays, ageKey, AGE_BANDS, bandKey, COLLAPSE, firstCollapse, FROM_PEAK_BANDS, HORIZONS, type RateTable } from "./prediction.js";

export const LIFE_TTL_MS = 6 * 60 * 60 * 1000;
/** Fewer past cases than this and the box says the record is too thin to lean on. */
export const MIN_CASES = 30;
const DAY = 86_400_000;
const between = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

export type Stage = "collapsed" | "near peak" | "sliding" | "deep below peak";
export interface StudyToken { id: string; mint?: string | null; firstDay: string; peakDay: string; collapseDay: string | null; lastDay: string }

/** For each age, the share of the study's tokens that had collapsed by then (among those followed that long). */
export function collapsedByAge(tokens: StudyToken[]): (age: number) => { share: number; n: number } {
  const rows = tokens.map((t) => ({ collapseAge: t.collapseDay ? between(t.firstDay, t.collapseDay) : null, followed: between(t.firstDay, t.lastDay) }));
  return (age) => {
    let n = 0, c = 0;
    for (const r of rows) {
      if (r.collapseAge !== null && r.collapseAge <= age) { n++; c++; }
      else if (r.followed >= age) n++;
    }
    return { share: n ? Math.round((c / n) * 1e4) / 1e4 : 0, n };
  };
}

export function stageOf(fromPeak: number, collapsed: boolean): Stage {
  if (collapsed || fromPeak <= -1 + COLLAPSE) return "collapsed";
  if (fromPeak > -0.25) return "near peak";
  if (fromPeak > -0.75) return "sliding";
  return "deep below peak";
}

export interface LifeRecord { horizon: number; cases: number; collapsed: number; rate: number; enough: boolean }
export interface LifeResult {
  mint: string;
  status: "ok" | "not_listed" | "no_price";
  coin: { id: string; name: string | null; symbol: string | null } | null;
  day: string | null;
  firstDay: string | null; peakDay: string | null; collapseDay: string | null;
  ageDays: number | null; daysSincePeak: number | null; fromPeak: number | null;
  stage: Stage | null;
  bands: { fromPeak: string; age: string } | null;
  record: LifeRecord[];
  study: { inStudy: boolean; collapsedByThisAge: { share: number; n: number } | null; medianPeakToCollapse: number; collapsedShare: number };
  notes: string[];
  receipts: Receipt[];
  fetchedAt: string;
}

/** Pure part: everything the box shows, from a daily price series. */
export function placeToken(price: DailySeries, day: string, rates: RateTable, byAge: (a: number) => { share: number; n: number }) {
  const days = [...price.keys()].filter((d) => d <= day).sort();
  if (!days.length) return null;
  let peak = -Infinity, peakDay = days[0]!;
  for (const d of days) { const v = price.get(d)!; if (v > peak) { peak = v; peakDay = d; } }
  const lastDay = days[days.length - 1]!;
  const fromPeak = Math.round((price.get(lastDay)! / peak - 1) * 1e4) / 1e4;
  const collapseDay = firstCollapse(price, day);
  const ageDays = between(days[0]!, day);
  const stage = stageOf(fromPeak, collapseDay !== null);
  let bands: LifeResult["bands"] = null;
  const record: LifeRecord[] = [];
  if (stage !== "collapsed") {
    const b = FROM_PEAK_BANDS.find((x) => fromPeak > x[0] && fromPeak <= x[1]);
    const a = AGE_BANDS.find((x) => ageDays >= x[0] && ageDays < x[1]);
    if (b && a) {
      bands = { fromPeak: bandKey(b), age: ageKey(a) };
      for (const h of HORIZONS) {
        const cell = rates[bandKey(b)]![ageKey(a)]![String(h)]!;
        record.push({ horizon: h, cases: cell.n, collapsed: cell.collapsed, rate: cell.rate, enough: cell.n >= MIN_CASES });
      }
    }
  }
  return { firstDay: days[0]!, peakDay, lastDay, collapseDay, ageDays, daysSincePeak: between(peakDay, day), fromPeak, stage, bands, record, collapsedByThisAge: byAge(ageDays) };
}

export class Life {
  private readonly memo = new Map<string, { at: number; value: Promise<LifeResult> }>();
  private readonly byAge: (a: number) => { share: number; n: number };
  private readonly studyMints: Set<string>;

  constructor(
    private readonly cg: CoinGecko,
    private readonly rates: RateTable,
    private readonly study: { tokens: StudyToken[]; medianPeakToCollapse: number; collapsedShare: number },
    private readonly now: () => number = Date.now,
  ) {
    this.byAge = collapsedByAge(study.tokens);
    this.studyMints = new Set(study.tokens.map((t) => t.mint).filter((m): m is string => !!m));
  }

  get(mint: string): Promise<LifeResult> {
    const hit = this.memo.get(mint);
    if (hit && this.now() - hit.at < LIFE_TTL_MS) return hit.value;
    const value = this.build(mint);
    this.memo.set(mint, { at: this.now(), value });
    value.catch(() => this.memo.delete(mint));
    return value;
  }

  sweep() { const n = this.now(); for (const [k, v] of this.memo) if (n - v.at >= LIFE_TTL_MS) this.memo.delete(k); }

  private async build(mint: string): Promise<LifeResult> {
    const receipts: Receipt[] = [];
    const notes: string[] = [];
    const today = new Date(this.now()).toISOString().slice(0, 10);
    const day = addDays(today, -1);
    const base: LifeResult = {
      mint, status: "not_listed", coin: null, day, firstDay: null, peakDay: null, collapseDay: null, ageDays: null, daysSincePeak: null, fromPeak: null, stage: null, bands: null, record: [],
      study: { inStudy: this.studyMints.has(mint), collapsedByThisAge: null, medianPeakToCollapse: this.study.medianPeakToCollapse, collapsedShare: this.study.collapsedShare },
      notes, receipts, fetchedAt: new Date(this.now()).toISOString(),
    };
    let info;
    try { info = await this.cg.tokenInfo(mint); receipts.push(info.receipt); }
    catch (e) { if (e instanceof HttpError && (e.status === 404 || e.status === 400)) { notes.push("CoinGecko does not know this Solana token address."); return base; } throw e; }
    const attr = (info.data as any)?.data?.attributes ?? {};
    const id: string | null = attr.coingecko_coin_id ?? null;
    base.coin = id ? { id, name: attr.name ?? null, symbol: attr.symbol ?? null } : null;
    if (!id) {
      notes.push("CoinGecko lists this token on-chain only, not as a coin with a full daily price history. The study measured listed coins, so there is no like-for-like record to compare it with.");
      return base;
    }
    let price: DailySeries = new Map();
    try { const mc = await this.cg.coinMarketChart(id); receipts.push(mc.receipt); price = fromMarketChart((mc.data as any)?.prices); }
    catch (e) { if (!(e instanceof HttpError && (e.status === 404 || e.status === 400))) throw e; }
    const p = placeToken(price, day, this.rates, this.byAge);
    if (!p || p.lastDay < addDays(day, -6)) {
      base.status = "no_price";
      notes.push("CoinGecko has no daily price for this coin in the last 7 days.");
      return base;
    }
    if (p.ageDays < 14) notes.push("Under 14 days of daily prices: the study's record starts at 14 days, so tokens this young are not compared.");
    if (p.record.some((r) => !r.enough)) notes.push(`Fewer than ${MIN_CASES} past tokens were in this spot, so the record is thin.`);
    return {
      ...base, status: "ok", firstDay: p.firstDay, peakDay: p.peakDay, collapseDay: p.collapseDay, ageDays: p.ageDays, daysSincePeak: p.daysSincePeak, fromPeak: p.fromPeak,
      stage: p.stage, bands: p.ageDays < 14 ? null : p.bands, record: p.ageDays < 14 ? [] : p.record,
      study: { ...base.study, collapsedByThisAge: p.collapsedByThisAge },
    };
  }
}
