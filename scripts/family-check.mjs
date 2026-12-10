#!/usr/bin/env node
/**
 * npm run family-check   (node scripts/family-check.mjs [--json out.json])
 *
 * Checks the four live AVOID.NET family products against written success criteria
 * (docs/SUCCESS_CRITERIA.md). Uses only public URLs and public Solana RPCs: no keys,
 * no secrets, nothing written anywhere except the optional JSON report.
 *
 * Every Solana record is checked with the Verify page's own code (site/web/verify-core.js):
 * the transaction is read from a public RPC, must be signed by the recording wallet, and the
 * content each product serves today must hash to exactly what was recorded ("match").
 *
 * Result per check: PASS, WARN (works, but needs a look) or FAIL (broken).
 * Exit code 1 if any check FAILs, so a scheduled run shows up as failed.
 * In GitHub Actions the table is also written to the run's summary page.
 */
import { appendFileSync, writeFileSync } from "node:fs";
import { webcrypto } from "node:crypto";
import { readRecord, checkContent, rpcAny, DEFAULT_RPCS, RECORDING_WALLET, PRODUCT_BASES } from "../site/web/verify-core.js";

const SENTINEL = PRODUCT_BASES.sentinel;
const LEDGER = PRODUCT_BASES.ledger;
const WINNERS = PRODUCT_BASES.repeatWinners;
const HINDSIGHT = "https://wallet-hindsight-production.up.railway.app";
/** A long-lived listed token used to exercise the token features (BIRB). */
const PROBE_TOKEN = "G7vQWurMkMMm2dU3iZpXYFTHT9Biio4F4gZCrwFpKNwG";
const MODEL_SHA = "c5c6e752b6159ec63b59183fd8ec403c552ef1335a568b47a69e0e7a0c39e724";
const SNAPSHOT = "14070f5fa417f704f3b6d7f90c3fda7a4b1d67cca93f929b0ba23c0c6fb8cb29";
const MIN_SOL_WARN = 0.05, MIN_SOL_FAIL = 0.01;
const SLOW_MS = 5000;
const RPCS = process.env.SOLANA_RPC_URL ? [process.env.SOLANA_RPC_URL, ...DEFAULT_RPCS] : DEFAULT_RPCS;

const now = new Date();
const today = now.toISOString().slice(0, 10);
const yesterday = new Date(now.getTime() - 864e5).toISOString().slice(0, 10);
const hourUtc = now.getUTCHours() + now.getUTCMinutes() / 60;
const results = [];
const add = (product, id, what, status, detail) => results.push({ product, id, what, status, detail });

async function get(url, opts = {}) {
  const t0 = Date.now();
  const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(opts.timeoutMs ?? 60_000) });
  const ms = Date.now() - t0;
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, ok: res.ok, body, text, ms };
}

/** Runs one check; any thrown error is a FAIL with the message. */
async function check(product, id, what, fn) {
  try { const [status, detail] = await fn(); add(product, id, what, status, detail); }
  catch (e) { add(product, id, what, "FAIL", `error: ${e.message ?? e}`); }
}

/** A Solana record: on chain, signed by the recording wallet, finalized, and the content matches. */
async function solanaRecord(signature, expectedPrefix) {
  if (!signature) return ["FAIL", "no signature"];
  const r = await readRecord(signature, { rpcs: RPCS, retryMs: 3000 });
  if (r.status !== "found") return ["FAIL", `transaction ${r.status}`];
  if (!r.fromRecordingWallet) return ["FAIL", "not signed by the recording wallet"];
  const rec = r.records.find((x) => x.memo.startsWith(expectedPrefix));
  if (!rec) return ["FAIL", `memo is ${r.records.map((x) => x.memo.slice(0, 60)).join(", ")}…, expected ${expectedPrefix.slice(0, 60)}…`];
  const st = await rpcAny(RPCS, "getSignatureStatuses", [[signature], { searchTransactionHistory: true }]);
  const conf = st.result?.value?.[0]?.confirmationStatus ?? "unknown";
  const c = await checkContent(rec, { subtle: webcrypto.subtle });
  if (c.status !== "match") return ["FAIL", `content check: ${c.status}${c.message ? ` (${c.message})` : ""}`];
  if (conf !== "finalized") return ["WARN", `content matches, but the transaction is ${conf}, not yet finalized`];
  return ["PASS", `finalized, signed by the recording wallet, content matches (${r.tx.blockTime})`];
}

const health = async (base) => {
  const h = await get(`${base}/api/health`, { timeoutMs: 20_000 });
  if (!h.ok || h.body?.ok !== true) return [["FAIL", `HTTP ${h.status}`], h];
  return [[h.ms > SLOW_MS ? "WARN" : "PASS", `ok in ${h.ms} ms${h.ms > SLOW_MS ? " (slow)" : ""}`], h];
};

// ---------------- AVOID Sentinel ----------------
let sh;
await check("Sentinel", "S1", "Site is up and recording is on", async () => {
  const [r, h] = await health(SENTINEL); sh = h.body;
  if (r[0] !== "FAIL" && h.body.recording !== true) return ["FAIL", "recording to Solana is off"];
  return r;
});
let scorecard;
await check("Sentinel", "S2", "Today's scorecard was made", async () => {
  scorecard = (await get(`${SENTINEL}/api/scorecard`)).body;
  if (scorecard?.date === today) return ["PASS", `scorecard for ${today}`];
  if (scorecard?.date === yesterday && hourUtc < 2) return ["WARN", `still ${yesterday}'s; today's runs at about 00:40 UTC`];
  return ["FAIL", `latest scorecard is ${scorecard?.date ?? "missing"}`];
});
await check("Sentinel", "S3", "Today's scorecard is on Solana and matches", async () =>
  solanaRecord(scorecard?.record?.signature, `avoid-sentinel-scorecard:v1:${scorecard?.date}:${scorecard?.sha256}`));
await check("Sentinel", "S4", "A brief works for a real token, with the model estimate", async () => {
  const b = await get(`${SENTINEL}/api/brief?mint=${PROBE_TOKEN}`, { timeoutMs: 90_000 });
  if (!b.ok) return ["FAIL", `HTTP ${b.status}`];
  const d = b.body;
  if (!d?.facts?.length) return ["FAIL", "brief has no facts"];
  if (!d.model) return ["FAIL", "no model estimate (is the model still registered?)"];
  if (d.model.sha256 !== MODEL_SHA) return ["FAIL", `model fingerprint is ${d.model.sha256?.slice(0, 12)}…, expected ${MODEL_SHA.slice(0, 12)}…`];
  const shown = d.model.percent !== null ? `${d.model.percent}%` : d.model.status;
  return [b.ms > 30_000 ? "WARN" : "PASS", `brief in ${(b.ms / 1000).toFixed(1)} s; model: ${shown}`];
});
await check("Sentinel", "S5", "The warning model's registration is on Solana and matches", async () => {
  const m = (await get(`${SENTINEL}/api/models`)).body?.find?.((x) => x.sha256 === MODEL_SHA);
  if (!m) return ["FAIL", "model not listed at /api/models"];
  return solanaRecord(m.signature, `avoid-sentinel-model:v1:sentinel-warning-model:${MODEL_SHA}`);
});
await check("Sentinel", "S6", "The MCP server answers (AI assistants can use it)", async () => {
  const r = await get(`${SENTINEL}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) });
  const tools = r.body?.result?.tools?.map((t) => t.name) ?? [];
  if (!tools.includes("brief_token")) return ["FAIL", `HTTP ${r.status}; tools: ${tools.join(", ") || "none"}`];
  return ["PASS", `${tools.length} tools: ${tools.join(", ")}`];
});

// ---------------- Long Tail Ledger ----------------
await check("Ledger", "L1", "Site is up with the study snapshot", async () => {
  const [r, h] = await health(LEDGER);
  if (r[0] !== "FAIL" && h.body.snapshotFingerprint !== SNAPSHOT) return ["FAIL", `snapshot fingerprint changed: ${h.body.snapshotFingerprint?.slice(0, 12)}…`];
  return r;
});
await check("Ledger", "L2", "Study results load (3,826 tokens)", async () => {
  const s = (await get(`${LEDGER}/data/summary.json`)).body;
  const n = s?.lifecycle?.withHistory;
  return n === 3826 ? ["PASS", "3,826 tokens measured"] : ["FAIL", `tokens measured: ${n}`];
});
await check("Ledger", "L3", "The prediction is on Solana and matches", async () => {
  const p = (await get(`${LEDGER}/api/predictions`)).body?.[0];
  if (!p) return ["FAIL", "no prediction listed"];
  return solanaRecord(p.signature, p.memo);
});
await check("Ledger", "L4", "\"Where is my token in its life?\" works", async () => {
  const r = await get(`${LEDGER}/api/life?mint=${PROBE_TOKEN}`, { timeoutMs: 60_000 });
  if (!r.ok) return ["FAIL", `HTTP ${r.status} ${r.body?.error ?? ""}`];
  if (r.body.status !== "ok" || !r.body.stage) return ["FAIL", `status ${r.body.status}`];
  return ["PASS", `${r.body.coin?.symbol}: ${r.body.stage}, ${r.body.ageDays} days old, ${r.body.record.length} record rows`];
});

// ---------------- Wallet Hindsight ----------------
await check("Hindsight", "H1", "Site is up", async () => (await health(HINDSIGHT))[0]);
await check("Hindsight", "H2", "Token price chart loads", async () => {
  const r = await get(`${HINDSIGHT}/api/chart?mint=${PROBE_TOKEN}`, { timeoutMs: 60_000 });
  const n = r.body?.ohlcv?.length ?? 0;
  return n > 30 ? ["PASS", `${n} daily prices`] : ["FAIL", `HTTP ${r.status}, ${n} prices`];
});

// ---------------- Repeat Winners ----------------
let wh;
await check("Repeat Winners", "R1", "Site is up and the daily list is fresh", async () => {
  const [r, h] = await health(WINNERS); wh = h.body;
  if (r[0] === "FAIL") return r;
  if (wh.lastError) return ["FAIL", `last update failed: ${String(wh.lastError).slice(0, 120)}`];
  const ageH = (now - Date.parse(wh.dataAsOf)) / 36e5;
  if (!(ageH <= 26)) return [ageH <= 30 ? "WARN" : "FAIL", `list is ${ageH.toFixed(1)} h old (updates daily at about 20:15 UTC)`];
  return ["PASS", `list updated ${ageH.toFixed(1)} h ago`];
});
await check("Repeat Winners", "R2", "The current list is on Solana and matches", async () => {
  const f = (await get(`${WINNERS}/api/fingerprints`)).body;
  const rec = f?.records?.find((x) => x.date === f.current?.date);
  if (!rec) return ["FAIL", `no record for the current list (${f?.current?.date})`];
  return solanaRecord(rec.signature, rec.memo);
});
await check("Repeat Winners", "R3", "\"If you'd copied them\" has caught up with the list", async () => {
  const c = (await get(`${WINNERS}/api/copy-check`)).body;
  if (!(c?.sample?.pairsUsed > 0)) return ["FAIL", "no copied trades measured"];
  if (c.listGeneratedAt === wh?.generatedAt) return ["PASS", `${c.sample.pairsUsed} wallet-token pairs`];
  const behindH = (Date.parse(wh?.generatedAt) - Date.parse(c.listGeneratedAt)) / 36e5;
  return [behindH > 6 ? "FAIL" : "WARN", `${behindH.toFixed(1)} h behind the list (runs after each update)`];
});
await check("Repeat Winners", "R4", "The list has wallets and \"Since we published it\" loads", async () => {
  const l = (await get(`${WINNERS}/api/leaderboard`)).body;
  const s = (await get(`${WINNERS}/api/since-published`)).body;
  const n = l?.winners?.length ?? 0;
  if (!n) return ["FAIL", "the list is empty"];
  if (!s?.asOf) return ["FAIL", "\"Since we published it\" has no result"];
  return ["PASS", `${n} wallets on the list; since-published as of ${String(s.asOf).slice(0, 16)}`];
});

// ---------------- Shared ----------------
await check("Family", "F1", "Recording wallet has SOL for fees", async () => {
  const { result } = await rpcAny(RPCS, "getBalance", [RECORDING_WALLET]);
  const sol = (result?.value ?? 0) / 1e9;
  const status = sol < MIN_SOL_FAIL ? "FAIL" : sol < MIN_SOL_WARN ? "WARN" : "PASS";
  return [status, `${sol.toFixed(4)} SOL (warn below ${MIN_SOL_WARN}, about 0.000005 SOL per record)`];
});

// ---------------- report ----------------
const icon = { PASS: "✅", WARN: "⚠️", FAIL: "❌" };
const counts = Object.fromEntries(["PASS", "WARN", "FAIL"].map((s) => [s, results.filter((r) => r.status === s).length]));
const lines = results.map((r) => `${icon[r.status]} ${r.status.padEnd(4)} ${r.id.padEnd(3)} ${r.product.padEnd(15)} ${r.what} — ${r.detail}`);
console.log(`AVOID.NET family check, ${now.toISOString()}\n`);
console.log(lines.join("\n"));
console.log(`\n${counts.PASS} passed, ${counts.WARN} to look at, ${counts.FAIL} failed`);

const outIx = process.argv.indexOf("--json");
if (outIx > 0) writeFileSync(process.argv[outIx + 1], JSON.stringify({ at: now.toISOString(), counts, results }, null, 2));
if (process.env.GITHUB_STEP_SUMMARY) {
  const md = [`## AVOID.NET family check`, ``, `${now.toISOString()}: ${counts.PASS} passed, ${counts.WARN} to look at, ${counts.FAIL} failed`, ``,
    `| | Check | Product | What | Detail |`, `|---|---|---|---|---|`,
    ...results.map((r) => `| ${icon[r.status]} | ${r.id} | ${r.product} | ${r.what} | ${r.detail.replace(/\|/g, "/")} |`), ``];
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, md.join("\n"));
}
process.exit(counts.FAIL ? 1 : 0);
