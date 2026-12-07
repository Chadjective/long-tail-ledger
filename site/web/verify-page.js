// The Verify page (#/verify, #/verify/<signature>). Everything runs in the visitor's browser:
// Solana is read from a public RPC, content from each product's public API, and the SHA-256 is
// computed with Web Crypto. Nothing goes through the Long Tail Ledger server.
import {
  RECORDING_WALLET, DEFAULT_RPCS, KINDS, PRODUCT_BASES, signatureFrom, readRecord, recentRecords, checkContent, checkPasted,
  explorerUrl, accountUrl,
} from "./verify-core.js";

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const tag = (kind, text) => `<span class="av-tag ${kind}">${esc(text)}</span>`;
const short = (s, n = 6) => (s && s.length > 2 * n + 1 ? `${s.slice(0, n)}…${s.slice(-n)}` : s ?? "");
const when = (iso) => (iso ? `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC` : "—");
const host = (u) => { try { return new URL(u).host; } catch { return u; } };

const RPC_KEY = "ltl.verify.rpc";
function customRpc() { try { return localStorage.getItem(RPC_KEY) || ""; } catch { return ""; } }
function setCustomRpc(v) { try { if (v) localStorage.setItem(RPC_KEY, v); else localStorage.removeItem(RPC_KEY); } catch { /* private mode: lasts for this page only */ } memRpc = v; }
let memRpc = null;
const rpcs = () => { const c = memRpc ?? customRpc(); return c ? [c] : DEFAULT_RPCS; };

let recentCache = null; // { at, value }

/** Short label for a record's key: a token mint, a date or a model name. */
const keyText = (r) => (r.keyName === "token" ? `token ${short(r.key)}` : r.keyName === "date" ? r.key : `model ${r.key}`);
const kindTag = (r) => tag(r.kind === "sentinel-warning" ? "warning" : "info", `${r.product} · ${r.what}`);

function rpcFailure(e) {
  const tried = e.tried ?? [{ url: e.url, message: e.message }];
  return `<div class="av-callout warning"><p><b>Could not read Solana.</b> ${tried.map((t) => `<span class="mono">${esc(host(t.url))}</span> ${esc(t.message)}.`).join(" ")}</p>
    <p class="prose">Public RPCs limit how often one visitor may ask. Wait a minute and try again, or put another mainnet RPC address in <a href="#v-settings" data-open-settings>RPC settings</a> below (any provider that allows browser requests works).</p></div>`;
}

function contentSummary(rec, value) {
  if (!value || typeof value !== "object") return "";
  if (rec.kind === "sentinel-warning") {
    const w = value;
    return `<p class="prose">Sentinel warning for <b>${esc(w.symbol ?? short(w.mint))}</b> issued ${esc(when(w.issuedAt))}:</p><ul class="prose">${(w.reasons ?? []).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
      <p class="links"><a href="${PRODUCT_BASES.sentinel}/#/?mint=${encodeURIComponent(w.mint)}" rel="noopener">Sentinel brief for this token →</a></p>`;
  }
  if (rec.kind === "repeat-winners-list") {
    return `<p class="prose">Repeat Winners leaderboard built ${esc(when(value.generatedAt))}${value.counts?.repeatWinners !== undefined ? `, listing ${esc(value.counts.repeatWinners)} wallets` : ""}.</p><p class="links"><a href="${PRODUCT_BASES.repeatWinners}/" rel="noopener">Repeat Winners →</a></p>`;
  }
  return "";
}

/** One record's content check, rendered. `c` is checkContent()'s or checkPasted()'s result. */
function contentBlock(rec, c, pasted = false) {
  const src = pasted ? "the content you pasted" : c.url ? `<a class="mono" href="${esc(c.url)}" rel="noopener">${esc(c.url.replace(/^https:\/\//, ""))}</a>` : "";
  const hashRows = (got) => `<div class="hashes"><div><span class="av-label">Recorded on chain</span><span class="mono">${esc(rec.sha256)}</span></div><div><span class="av-label">Computed in your browser</span><span class="mono ${got === rec.sha256 ? "same" : "differs"}">${esc(got)}</span></div></div>`;
  const field = c.field ? ` (its <code>${esc(c.field)}</code> field)` : "";
  switch (c.status) {
    case "match":
      return { verdict: "match", html: `<p>${tag("ok", "match")} SHA-256 of ${src}${field}, as canonical JSON, equals the hash in the memo.</p>${hashRows(c.sha256)}${contentSummary(rec, c.value)}` };
    case "mismatch":
      return { verdict: "mismatch", html: `<p>${tag("critical", "no match")} SHA-256 of ${src}${field} differs from the hash in the memo: the content served now is not what was recorded.${rec.kind === "repeat-winners-list" ? " A list rebuilt later on the same day would also differ." : ""}</p>${hashRows(c.sha256)}` };
    case "other-date":
      return { verdict: "unchecked", html: `<p>${tag("caution", "not compared")} ${esc(c.note)}</p><p class="prose muted">${src} serves the list dated <b>${esc(c.servedDate)}</b>, which hashes to <span class="mono">${esc(short(c.sha256, 10))}</span>. It is a different day's list, so it is not compared with the ${esc(rec.key)} record.</p>` };
    case "other-subject":
      return { verdict: "mismatch", html: `<p>${tag("critical", "no match")} ${src} returned content about <span class="mono">${esc(c.subject)}</span>, not ${esc(rec.key)}.</p>${hashRows(c.sha256)}` };
    case "not-available":
      return { verdict: c.registrationOnly ? "registered" : "unchecked", html: `<p>${tag(c.registrationOnly ? "info" : "caution", c.registrationOnly ? "registration only" : "content not available")} ${esc(c.note)}</p>${c.registrationOnly ? `<p class="prose muted">The memo proves the model's fingerprint existed at the block time above. Anyone later given the model can hash it and compare with <span class="mono">${esc(short(rec.sha256, 10))}</span>.</p>` : ""}` };
    case "blocked":
      return { verdict: "unchecked", blocked: true, html: `<p>${tag("caution", "content not checked")} Your browser could not read <a class="mono" href="${esc(c.publicUrl)}" rel="noopener">${esc(c.publicUrl.replace(/^https:\/\//, ""))}</a>. This is most often because the ${esc(rec.product)} API does not yet allow other sites to read it (no <code>Access-Control-Allow-Origin</code> header), or because you are offline.</p><p class="prose muted">The on-chain part above still stands. To finish the check yourself: open that link in a new tab, copy everything, and paste it below. The hash is computed here, in your browser.</p>` };
    default:
      return { verdict: "unchecked", html: `<p>${tag("caution", "content not checked")} ${esc(c.message ?? "The content could not be checked.")}</p>` };
  }
}

const VERDICT = {
  match: ["ok", "Match", "The record is on Solana, signed by the AVOID.NET recording wallet, and the content served today hashes to exactly what was recorded."],
  mismatch: ["critical", "No match", "The record is on Solana, but the content served today does not hash to what was recorded. Something changed after it was recorded."],
  unchecked: ["caution", "On chain · content not checked", "The record is on Solana and signed by the recording wallet. Its content could not be compared from this browser; see below."],
  registered: ["info", "Registered on chain", "The record is on Solana and signed by the recording wallet. Its content is not public, so only the registration can be shown."],
};

async function verify(app, sig) {
  const out = app.querySelector("#v-result");
  out.innerHTML = `<p class="skeleton">Reading transaction ${esc(short(sig, 8))} from Solana…</p>`;
  let r;
  try { r = await readRecord(sig, { rpcs: rpcs() }); }
  catch (e) { out.innerHTML = rpcFailure(e); wireSettingsLinks(app); return; }
  if (!out.isConnected) return;
  const via = `<span class="faint">via ${esc(host(r.rpc))}${r.tried.length ? ` (after ${r.tried.map((t) => `${esc(host(t.url))}: ${esc(t.kind)}`).join(", ")})` : ""}</span>`;
  if (r.status === "not-found") {
    out.innerHTML = `<div class="av-callout warning"><p>${tag("warning", "not found")} Solana mainnet has no confirmed transaction with this signature ${via}.</p><p class="prose">Check that the whole signature was pasted. Records from a test network (devnet) are not shown here.</p></div>`;
    return;
  }
  const t = r.tx;
  const signerOk = r.fromRecordingWallet;
  const steps = [];
  steps.push(`<div class="av-row ${r.status === "failed-tx" ? "critical" : "ok"}"><span class="grow"><b>1. On chain.</b> ${r.status === "failed-tx" ? "The transaction exists but failed, so it recorded nothing." : `Confirmed on Solana mainnet, block time <b>${esc(when(t.blockTime))}</b>, slot ${esc(t.slot ?? "—")}.`} ${via}</span><a href="${explorerUrl(sig)}" rel="noopener">explorer →</a></div>`);
  steps.push(`<div class="av-row ${signerOk ? "ok" : "critical"}"><span class="grow"><b>2. Signer.</b> ${t.signers.map((s) => `<a class="mono" href="${accountUrl(s)}" rel="noopener">${esc(s)}</a>`).join(", ") || "none"}${signerOk ? ` ${tag("ok", "recording wallet")}` : ` ${tag("critical", "not the recording wallet")}`}</span></div>`);
  steps.push(`<div class="av-row ${r.records.length ? "ok" : "warning"}"><span class="grow"><b>3. Memo.</b> ${t.memos.length ? t.memos.map((m) => `<span class="mono memo">${esc(m)}</span>`).join(" ") : "no memo in this transaction"} ${r.records.map(kindTag).join(" ")}</span></div>`);

  if (r.status !== "found" || !signerOk) {
    const why = r.status === "failed-tx" ? "The transaction failed." : !r.records.length ? "Its memo is not in any AVOID.NET family format." : "It was not signed by the AVOID.NET recording wallet, so it is not one of our records, whatever its memo says.";
    out.innerHTML = `<div class="av-callout critical"><p>${tag("critical", "not an AVOID.NET record")} ${esc(why)}</p></div><div class="av-rows steps">${steps.join("")}</div>`;
    return;
  }

  out.innerHTML = `<div id="v-verdict"></div><div class="av-rows steps">${steps.join("")}<div id="v-content"></div></div>`;
  const blocks = [];
  for (const rec of r.records) {
    const holder = document.createElement("div");
    holder.className = "av-row";
    holder.innerHTML = `<span class="grow"><b>4. Content.</b> <span class="skeleton">Fetching the ${esc(rec.what)} from ${esc(rec.product)} and hashing it…</span></span>`;
    out.querySelector("#v-content").append(holder);
    const c = await checkContent(rec);
    if (!out.isConnected) return;
    const b = contentBlock(rec, c);
    blocks.push(b);
    holder.className = `av-row ${b.verdict === "match" ? "ok" : b.verdict === "mismatch" ? "critical" : b.verdict === "registered" ? "" : "caution"}`;
    holder.innerHTML = `<div class="grow"><b>4. Content${r.records.length > 1 ? ` (${esc(keyText(rec))})` : ""}.</b> ${KINDS[rec.kind].confirmed ? "" : `<span class="faint">(format not confirmed)</span>`}${b.html}${b.blocked ? pasteBox(rec) : ""}</div>`;
    if (b.blocked) wirePaste(holder, rec, (pb) => { b.verdict = pb.verdict === "match" || pb.verdict === "mismatch" ? pb.verdict : b.verdict; b.pasted = true; holder.className = `av-row ${b.verdict === "match" ? "ok" : b.verdict === "mismatch" ? "critical" : "caution"}`; setVerdict(); });
  }
  function setVerdict() {
    const order = ["mismatch", "unchecked", "registered", "match"];
    const worst = order.find((v) => blocks.some((b) => b.verdict === v)) ?? "unchecked";
    const [cls, title, text] = VERDICT[worst];
    const pasted = blocks.some((b) => b.pasted) && (worst === "match" || worst === "mismatch");
    out.querySelector("#v-verdict").innerHTML = `<div class="av-callout ${cls} verdict"><p class="v-title">${tag(cls, title)}</p><p class="prose">${esc(pasted ? text.replace("the content served today", "the content you pasted") : text)}</p></div>`;
  }
  setVerdict();
}

const pasteBox = (rec) => `<div class="paste"><label class="av-label" for="paste-${esc(rec.sha256.slice(0, 8))}">Paste the content (JSON)</label><textarea id="paste-${esc(rec.sha256.slice(0, 8))}" rows="4" spellcheck="false" placeholder='{"…": …}'></textarea><button class="av-btn" type="button">Hash it in this browser</button><div class="paste-out"></div></div>`;
function wirePaste(el, rec, onResult) {
  const ta = el.querySelector("textarea"), btn = el.querySelector(".paste button"), outEl = el.querySelector(".paste-out");
  btn.addEventListener("click", async () => {
    const c = await checkPasted(rec, ta.value);
    const pb = contentBlock(rec, c, true);
    outEl.innerHTML = pb.html;
    onResult(pb);
  });
}

function wireSettingsLinks(app) {
  app.querySelectorAll("[data-open-settings]").forEach((a) => a.addEventListener("click", () => { const d = app.querySelector("#v-settings"); if (d) d.open = true; }));
}

async function loadRecent(app) {
  const box = app.querySelector("#v-recent");
  let v = recentCache && Date.now() - recentCache.at < 60_000 && recentCache.rpcKey === rpcs().join() ? recentCache.value : null;
  if (!v) {
    try { v = await recentRecords({ rpcs: rpcs(), limit: 25 }); recentCache = { at: Date.now(), value: v, rpcKey: rpcs().join() }; }
    catch (e) { if (box.isConnected) { box.innerHTML = rpcFailure(e); wireSettingsLinks(app); } return; }
  }
  if (!box.isConnected) return;
  const rows = v.rows.map((x) => {
    const rec = x.records[0];
    const href = `#/verify/${encodeURIComponent(x.signature)}`;
    if (!rec) return `<a class="av-row" href="${href}"><span class="grow muted">${x.failed ? "Failed transaction" : "Not a record (for example, the transfer that funded the wallet)"}</span><span class="right faint">${esc(when(x.blockTime))}</span></a>`;
    return `<a class="av-row ${rec.kind === "sentinel-warning" ? "warning" : ""}" href="${href}"><span class="grow">${kindTag(rec)} <span class="mono">${esc(keyText(rec))}</span></span><span class="right"><span class="faint">${esc(when(x.blockTime))}</span><span class="go">verify →</span></span></a>`;
  });
  box.innerHTML = `<div class="av-rows recent">${rows.join("") || `<div class="av-row muted">No transactions yet.</div>`}</div><p class="faint">The wallet's latest ${v.rows.length} transactions, read from Solana just now via ${esc(host(v.rpc))}. Memos come with the list, so this takes one request.</p>`;
}

export function renderVerify(app, arg) {
  const sig = arg ? signatureFrom(arg) : null;
  const cr = memRpc ?? customRpc();
  app.innerHTML = `
  <section class="av-hero"><p class="av-label">Verify</p><h1>Don't trust our servers. Check the chain.</h1>
    <p class="lede">Every AVOID.NET family record (a Sentinel warning or daily scorecard, a Repeat Winners daily list, a Long Tail Ledger prediction) is fingerprinted and written to Solana. Paste a transaction and your browser checks it: no Long Tail Ledger server involved.</p>
    <form class="av-search" id="v-form" autocomplete="off"><input type="text" id="v-sig" aria-label="Solana transaction signature or explorer link" placeholder="Transaction signature or explorer link" value="${esc(arg ?? "")}"><button class="av-btn primary" type="submit">Verify</button></form>
    ${arg && !sig ? `<p class="error">That is not a Solana transaction signature.</p>` : ""}
  </section>
  <div id="v-result"></div>
  <section class="av-card wallet"><p class="av-label">The recording wallet</p>
    <p><a class="mono addr" href="${accountUrl(RECORDING_WALLET)}" rel="noopener">${RECORDING_WALLET}</a></p>
    <p class="prose muted">Every record comes from this one wallet: Sentinel and Repeat Winners sign with it, and the check above flags any transaction it did not sign, whatever its memo says. Its full history is public in any Solana explorer.</p></section>
  <section class="v-sec"><p class="av-label">Recent records</p><div id="v-recent"><p class="skeleton">Reading the wallet's latest transactions from Solana…</p></div></section>
  <section class="v-sec prose"><h2>How the check works</h2><ol>
    <li>Your browser asks a public Solana RPC for the transaction (<code>getTransaction</code>) and reads its block time, its signer and its SPL Memo.</li>
    <li>The memo says which product wrote it, what the record is about, and the record's SHA-256.</li>
    <li>Your browser fetches the record from that product's public API, writes it as canonical JSON (keys sorted at every level, no spaces) and hashes it with Web Crypto.</li>
    <li>Same hash: the content you can read today is exactly what was recorded at that block time. Different hash: it changed.</li></ol>
    <p>A memo cannot be edited or back-dated once it is in a block, so the hash and time are fixed. What the chain cannot show is whether a record was <i>left out</i>; the wallet's full history is there for that.</p></section>
  <section class="v-sec"><h2>Record formats</h2><div class="av-table-wrap"><table class="av-table formats"><thead><tr><th>Memo</th><th>What</th><th>Content checked against</th></tr></thead><tbody>
    <tr><td class="mono">avoid-sentinel:v1:&lt;token&gt;:&lt;sha256&gt;</td><td>Sentinel warning</td><td class="mono">${host(PRODUCT_BASES.sentinel)}/api/warnings/&lt;sha256&gt; (its <code>warning</code> field)</td></tr>
    <tr><td class="mono">repeat-winners:v1:&lt;date&gt;:&lt;sha256&gt;</td><td>Repeat Winners daily list</td><td class="mono">${host(PRODUCT_BASES.repeatWinners)}/api/leaderboard?date=&lt;date&gt;, only if the list served is for that date</td></tr>
    <tr><td class="mono">avoid-sentinel-scorecard:v1:&lt;date&gt;:&lt;sha256&gt;</td><td>Sentinel daily scorecard</td><td class="mono">${host(PRODUCT_BASES.sentinel)}/api/scorecard?date=&lt;date&gt; (the whole body)</td></tr>
    <tr><td class="mono">long-tail-ledger-prediction:v1:&lt;date&gt;:&lt;sha256&gt;</td><td>Long Tail Ledger prediction</td><td class="mono">${host(PRODUCT_BASES.ledger)}/data/predictions/&lt;date&gt;.json</td></tr>
    <tr><td class="mono">avoid-sentinel-model:v1:&lt;name&gt;:&lt;sha256&gt;</td><td>Pre-registered warning model</td><td class="mono">${host(PRODUCT_BASES.sentinel)}/api/models/&lt;sha256&gt; if served; otherwise registration only</td></tr>
  </tbody></table></div></section>
  <details class="av-card" id="v-settings"><summary class="av-label">RPC settings</summary>
    <p class="prose muted">By default the page asks ${DEFAULT_RPCS.map((u) => `<span class="mono">${esc(host(u))}</span>`).join(", then ")}. Use your own mainnet RPC if those are busy; it is kept in this browser only.</p>
    <form class="av-search" id="v-rpc-form"><input type="text" id="v-rpc" aria-label="Solana RPC address" placeholder="https://…" value="${esc(cr)}"><button class="av-btn" type="submit">Use</button><button class="av-btn" type="button" id="v-rpc-reset">Default</button></form>
    <p class="faint" id="v-rpc-now">Now using: ${rpcs().map((u) => esc(host(u))).join(", then ")}</p></details>`;

  app.querySelector("#v-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const raw = app.querySelector("#v-sig").value;
    const s = signatureFrom(raw);
    if (!s) { app.querySelector("#v-result").innerHTML = `<p class="error">That is not a Solana transaction signature. Paste the long code from an explorer, or an explorer link.</p>`; return; }
    const target = `#/verify/${encodeURIComponent(s)}`;
    if (location.hash === target) verify(app, s); else location.hash = target;
  });
  app.querySelector("#v-rpc-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const v = app.querySelector("#v-rpc").value.trim();
    if (v && !/^https:\/\/[^\s]+$/.test(v)) { app.querySelector("#v-rpc-now").textContent = "Give an https:// address."; return; }
    setCustomRpc(v); recentCache = null; renderVerify(app, arg);
  });
  app.querySelector("#v-rpc-reset").addEventListener("click", () => { setCustomRpc(""); recentCache = null; renderVerify(app, arg); });
  wireSettingsLinks(app);
  // One request at a time: public RPCs rate-limit bursts from a single visitor.
  if (sig) verify(app, sig).finally(() => loadRecent(app)); else loadRecent(app);
}
