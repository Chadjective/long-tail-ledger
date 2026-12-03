/**
 * npm run snapshot — pull every dataset Ledger needs into the local cache
 * (data/raw/, git-ignored, never older than 24 hours) and write a manifest of
 * what was fetched. The manifest holds request URLs, times and SHA-256
 * fingerprints only, no CoinGecko values, so it can be published.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { Datasets, pool, selectDeep } from "./lib/datasets.js";
import type { DailySeries } from "../engine/src/series.js";

const started = Date.now();
const ds = new Datasets();
const log = (...a: unknown[]) => console.log(`[${((Date.now() - started) / 1000).toFixed(0)}s]`, ...a);
const before = Number((await ds.cg.usage()).data?.current_total_monthly_calls ?? NaN);

const universe = await ds.universe();
log(`universe: ${universe.length} tokens, ${universe.filter((t) => t.mint).length} with a Solana address`);

const ids = [...universe.map((t) => t.id), "solana"];
const charts = new Map<string, DailySeries>();
let missing = 0;
await pool(ids, ds.concurrency, async (id) => { const c = await ds.chart(id); if (c) charts.set(id, c.price); else missing++; }, (n) => log(`price histories: ${n}/${ids.length}`));
log(`price histories: ${charts.size} (${missing} not available)`);

const matches = JSON.parse(readFileSync("data/avoid-matches.json", "utf8"));
const matchedIds: string[] = [...new Set<string>(matches.confirmed.map((m: any) => m.coingecko_id))];
const deep = selectDeep(universe, charts, matchedIds);
const deepIds = [...new Set([...deep.living, ...deep.sample, ...deep.matched])];
const mintOf = new Map(universe.map((t) => [t.id, t.mint]));
log(`deep pull: ${deep.living.length} living, ${deep.sample.length} collapsed sample (of ${deep.collapsedEligible}), ${deep.matched.length} AVOID-matched -> ${deepIds.length} tokens`);
let liq = 0, holders = 0;
await pool(deepIds, ds.concurrency, async (id) => {
  const m = mintOf.get(id); if (!m) return;
  const o = await ds.onchain(m);
  if (o.holders.size) holders++;
  if (o.liquidity.tracked) liq++;
}, (n) => log(`on-chain: ${n}/${deepIds.length}`));
log(`on-chain: holder history for ${holders}, liquidity events tracked for ${liq}`);

for (const m of matches.confirmed) await ds.timeline(m.slug);
log(`AVOID timelines: ${matches.confirmed.length}`);

const after = Number((await ds.cg.usage()).data?.current_total_monthly_calls ?? NaN);
const receipts = [...ds.receipts.values()].filter((r) => r.endpoint !== "key")
  .map(({ source, endpoint, url, fetchedAt, bodySha256 }) => ({ source, endpoint, url, fetchedAt, bodySha256 }))
  .sort((a, b) => a.url.localeCompare(b.url));
const fingerprint = createHash("sha256").update(receipts.map((r) => `${r.url}\n${r.bodySha256}`).join("\n")).digest("hex");
mkdirSync("data", { recursive: true });
writeFileSync("data/deep-selection.json", JSON.stringify({ rules: { living: "market value >= $1M or 24h volume >= $100K, with a Solana address", sample: "seeded random 300 of tokens whose first day at or below 10% of peak is on or after 2024-11-15" }, ...deep }, null, 1));
writeFileSync("data/snapshot-manifest.json", JSON.stringify({
  snapshotDate: new Date(started).toISOString().slice(0, 10),
  startedAt: new Date(started).toISOString(),
  finishedAt: new Date().toISOString(),
  coingeckoCallsThisRun: Number.isFinite(after - before) ? after - before : null,
  responses: receipts.length,
  fingerprint,
  note: "URLs and SHA-256 fingerprints of every response used. The responses themselves are not published (CoinGecko API terms); rebuild them with npm run snapshot.",
  receipts,
}, null, 0));
log(`manifest: ${receipts.length} responses, fingerprint ${fingerprint.slice(0, 16)}…, CoinGecko calls ${after - before}`);
