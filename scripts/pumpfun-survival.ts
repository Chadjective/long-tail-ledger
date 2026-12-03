/**
 * npm run survival — Pump.fun survival: of the tokens in CoinGecko's pump.fun
 * category that left the launch stage, how many still traded 30 and 90 days
 * later. Reads only responses listed in data/snapshot-manifest.json from the
 * local, git-ignored cache (no network calls), checks each one against its
 * SHA-256 in the manifest, and writes the derived result to
 * data/results/pumpfun-survival.json.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { DiskCache, MAX_CACHE_AGE_MS } from "../engine/src/cache.js";
import { sha256 } from "../engine/src/receipts.js";
import { fromMarketChart, type DailySeries } from "../engine/src/series.js";
import { addDays, daysBetween } from "../engine/src/dates.js";
import { LIVING_MIN_VOLUME } from "./lib/datasets.js";

/** CoinGecko's DEX id for the pump.fun bonding curve (the launch stage). */
export const BONDING_CURVE_DEX = "pump-fun";
/** A token "still trades" on day N if, in the 7 days starting day N, CoinGecko has a price and the median daily volume is at least this. */
export const TRADES_MIN_VOLUME = 1_000;
/** "Actively traded": the same window with median daily volume at least the study's living-token bar. */
export const ACTIVE_MIN_VOLUME = LIVING_MIN_VOLUME;
export const WINDOW = 7;
export const HORIZONS = [30, 90] as const;
export const CURVE_DAYS = 365;

interface ManifestReceipt { source: string; endpoint: string; url: string; fetchedAt: string; bodySha256: string }

/** Median volume over [start, start+WINDOW-1]; null when CoinGecko has no price on any of those days. */
export function windowVolume(price: DailySeries, volume: DailySeries, start: string): number | null {
  const v: number[] = [];
  for (let i = 0; i < WINDOW; i++) {
    const d = addDays(start, i);
    if (price.has(d)) v.push(volume.get(d) ?? 0);
  }
  if (!v.length) return null;
  v.sort((a, b) => a - b);
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m]! : (v[m - 1]! + v[m]!) / 2;
}

export interface TokenSeries { id: string; price: DailySeries; volume: DailySeries }

/** Share still trading N days after the first price, counting only tokens followed for N + WINDOW days. */
export function survivalAt(tokens: TokenSeries[], n: number, asOf: string, minVolume: number) {
  let followed = 0, trading = 0;
  for (const t of tokens) {
    const first = t.price.keys().next().value as string | undefined;
    if (!first || daysBetween(first, asOf) < n + WINDOW - 1) continue;
    followed++;
    const v = windowVolume(t.price, t.volume, addDays(first, n));
    if (v !== null && v >= minVolume) trading++;
  }
  return { days: n, followed, trading, share: followed ? Math.round((trading / followed) * 1e4) / 1e4 : null };
}

async function main() {
  const manifest = JSON.parse(readFileSync("data/snapshot-manifest.json", "utf8"));
  const asOf: string = manifest.snapshotDate;
  const cache = new DiskCache(process.env.ENGINE_CACHE_DIR ?? "data/raw/cache");
  const receipts: ManifestReceipt[] = manifest.receipts;
  let missing = 0, mismatched = 0;
  const read = (r: ManifestReceipt): any => {
    const hit = cache.get(`${r.source}|${r.url}`, MAX_CACHE_AGE_MS);
    if (!hit) { missing++; return undefined; }
    if (sha256(hit.body) !== r.bodySha256) { mismatched++; return undefined; }
    return JSON.parse(hit.body);
  };

  // Which tokens CoinGecko puts in the pump.fun category.
  const pumpIds = new Set<string>();
  for (const r of receipts.filter((x) => x.endpoint === "coins_markets" && new URL(x.url).searchParams.get("category") === "pump-fun")) {
    for (const row of (read(r) ?? []) as any[]) pumpIds.add(row.id);
  }
  // Their price and volume histories.
  const tokens: TokenSeries[] = [];
  const chartOf = new Map(receipts.filter((r) => r.endpoint === "coin_market_chart").map((r) => [decodeURIComponent(r.url.match(/\/coins\/([^/]+)\/market_chart/)![1]!), r]));
  let noHistory = 0;
  for (const id of [...pumpIds].sort()) {
    const r = chartOf.get(id); const d = r ? read(r) : undefined;
    const price = fromMarketChart(d?.prices), volume = fromMarketChart(d?.total_volumes);
    if (!price.size) { noHistory++; continue; }
    tokens.push({ id, price, volume });
  }
  // Evidence that a CoinGecko listing in this category means the token left the bonding curve:
  // in the deep on-chain sample, does the token have a pool on any DEX other than the bonding curve?
  const list: any[] = read(receipts.find((r) => r.endpoint === "coins_list")!) ?? [];
  const mintToId = new Map<string, string>(list.filter((c) => c.platforms?.solana).map((c) => [c.platforms.solana, c.id]));
  let sampled = 0, outside = 0, onlyCurve = 0;
  for (const r of receipts.filter((x) => x.endpoint === "token_pools")) {
    const mint = r.url.match(/\/tokens\/([^/]+)\/pools/)![1]!;
    if (!pumpIds.has(mintToId.get(mint) ?? "")) continue;
    const d = read(r); if (!d) continue;
    sampled++;
    const dexes: string[] = (d.data ?? []).map((p: any) => p.relationships?.dex?.data?.id).filter(Boolean);
    if (dexes.some((x) => x !== BONDING_CURVE_DEX)) outside++; else onlyCurve++;
  }
  if (missing || mismatched) throw new Error(`${missing} responses missing from the cache and ${mismatched} not matching the manifest. Run npm run snapshot first (the cache keeps responses for at most 24 hours).`);

  const curve = [];
  for (let d = 0; d <= CURVE_DAYS; d++) {
    const a = survivalAt(tokens, d, asOf, TRADES_MIN_VOLUME), b = survivalAt(tokens, d, asOf, ACTIVE_MIN_VOLUME);
    curve.push({ day: d, followed: a.followed, trades: a.share, active: b.share });
  }
  const out = {
    asOf,
    method: `Tokens in CoinGecko's pump-fun category with a daily price history. Day 0 is the first day CoinGecko has a price. A token still trades on day N if, in the ${WINDOW} days starting day N, CoinGecko reports a price and the median daily volume is at least $${TRADES_MIN_VOLUME.toLocaleString("en-US")}; it is actively traded at $${ACTIVE_MIN_VOLUME.toLocaleString("en-US")} or more. Only tokens whose history could reach day N + ${WINDOW - 1} by the snapshot day count at day N.`,
    definitions: {
      leftLaunchStage: `A pump.fun token leaves its launch stage when it graduates from the pump.fun bonding curve to a regular DEX pool. The snapshot has no graduation date for every token, so the study uses CoinGecko's own listing as the marker: a token in the pump-fun category with a CoinGecko price history is counted as having left the launch stage, from its first CoinGecko price. In the deep on-chain sample this held for ${outside} of ${sampled} pump.fun-category tokens, which had a pool on a DEX other than the bonding curve ("${BONDING_CURVE_DEX}").`,
      stillTrades: `Median daily volume of at least $${TRADES_MIN_VOLUME.toLocaleString("en-US")} over the ${WINDOW} days starting day N, with a CoinGecko price on at least one of those days.`,
      activelyTraded: `The same, with a median daily volume of at least $${ACTIVE_MIN_VOLUME.toLocaleString("en-US")} (the study's bar for a living token).`,
      notSupported: "The exact graduation day is not in the data for most tokens (pool lists show current pools, not the first one), so day 0 is CoinGecko's first price, which can be later than graduation. CoinGecko reports a volume on every day it has a price, so 'any trading at all' cannot be told apart from a token that has stopped trading; a volume bar is used instead.",
    },
    thresholds: { window: WINDOW, tradesMinVolume: TRADES_MIN_VOLUME, activeMinVolume: ACTIVE_MIN_VOLUME },
    population: { pumpFunCategory: pumpIds.size, withHistory: tokens.length, noHistory },
    evidence: { bondingCurveDex: BONDING_CURVE_DEX, deepSampleTokens: sampled, withPoolOutsideBondingCurve: outside, onlyBondingCurve: onlyCurve },
    horizons: HORIZONS.map((n) => ({ ...survivalAt(tokens, n, asOf, TRADES_MIN_VOLUME), active: survivalAt(tokens, n, asOf, ACTIVE_MIN_VOLUME) })),
    curve,
  };
  mkdirSync("data/results", { recursive: true });
  writeFileSync("data/results/pumpfun-survival.json", JSON.stringify(out, null, 1));
  console.log(JSON.stringify({ population: out.population, evidence: out.evidence, horizons: out.horizons }, null, 1));
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
