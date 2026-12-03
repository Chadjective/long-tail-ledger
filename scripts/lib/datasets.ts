/**
 * Every dataset Ledger uses, pulled through the shared engine. The snapshot
 * script calls these to fill the local cache; the study calls them again and
 * gets cache hits, so both see exactly the same responses. Raw responses live
 * only in the git-ignored cache (data/raw/), never in the repository.
 */
import { CoinGecko } from "../../engine/src/coingecko.js";
import { AvoidClient } from "../../engine/src/avoid.js";
import { DiskCache } from "../../engine/src/cache.js";
import { loadConfig } from "../../engine/src/config.js";
import { HttpError } from "../../engine/src/http.js";
import type { Receipt, Sourced } from "../../engine/src/receipts.js";
import { fromMarketChart, fromHoldersChart, type DailySeries } from "../../engine/src/series.js";
import { lifecycle } from "../../engine/src/lifecycle.js";

export const CATEGORIES = ["solana-meme-coins", "pump-fun"] as const;
/** CoinGecko reports liquidity events only for some Solana DEXes. */
export const LIQUIDITY_DEXES = new Set(["pumpswap", "meteora-damm-v2", "raydium-launchlab", "meteora-dbc", "raydium-cpmm"]);
export const SAMPLE_SIZE = 300;
export const SAMPLE_SEED = 20261203;
/** Holder history at CoinGecko starts in late 2024, so the sample uses collapses after this day. */
export const SAMPLE_COLLAPSE_FROM = "2024-11-15";
export const LIVING_MIN_MCAP = 1_000_000;
export const LIVING_MIN_VOLUME = 100_000;

export interface Token { id: string; symbol: string; name: string; mint: string | null; marketCap: number | null; volume24h: number | null; categories: string[] }

export class Datasets {
  readonly cg: CoinGecko;
  readonly avoid: AvoidClient;
  readonly receipts = new Map<string, Receipt>();
  constructor(opts: { concurrency?: number } = {}) {
    const config = loadConfig();
    const apiKey = config.coingeckoApiKey || (process.env.CG_KEY_FROM_PROXY === "1" ? "injected-by-proxy" : "");
    const cache = new DiskCache(process.env.ENGINE_CACHE_DIR ?? "data/raw/cache");
    this.cg = new CoinGecko({ apiKey, baseUrl: config.coingeckoBaseUrl, cache, perMinute: 400 });
    this.avoid = new AvoidClient({ baseUrl: config.avoidApiBase, cache });
    this.concurrency = opts.concurrency ?? 8;
  }
  readonly concurrency: number;

  private keep<T>(s: Sourced<T>): T { this.receipts.set(s.receipt.url, s.receipt); return s.data; }

  async universe(): Promise<Token[]> {
    const byId = new Map<string, Token>();
    for (const category of CATEGORIES) {
      for (let page = 1; page < 100; page++) {
        const rows = this.keep(await this.cg.coinsMarkets({ category, page })) as any[];
        for (const r of rows) {
          const t: Token = byId.get(r.id) ?? { id: r.id, symbol: r.symbol, name: r.name, mint: null, marketCap: r.market_cap ?? null, volume24h: r.total_volume ?? null, categories: [] };
          t.categories.push(category);
          byId.set(r.id, t);
        }
        if (rows.length < 250) break;
      }
    }
    const list = this.keep(await this.cg.coinsList(true)) as any[];
    const mints = new Map<string, string>(list.filter((c) => c.platforms?.solana).map((c) => [c.id, c.platforms.solana]));
    for (const t of byId.values()) t.mint = mints.get(t.id) ?? null;
    return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
  }

  async chart(id: string): Promise<{ price: DailySeries; volume: DailySeries } | null> {
    try {
      const d = this.keep(await this.cg.coinMarketChart(id)) as any;
      return { price: fromMarketChart(d.prices ?? []), volume: fromMarketChart(d.total_volumes ?? []) };
    } catch (e) {
      if (e instanceof HttpError && e.status === 404) return null;
      throw e;
    }
  }

  /** Current on-chain facts, holder history and (where tracked) liquidity events for one token. */
  async onchain(mint: string): Promise<Onchain> {
    const out: Onchain = { mint, info: null, holders: new Map(), pools: [], liquidity: { pool: null, dex: null, tracked: false, events: [] } };
    out.info = (await this.soft(() => this.cg.tokenInfo(mint)))?.data?.attributes ?? null;
    const hc = await this.soft(() => this.cg.holdersChart(mint, "max"));
    out.holders = fromHoldersChart(hc?.data?.attributes?.token_holders_list ?? []);
    const pools = (await this.soft(() => this.cg.tokenPools(mint)))?.data ?? [];
    out.pools = pools.map((p: any) => ({ address: p.attributes.address, dex: p.relationships?.dex?.data?.id ?? null, reserveUsd: Number(p.attributes.reserve_in_usd ?? 0), createdAt: p.attributes.pool_created_at ?? null }));
    const tracked = out.pools.filter((p) => p.dex && LIQUIDITY_DEXES.has(p.dex)).sort((a, b) => b.reserveUsd - a.reserveUsd)[0];
    if (tracked) {
      out.liquidity = { pool: tracked.address, dex: tracked.dex, tracked: true, events: [] };
      let cursor: string | undefined;
      for (let page = 0; page < 10; page++) {
        const r = await this.soft(() => this.cg.liquidityEvents(tracked.address, { perPage: 50, cursor }));
        if (!r) { out.liquidity.tracked = false; break; }
        out.liquidity.events.push(...(r.data ?? []).map((e: any) => ({ kind: e.attributes?.kind ?? e.type, at: e.attributes?.block_timestamp ?? e.attributes?.timestamp, usd: Number(e.attributes?.volume_in_usd ?? e.attributes?.value_in_usd ?? 0) })));
        cursor = r.meta?.next_cursor ?? undefined;
        if (!cursor) break;
      }
    }
    return out;
  }

  async timeline(slug: string) {
    return this.keep(await this.avoid.investigation(slug)) as any;
  }

  /** A 400/404 means "not available for this token": record nothing and move on. */
  private async soft<T>(fn: () => Promise<Sourced<T>>): Promise<any | null> {
    try { return this.keep(await fn()); }
    catch (e) { if (e instanceof HttpError && (e.status === 400 || e.status === 404)) return null; throw e; }
  }
}

export interface Onchain {
  mint: string;
  info: any | null;
  holders: DailySeries;
  pools: { address: string; dex: string | null; reserveUsd: number; createdAt: string | null }[];
  liquidity: { pool: string | null; dex: string | null; tracked: boolean; events: { kind: string; at: string; usd: number }[] };
}

/** Run tasks with a fixed number in flight. */
export async function pool<T, R>(items: T[], n: number, fn: (t: T, i: number) => Promise<R>, onProgress?: (done: number) => void): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!, i);
      if (++done % 200 === 0) onProgress?.(done);
    }
  }));
  return out;
}

/** Small seeded generator so the collapsed sample is the same on every rebuild. */
export function seededShuffle<T>(items: T[], seed: number): T[] {
  let s = seed >>> 0;
  const rand = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!]; }
  return a;
}

/** Which tokens get the deep on-chain pull. Same inputs give the same lists. */
export function selectDeep(universe: Token[], charts: Map<string, DailySeries>, matchedIds: string[]) {
  const living = universe.filter((t) => t.mint && ((t.marketCap ?? 0) >= LIVING_MIN_MCAP || (t.volume24h ?? 0) >= LIVING_MIN_VOLUME)).map((t) => t.id);
  const collapsed = universe.filter((t) => {
    const s = charts.get(t.id); if (!t.mint || !s) return false;
    const l = lifecycle(s); return !!l?.collapseDay && l.collapseDay >= SAMPLE_COLLAPSE_FROM;
  }).map((t) => t.id).sort();
  const sample = seededShuffle(collapsed, SAMPLE_SEED).slice(0, SAMPLE_SIZE).sort();
  return { living, collapsedEligible: collapsed.length, sample, matched: matchedIds };
}
