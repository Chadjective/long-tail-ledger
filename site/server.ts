/**
 * Long Tail Ledger website: serves the static pages in site/web/ and the
 * published study results under /data/. It reads only the committed result
 * files; it never creates a CoinGecko client and needs no API key.
 *
 *   npm start            (PORT, default 3000)
 *
 * Routes:
 *   /data/summary.json          figures the pages show, derived at startup (site/summary.ts)
 *   /data/results/*.json, /data/thresholds.json, ...   the study files, as committed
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

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PUBLIC_DIR = fileURLToPath(new URL("./web/", import.meta.url));
const port = Number(process.env.PORT ?? 3000);

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".json": "application/json; charset=utf-8", ".png": "image/png", ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8" };

interface Asset { body: Buffer; gz: Buffer; type: string; etag: string }
const asset = (body: Buffer, type: string): Asset => ({ body, gz: gzipSync(body), type, etag: `"${createHash("sha256").update(body).digest("hex").slice(0, 16)}"` });

// Everything is built once at startup: the results do not change while the server runs.
const summary = buildSummary(loadInputs(ROOT));
const data = new Map<string, Asset>();
data.set("summary.json", asset(Buffer.from(JSON.stringify(summary)), TYPES[".json"]!));
for (const [path, rel] of Object.entries(PUBLISHED_FILES)) data.set(path, asset(readFileSync(join(ROOT, rel)), TYPES[".json"]!));

// ---- A light per-IP limit; nothing here is expensive, it only stops floods. ----
const hits = new Map<string, number[]>();
function allowed(ip: string, perMinute: number): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= perMinute) { hits.set(ip, recent); return false; }
  recent.push(now); hits.set(ip, recent); return true;
}
setInterval(() => { const now = Date.now(); for (const [ip, t] of hits) if (!t.some((x) => now - x < 60_000)) hits.delete(ip); }, 300_000).unref();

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

function handle(req: IncomingMessage, res: ServerResponse) {
  if (req.method !== "GET" && req.method !== "HEAD") return sendJson(res, 405, { error: "GET only" });
  if (!allowed(clientIp(req), 300)) return sendJson(res, 429, { error: "Too many requests. Try again in a minute." });
  let url: URL;
  try { url = new URL(req.url ?? "/", "http://local"); } catch { return sendJson(res, 400, { error: "Bad request" }); }
  const p = url.pathname;

  if (p === "/api/health") return sendJson(res, 200, { ok: true, asOf: summary.asOf, snapshotFingerprint: summary.method.snapshot.fingerprint, files: summary.method.files });
  if (p.startsWith("/data/")) {
    const a = data.get(p.slice("/data/".length));
    if (!a) return sendJson(res, 404, { error: "No such data file.", files: ["/data/summary.json", ...summary.method.files] });
    return sendAsset(req, res, a, "public, max-age=3600");
  }
  if (p.startsWith("/api/")) return sendJson(res, 404, { error: "Not found" });
  try { return serveStatic(req, res, p); } catch { return sendJson(res, 400, { error: "Bad request" }); }
}

createServer((req, res) => {
  try { handle(req, res); }
  catch (err) { console.error("request failed:", req.url, err); if (!res.headersSent) sendJson(res, 500, { error: "Server error" }); }
}).listen(port, () => console.log(`Long Tail Ledger listening on ${port}; results as of ${summary.asOf}; ${summary.lifecycle.withHistory} tokens`));
