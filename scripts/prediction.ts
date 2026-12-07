/**
 * npm run prediction -- <record date YYYY-MM-DD>
 *
 * Builds the prediction file data/predictions/<date>.json from fresh CoinGecko price
 * histories for the study's not-yet-collapsed tokens and the study's own collapse rates.
 * The file is canonical JSON: its SHA-256, byte for byte, is what goes on Solana
 * (memo long-tail-ledger-prediction:v1:<date>:<sha256>). Only derived figures are kept
 * (distance below peak, age, chances), plus the URL and SHA-256 of every response used.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { Datasets, pool } from "./lib/datasets.js";
import {
  addDays, assess, canonicalJson, chanceFor, collapseRates, expectation, AGE_BANDS, FROM_PEAK_BANDS, HORIZONS, MEMO_PREFIX, STALE_DAYS, COLLAPSE,
} from "../site/prediction.js";

const recordDate = process.argv[2] ?? new Date().toISOString().slice(0, 10);
const baseline = addDays(recordDate, -1);
const lifecycle = JSON.parse(readFileSync("data/results/lifecycle.json", "utf8"));
const panel = readFileSync("data/training/panel.csv", "utf8");
const cohort0 = (lifecycle.tokens as any[]).filter((t) => !t.collapseDay);
const ds = new Datasets();

const rows: any[] = [];
await pool(cohort0, ds.concurrency, async (t) => {
  const c = await ds.chart(t.id);
  const a = c ? assess(c.price, baseline, lifecycle.asOf) : { status: "no_recent_price" as const, fromPeak: null, ageDays: null };
  rows.push({ id: t.id, mint: t.mint ?? null, symbol: t.symbol, ...a });
}, (n) => n % 50 === 0 && console.log(`price histories: ${n}/${cohort0.length}`));
rows.sort((a, b) => a.id.localeCompare(b.id));

const rates = collapseRates(panel);
const inCohort = rows.filter((r) => r.status === "in").map((r) => ({
  id: r.id, mint: r.mint, symbol: r.symbol, fromPeak: r.fromPeak, ageDays: r.ageDays,
  chance: Object.fromEntries(HORIZONS.map((h) => [String(h), chanceFor(rates, r.fromPeak, r.ageDays, h)])),
}));
const expectations = HORIZONS.map((h) => expectation(inCohort.map((t) => t.chance[String(h)]!), h, baseline));
const [e14, e30] = expectations as [ReturnType<typeof expectation>, ReturnType<typeof expectation>];
const fmt = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

const statement =
  `Of the ${inCohort.length} Solana meme tokens in Long Tail Ledger's study that had not collapsed by ${fmt(baseline)}, ` +
  `we expect about ${Math.round(e14.expected)} to collapse within 14 days (by ${fmt(e14.checkpoint)}), most likely between ${e14.range80[0]} and ${e14.range80[1]}; ` +
  `and about ${Math.round(e30.expected)} within 30 days (by ${fmt(e30.checkpoint)}), most likely between ${e30.range80[0]} and ${e30.range80[1]}. ` +
  `"Collapse" means a daily closing price at or below 10% of the token's highest daily close. ` +
  `The expected numbers come from the study's own measured rates: how often tokens of the same age, sitting the same distance below their peak, collapsed within 14 and 30 days. ` +
  `If the count lands outside the range, the study's rates did not hold for these tokens, and we will say so on the same page. ` +
  `A token with no CoinGecko price at a checkpoint is listed as "no data" and left out of both the count and the expected number. ` +
  `This prediction names no one and is not financial advice.`;

const prediction = {
  kind: MEMO_PREFIX,
  recordDate,
  baseline,
  statement,
  expectations,
  rules: {
    collapse: `a daily close at or below ${COLLAPSE * 100}% of the highest daily close up to that day`,
    cohort: `tokens in the study snapshot of ${lifecycle.asOf} with no collapse day, with no collapse after the snapshot up to the baseline and with a close in the ${STALE_DAYS} days up to it`,
    baseline: "the last full UTC day before the record date; distance below peak and age are taken at its close",
    chance: "the study's measured share of tokens in the same distance-below-peak band and age band that collapsed within the horizon (data/training/panel.csv: rows not yet collapsed whose outcome is observable for the whole horizon)",
    range: "the central 80% of the exact distribution of the count, treating tokens as independent",
    checkpoint: "a token counts as collapsed if any daily close after the baseline and up to the checkpoint is a collapse; with no close in the 7 days up to the checkpoint and no collapse it is 'no data' and is removed from the count and from the expected number",
    priceSource: "CoinGecko /coins/{id}/market_chart (daily, USD), the same data as the study",
  },
  bands: { fromPeak: FROM_PEAK_BANDS, ageDays: AGE_BANDS },
  rates,
  cohort: inCohort,
  leftOut: rows.filter((r) => r.status !== "in").map((r) => ({ id: r.id, mint: r.mint, symbol: r.symbol, reason: r.status, collapseDay: r.collapseDay })),
  sources: {
    study: { snapshotDate: lifecycle.asOf, snapshotFingerprint: JSON.parse(readFileSync("data/snapshot-manifest.json", "utf8")).fingerprint },
    panelSha256: createHash("sha256").update(panel).digest("hex"),
    responses: [...ds.receipts.values()].map(({ url, fetchedAt, bodySha256 }) => ({ url, fetchedAt, bodySha256 })).sort((a, b) => a.url.localeCompare(b.url)),
  },
  attribution: "Data provided by CoinGecko (https://www.coingecko.com/en/api)",
};

const text = canonicalJson(prediction);
const sha = createHash("sha256").update(text).digest("hex");
mkdirSync("data/predictions", { recursive: true });
writeFileSync(`data/predictions/${recordDate}.json`, text);
console.log(statement);
console.log(`cohort ${inCohort.length}, left out ${prediction.leftOut.length}; sha256 ${sha}; memo ${MEMO_PREFIX}:${recordDate}:${sha}`);
