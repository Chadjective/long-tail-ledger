/**
 * Long Tail Ledger website: serves the static pages in site/web/, the
 * published study results under /data/, CSV downloads of the derived results,
 * and token replay pages.
 *
 *   npm start            (PORT, default 3000; COINGECKO_PRO_API_KEY for replay pages only)
 *
 * Everything except replay reads only committed result files. Replay fetches a
 * token's price and holder history from CoinGecko at request time, keeps it in
 * memory for at most six hours and never writes it to disk. Without a key the
 * replay pages say live data is not configured and the rest of the site works.
 *
 * Routes:
 *   /data/summary.json          figures the pages show, derived at startup (site/summary.ts)
 *   /data/results/*.json, /data/thresholds.json, ...   the study files, as committed
 *   /data/csv/*.csv             derived results as CSV, attribution first
 *   /api/replay                 replay token list and whether live data is configured
 *   /api/replay/<coingecko id>  one token's replay (CoinGecko + AVOID.NET, with receipts)
 *   /api/life?mint=<address>    where a token is in its life, against the study's record (site/life.ts)
 *   /api/health                 status
 *   everything else             the static site
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSummary, loadInputs, PUBLISHED_FILES } from "./summary.js";
import { buildCsvs } from "./csv.js";
import { Replay, committedEvents } from "./replay.js";
import { CoinGecko } from "../engine/src/coingecko.js";
import { AvoidClient } from "../engine/src/avoid.js";
import { loadConfig } from "../engine/src/config.js";
import { HttpError } from "../engine/src/http.js";
import { loadPredictions, recordPredictions } from "./recordPrediction.js";
import { Life } from "./life.js";
import { collapseRates } from "./prediction.js";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PUBLIC_DIR = fileURLToPath(new URL("./web/", import.meta.url));
const port = Number(process.env.PORT ?? 3000);

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".json": "application/json; charset=utf-8", ".png": "image/png", ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8" };

interface Asset { body: Buffer; gz: Buffer; type: string; etag: string }
const asset = (body: Buffer, type: string): Asset => ({ body, gz: gzipSync(body), type, etag: `"${createHash("sha256").update(body).digest("hex").slice(0, 16)}"` });

// Everything is built once at startup: the results do not change while the server runs.
const inputs = loadInputs(ROOT);
const summary = buildSummary(inputs);
const data = new Map<string, Asset>();
data.set("summary.json", asset(Buffer.from(JSON.stringify(summary)), TYPES[".json"]!));
for (const [path, rel] of Object.entries(PUBLISHED_FILES)) data.set(path, asset(readFileSync(join(ROOT, rel)), TYPES[".json"]!));
const csvs = buildCsvs(summary);
for (const f of csvs) data.set(`csv/${f.name}`, asset(Buffer.from(f.body), "text/csv; charset=utf-8"));

// ---- Replay: the only part that calls CoinGecko, and only with a key. ----
const config = loadConfig({ cwd: ROOT });
const apiKey = config.coingeckoApiKey || (process.env.CG_KEY_FROM_PROXY === "1" ? "injected-by-proxy" : "");
const replay = apiKey
  ? new Replay(summary.replay, new CoinGecko({ apiKey, baseUrl: config.coingeckoBaseUrl, perMinute: 100 }), new AvoidClient({ baseUrl: config.avoidApiBase }), committedEvents(ROOT, inputs.manifest))
  : null;
if (replay) setInterval(() => replay.sweep(), 600_000).unref();

// ---- Predictions: committed files, each fingerprinted on Solana once. ----
const CLUSTER = process.env.SOLANA_CLUSTER || "mainnet-beta";
const predictions = loadPredictions(ROOT, CLUSTER);
for (const pr of predictions) data.set(pr.json.slice("/data/".length), asset(readFileSync(join(ROOT, pr.json.slice(1))), TYPES[".json"]!));
if (process.env.LEDGER_DISABLE_RECORDING !== "1") {
  void recordPredictions(predictions, { secret: process.env.LEDGER_WALLET_SECRET || null, rpcUrl: process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com", cluster: CLUSTER });
}

/**
 * The study's collapse rates, as recorded in the latest prediction file (committed and
 * fingerprinted on Solana). data/training/panel.csv, which they are computed from, is not
 * committed, so it is used only when present and the prediction file is missing.
 */
function lifeRates() {
  const latest = [...predictions].sort((a, b) => b.date.localeCompare(a.date))[0];
  if (latest) return JSON.parse(readFileSync(join(ROOT, latest.json.slice(1)), "utf8")).rates;
  return collapseRates(readFileSync(join(ROOT, "data/training/panel.csv"), "utf8"));
}

// ---- "Where is my token in its life?": two CoinGecko calls per new token, derived figures only. ----
const life = apiKey
  ? new Life(new CoinGecko({ apiKey, baseUrl: config.coingeckoBaseUrl, perMinute: 60 }), lifeRates(),
      { tokens: inputs.lifecycle.tokens as any, medianPeakToCollapse: inputs.lifecycle.daysPeakToCollapse.median ?? 0, collapsedShare: inputs.lifecycle.collapsed.share })
  : null;
if (life) setInterval(() => life.sweep(), 600_000).unref();
/** All visitors together: at most this many new token look-ups an hour, so CoinGecko use stays small. */
const LIFE_GLOBAL_PER_HOUR = 300;
let lifeWindow = { start: Date.now(), n: 0 };

// ---- A light per-IP limit; nothing here is expensive, it only stops floods. ----
function limiter(windowMs: number) {
  const hits = new Map<string, number[]>();
  setInterval(() => { const now = Date.now(); for (const [ip, t] of hits) if (!t.some((x) => now - x < windowMs)) hits.delete(ip); }, 300_000).unref();
  return (ip: string, max: number): boolean => {
    const now = Date.now();
    const recent = (hits.get(ip) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= max) { hits.set(ip, recent); return false; }
    recent.push(now); hits.set(ip, recent); return true;
  };
}
const allowed = limiter(60_000);
/** Replay pages can cost CoinGecko calls, so each visitor gets a smaller hourly allowance. */
const replayAllowed = limiter(3_600_000);

const clientIp = (req: IncomingMessage) => String(req.headers["x-forwarded-for"] ?? req.socket.remoteAddress ?? "?").split(",")[0]!.trim();

function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, { "content-type": TYPES[".json"]!, "x-content-type-options": "nosniff", "cache-control": "no-store", ...headers });
  res.end(JSON.stringify(body));
}

function sendAsset(req: IncomingMessage, res: ServerResponse, a: Asset, cache: string) {
  const headers: Record<string, string> = { "content-type": a.type, "cache-control": cache, etag: a.etag, vary: "accept-encoding", "x-content-type-options": "nosniff" };
  if (req.headers["if-none-match"] === a.etag) { res.writeHead(304, headers); return res.end(); }
  const gz = /\bgzip\b/.test(String(req.headers["accept-encoding"] ?? ""));
  res.writeHead(200, gz ? { ...headers, "content-encoding": "gzip" } : headers);
  res.end(req.method === "HEAD" ? undefined : gz ? a.gz : a.body);
}

const staticCache = new Map<string, Asset>();
function serveStatic(req: IncomingMessage, res: ServerResponse, path: string) {
  const clean = normalize(decodeURIComponent(path)).replace(/^(\.\.[/\\])+/, "");
  let file = join(PUBLIC_DIR, clean === "/" ? "index.html" : clean);
  if (!file.startsWith(PUBLIC_DIR) || !existsSync(file) || statSync(file).isDirectory()) file = join(PUBLIC_DIR, "index.html");
  let a = staticCache.get(file);
  if (!a) { a = asset(readFileSync(file), TYPES[extname(file)] ?? "application/octet-stream"); staticCache.set(file, a); }
  sendAsset(req, res, a, extname(file) === ".html" ? "no-cache" : "public, max-age=3600");
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  if (req.method !== "GET" && req.method !== "HEAD") return sendJson(res, 405, { error: "GET only" });
  if (!allowed(clientIp(req), 300)) return sendJson(res, 429, { error: "Too many requests. Try again in a minute." });
  let url: URL;
  try { url = new URL(req.url ?? "/", "http://local"); } catch { return sendJson(res, 400, { error: "Bad request" }); }
  const p = url.pathname;

  if (p === "/api/health") return sendJson(res, 200, { ok: true, asOf: summary.asOf, snapshotFingerprint: summary.method.snapshot.fingerprint, files: summary.method.files, liveData: !!replay });
  if (p === "/api/predictions") return sendJson(res, 200, predictions.map(({ date, sha256, memo, json, signature, explorerUrl, recordedAt, note }) => ({ date, sha256, memo, json, signature, explorerUrl, recordedAt, note })), { "cache-control": "public, max-age=60" });
  if (p === "/api/replay") return sendJson(res, 200, { configured: !!replay, tokens: summary.replay }, { "cache-control": "public, max-age=300" });
  if (p === "/api/life") {
    const mint = url.searchParams.get("mint")?.trim() ?? "";
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) return sendJson(res, 400, { error: "Paste a Solana token address." });
    if (!life) return sendJson(res, 503, { error: "Live data not configured.", configured: false });
    if (!replayAllowed(clientIp(req), 60)) return sendJson(res, 429, { error: "Too many look-ups this hour. Try again later." });
    if (Date.now() - lifeWindow.start > 3_600_000) lifeWindow = { start: Date.now(), n: 0 };
    if (++lifeWindow.n > LIFE_GLOBAL_PER_HOUR) return sendJson(res, 429, { error: "The hourly look-up allowance is used up. Try again later." });
    return sendJson(res, 200, await life.get(mint), { "cache-control": "public, max-age=3600" });
  }
  const rp = p.match(/^\/api\/replay\/([a-z0-9-]{1,80})$/);
  if (rp) {
    const id = rp[1]!;
    if (!summary.replay.some((t) => t.id === id)) return sendJson(res, 404, { error: "No replay for that token." });
    if (!replay) return sendJson(res, 503, { error: "Live data not configured.", configured: false });
    if (!replayAllowed(clientIp(req), 60)) return sendJson(res, 429, { error: "Too many replays this hour. Try again later." });
    const r = await replay.get(id);
    return sendJson(res, 200, r, { "cache-control": "private, max-age=600" });
  }
  if (p === "/data/csv/") return sendJson(res, 200, csvs.map((f) => ({ file: `/data/csv/${f.name}`, title: f.title })));
  if (p.startsWith("/data/")) {
    const a = data.get(p.slice("/data/".length));
    if (!a) return sendJson(res, 404, { error: "No such data file.", files: ["/data/summary.json", ...summary.method.files, ...csvs.map((f) => `/data/csv/${f.name}`)] });
    if (p.endsWith(".csv")) res.setHeader("content-disposition", `attachment; filename="long-tail-ledger-${p.split("/").pop()}"`);
    return sendAsset(req, res, a, "public, max-age=3600");
  }
  if (p.startsWith("/api/")) return sendJson(res, 404, { error: "Not found" });
  try { return serveStatic(req, res, p); } catch { return sendJson(res, 400, { error: "Bad request" }); }
}

createServer((req, res) => {
  handle(req, res).catch((err) => {
    console.error("request failed:", req.url, err instanceof HttpError ? `${err.status} ${err.url}` : err);
    if (!res.headersSent) sendJson(res, 502, { error: "Data source error. Try again shortly." });
  });
}).listen(port, () => console.log(`Long Tail Ledger listening on ${port}; results as of ${summary.asOf}; ${summary.lifecycle.withHistory} tokens; replay ${replay ? "on" : "off (no CoinGecko key)"}`));
