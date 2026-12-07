import { describe, expect, it } from "vitest";
import { createHash, webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  RECORDING_WALLET, canonicalJson, sha256Hex, parseMemos, signatureFrom, readTransaction, rpcCall, rpcAny, RpcError,
  contentPlan, checkContent, checkPasted, readRecord, recentRecords,
} from "../web/verify-core.js";

const subtle = webcrypto.subtle;
const nodeSha = (s) => createHash("sha256").update(s, "utf8").digest("hex");
const TX = JSON.parse(readFileSync(new URL("./fixtures/tx-repeat-winners-2026-12-03.json", import.meta.url), "utf8"));
const SIG = "5phTTocC41NkEcYimdUHZE5GLEAHDXvhvwBECz7T9kziaxFnvPLXY9Jd3zq82FqgzPXKhYjnZtFeT5wWJpPNy5Za";
const MINT = "G7vQWurMkMMm2dU3iZpXYFTHT9Biio4F4gZCrwFpKNwG";
const H = "a".repeat(64);

/** A fake fetch: url -> { status, body } | "throw" (what a CORS block looks like to a page). */
function fakeFetch(routes) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    const key = init?.method === "POST" ? `${url} ${JSON.parse(init.body).method}` : url;
    const r = typeof routes === "function" ? routes(key) : routes[key];
    if (r === undefined || r === "throw") throw new TypeError("Failed to fetch");
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => (typeof r.body === "string" ? JSON.parse(r.body) : r.body) };
  };
  fn.calls = calls;
  return fn;
}
const rpcOk = (result) => ({ status: 200, body: { jsonrpc: "2.0", id: 1, result } });

describe("canonical JSON and SHA-256", () => {
  it("sorts keys at every level and drops undefined fields", () => {
    expect(canonicalJson({ b: 1, a: { d: [3, { z: 1, y: null }], c: "x" }, u: undefined })).toBe('{"a":{"c":"x","d":[3,{"y":null,"z":1}]},"b":1}');
    expect(canonicalJson([undefined, 1])).toBe("[null,1]");
    expect(canonicalJson("é\n")).toBe('"é\\n"');
  });
  it("gives the same text after a JSON round trip (what the browser gets from an API)", () => {
    const v = { value: -0.16792234567891234, n: 1e21, s: "−24.6%", list: [{ k: "b", a: 2 }] };
    expect(canonicalJson(JSON.parse(JSON.stringify(v)))).toBe(canonicalJson(v));
  });
  it("hashes with Web Crypto exactly as Node's createHash does", async () => {
    for (const s of ["", "abc", canonicalJson({ b: [1, 2], a: "Ünïcode −" })]) expect(await sha256Hex(s, subtle)).toBe(nodeSha(s));
    expect(await sha256Hex("abc", subtle)).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});

describe("memo parsing and routing", () => {
  it("reads all four record kinds", () => {
    const r = parseMemos(`avoid-sentinel:v1:${MINT}:${H}`)[0];
    expect(r).toMatchObject({ kind: "sentinel-warning", key: MINT, sha256: H, keyName: "token" });
    expect(parseMemos(`repeat-winners:v1:2026-12-03:${H}`)[0]).toMatchObject({ kind: "repeat-winners-list", key: "2026-12-03" });
    expect(parseMemos(`avoid-sentinel-scorecard:v1:2026-12-04:${H}`)[0]).toMatchObject({ kind: "sentinel-scorecard", key: "2026-12-04" });
    expect(parseMemos(`avoid-sentinel-model:v1:price-vs-sol.v2:${H}`)[0]).toMatchObject({ kind: "sentinel-model", key: "price-vs-sol.v2" });
  });
  it("does not confuse the sentinel prefixes or accept look-alikes", () => {
    expect(parseMemos(`avoid-sentinel-scorecard:v1:2026-12-04:${H}`).map((r) => r.kind)).toEqual(["sentinel-scorecard"]);
    expect(parseMemos(`xavoid-sentinel:v1:${MINT}:${H}`)).toEqual([]);
    expect(parseMemos(`repeat-winners:v1:2026-12-03:${H}0`)).toEqual([]);
    expect(parseMemos(`repeat-winners:v2:2026-12-03:${H}`)).toEqual([]);
    expect(parseMemos(`repeat-winners:v1:2026-12-03:${"A".repeat(64)}`)).toEqual([]);
    expect(parseMemos("hello")).toEqual([]);
    expect(parseMemos(`avoid-sentinel-model:v1:Upper:${H}`)).toEqual([]);
  });
  it("reads the getSignaturesForAddress form and log lines", () => {
    const rs = parseMemos(`[93] repeat-winners:v1:2026-12-03:${H}; [127] avoid-sentinel:v1:${MINT}:${"b".repeat(64)}`);
    expect(rs.map((r) => r.kind)).toEqual(["repeat-winners-list", "sentinel-warning"]);
    expect(parseMemos(`Program log: Memo (len 93): "repeat-winners:v1:2026-12-03:${H}"`)).toHaveLength(1);
  });
  it("takes a signature or an explorer link", () => {
    expect(signatureFrom(` ${SIG} `)).toBe(SIG);
    expect(signatureFrom(`https://explorer.solana.com/tx/${SIG}?cluster=mainnet-beta`)).toBe(SIG);
    expect(signatureFrom(`https://solscan.io/tx/${SIG}`)).toBe(SIG);
    expect(signatureFrom("not a signature")).toBeNull();
    expect(signatureFrom(MINT)).toBeNull();
  });
  it("routes each kind to its product's public API", () => {
    const [w] = parseMemos(`avoid-sentinel:v1:${MINT}:${H}`);
    expect(contentPlan(w).attempts).toEqual([`https://avoid-sentinel-production.up.railway.app/api/warnings/${H}`]);
    const [l] = parseMemos(`repeat-winners:v1:2026-12-03:${H}`);
    expect(contentPlan(l).attempts).toEqual(["https://repeat-winners-production.up.railway.app/api/leaderboard?date=2026-12-03", "https://repeat-winners-production.up.railway.app/api/leaderboard"]);
    const [s] = parseMemos(`avoid-sentinel-scorecard:v1:2026-12-04:${H}`);
    expect(contentPlan(s).attempts[0]).toBe("https://avoid-sentinel-production.up.railway.app/api/scorecard?date=2026-12-04");
    const [m] = parseMemos(`avoid-sentinel-model:v1:m1:${H}`);
    expect(contentPlan(m).attempts[0]).toBe(`https://avoid-sentinel-production.up.railway.app/api/models/${H}`);
  });
});

describe("reading a transaction", () => {
  it("finds the memo, signer and time in the real Repeat Winners record", () => {
    const t = readTransaction(TX);
    expect(t.memos).toEqual(["repeat-winners:v1:2026-12-03:a36c1ea484f03e251089a1998c85ef9a854e83fe0106c6d12b1ee34fa3060512"]);
    expect(t.signers).toEqual([RECORDING_WALLET]);
    expect(t.blockTime).toBe("2026-12-03T22:38:36.000Z");
    expect(t.failed).toBe(false);
  });
  it("falls back to log lines and the header's signer count without jsonParsed", () => {
    const raw = { blockTime: 1, meta: { err: null, logMessages: [`Program log: Memo (len 93): "repeat-winners:v1:2026-12-03:${H}"`] }, transaction: { message: { header: { numRequiredSignatures: 1 }, accountKeys: [RECORDING_WALLET, "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"], instructions: [{ programIdIndex: 1, data: "x" }] } } };
    const t = readTransaction(raw);
    expect(t.memos).toHaveLength(1);
    expect(t.signers).toEqual([RECORDING_WALLET]);
  });
});

describe("RPC errors", () => {
  it("names a CORS or network block, a rate limit and a refusal", async () => {
    await expect(rpcCall("https://r", "x", [], fakeFetch({}))).rejects.toMatchObject({ kind: "network" });
    await expect(rpcCall("https://r", "x", [], fakeFetch({ "https://r x": { status: 429, body: "{}" } }))).rejects.toMatchObject({ kind: "rate-limit" });
    await expect(rpcCall("https://r", "x", [], fakeFetch({ "https://r x": { status: 403, body: { error: { code: 403, message: "Access forbidden" } } } }))).rejects.toMatchObject({ kind: "refused" });
    await expect(rpcCall("https://r", "x", [], fakeFetch({ "https://r x": { status: 200, body: { error: { code: -32602, message: "bad" } } } }))).rejects.toBeInstanceOf(RpcError);
  });
  it("moves on to the next RPC and says which answered", async () => {
    const f = fakeFetch({ "https://a getTransaction": { status: 403, body: "{}" }, "https://b getTransaction": rpcOk(TX) });
    const r = await readRecord(SIG, { rpcs: ["https://a", "https://b"], fetchFn: f });
    expect(r.rpc).toBe("https://b");
    expect(r.tried.map((t) => t.kind)).toEqual(["refused"]);
    expect(r.status).toBe("found");
    expect(r.fromRecordingWallet).toBe(true);
    expect(r.records[0].key).toBe("2026-12-03");
    await expect(rpcAny(["https://a"], "getTransaction", [], f)).rejects.toMatchObject({ tried: [{ url: "https://a", kind: "refused" }] });
  });
  it("waits and tries once more when the only problem was a rate limit", async () => {
    let n = 0;
    const f = fakeFetch((key) => (key === "https://b getTransaction" ? (n++ === 0 ? { status: 429, body: "{}" } : rpcOk(TX)) : undefined));
    const r = await readRecord(SIG, { rpcs: ["https://b"], fetchFn: f, retryMs: 0 });
    expect(r.status).toBe("found");
    expect(r.tried.map((t) => t.kind)).toEqual(["rate-limit"]);
    const always = fakeFetch(() => ({ status: 429, body: "{}" }));
    await expect(rpcAny(["https://b"], "getTransaction", [], always, { retryMs: 0 })).rejects.toMatchObject({ kind: "rate-limit" });
    expect(always.calls).toHaveLength(2);
  });
  it("reports a transaction that is not on chain, or not signed by the recording wallet", async () => {
    expect((await readRecord(SIG, { rpcs: ["https://b"], fetchFn: fakeFetch({ "https://b getTransaction": rpcOk(null) }) })).status).toBe("not-found");
    const other = structuredClone(TX);
    other.transaction.message.accountKeys[0].pubkey = MINT;
    const r = await readRecord(SIG, { rpcs: ["https://b"], fetchFn: fakeFetch({ "https://b getTransaction": rpcOk(other) }) });
    expect(r.fromRecordingWallet).toBe(false);
  });
  it("lists recent records from one getSignaturesForAddress call", async () => {
    const f = fakeFetch({ "https://b getSignaturesForAddress": rpcOk([{ signature: SIG, blockTime: 1796337516, err: null, memo: `[93] repeat-winners:v1:2026-12-03:${H}` }, { signature: "x", blockTime: null, err: null, memo: null }]) });
    const r = await recentRecords({ rpcs: ["https://b"], fetchFn: f });
    expect(r.rows[0].records[0].kind).toBe("repeat-winners-list");
    expect(r.rows[1].records).toEqual([]);
    expect(JSON.parse(f.calls[0].init.body).params[0]).toBe(RECORDING_WALLET);
  });
});

describe("checking content against the record", () => {
  const warning = { version: 1, mint: MINT, symbol: "BIRB", issuedAt: "2026-12-04T10:44:16.216Z", reasons: ["r"], signals: [{ key: "k", value: -0.1, threshold: -0.16, direction: "below" }], receipts: [] };
  const list = (generatedAt, n = 1) => ({ generatedAt, counts: { repeatWinners: n }, winners: [{ wallet: "w", wins: 3 }] });

  it("matches a Sentinel warning by its `warning` field", async () => {
    const fp = nodeSha(canonicalJson(warning));
    const [rec] = parseMemos(`avoid-sentinel:v1:${MINT}:${fp}`);
    const url = `https://avoid-sentinel-production.up.railway.app/api/warnings/${fp}`;
    const r = await checkContent(rec, { subtle, fetchFn: fakeFetch({ [url]: { status: 200, body: { fingerprint: fp, warning, record: null, fingerprintMatches: true } } }) });
    expect(r).toMatchObject({ status: "match", field: "warning", sha256: fp });
  });
  it("reports an edited warning as no match, with the hash it got", async () => {
    const fp = nodeSha(canonicalJson(warning));
    const [rec] = parseMemos(`avoid-sentinel:v1:${MINT}:${fp}`);
    const url = `https://avoid-sentinel-production.up.railway.app/api/warnings/${fp}`;
    const edited = { ...warning, reasons: ["changed"] };
    const r = await checkContent(rec, { subtle, fetchFn: fakeFetch({ [url]: { status: 200, body: { warning: edited } } }) });
    expect(r.status).toBe("mismatch");
    expect(r.sha256).toBe(nodeSha(canonicalJson(edited)));
  });
  it("says the content could not be read when the browser blocks the API (no CORS header)", async () => {
    const [rec] = parseMemos(`avoid-sentinel:v1:${MINT}:${H}`);
    expect(await checkContent(rec, { subtle, fetchFn: fakeFetch({}) })).toMatchObject({ status: "blocked" });
  });
  it("matches a Repeat Winners list served for its date", async () => {
    const l = list("2026-12-03T22:25:23.891Z");
    const [rec] = parseMemos(`repeat-winners:v1:2026-12-03:${nodeSha(canonicalJson(l))}`);
    const R = "https://repeat-winners-production.up.railway.app";
    const r = await checkContent(rec, { subtle, fetchFn: fakeFetch({ [`${R}/api/leaderboard?date=2026-12-03`]: { status: 200, body: l } }) });
    expect(r).toMatchObject({ status: "match", field: null, servedDate: "2026-12-03" });
  });
  it("never compares a list from another day: it says that day's content is not available", async () => {
    const old = list("2026-12-03T22:25:23.891Z"), now = list("2026-12-04T22:00:00.000Z", 2);
    const [rec] = parseMemos(`repeat-winners:v1:2026-12-03:${nodeSha(canonicalJson(old))}`);
    const R = "https://repeat-winners-production.up.railway.app";
    // An older server ignores ?date and serves today's list on both URLs.
    const f = fakeFetch({ [`${R}/api/leaderboard?date=2026-12-03`]: { status: 200, body: now }, [`${R}/api/leaderboard`]: { status: 200, body: now } });
    const r = await checkContent(rec, { subtle, fetchFn: f });
    expect(r.status).toBe("other-date");
    expect(r.servedDate).toBe("2026-12-04");
    expect(r.note).toMatch(/not available yet/);
    // A server with the dated endpoint that does not know the day: 404, then today's list.
    const f2 = fakeFetch({ [`${R}/api/leaderboard?date=2026-12-03`]: { status: 404, body: {} }, [`${R}/api/leaderboard`]: { status: 200, body: now } });
    expect((await checkContent(rec, { subtle, fetchFn: f2 })).status).toBe("other-date");
    // The dated endpoint says 404 and today's list cannot be read cross-origin: not available, not "blocked".
    const f3 = fakeFetch({ [`${R}/api/leaderboard?date=2026-12-03`]: { status: 404, body: {} } });
    expect((await checkContent(rec, { subtle, fetchFn: f3 })).status).toBe("not-available");
  });
  it("reports a same-day list that changed after it was recorded as no match", async () => {
    const recorded = list("2026-12-03T22:25:23.891Z"), changed = list("2026-12-03T23:59:00.000Z", 9);
    const [rec] = parseMemos(`repeat-winners:v1:2026-12-03:${nodeSha(canonicalJson(recorded))}`);
    const R = "https://repeat-winners-production.up.railway.app";
    const r = await checkContent(rec, { subtle, fetchFn: fakeFetch({ [`${R}/api/leaderboard?date=2026-12-03`]: { status: 200, body: changed } }) });
    expect(r.status).toBe("mismatch");
  });
  it("accepts a scorecard as the whole body or a `scorecard` field; a missing one is not available", async () => {
    const card = { date: "2026-12-04", warnings: 8, hits: 2 };
    const fp = nodeSha(canonicalJson(card));
    const [rec] = parseMemos(`avoid-sentinel-scorecard:v1:2026-12-04:${fp}`);
    const url = "https://avoid-sentinel-production.up.railway.app/api/scorecard?date=2026-12-04";
    expect((await checkContent(rec, { subtle, fetchFn: fakeFetch({ [url]: { status: 200, body: card } }) })).status).toBe("match");
    expect((await checkContent(rec, { subtle, fetchFn: fakeFetch({ [url]: { status: 200, body: { scorecard: card, sha256: fp } } }) })).field).toBe("scorecard");
    expect((await checkContent(rec, { subtle, fetchFn: fakeFetch({ [url]: { status: 404, body: {} } }) })).status).toBe("not-available");
  });
  it("matches a served model file by its hash", async () => {
    const model = { name: "m1", rules: [{ key: "price_vs_sol_14d", threshold: -0.166 }] };
    const fp = nodeSha(canonicalJson(model));
    const [rec] = parseMemos(`avoid-sentinel-model:v1:m1:${fp}`);
    const r = await checkContent(rec, { subtle, fetchFn: fakeFetch({ [`https://avoid-sentinel-production.up.railway.app/api/models/${fp}`]: { status: 200, body: canonicalJson(model) } }) });
    expect(r.status).toBe("match");
  });
  it("shows a model as registration only when its content is not public", async () => {
    const [rec] = parseMemos(`avoid-sentinel-model:v1:m1:${H}`);
    const r = await checkContent(rec, { subtle, fetchFn: fakeFetch({ [`https://avoid-sentinel-production.up.railway.app/api/models/${H}`]: { status: 404, body: {} } }) });
    expect(r).toMatchObject({ status: "not-available", registrationOnly: true });
  });
  it("checks JSON the visitor pasted", async () => {
    const fp = nodeSha(canonicalJson(warning));
    const [rec] = parseMemos(`avoid-sentinel:v1:${MINT}:${fp}`);
    expect((await checkPasted(rec, JSON.stringify({ warning }, null, 2), subtle)).status).toBe("match");
    expect((await checkPasted(rec, JSON.stringify(warning), subtle)).status).toBe("match");
    expect((await checkPasted(rec, "{oops", subtle)).status).toBe("error");
  });
});

describe("Long Tail Ledger prediction records", () => {
  const text = readFileSync(new URL("../../data/predictions/2026-12-07.json", import.meta.url), "utf8");
  const memo = `long-tail-ledger-prediction:v1:2026-12-07:${nodeSha(text)}`;
  it("recognises the memo and points at the prediction file", () => {
    const [rec] = parseMemos(`Memo (len 106): "${memo}"`);
    expect(rec).toMatchObject({ kind: "ledger-prediction", key: "2026-12-07", sha256: nodeSha(text) });
    expect(contentPlan(rec).attempts[0]).toBe("https://long-tail-ledger-production.up.railway.app/data/predictions/2026-12-07.json");
  });
  it("the committed file matches its fingerprint when pasted", async () => {
    const [rec] = parseMemos(memo);
    const r = await checkPasted(rec, text, subtle);
    expect(r.status).toBe("match");
  });
});
