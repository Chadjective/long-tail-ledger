/**
 * Token replay: one token's daily price with AVOID.NET's dated events, its
 * holder count and (where CoinGecko tracks it) liquidity. Price and holder
 * series are fetched from CoinGecko on the server when a page is asked for,
 * kept only in memory for at most REPLAY_TTL_MS (under CoinGecko's 24-hour
 * limit), and never written to disk or published as files.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { CoinGecko } from "../engine/src/coingecko.js";
import type { AvoidClient } from "../engine/src/avoid.js";
import { HttpError } from "../engine/src/http.js";
import { parseEventDate } from "../engine/src/dates.js";
import { lifecycle } from "../engine/src/lifecycle.js";
import { fromHoldersChart, fromMarketChart, fromOhlcv, type DailySeries } from "../engine/src/series.js";
import type { Receipt, Sourced } from "../engine/src/receipts.js";
import { LIQUIDITY_DEXES } from "../scripts/lib/datasets.js";
import { CATEGORY_TEXT, SITE_URLS, type Inputs } from "./summary.js";

/** Six hours: well inside the 24-hour limit, and short enough that pages stay current. */
export const REPLAY_TTL_MS = 6 * 60 * 60 * 1000;

export interface ReplayToken {
  id: string; symbol: string; name: string; mint: string; slug: string | null; person: string | null;
  study: { firstDay: string; peakDay: string; collapseDay: string | null; lastDay: string; fromPeak: number } | null;
  avoidUrl: string | null; sentinelUrl: string;
}

/** AVOID-matched tokens (confirmed matches) plus the celebrity coins, one entry per CoinGecko id. */
export function replayTokens(inp: Pick<Inputs, "matches" | "celebrities" | "lifecycle">): ReplayToken[] {
  const lc = new Map(inp.lifecycle.tokens.map((t) => [t.id, t]));
  const out = new Map<string, ReplayToken>();
  const add = (id: string, mint: string, slug: string | null, person: string | null, symbol?: string) => {
    const prev = out.get(id);
    if (prev) { prev.person ??= person; prev.slug ??= slug; prev.avoidUrl ??= slug ? SITE_URLS.avoid(slug) : null; return; }
    const t = lc.get(id);
    out.set(id, {
      id, mint, slug, person, symbol: (t?.symbol ?? symbol ?? id).toUpperCase(), name: t?.name ?? symbol ?? id,
      study: t ? { firstDay: t.firstDay, peakDay: t.peakDay, collapseDay: t.collapseDay, lastDay: t.lastDay, fromPeak: t.fromPeak } : null,
      avoidUrl: slug ? SITE_URLS.avoid(slug) : null, sentinelUrl: SITE_URLS.sentinel(mint),
    });
  };
  for (const m of inp.matches.confirmed) add(m.coingecko_id, m.mint, m.slug, null, m.entity);
  for (const c of inp.celebrities.tokens) add(c.coingecko_id, c.mint, c.avoid_slug, c.person, c.symbol);
  return [...out.values()].sort((a, b) => a.symbol.localeCompare(b.symbol));
}

export interface ReplayEvent { date: string; precision: "day" | "month" | "year" | "unknown"; onChart: boolean; event: string; source_url: string | null; kind: string | null; receipt: string | null }
interface CommittedEvent { id: string; slug: string; coingecko_id: string; date: string; event: string; source_url: string | null }

/** The categorised AVOID events committed with the study, with the receipt of the timeline they came from. */
export function committedEvents(root: string, manifest: Inputs["manifest"]): (id: string) => { events: ReplayEvent[]; receipt: Receipt | null } {
  const events: CommittedEvent[] = JSON.parse(readFileSync(join(root, "scripts/categorise/events.json"), "utf8"));
  const cats: { id: string; category: string }[] = JSON.parse(readFileSync(join(root, "scripts/categorise/categories.json"), "utf8"));
  const catOf = new Map(cats.map((c) => [c.id, c.category]));
  const receiptOf = new Map(manifest.receipts.filter((r) => r.endpoint === "avoid_investigation").map((r) => [decodeURIComponent(r.url.split("/investigations/")[1] ?? ""), r]));
  return (id) => {
    const list = events.filter((e) => e.coingecko_id === id);
    const r = list[0] ? receiptOf.get(list[0].slug) : undefined;
    const receipt = r ? { id: r.bodySha256.slice(0, 12), source: r.source as "avoid", endpoint: r.endpoint, url: r.url, fetchedAt: r.fetchedAt, bodySha256: r.bodySha256, fromCache: true } : null;
    return {
      receipt,
      events: list.map((e) => { const p = parseEventDate(e.date).precision; return { date: e.date, precision: p, onChart: p === "day", event: e.event, source_url: e.source_url, kind: CATEGORY_TEXT[catOf.get(e.id) ?? ""]?.label ?? null, receipt: receipt?.id ?? null }; }),
    };
  };
}

export interface ReplayResult {
  token: ReplayToken;
  fetchedAt: string;
  expiresAt: string;
  price: { source: "market_chart" | "ohlcv"; points: [string, number][]; receipt: string } | null;
  holders: { points: [string, number][]; receipt: string } | null;
  liquidity: { tracked: boolean; dex: string | null; pool: string | null; reserveUsd: number | null; reserveReceipt: string | null; events: { at: string; kind: string; usd: number }[]; receipts: string[]; note: string };
  lifecycle: { firstDay: string; peakDay: string; peakPrice: number; collapseDay: string | null; lastDay: string; lastPrice: number; fromPeak: number; daysFirstToPeak: number; daysPeakToCollapse: number | null; receipt: string } | null;
  events: ReplayEvent[];
  eventsFrom: "study" | "avoid-live" | "none";
  receipts: Receipt[];
  notes: string[];
}

const pts = (s: DailySeries): [string, number][] => [...s];

export class Replay {
  private readonly memo = new Map<string, { at: number; value: Promise<ReplayResult> }>();
  private readonly byId: Map<string, ReplayToken>;

  constructor(
    tokens: ReplayToken[],
    private readonly cg: CoinGecko,
    private readonly avoid: AvoidClient,
    private readonly studyEvents: (id: string) => { events: ReplayEvent[]; receipt: Receipt | null },
    private readonly now: () => number = Date.now,
  ) {
    this.byId = new Map(tokens.map((t) => [t.id, t]));
  }

  has(id: string) { return this.byId.has(id); }

  /** Cached for REPLAY_TTL_MS; concurrent requests share one fetch; failures are not kept. */
  get(id: string): Promise<ReplayResult> {
    const t = this.byId.get(id);
    if (!t) return Promise.reject(new Error("unknown token"));
    const hit = this.memo.get(id);
    if (hit && this.now() - hit.at < REPLAY_TTL_MS) return hit.value;
    const value = this.build(t);
    this.memo.set(id, { at: this.now(), value });
    value.catch(() => this.memo.delete(id));
    return value;
  }

  /** Drop expired entries so nothing older than the limit stays in memory. */
  sweep() { const n = this.now(); for (const [k, v] of this.memo) if (n - v.at >= REPLAY_TTL_MS) this.memo.delete(k); }

  private async build(t: ReplayToken): Promise<ReplayResult> {
    const receipts: Receipt[] = [];
    const notes: string[] = [];
    const keep = <T>(s: Sourced<T>) => { receipts.push(s.receipt); return s; };
    const soft = async <T>(fn: () => Promise<Sourced<T>>): Promise<Sourced<T> | null> => {
      try { return keep(await fn()); } catch (e) { if (e instanceof HttpError && (e.status === 400 || e.status === 404)) return null; throw e; }
    };

    // Price: the listed coin's daily chart, or on-chain daily candles when CoinGecko has no chart.
    let price: ReplayResult["price"] = null;
    const mc = await soft(() => this.cg.coinMarketChart(t.id));
    const s1 = fromMarketChart((mc?.data as any)?.prices);
    if (mc && s1.size) price = { source: "market_chart", points: pts(s1), receipt: mc.receipt.id };
    else {
      const oh = await soft(() => this.cg.tokenOhlcv(t.mint, "day", { limit: 1000 }));
      const s2 = fromOhlcv((oh?.data as any)?.data?.attributes?.ohlcv_list);
      if (oh && s2.size) { price = { source: "ohlcv", points: pts(s2), receipt: oh.receipt.id }; notes.push("CoinGecko has no listed-coin chart for this token, so the price is the daily close of its main on-chain pool."); }
    }

    const hc = await soft(() => this.cg.holdersChart(t.mint, "max"));
    const hs = fromHoldersChart((hc?.data as any)?.data?.attributes?.token_holders_list);
    const holders = hc && hs.size ? { points: pts(hs), receipt: hc.receipt.id } : null;

    // Liquidity: current pool size, and add/remove events where CoinGecko tracks the pool's DEX.
    const liquidity: ReplayResult["liquidity"] = { tracked: false, dex: null, pool: null, reserveUsd: null, reserveReceipt: null, events: [], receipts: [], note: "" };
    const pools = await soft(() => this.cg.tokenPools(t.mint));
    const rows = ((pools?.data as any)?.data ?? []).map((p: any) => ({ address: p.attributes?.address as string, dex: (p.relationships?.dex?.data?.id ?? null) as string | null, reserveUsd: Number(p.attributes?.reserve_in_usd ?? 0) }))
      .filter((p: { address: string }) => p.address).sort((a: any, b: any) => b.reserveUsd - a.reserveUsd);
    if (pools && rows[0]) { liquidity.reserveUsd = rows[0].reserveUsd; liquidity.reserveReceipt = pools.receipt.id; liquidity.dex = rows[0].dex; liquidity.pool = rows[0].address; }
    const tracked = rows.find((p: any) => p.dex && LIQUIDITY_DEXES.has(p.dex));
    if (tracked) {
      let cursor: string | undefined;
      for (let page = 0; page < 4; page++) {
        const r = await soft(() => this.cg.liquidityEvents(tracked.address, { perPage: 50, cursor }));
        if (!r) break;
        liquidity.tracked = true; liquidity.dex = tracked.dex; liquidity.pool = tracked.address; liquidity.receipts.push(r.receipt.id);
        for (const e of (r.data as any)?.data ?? []) liquidity.events.push({ at: e.attributes?.block_timestamp, kind: e.attributes?.kind, usd: Number(e.attributes?.volume_in_usd ?? 0) });
        cursor = (r.data as any)?.meta?.next_cursor ?? undefined;
        if (!cursor) break;
      }
    }
    liquidity.note = liquidity.tracked
      ? "Liquidity adds and removals on the token's largest tracked pool. CoinGecko keeps these only from late June 2026, for some DEXes; the latest 200 are shown."
      : "CoinGecko does not track liquidity adds and removals for this token's pools (only some DEXes, and only from late June 2026).";

    // AVOID events: the study's categorised list, or the live AVOID.NET timeline for tokens outside it.
    let events: ReplayEvent[] = [], eventsFrom: ReplayResult["eventsFrom"] = "none";
    const study = this.studyEvents(t.id);
    if (study.events.length) { events = study.events; eventsFrom = "study"; if (study.receipt) receipts.push(study.receipt); }
    else if (t.slug) {
      try {
        const inv = keep(await this.avoid.investigation(t.slug));
        events = (inv.data.investigation?.timeline ?? []).filter((e) => e && e.event).map((e) => {
          const p = parseEventDate(e.date);
          return { date: p.precision === "day" ? p.date! : String(e.date ?? ""), precision: p.precision, onChart: p.precision === "day", event: e.event, source_url: e.source_url ?? null, kind: null, receipt: inv.receipt.id };
        });
        eventsFrom = "avoid-live";
      } catch { notes.push("AVOID.NET's timeline could not be read just now."); }
    }
    events.sort((a, b) => a.date.localeCompare(b.date));

    const series = price ? new Map(price.points) : null;
    const l = series ? lifecycle(series) : null;
    const fetchedAt = new Date(this.now()).toISOString();
    return {
      token: t, fetchedAt, expiresAt: new Date(this.now() + REPLAY_TTL_MS).toISOString(),
      price, holders, liquidity,
      lifecycle: l && price ? { ...l, receipt: price.receipt } : null,
      events, eventsFrom, receipts, notes,
    };
  }
}
