// Verify an AVOID.NET family record on Solana, entirely in the browser.
//
// Every record is an SPL Memo transaction signed by one recording wallet. The memo holds a
// product prefix, a key (a token mint, a date or a model name) and the SHA-256 of the record's
// content as canonical JSON (object keys sorted at every level, no whitespace). This module reads
// the transaction from a public Solana RPC, works out which product wrote the memo, fetches the
// content from that product's public API and recomputes the hash with Web Crypto.
//
// No DOM here and nothing product-specific is trusted from the servers: fetch and crypto.subtle
// are passed in, so the same code runs in the browser and in the tests (Node's webcrypto).
//
// Memo formats (confirmed against each product's code, 4 Dec 2026, unless marked "assumed"):
//   avoid-sentinel:v1:<mint>:<sha256>            avoid-sentinel sentinel/src/record.ts
//       content: GET <sentinel>/api/warnings/<sha256>, the `warning` field (sentinel/src/server.ts)
//   repeat-winners:v1:<YYYY-MM-DD>:<sha256>      repeat-winners src/fingerprint.ts
//       content: the leaderboard exactly as /api/leaderboard serves it, dated by the UTC day of its
//       `generatedAt`. Past dates: /api/leaderboard?date=YYYY-MM-DD (live since 4 Dec 2026; 404
//       when no list is kept for that date). A list whose own date is not the recorded date is
//       never compared, only reported.
//   avoid-sentinel-scorecard:v1:<YYYY-MM-DD>:<sha256>   avoid-sentinel sentinel/src/scorecard.ts (4d0d9f8)
//       content: <sentinel>/api/scorecard?date=YYYY-MM-DD, the whole body (served as the exact
//       canonical text that was hashed). A `scorecard` field is also accepted, in case a wrapper is
//       ever served. 404 = no scorecard for that date.
//   long-tail-ledger-prediction:v1:<YYYY-MM-DD>:<sha256>   long-tail-ledger site/recordPrediction.ts
//       content: <ledger>/data/predictions/YYYY-MM-DD.json, the whole body (canonical JSON, as hashed).
//   avoid-sentinel-model:v1:<name>:<sha256>      avoid-sentinel sentinel/src/models.ts (4d0d9f8)
//       content: <sentinel>/api/models/<sha256>, the whole body. When the file is not served
//       (404), only the registration (the memo itself) is shown.

export const RECORDING_WALLET = "G8dBjgEtEgw3g5Mh7T1RiUpAMvyF6WtqPqw458FFeUTN";
/** SPL Memo v2 (what the products write) and the older v1 program. */
export const MEMO_PROGRAMS = ["MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr", "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo"];
/** Tried in order unless the visitor gives their own. The first is Solana's own public endpoint. */
export const DEFAULT_RPCS = ["https://api.mainnet-beta.solana.com", "https://solana-rpc.publicnode.com"];
export const PRODUCT_BASES = {
  sentinel: "https://avoid-sentinel-production.up.railway.app",
  repeatWinners: "https://repeat-winners-production.up.railway.app",
  ledger: "https://long-tail-ledger-production.up.railway.app",
};

const B58 = "[1-9A-HJ-NP-Za-km-z]";
const SIGNATURE = new RegExp(`^${B58}{64,90}$`);
const DAY = "(\\d{4}-\\d{2}-\\d{2})";
const HASH = "([0-9a-f]{64})";

/** The record kinds. `key` names what the third memo field is. */
export const KINDS = {
  "sentinel-warning": { prefix: "avoid-sentinel:v1", product: "AVOID Sentinel", what: "warning", keyName: "token", re: `(${B58}{32,44})`, confirmed: true },
  "repeat-winners-list": { prefix: "repeat-winners:v1", product: "Repeat Winners", what: "daily leaderboard", keyName: "date", re: DAY, confirmed: true },
  "sentinel-scorecard": { prefix: "avoid-sentinel-scorecard:v1", product: "AVOID Sentinel", what: "daily scorecard", keyName: "date", re: DAY, confirmed: true },
  "ledger-prediction": { prefix: "long-tail-ledger-prediction:v1", product: "Long Tail Ledger", what: "prediction", keyName: "date", re: DAY, confirmed: true },
  "sentinel-model": { prefix: "avoid-sentinel-model:v1", product: "AVOID Sentinel", what: "pre-registered warning model", keyName: "model", re: "([a-z0-9][a-z0-9._-]{0,47})", confirmed: true },
};

/**
 * Every AVOID record in a memo string. Accepts the plain memo, a log line
 * (`Program log: Memo (len 93): "…"`) or getSignaturesForAddress's `[93] a; [12] b` form.
 */
export function parseMemos(text) {
  const out = [];
  const s = String(text ?? "");
  for (const [kind, k] of Object.entries(KINDS)) {
    const re = new RegExp(`(?<![A-Za-z0-9-])${k.prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:${k.re}:${HASH}(?![0-9a-f])`, "g");
    for (const m of s.matchAll(re)) out.push({ kind, product: k.product, what: k.what, keyName: k.keyName, key: m[1], sha256: m[2], memo: m[0], index: m.index });
  }
  return out.sort((a, b) => a.index - b.index).map(({ index, ...r }) => r);
}

/** A signature from what the visitor pasted: the bare signature or an explorer / Solscan URL. */
export function signatureFrom(input) {
  const s = String(input ?? "").trim();
  if (SIGNATURE.test(s)) return s;
  const m = s.match(new RegExp(`/tx/(${B58}{64,90})(?:[?#/]|$)`));
  return m ? m[1] : null;
}

export const explorerUrl = (signature) => `https://explorer.solana.com/tx/${signature}`;
export const accountUrl = (address) => `https://explorer.solana.com/address/${address}`;

/**
 * Canonical JSON: object keys sorted at every level, no whitespace, undefined object fields
 * dropped (as JSON.stringify does). Same output as Sentinel's and Repeat Winners' canonicalJson
 * for any parsed JSON value.
 */
export function canonicalJson(v) {
  if (v === undefined) return "null";
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? "null" : canonicalJson(x))).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`).join(",")}}`;
  return JSON.stringify(v);
}

export async function sha256Hex(text, subtle = globalThis.crypto?.subtle) {
  if (!subtle) throw new Error("This browser has no Web Crypto (crypto.subtle); open the page over https.");
  const buf = await subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------------- Solana RPC ----------------

export class RpcError extends Error {
  /** kind: network (unreachable or blocked by the browser), rate-limit, refused, http, rpc */
  constructor(kind, message, url) { super(message); this.kind = kind; this.url = url; }
}

export async function rpcCall(url, method, params, fetchFn = globalThis.fetch) {
  let res;
  try {
    res = await fetchFn(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  } catch {
    throw new RpcError("network", "could not be reached from this browser (offline, or the RPC does not allow cross-origin requests)", url);
  }
  let body = null;
  try { body = await res.json(); } catch { /* not JSON */ }
  if (res.status === 429) throw new RpcError("rate-limit", "is rate-limiting requests (HTTP 429); wait a minute or use another RPC", url);
  if (res.status === 401 || res.status === 403) throw new RpcError("refused", `refused the request (HTTP ${res.status}); some networks are blocked by the public endpoint, so try another RPC`, url);
  if (!res.ok) throw new RpcError("http", `answered HTTP ${res.status}`, url);
  if (!body) throw new RpcError("http", "answered with something that is not JSON", url);
  if (body.error) throw new RpcError(body.error.code === 429 || body.error.code === -32429 ? "rate-limit" : "rpc", `returned an error: ${String(body.error.message ?? body.error.code).slice(0, 160)}`, url);
  return body.result;
}

/**
 * Try each RPC in turn; the first that answers wins. Returns the result, the RPC used and the
 * failures. When the only obstacle was a rate limit, waits `retryMs` and goes round once more.
 */
export async function rpcAny(urls, method, params, fetchFn = globalThis.fetch, { retryMs = 2500 } = {}) {
  const tried = [];
  for (let round = 0; round < 2; round++) {
    for (const url of urls) {
      try { return { result: await rpcCall(url, method, params, fetchFn), rpc: url, tried }; }
      catch (e) { if (!(e instanceof RpcError)) throw e; tried.push({ url, kind: e.kind, message: e.message }); }
    }
    if (round === 0 && !tried.some((t) => t.kind === "rate-limit")) break;
    if (round === 0) await new Promise((r) => setTimeout(r, retryMs));
  }
  const err = new RpcError(tried.at(-1)?.kind ?? "network", "No Solana RPC answered.", urls.at(-1));
  err.tried = tried;
  throw err;
}

/** Memos, signers and status from a getTransaction result (jsonParsed, or raw with logs). */
export function readTransaction(tx) {
  const msg = tx?.transaction?.message ?? {};
  const keys = (msg.accountKeys ?? []).map((k) => (typeof k === "string" ? { pubkey: k, signer: null } : k));
  const nSign = msg.header?.numRequiredSignatures;
  const signers = keys.filter((k, i) => k.signer === true || (k.signer === null && nSign !== undefined && i < nSign)).map((k) => k.pubkey);
  const memos = [];
  const all = [...(msg.instructions ?? []), ...(tx?.meta?.innerInstructions ?? []).flatMap((x) => x.instructions ?? [])];
  for (const ix of all) {
    const pid = ix.programId ?? keys[ix.programIdIndex]?.pubkey;
    if (MEMO_PROGRAMS.includes(pid) && typeof ix.parsed === "string") memos.push(ix.parsed);
  }
  if (!memos.length) {
    for (const l of tx?.meta?.logMessages ?? []) {
      const m = l.match(/^Program log: Memo \(len \d+\): "(.*)"$/);
      if (m) memos.push(m[1]);
    }
  }
  return {
    memos,
    signers,
    feePayer: keys[0]?.pubkey ?? null,
    blockTime: tx?.blockTime ? new Date(tx.blockTime * 1000).toISOString() : null,
    slot: tx?.slot ?? null,
    failed: !!tx?.meta?.err,
  };
}

// ---------------- product routing ----------------

/** The UTC day of an ISO time, or null. */
const isoDay = (t) => { const d = new Date(t); return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10); };

/**
 * Where a record's content lives and which part of the response is hashed. `attempts` are tried in
 * order; a 404 moves to the next one. `fields` are candidate parts of the body (null = the whole
 * body); the first one that is an object is compared. `dateOf` reads the content's own date so a
 * list for another day is reported, never compared.
 */
export function contentPlan(rec, bases = PRODUCT_BASES) {
  const S = bases.sentinel, R = bases.repeatWinners;
  switch (rec.kind) {
    case "sentinel-warning":
      return {
        attempts: [`${S}/api/warnings/${rec.sha256}`],
        fields: ["warning"],
        subjectOf: (v) => v?.mint ?? null,
        notFound: "Sentinel's API has no warning with this fingerprint.",
      };
    case "repeat-winners-list":
      return {
        attempts: [`${R}/api/leaderboard?date=${rec.key}`, `${R}/api/leaderboard`],
        fields: [null, "leaderboard"],
        dateOf: (v) => (v?.generatedAt ? isoDay(v.generatedAt) : v?.date ?? null),
        notFound: `Content for ${rec.key} is not available yet: Repeat Winners does not serve a list for that date.`,
      };
    case "sentinel-scorecard":
      return {
        attempts: [`${S}/api/scorecard?date=${rec.key}`],
        fields: [null, "scorecard"],
        dateOf: (v) => v?.date ?? (v?.generatedAt ? isoDay(v.generatedAt) : null),
        notFound: `Content for ${rec.key} is not available: Sentinel has no scorecard for that date.`,
      };
    case "ledger-prediction":
      return {
        attempts: [`${bases.ledger ?? PRODUCT_BASES.ledger}/data/predictions/${rec.key}.json`],
        fields: [null],
        dateOf: (v) => v?.recordDate ?? null,
        notFound: `Long Tail Ledger does not serve a prediction dated ${rec.key}.`,
      };
    case "sentinel-model":
      return {
        attempts: [`${S}/api/models/${rec.sha256}`],
        fields: [null, "model"],
        notFound: "The model's content is not public, so only its registration (the memo and its time) can be shown.",
        registrationOnly: true,
      };
    default:
      return null;
  }
}

/**
 * Compare fetched content with a record. Returns
 *   { status: "match" | "mismatch" | "other-date" | "other-subject" | "unreadable", field, sha256, servedDate, candidates }
 * A match on any candidate field counts; otherwise every candidate's hash is reported.
 */
export async function compareContent(rec, body, plan, subtle) {
  const cands = [];
  for (const f of plan.fields) {
    const v = f === null ? body : body?.[f];
    if (v && typeof v === "object") cands.push({ field: f, value: v });
  }
  if (!cands.length) return { status: "unreadable", candidates: [] };
  const hashed = [];
  for (const c of cands) hashed.push({ field: c.field, value: c.value, sha256: await sha256Hex(canonicalJson(c.value), subtle) });
  const hit = hashed.find((c) => c.sha256 === rec.sha256);
  const out = (status, c) => ({ status, field: c.field, sha256: c.sha256, value: c.value, servedDate: plan.dateOf?.(c.value) ?? null, subject: plan.subjectOf?.(c.value) ?? null, candidates: hashed.map(({ field, sha256 }) => ({ field, sha256 })) });
  if (hit) return out("match", hit);
  const first = hashed[0];
  if (plan.dateOf) {
    const d = plan.dateOf(first.value);
    if (d && d !== rec.key) return out("other-date", first);
  }
  if (plan.subjectOf) {
    const s = plan.subjectOf(first.value);
    if (s && s !== rec.key) return out("other-subject", first);
  }
  return out("mismatch", first);
}

/**
 * Fetch and compare a record's content. Never throws for network trouble:
 *   { status: "match" | "mismatch" | "other-date" | "other-subject" | "not-available" | "blocked" | "error", url, ... }
 * "blocked" means the browser could not read the API at all (most often a missing
 * Access-Control-Allow-Origin header); the on-chain part of the check still stands.
 */
export async function checkContent(rec, { fetchFn = globalThis.fetch, subtle, bases } = {}) {
  const plan = contentPlan(rec, bases);
  if (!plan) return { status: "error", message: "Unknown record kind." };
  let lastOther = null, had404 = false;
  for (const url of plan.attempts) {
    let res;
    try { res = await fetchFn(url, { headers: { accept: "application/json" } }); }
    catch {
      // The record's own address said "no such record"; a blocked fallback does not change that.
      if (had404) return { status: "not-available", note: plan.notFound, registrationOnly: !!plan.registrationOnly, publicUrl: plan.attempts[0] };
      return { status: "blocked", url, publicUrl: plan.attempts[0] };
    }
    if (res.status === 404) { had404 = true; continue; }
    if (!res.ok) return { status: "error", url, publicUrl: plan.attempts[0], message: `The API answered HTTP ${res.status}.` };
    let body;
    try { body = await res.json(); } catch { return { status: "error", url, publicUrl: plan.attempts[0], message: "The API's answer is not JSON." }; }
    const r = await compareContent(rec, body, plan, subtle);
    if (r.status === "other-date") { lastOther = { ...r, url }; continue; }
    if (r.status === "unreadable") return { status: "error", url, publicUrl: plan.attempts[0], message: "The API's answer does not hold the record's content." };
    return { ...r, url, publicUrl: plan.attempts[0] };
  }
  if (lastOther) return { ...lastOther, status: "other-date", note: plan.notFound, publicUrl: plan.attempts[0] };
  return { status: "not-available", note: plan.notFound, registrationOnly: !!plan.registrationOnly, publicUrl: plan.attempts[0] };
}

/** Hash content the visitor pasted (JSON text), trying the same fields as the API check. */
export async function checkPasted(rec, text, subtle) {
  let body;
  try { body = JSON.parse(text); } catch { return { status: "error", message: "That is not valid JSON." }; }
  const plan = contentPlan(rec);
  // A visitor may paste the whole API answer or just the hashed part, so try both.
  const fields = [...plan.fields, ...(plan.fields.includes(null) ? [] : [null])];
  const r = await compareContent(rec, body, { ...plan, fields }, subtle);
  if (r.status === "unreadable") return { status: "error", message: "That JSON does not hold an object to hash." };
  return r;
}

// ---------------- the whole check ----------------

/**
 * Read one transaction and check it. Result:
 *   { signature, rpc, tried, tx: readTransaction(..), records: parseMemos(..)[], fromRecordingWallet, status }
 * status: "found" | "not-found" | "failed-tx" | "no-record"
 */
export async function readRecord(signature, { rpcs = DEFAULT_RPCS, fetchFn = globalThis.fetch, retryMs } = {}) {
  const { result, rpc, tried } = await rpcAny(rpcs, "getTransaction", [signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }], fetchFn, { retryMs });
  if (!result) return { signature, rpc, tried, status: "not-found" };
  const tx = readTransaction(result);
  const records = tx.memos.flatMap(parseMemos);
  const fromRecordingWallet = tx.signers.includes(RECORDING_WALLET);
  const status = tx.failed ? "failed-tx" : records.length ? "found" : "no-record";
  return { signature, rpc, tried, tx, records, fromRecordingWallet, status };
}

/** The recording wallet's latest records, from getSignaturesForAddress (memos come with it: one call). */
export async function recentRecords({ rpcs = DEFAULT_RPCS, fetchFn = globalThis.fetch, limit = 25, wallet = RECORDING_WALLET, retryMs } = {}) {
  const { result, rpc, tried } = await rpcAny(rpcs, "getSignaturesForAddress", [wallet, { limit }], fetchFn, { retryMs });
  const rows = (result ?? []).map((s) => ({
    signature: s.signature,
    blockTime: s.blockTime ? new Date(s.blockTime * 1000).toISOString() : null,
    failed: !!s.err,
    records: parseMemos(s.memo ?? ""),
  }));
  return { rows, rpc, tried };
}
