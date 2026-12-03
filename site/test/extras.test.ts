import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { cell, toCsv, buildCsvs, CSV_ATTRIBUTION } from "../csv.js";
import { buildSummary, loadInputs } from "../summary.js";
import { Replay, replayTokens, REPLAY_TTL_MS, type ReplayToken } from "../replay.js";
import { survivalAt, windowVolume } from "../../scripts/pumpfun-survival.js";
import { HttpError } from "../../engine/src/http.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
const inp = loadInputs(root);
const s = buildSummary(inp);

describe("CSV downloads", () => {
  it("quotes cells and neutralises formulas", () => {
    expect(cell('a,"b"')).toBe('"a,""b"""');
    expect(cell("=HYPERLINK()")).toBe("'=HYPERLINK()");
    expect(cell(-0.25)).toBe("-0.25");
    expect(cell(null)).toBe("");
  });
  it("every file starts with the attribution line and has one row per result", () => {
    const files = buildCsvs(s);
    for (const f of files) expect(f.body.split("\n")[0]).toBe(CSV_ATTRIBUTION);
    const rows = (name: string) => files.find((f) => f.name === name)!.body.trim().split("\n").length - 3;
    expect(rows("signal-rates.csv")).toBe(inp.signals.signals.length);
    expect(rows("celebrity-outcomes.csv")).toBe(inp.celebrities.tokens.length);
    expect(rows("lifecycle-bands.csv")).toBe(inp.lifecycle.fromPeakBands.length);
    expect(toCsv(["a"], [[1]], "n")).toContain("\na\n1\n");
  });
});

describe("pump.fun survival", () => {
  const series = (start: string, n: number, vol: number) => {
    const price = new Map<string, number>(), volume = new Map<string, number>();
    for (let i = 0; i < n; i++) { const d = new Date(Date.parse(start) + i * 864e5).toISOString().slice(0, 10); price.set(d, 1); volume.set(d, vol); }
    return { price, volume };
  };
  it("takes the median volume over the 7-day window, or null with no prices", () => {
    const t = series("2025-01-01", 10, 500);
    expect(windowVolume(t.price, t.volume, "2025-01-03")).toBe(500);
    expect(windowVolume(t.price, t.volume, "2025-03-01")).toBeNull();
  });
  it("counts only tokens followed long enough", () => {
    const tokens = [
      { id: "a", ...series("2025-01-01", 200, 5_000) },  // trades through day 90
      { id: "b", ...series("2025-01-01", 40, 5_000) },   // stops before day 90
      { id: "c", ...series("2025-12-20", 10, 5_000) },   // too recent for day 30
    ];
    expect(survivalAt(tokens, 30, "2026-01-05", 1_000)).toEqual({ days: 30, followed: 2, trading: 2, share: 1 });
    expect(survivalAt(tokens, 90, "2026-01-05", 1_000)).toEqual({ days: 90, followed: 2, trading: 1, share: 0.5 });
    expect(survivalAt(tokens, 30, "2026-01-05", 10_000).trading).toBe(0);
  });
  it("published result matches its population", () => {
    expect(inp.survival.population.withHistory).toBeLessThanOrEqual(inp.survival.population.pumpFunCategory);
    for (const h of inp.survival.horizons) expect(h.trading).toBeLessThanOrEqual(h.followed);
  });
});

describe("replay", () => {
  const tokens = replayTokens(inp);
  it("covers every confirmed AVOID match and every celebrity coin once", () => {
    const ids = new Set(tokens.map((t) => t.id));
    expect(ids.size).toBe(tokens.length);
    for (const m of inp.matches.confirmed) expect(ids.has(m.coingecko_id)).toBe(true);
    for (const c of inp.celebrities.tokens) expect(ids.has(c.coingecko_id)).toBe(true);
    for (const t of tokens) expect(t.sentinelUrl).toBe(`https://avoid-sentinel-production.up.railway.app/#/?mint=${t.mint}`);
  });

  const receipt = (endpoint: string) => ({ id: endpoint.slice(0, 12), source: "coingecko" as const, endpoint, url: `https://x/${endpoint}`, fetchedAt: "2026-12-03T00:00:00Z", bodySha256: "0".repeat(64), fromCache: false });
  function fakeCg(opts: { chart404?: boolean } = {}) {
    const calls: string[] = [];
    const day = (d: string) => Date.parse(`${d}T00:00:00Z`);
    const cg = {
      calls,
      async coinMarketChart() { calls.push("chart"); if (opts.chart404) throw new HttpError(404, "u", ""); return { data: { prices: [[day("2025-01-01"), 1], [day("2025-01-02"), 10], [day("2025-01-03"), 0.5]] }, receipt: receipt("coin_market_chart") }; },
      async tokenOhlcv() { calls.push("ohlcv"); return { data: { data: { attributes: { ohlcv_list: [[day("2025-01-01") / 1000, 1, 1, 1, 2, 0], [day("2025-01-02") / 1000, 1, 1, 1, 4, 0]] } } }, receipt: receipt("token_ohlcv") }; },
      async holdersChart() { calls.push("holders"); return { data: { data: { attributes: { token_holders_list: [["2025-01-01T00:00:00Z", 10], ["2025-01-02T00:00:00Z", 12]] } } }, receipt: receipt("holders_chart") }; },
      async tokenPools() { calls.push("pools"); return { data: { data: [{ attributes: { address: "P", reserve_in_usd: "1000" }, relationships: { dex: { data: { id: "orca" } } } }] }, receipt: receipt("token_pools") }; },
      async liquidityEvents() { calls.push("liq"); throw new Error("not tracked"); },
    };
    return cg;
  }
  const avoid = { async investigation() { return { data: { investigation: { timeline: [{ date: "2025-01-02", event: "x", source_url: "https://s" }, { date: "2025-01", event: "y" }] } }, receipt: { ...receipt("avoid_investigation"), source: "avoid" as const } }; } };
  const tok: ReplayToken = { id: "t", symbol: "T", name: "T", mint: "M", slug: "t", person: null, study: null, avoidUrl: "https://avoid.net/t", sentinelUrl: "s" };

  it("builds lifecycle, holders, liquidity and events with receipts, and caches for the TTL", async () => {
    let now = Date.parse("2026-12-03T00:00:00Z");
    const cg = fakeCg();
    const r = new Replay([tok], cg as any, avoid as any, () => ({ events: [], receipt: null }), () => now);
    const a = await r.get("t");
    expect(a.price?.source).toBe("market_chart");
    expect(a.lifecycle).toMatchObject({ peakDay: "2025-01-02", collapseDay: "2025-01-03" });
    expect(a.holders?.points.length).toBe(2);
    expect(a.liquidity).toMatchObject({ tracked: false, reserveUsd: 1000, dex: "orca" });
    expect(a.events.map((e) => [e.date, e.onChart])).toEqual([["2025-01", false], ["2025-01-02", true]]);
    expect(a.receipts.map((x) => x.endpoint)).toEqual(["coin_market_chart", "holders_chart", "token_pools", "avoid_investigation"]);
    await r.get("t");
    expect(cg.calls.filter((c) => c === "chart").length).toBe(1);
    now += REPLAY_TTL_MS;
    await r.get("t");
    expect(cg.calls.filter((c) => c === "chart").length).toBe(2);
    expect(REPLAY_TTL_MS).toBeLessThanOrEqual(24 * 3600_000);
  });

  it("falls back to on-chain daily candles when there is no listed-coin chart", async () => {
    const cg = fakeCg({ chart404: true });
    const r = new Replay([tok], cg as any, avoid as any, () => ({ events: [], receipt: null }));
    const a = await r.get("t");
    expect(a.price?.source).toBe("ohlcv");
    expect(a.price?.points).toEqual([["2025-01-01", 2], ["2025-01-02", 4]]);
  });

  it("rejects tokens outside the list", async () => {
    const r = new Replay([tok], fakeCg() as any, avoid as any, () => ({ events: [], receipt: null }));
    expect(r.has("other")).toBe(false);
    await expect(r.get("other")).rejects.toThrow();
  });
});
