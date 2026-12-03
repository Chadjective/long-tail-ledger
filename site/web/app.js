// Long Tail Ledger web client. No framework, no build step, no chart library.
// Every figure is read from /data/summary.json (built by site/summary.ts from the study files).
const $ = (s, el = document) => el.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ---------- formatting ----------
const num = (n) => (n === null || n === undefined ? "—" : Number(n).toLocaleString("en-US"));
const pct = (x) => (x === null || x === undefined ? "—" : Math.round(x * 100) + "%");
const pctS = (x) => {
  if (x === null || x === undefined) return "—";
  const v = x * 100, a = Math.abs(v);
  const t = a < 10 ? a.toFixed(1) : Math.round(a).toLocaleString("en-US");
  return (v > 0 ? "+" : v < 0 ? "−" : "") + t + "%";
};
/** Distance below peak with one decimal, so −99.9% is not rounded to −100%. */
const fromPeakText = (x) => (x === null || x === undefined ? "—" : "−" + (Math.abs(x) * 100).toFixed(1) + "%");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (d) => { if (!d) return "—"; const [y, m, dd] = d.split("-"); return `${Number(dd)} ${MONTHS[Number(m) - 1]} ${y}`; };
const daysText = (n) => (n === null || n === undefined ? "—" : n === 1 ? "1 day" : `${num(n)} days`);
const truncate = (s, n) => (s.length > n ? s.slice(0, Math.max(1, n - 1)) + "…" : s);

// ---------- tooltip (one for the page; text only, never HTML) ----------
const tip = $("#tip");
function showTip(text, x, y) {
  tip.textContent = "";
  const [head, ...rest] = String(text).split("\n");
  const b = document.createElement("b"); b.textContent = head; tip.append(b);
  for (const line of rest) { const d = document.createElement("div"); d.textContent = line; tip.append(d); }
  tip.hidden = false;
  const r = tip.getBoundingClientRect();
  const left = Math.min(window.innerWidth - r.width - 8, Math.max(8, x + 14));
  const top = y - r.height - 12 < 8 ? y + 16 : y - r.height - 12;
  tip.style.left = left + "px"; tip.style.top = top + "px";
}
const hideTip = () => { tip.hidden = true; };
document.addEventListener("pointermove", (e) => {
  const t = e.target.closest?.("[data-tip]");
  if (t) showTip(t.getAttribute("data-tip"), e.clientX, e.clientY);
  else if (!e.target.closest?.("[data-crosshair]")) hideTip();
});
document.addEventListener("focusin", (e) => {
  const t = e.target.closest?.("[data-tip]");
  if (t) { const r = t.getBoundingClientRect(); showTip(t.getAttribute("data-tip"), r.left + r.width / 2, r.top); } else hideTip();
});
document.addEventListener("scroll", hideTip, { passive: true });

// ---------- charts: hand-drawn inline SVG, redrawn at the container's width ----------
let charts = [];
function chart(el, draw) {
  const c = { el, draw };
  charts.push(c);
  c.el.innerHTML = draw(Math.max(260, el.clientWidth || 320));
  return c;
}
let resizeTimer;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { for (const c of charts) if (c.el.isConnected) c.el.innerHTML = c.draw(Math.max(260, c.el.clientWidth || 320)); }, 120);
});
const svgOpen = (w, h, label) => `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${esc(label)}">`;

/** A bar with a 4px rounded data end and a square baseline end. */
function barPath(x0, y, w, h, toLeft = false) {
  if (w <= 0.5) return "";
  const r = Math.min(4, w, h / 2);
  if (!toLeft) return `M${x0},${y}h${w - r}q${r},0 ${r},${r}v${h - 2 * r}q0,${r} ${-r},${r}h${-(w - r)}z`;
  return `M${x0},${y}h${-(w - r)}q${-r},0 ${-r},${r}v${h - 2 * r}q0,${r} ${r},${r}h${w - r}z`;
}

/**
 * Horizontal bars, one series. rows: { label, value, text, tip }.
 * Narrow screens put each label above its bar so the bars get the full width.
 */
function hbars(el, rows, { max, label = "Bar chart", color = "var(--c1)", compact = false } = {}) {
  return chart(el, (W) => {
    const stack = W < 520;
    const labelW = stack ? 0 : Math.min(190, Math.round(W * 0.36));
    const valW = 64, barH = compact ? 12 : 14;
    const rowH = stack ? (compact ? 36 : 40) : compact ? 26 : 30;
    const plotW = Math.max(40, W - labelW - valW);
    const m = max ?? Math.max(1e-9, ...rows.map((r) => r.value ?? 0));
    const H = rows.length * rowH + 4;
    let s = svgOpen(W, H, label);
    rows.forEach((r, i) => {
      const y = i * rowH;
      const by = stack ? y + rowH - barH - 5 : y + (rowH - barH) / 2;
      const bw = r.value === null || r.value === undefined ? 0 : (Math.max(0, r.value) / m) * plotW;
      const maxChars = stack ? Math.floor(W / 6.6) : Math.floor((labelW - 10) / 6.6);
      s += `<g data-tip="${esc(r.tip ?? `${r.label}\n${r.text}`)}" tabindex="0">`;
      s += `<rect class="hit" x="0" y="${y}" width="${W}" height="${rowH}"/>`;
      s += stack
        ? `<text class="strong" x="0" y="${y + 13}">${esc(truncate(r.label, maxChars))}</text>`
        : `<text class="strong" x="${labelW - 10}" y="${by + barH / 2 + 4}" text-anchor="end">${esc(truncate(r.label, maxChars))}</text>`;
      s += `<path class="mark" fill="${r.color ?? color}" d="${barPath(labelW, by, bw, barH)}"/>`;
      s += `<text class="val" x="${labelW + bw + 6}" y="${by + barH / 2 + 4}">${esc(r.text)}</text></g>`;
    });
    s += `<line class="axis" x1="${labelW + 0.5}" x2="${labelW + 0.5}" y1="0" y2="${H - 4}"/>`;
    return s + "</svg>";
  });
}

/** Thin columns over time (one series) with year labels on the x-axis. */
function columns(el, pts, { label = "Column chart", color = "var(--c1)" } = {}) {
  return chart(el, (W) => {
    const H = 210, L = 40, B = 24, T = 10, plotW = W - L - 4, plotH = H - B - T;
    const max = Math.max(...pts.map((p) => p.value));
    const step = niceStep(max, 4), top = Math.ceil(max / step) * step;
    const slot = plotW / pts.length, bw = Math.max(2, Math.min(24, slot - 2));
    let s = svgOpen(W, H, label);
    for (let v = 0; v <= top; v += step) {
      const y = T + plotH - (v / top) * plotH;
      s += `<line class="grid" x1="${L}" x2="${W}" y1="${y}" y2="${y}"/><g class="tick"><text x="${L - 6}" y="${y + 4}" text-anchor="end">${num(v)}</text></g>`;
    }
    pts.forEach((p, i) => {
      const x = L + i * slot + (slot - bw) / 2, h = (p.value / top) * plotH;
      const r = Math.min(2, bw / 2, h);
      const y = T + plotH - h;
      s += `<g data-tip="${esc(p.tip)}" tabindex="0"><rect class="hit" x="${L + i * slot}" y="${T}" width="${slot}" height="${plotH}"/>`;
      s += h > 0 ? `<path class="mark" fill="${color}" d="M${x},${y + plotH * 0 + h}v${-(h - r)}q0,${-r} ${r},${-r}h${bw - 2 * r}q${r},0 ${r},${r}v${h - r}z"/>` : "";
      s += `</g>`;
      if (p.tick) s += `<text x="${x + bw / 2}" y="${H - 6}" text-anchor="middle">${esc(p.tick)}</text>`;
    });
    s += `<line class="axis" x1="${L}" x2="${W}" y1="${T + plotH + 0.5}" y2="${T + plotH + 0.5}"/>`;
    return s + "</svg>";
  });
}

function niceStep(max, n) {
  const raw = max / n, p = Math.pow(10, Math.floor(Math.log10(raw || 1)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= raw) return m * p;
  return 10 * p;
}

/** One line (share 0..1 against days) with a crosshair that snaps to the nearest day. */
function line(el, pts, { label = "Line chart", xTicks = [], labelAt = [], xName = "day", tipFor } = {}) {
  const c = chart(el, (W) => {
    const H = 230, L = 40, R = 14, T = 12, B = 26, plotW = W - L - R, plotH = H - T - B;
    const xMax = pts[pts.length - 1].day;
    const X = (d) => L + (d / xMax) * plotW, Y = (v) => T + plotH - v * plotH;
    let s = svgOpen(W, H, label);
    for (const v of [0, 0.25, 0.5, 0.75, 1]) s += `<line class="grid" x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}"/><g class="tick"><text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end">${v * 100}%</text></g>`;
    for (const d of xTicks) s += `<g class="tick"><text x="${X(d)}" y="${H - 6}" text-anchor="middle">${d}</text></g>`;
    s += `<text x="${W - R}" y="${H - 6}" text-anchor="end" opacity="0">${esc(xName)}</text>`;
    const good = pts.filter((p) => p.share !== null);
    s += `<path d="M${good.map((p) => `${X(p.day).toFixed(1)},${Y(p.share).toFixed(1)}`).join("L")}L${X(good[good.length - 1].day)},${Y(0)}L${X(good[0].day)},${Y(0)}z" fill="var(--c1)" opacity=".1"/>`;
    s += `<path d="M${good.map((p) => `${X(p.day).toFixed(1)},${Y(p.share).toFixed(1)}`).join("L")}" fill="none" stroke="var(--c1)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    s += `<line class="axis" x1="${L}" x2="${W - R}" y1="${Y(0) + 0.5}" y2="${Y(0) + 0.5}"/>`;
    for (const d of labelAt) {
      const p = pts.find((q) => q.day === d); if (!p || p.share === null) continue;
      const anchor = X(d) > W - 90 ? "end" : "start";
      s += `<circle cx="${X(d)}" cy="${Y(p.share)}" r="4.5" fill="var(--c1)" stroke="var(--panel)" stroke-width="2"/>`;
      s += `<text class="val" x="${X(d) + (anchor === "end" ? -8 : 8)}" y="${Y(p.share) + 16}" text-anchor="${anchor}">${pct(p.share)} by day ${d}</text>`;
    }
    s += `<line data-x class="axis" x1="0" x2="0" y1="${T}" y2="${T + plotH}" visibility="hidden"/><circle data-dot r="4.5" fill="var(--c1)" stroke="var(--panel)" stroke-width="2" visibility="hidden"/>`;
    s += `<rect data-crosshair x="${L}" y="${T}" width="${plotW}" height="${plotH}" fill="transparent" data-l="${L}" data-w="${plotW}" data-t="${T}" data-h="${plotH}" data-max="${xMax}" tabindex="0" aria-label="Move along the curve with the arrow keys"/>`;
    return s + "</svg>";
  });
  const move = (svg, d, cx, cy) => {
    const r = svg.querySelector("[data-crosshair]");
    const L = +r.dataset.l, w = +r.dataset.w, T = +r.dataset.t, h = +r.dataset.h, max = +r.dataset.max;
    d = Math.max(0, Math.min(max, Math.round(d)));
    const p = pts[d]; if (!p || p.share === null) return;
    const x = L + (d / max) * w, y = T + h - p.share * h;
    const ln = svg.querySelector("[data-x]"), dot = svg.querySelector("[data-dot]");
    ln.setAttribute("x1", x); ln.setAttribute("x2", x); ln.setAttribute("visibility", "visible");
    dot.setAttribute("cx", x); dot.setAttribute("cy", y); dot.setAttribute("visibility", "visible");
    r.dataset.cur = d;
    const box = svg.getBoundingClientRect(), scale = box.width / svg.viewBox.baseVal.width;
    showTip(tipFor(p), cx ?? box.left + x * scale, cy ?? box.top + y * scale);
  };
  el.addEventListener("pointermove", (e) => {
    const r = e.target.closest("[data-crosshair]"); if (!r) return;
    const svg = r.ownerSVGElement, box = svg.getBoundingClientRect(), scale = box.width / svg.viewBox.baseVal.width;
    const xv = (e.clientX - box.left) / scale;
    move(svg, ((xv - +r.dataset.l) / +r.dataset.w) * +r.dataset.max, e.clientX, e.clientY);
  });
  el.addEventListener("pointerleave", () => { el.querySelectorAll("[data-x],[data-dot]").forEach((n) => n.setAttribute("visibility", "hidden")); hideTip(); });
  el.addEventListener("keydown", (e) => {
    const r = e.target.closest("[data-crosshair]"); if (!r || !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    move(r.ownerSVGElement, (+(r.dataset.cur ?? 30)) + (e.key === "ArrowRight" ? 1 : -1) * (e.shiftKey ? 30 : 1));
  });
  el.addEventListener("focusin", (e) => { const r = e.target.closest("[data-crosshair]"); if (r) move(r.ownerSVGElement, +(r.dataset.cur ?? 30)); });
  return c;
}

/**
 * Moves against SOL by group: a bar to the median for groups with enough events,
 * one dot per event for smaller groups. Axis capped at ±100%; larger moves are
 * drawn at the edge with an arrow and given in full in the tooltip and table.
 */
function diverging(el, rows, { label = "Diverging chart", minGroup } = {}) {
  return chart(el, (W) => {
    const LIM = 1, P = 30, rowH = 44, barH = 14, top = 4, axisH = 22;
    const plotW = W - 2 * P, X = (v) => P + ((Math.max(-LIM, Math.min(LIM, v)) + LIM) / (2 * LIM)) * plotW, zero = X(0);
    const H = top + rows.length * rowH + axisH;
    let s = svgOpen(W, H, label);
    for (const v of [-1, -0.5, 0, 0.5, 1]) s += `<line class="${v === 0 ? "axis" : "grid"}" x1="${X(v)}" x2="${X(v)}" y1="${top}" y2="${top + rows.length * rowH}"/><g class="tick"><text x="${X(v)}" y="${H - 6}" text-anchor="middle">${v === 0 ? "0%" : pctS(v)}</text></g>`;
    rows.forEach((r, i) => {
      const y = top + i * rowH, by = y + rowH - barH - 6;
      const head = `${r.label}  ·  ${r.n} event${r.n === 1 ? "" : "s"}${r.enough ? "" : " · each shown"}`;
      s += `<text class="strong" x="${P}" y="${y + 13}">${esc(truncate(head, Math.floor(plotW / 6.4)))}</text>`;
      if (r.enough && r.median !== null) {
        const v = r.median, x = X(v), w = Math.abs(x - zero), neg = v < 0;
        s += `<g data-tip="${esc(r.tip)}" tabindex="0"><rect class="hit" x="${P}" y="${by - 4}" width="${plotW}" height="${barH + 8}"/>`;
        s += `<path class="mark" fill="${neg ? "var(--neg)" : "var(--pos)"}" d="${barPath(zero, by, w, barH, neg)}"/>`;
        const lx = neg ? x - 6 : x + 6;
        s += `<text class="val" x="${lx}" y="${by + barH / 2 + 4}" text-anchor="${neg ? "end" : "start"}">${pctS(v)}</text></g>`;
      } else {
        const placed = [];
        for (const c of r.cases) {
          if (c.v === null || c.v === undefined) continue;
          const x = X(c.v), clipped = Math.abs(c.v) > LIM;
          const near = placed.filter((px) => Math.abs(px - x) < 10).length; placed.push(x);
          const cy = by + barH / 2 + (near ? (near % 2 ? -7 : 7) * Math.ceil(near / 2) : 0);
          s += `<g data-tip="${esc(c.tip)}" tabindex="0"><circle class="hit" cx="${x}" cy="${cy}" r="12"/>`;
          s += clipped
            ? `<path class="mark" d="M${x + (c.v > 0 ? 7 : -7)},${cy}l${c.v > 0 ? -10 : 10},-6v12z" fill="${c.v < 0 ? "var(--neg)" : "var(--pos)"}" stroke="var(--panel)" stroke-width="1.5"/>`
            : `<circle class="mark" cx="${x}" cy="${cy}" r="5" fill="${c.v < 0 ? "var(--neg)" : "var(--pos)"}" stroke="var(--panel)" stroke-width="2"/>`;
          s += `</g>`;
        }
      }
    });
    return s + "</svg>";
  });
}

/** Two rates per row on one 0–100% scale: caught before collapse vs fired on tokens that never collapsed. */
function dumbbell(el, rows, { label = "Dot chart" } = {}) {
  return chart(el, (W) => {
    const P = 44, rowH = 52, top = 4, axisH = 22, plotW = W - 2 * P, X = (v) => P + v * plotW;
    const H = top + rows.length * rowH + axisH;
    let s = svgOpen(W, H, label);
    for (const v of [0, 0.25, 0.5, 0.75, 1]) s += `<line class="grid" x1="${X(v)}" x2="${X(v)}" y1="${top}" y2="${top + rows.length * rowH}"/><g class="tick"><text x="${X(v)}" y="${H - 6}" text-anchor="middle">${v * 100}%</text></g>`;
    rows.forEach((r, i) => {
      const y = top + i * rowH, cy = y + rowH - 16;
      s += `<text class="strong" x="${P}" y="${y + 14}">${esc(truncate(r.label + (r.tag ? `  ·  ${r.tag}` : ""), Math.floor(plotW / 6.4)))}</text>`;
      s += `<line x1="${X(Math.min(r.a, r.b))}" x2="${X(Math.max(r.a, r.b))}" y1="${cy}" y2="${cy}" stroke="var(--axis)" stroke-width="2"/>`;
      const lo = r.a < r.b ? "a" : "b";
      for (const k of ["b", "a"]) {
        const v = r[k], x = X(v), left = k === lo;
        s += `<g data-tip="${esc(k === "a" ? r.tipA : r.tipB)}" tabindex="0"><circle class="hit" cx="${x}" cy="${cy}" r="12"/>`;
        s += `<circle class="mark" cx="${x}" cy="${cy}" r="6" fill="${k === "a" ? "var(--c1)" : "var(--c2)"}" stroke="var(--panel)" stroke-width="2"/>`;
        s += `<text class="val" x="${left ? x - 11 : x + 11}" y="${cy + 4}" text-anchor="${left ? "end" : "start"}">${pct(v)}</text></g>`;
      }
    });
    return s + "</svg>";
  });
}

const legend = (items) => `<div class="legend">${items.map(([kind, color, text]) => `<span class="key"><span class="${kind}" style="background:${color}"></span>${esc(text)}</span>`).join("")}</div>`;
const tableView = (head, rows, title = "Show the numbers as a table") =>
  `<details class="tbl"><summary>${esc(title)}</summary><div class="table-wrap"><table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td${i > 0 ? ' class="num"' : ""}>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div></details>`;

// ---------- chart builders shared by pages ----------
function peakChart(el, S, opts = {}) {
  const L = S.lifecycle;
  hbars(el, L.peakHistogram.map((b) => ({ label: b.label, value: b.n, text: num(b.n), tip: `${num(b.n)} tokens (${pct(b.n / L.withHistory)})\nPeaked ${b.label === "Same day" ? "on the day of their first price" : b.label.toLowerCase() + " after their first price"}` })), { label: "Tokens by days from first price to peak", ...opts });
}
function curveChart(el, S, opts = {}) {
  const pts = S.lifecycle.collapseCurve;
  line(el, pts, { label: "Share of tokens collapsed by days after peak", xTicks: [0, 90, 180, 270, 365], labelAt: opts.labelAt ?? [30, 365], tipFor: (p) => `${pct(p.share)} collapsed\nwithin ${daysText(p.day)} of peak\n${num(p.followed)} tokens followed this long` });
}
function bandChart(el, S, opts = {}) {
  hbars(el, S.lifecycle.fromPeakBands.map((b) => ({ label: b.label, value: b.n, text: num(b.n), tip: `${num(b.n)} tokens (${pct(b.share)})\n${b.label} their peak today` })), { label: "Tokens by distance below peak today", ...opts });
}
function newsRows(S, horizon, onlyEnough = false) {
  const key = `after${horizon}`;
  return S.events.categories.filter((c) => !onlyEnough || c.enough).map((c) => ({
    label: c.label, n: c.n, enough: c.enough, median: c[key].median,
    tip: `${pctS(c[key].median)} median against SOL\n${c.label}, ${horizon} day${horizon === 1 ? "" : "s"} after\n${c[key].n} events; ${pct(c[key].shareNegative)} did worse than SOL`,
    cases: c.cases.map((e) => ({ v: e.after[horizon]?.abnormal ?? null, tip: `${pctS(e.after[horizon]?.abnormal)} against SOL after ${horizon}d\n${(e.symbol ?? e.coingecko_id).toUpperCase()}, ${day(e.date)}\n${truncate(e.event, 110)}` })),
  }));
}
function signChart(el, S, rows) {
  dumbbell(el, rows.map((r) => ({
    label: r.label, a: r.hitRate, b: r.falseAlarmRate,
    tipA: `${pct(r.hitRate)} of collapses\nshowed this sign a week before (${num(r.collapseWindows)} collapses measured)`,
    tipB: `${pct(r.falseAlarmRate)} false alarms\non tokens that never collapsed (${num(r.controlWindows)} windows)`,
  })), { label: "Warning signs: share of collapses caught and share of false alarms" });
}
function celebChart(el, S, opts = {}) {
  const rows = S.celebrities.filter((c) => c.daysPeakToCollapse !== null).sort((a, b) => a.daysPeakToCollapse - b.daysPeakToCollapse);
  hbars(el, rows.map((c) => ({ label: `${c.symbol} · ${c.person}`, value: c.daysPeakToCollapse, text: daysText(c.daysPeakToCollapse), tip: `${daysText(c.daysPeakToCollapse)} from peak to collapse\n${c.symbol}, ${c.person}\nPeak ${day(c.peakDay)}, collapse ${day(c.collapseDay)}\n${fromPeakText(c.fromPeak)} from peak today` })), { label: "Celebrity coins: days from peak to collapse", ...opts });
}

// ---------- receipts ----------
function filesNote(S, files) {
  const m = S.method.snapshot;
  return `<details class="receipts"><summary>Receipts for this page</summary><p>Figures on this page are read from ${files.map((f) => `<a href="${f}">${f}</a>`).join(", ")}, computed by <code>scripts/study.ts</code> from one CoinGecko snapshot: ${num(m.responses)} responses fetched ${day(m.date)}, fingerprint <span class="mono">${esc(m.fingerprint)}</span>. The URL, time and SHA-256 of every response are in <a href="/data/snapshot-manifest.json">/data/snapshot-manifest.json</a>. <a href="#/method">How to check it</a>.</p></details>`;
}
function receiptList(S, keys, id) {
  const list = keys.map((k) => S.receipts[k]).filter(Boolean);
  if (!list.length) return "";
  return `<details class="receipts" id="${esc(id)}"><summary>Receipts (${list.length})</summary><ol>${list.map((r) => `<li id="rc-${esc(r.bodySha256.slice(0, 12))}">${esc(r.endpoint)} · ${esc(r.url)} · fetched ${esc(r.fetchedAt)} · sha256 ${esc(r.bodySha256)}</li>`).join("")}</ol></details>`;
}

// ---------- pages ----------
const PAGES = {};

PAGES.findings = (S) => {
  const route = { lifecycle: "Lifecycle", news: "News and price", signs: "Warning signs", celebrity: "Celebrity coins" };
  let h = `<p class="kicker">A study of CoinGecko price history · results as of ${day(S.asOf)}</p><h1>${esc(S.headline.title)}</h1>`;
  h += `<p class="lede">We followed every Solana meme token CoinGecko lists in its Solana meme and pump.fun categories (${num(S.method.universe.tokens)} tokens, ${num(S.lifecycle.withHistory)} with enough daily prices) from its first price to today, and measured what happened to price around ${num(S.events.used)} dated events from AVOID.NET's sourced records.</p>`;
  S.findings.forEach((f, i) => {
    h += `<section class="card finding"><div><div class="num">Finding ${i + 1}</div><p class="say">${esc(f.text)}</p><p class="detail">${esc(f.detail)}</p><a class="more" href="#/${f.route}">${esc(route[f.route])} →</a></div><div><p class="muted" id="cap-${f.key}"></p><div class="chart" id="fc-${f.key}"></div></div></section>`;
  });
  h += filesNote(S, ["/data/summary.json", "/data/results/lifecycle.json", "/data/results/event-study.json", "/data/results/signals.json"]);
  $("#app").innerHTML = h;
  const cap = (k, t) => { const e = $(`#cap-${k}`); if (e) e.textContent = t; };
  const has = (k) => $(`#fc-${k}`);
  if (has("collapse")) { cap("collapse", "How far below its peak each token is today"); bandChart(has("collapse"), S, { compact: true }); }
  if (has("peak")) { cap("peak", "Days from first price to peak"); peakChart(has("peak"), S, { compact: true }); }
  if (has("collapse-time")) { cap("collapse-time", "Share of tokens collapsed, by days after their peak"); curveChart(has("collapse-time"), S); }
  if (has("news")) { cap("news", `Median move against SOL in the 30 days after each kind of news (groups of ${S.events.minGroup} or more)`); diverging(has("news"), newsRows(S, 30, true), { minGroup: S.events.minGroup }); }
  if (has("signs")) {
    const e = has("signs"); cap("signs", "Signs Sentinel uses");
    e.insertAdjacentHTML("beforebegin", legend([["dotk", "var(--c1)", "Showed up before a collapse"], ["dotk", "var(--c2)", "Showed up on a token that never collapsed"]]));
    signChart(e, S, S.signals.rows.filter((r) => r.usedBySentinel));
  }
  if (has("celebrity")) { cap("celebrity", "Days from peak to collapse"); celebChart(has("celebrity"), S, { compact: true }); }
};

PAGES.lifecycle = (S) => {
  const L = S.lifecycle;
  let h = `<h1>How fast meme tokens peak, and how long until they collapse</h1>`;
  h += `<p class="lede">${num(L.withHistory)} Solana meme tokens, followed day by day from the first price CoinGecko has for them. A token has <b>collapsed</b> on the first day after its peak that its price is at or below 10% of that peak.</p>`;
  h += `<div class="stats">
    <div class="stat"><div class="v">${pct(L.collapsed.share)}</div><div class="l">collapsed (${num(L.collapsed.n)} tokens)</div></div>
    <div class="stat"><div class="v">${daysText(L.daysFirstToPeak.median)}</div><div class="l">median, first price to peak</div></div>
    <div class="stat"><div class="v">${daysText(L.daysPeakToCollapse.median)}</div><div class="l">median, peak to collapse</div></div>
    <div class="stat"><div class="v">${num(L.noPriceInLast7Days)}</div><div class="l">no CoinGecko price in the last 7 days</div></div></div>`;
  h += `<h2>Most tokens peak almost at once</h2><p>Half reached their highest daily price within ${daysText(L.daysFirstToPeak.median)} of their first price; a quarter peaked on day ${L.daysFirstToPeak.p25}, and three in four by day ${L.daysFirstToPeak.p75}.</p><div class="chart" id="c-peak"></div>`;
  h += tableView(["Days from first price to peak", "Tokens", "Share"], L.peakHistogram.map((b) => [esc(b.label), num(b.n), pct(b.n / L.withHistory)]));
  h += `<h2>Collapse usually follows within weeks</h2><p>Of the tokens that collapsed, half did so within ${daysText(L.daysPeakToCollapse.median)} of peaking (a quarter within ${daysText(L.daysPeakToCollapse.p25)}, three in four within ${daysText(L.daysPeakToCollapse.p75)}). The curve counts, for each day after the peak, only tokens we could follow at least that long, so recent launches do not pull it down.</p><div class="chart" id="c-curve"></div>`;
  const marks = [7, 14, 30, 60, 90, 180, 365];
  h += tableView(["Days after peak", "Collapsed by then", "Tokens followed"], marks.map((d) => L.collapseCurve[d]).map((p) => [daysText(p.day), pct(p.share), num(p.followed)]));
  h += `<h2>Where tokens sit today</h2><p>${num(L.down90.n)} tokens (${pct(L.down90.share)}) are 90% or more below their peak.</p><div class="seg" id="c-seg"></div><div class="chart" id="c-bands"></div>`;
  h += tableView(["Below peak today", "Tokens", "Share"], L.fromPeakBands.map((b) => [esc(b.label), num(b.n), pct(b.share)]));
  h += `<h2>When tokens peaked</h2><p>Number of tokens whose highest daily price fell in each month.</p><div class="chart" id="c-months"></div>`;
  h += tableView(["Month", "Tokens peaking"], L.peaksByMonth.map((m) => [esc(m.month), num(m.n)]));
  h += `<h2>Definitions</h2><p>${esc(L.method)} ${num(L.excludedShortHistory)} of ${num(L.universe)} tokens had too short a price history to measure and are left out.</p>`;
  h += filesNote(S, ["/data/results/lifecycle.json"]);
  $("#app").innerHTML = h;
  peakChart($("#c-peak"), S);
  curveChart($("#c-curve"), S, { labelAt: [30, 90, 365] });
  const seg = $("#c-seg"), a = L.collapsed.share, b = 1 - a;
  seg.innerHTML = `<div style="flex:${a};background:var(--c1)" data-tip="${esc(`${num(L.collapsed.n)} tokens (${pct(a)})\nCollapsed at some point`)}" tabindex="0">${a > 0.15 ? `${pct(a)} collapsed` : ""}</div><div class="rest" style="flex:${b}" data-tip="${esc(`${num(L.withHistory - L.collapsed.n)} tokens (${pct(b)})\nNever fell to 10% of peak`)}" tabindex="0">${b > 0.15 ? pct(b) : ""}</div>`;
  seg.setAttribute("role", "img"); seg.setAttribute("aria-label", `${pct(a)} collapsed, ${pct(b)} never did`);
  seg.insertAdjacentHTML("beforebegin", legend([["sw", "var(--c1)", "Collapsed at some point"], ["sw", "var(--mid)", "Never fell to 10% of peak"]]));
  bandChart($("#c-bands"), S);
  columns($("#c-months"), L.peaksByMonth.map((m) => ({ value: m.n, tick: m.month.endsWith("-01") ? m.month.slice(0, 4) : null, tip: `${num(m.n)} tokens peaked\n${MONTHS[Number(m.month.slice(5)) - 1]} ${m.month.slice(0, 4)}` })), { label: "Tokens peaking by month" });
};

let horizon = 30;
PAGES.news = (S) => {
  const E = S.events;
  const big = [...E.categories].sort((a, b) => b.n - a.n).find((c) => c.key !== "other") ?? E.categories[0];
  const ex = big?.cases.find((c) => c.after[7]?.abnormal !== null && c.after[7]?.abnormal !== undefined && Math.abs(c.after[7].abnormal) < 1);
  let h = `<h1>What news does to price</h1>`;
  h += `<p class="lede">AVOID.NET keeps dated, sourced timelines for the tokens it covers. We took ${num(E.totalEvents)} events from ${num(S.method.matches.confirmed)} token pages, sorted them into kinds of news, and measured how each token's price moved in the days after, compared with SOL.</p>`;
  h += `<h2>Why compare with SOL?</h2><p>Meme tokens rise and fall with the Solana market. To see what the news itself did, we subtract SOL's move over the same days. This is the <b>move against SOL</b>.`;
  if (ex) h += ` For example, after “${esc(truncate(ex.event, 120))}” (${day(ex.date)}), ${esc((ex.symbol ?? ex.coingecko_id).toUpperCase())} moved ${pctS(ex.after[7].token)} over 7 days while SOL moved ${pctS(ex.after[7].sol)}: a move against SOL of ${pctS(ex.after[7].abnormal)}.`;
  h += `</p><p>For each kind of news we show the <b>median</b>: half the events did better, half worse. Groups with fewer than ${E.minGroup} events have no typical figure; each event is shown as its own dot.</p>`;
  h += `<div class="filters"><span>Days after the news</span><div class="toggle" role="group" aria-label="Days after the news">${[1, 7, 30].map((d) => `<button type="button" data-h="${d}" aria-pressed="${d === horizon}">${d} day${d === 1 ? "" : "s"}</button>`).join("")}</div></div>`;
  h += legend([["sw", "var(--pos)", "Better than SOL"], ["sw", "var(--neg)", "Worse than SOL"]]);
  h += `<div class="chart" id="c-news"></div><p class="muted">The axis stops at ±100%. Larger moves are drawn as arrows at the edge; the full figure is in the tooltip and the table.</p><div id="t-news"></div>`;
  h += `<h2>The kinds of news</h2><ul class="cat-list">${E.categories.map((c) => `<li><b>${esc(c.label)}</b>${esc(c.about)} <span class="muted">${num(c.n)} event${c.n === 1 ? "" : "s"}</span></li>`).join("")}</ul>`;
  h += `<p>Left out: ${num(E.left.price_milestone)} price milestones (all-time highs and lows, where the price move is the event itself), ${num(E.left.background)} background entries, ${num(E.left.duplicate)} duplicates of the same news on the same day, and ${num(E.left.outsideHistory)} events dated outside the token's CoinGecko price history. ${E.categoriesReviewedByPerson ? "Each event's kind, and the reason for it, is listed in <code>scripts/categorise/categories.json</code>; the list was reviewed by a person, who also set the rules for hard cases." : "Kinds were proposed automatically and have not yet been reviewed by a person."}</p>`;
  h += `<h2>Every event, by kind</h2>`;
  for (const c of E.categories) {
    h += `<details class="card"><summary><b>${esc(c.label)}</b> <span class="muted">· ${num(c.n)} event${c.n === 1 ? "" : "s"}${c.enough ? ` · median after 30 days ${pctS(c.after30.median)}` : ""}</span></summary><ul class="cases">`;
    for (const e of c.cases) {
      h += `<li><b>${esc((e.symbol ?? e.coingecko_id).toUpperCase())}</b> · ${day(e.date)} · ${esc(e.event)} ${e.source_url ? `<a href="${esc(e.source_url)}" rel="noopener nofollow">source</a> · ` : ""}<a href="https://avoid.net/${encodeURIComponent(e.slug)}" rel="noopener">AVOID.NET page</a><br><span class="muted">Against SOL: 1 day ${pctS(e.after[1]?.abnormal)} · 7 days ${pctS(e.after[7]?.abnormal)} · 30 days ${pctS(e.after[30]?.abnormal)}</span>${receiptList(S, e.receipts, `rc-${e.id}`)}</li>`;
    }
    h += `</ul></details>`;
  }
  h += `<h2>Method</h2><p>${esc(E.method)}</p>` + filesNote(S, ["/data/results/event-study.json"]);
  $("#app").innerHTML = h;
  const draw = () => {
    charts = charts.filter((c) => c.el.id !== "c-news");
    diverging($("#c-news"), newsRows(S, horizon), { minGroup: E.minGroup, label: `Median move against SOL ${horizon} days after the news, by kind` });
    const k = `after${horizon}`;
    $("#t-news").innerHTML = tableView(["Kind of news", "Events", `Median after ${horizon}d`, "Middle half", "Worse than SOL"],
      E.categories.map((c) => [esc(c.label), num(c[k].n), c.enough ? pctS(c[k].median) : "— (each shown)", c.enough ? `${pctS(c[k].p25)} to ${pctS(c[k].p75)}` : "—", pct(c[k].shareNegative)]));
  };
  draw();
  $("#app").querySelectorAll("[data-h]").forEach((b) => b.addEventListener("click", () => {
    horizon = Number(b.dataset.h);
    $("#app").querySelectorAll("[data-h]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    draw();
  }));
};

PAGES.signs = (S) => {
  const G = S.signals;
  let h = `<h1>Warning signs before a collapse</h1>`;
  h += `<p class="lede">Which measurable changes tended to show up a week before a token collapsed, and how often the same change showed up on tokens that never collapsed. A sign is only worth using if the first rate is clearly higher than the second.</p>`;
  h += `<h2>How we measured</h2><p>For every token that collapsed, we looked at the ${G.windowDays} days ending ${G.leadDays} days before its collapse. For comparison, we took random ${G.windowDays}-day stretches from tokens that never collapsed. For each measure we picked the cut-off that best separates the two groups, then report both rates:</p>
  <ul><li><b>Caught before collapse</b>: share of collapses where the sign showed up.</li><li><b>False alarms</b>: share of stretches from tokens that never collapsed where it showed up anyway.</li></ul>`;
  h += legend([["dotk", "var(--c1)", "Caught before collapse"], ["dotk", "var(--c2)", "False alarms"]]) + `<div class="chart" id="c-signs"></div>`;
  h += `<div class="table-wrap"><table><thead><tr><th>Sign</th><th>Caught</th><th>False alarms</th><th>Sentinel</th></tr></thead><tbody>`;
  for (const r of G.rows) h += `<tr><td><b>${esc(r.label)}</b><div class="muted">Shows up when the ${esc(r.phrase)}. Measured on ${num(r.collapseWindows)} collapses and ${num(r.controlWindows)} comparison stretches.</div></td><td class="num">${pct(r.hitRate)}</td><td class="num">${pct(r.falseAlarmRate)}</td><td>${r.usedBySentinel ? `<span class="tag on">Used</span>` : `<span class="tag off">Not used</span>`}</td></tr>`;
  h += `</tbody></table></div><p class="muted">A sign is used only if its catch rate beats its false-alarm rate by at least ${pct(G.minSeparation)} points.</p>`;
  h += `<h2>Signs not used, and why</h2><ul>`;
  for (const r of G.rows.filter((x) => !x.usedBySentinel)) h += `<li><b>${esc(r.label)}</b>: it ${r.notUsedReason ? esc(r.notUsedReason) : "was not used"} (caught ${pct(r.hitRate)}, but ${pct(r.falseAlarmRate)} false alarms).</li>`;
  h += `<li><b>Liquidity removals</b>: ${esc(G.liquidity)}</li></ul>`;
  const holders = G.rows.find((r) => r.key === "holders_14d");
  if (holders) h += `<p class="muted">Holder history exists only for the deep on-chain sample, so the holder sign rests on ${num(holders.collapseWindows)} collapses and ${num(holders.controlWindows)} comparison stretches, far fewer than the price signs.</p>`;
  h += `<h2>Used live by AVOID Sentinel</h2><p><a href="${esc(S.links.sentinel)}" rel="noopener">AVOID Sentinel</a> checks any Solana token against the signs marked “Used”, with these exact cut-offs (published as <a href="/data/thresholds.json">/data/thresholds.json</a>), and shows both rates next to each result. These are measured signs, not predictions, and not financial advice.</p>`;
  h += `<h2>Method</h2><p>${esc(G.method)}</p>` + filesNote(S, ["/data/results/signals.json", "/data/thresholds.json"]);
  $("#app").innerHTML = h;
  signChart($("#c-signs"), S, G.rows);
};

PAGES.celebrity = (S) => {
  const C = S.celebSummary;
  let h = `<h1>Celebrity coins</h1><p class="lede">${C.listed} tokens launched or promoted by a well-known person or a state, chosen by hand. What happened to each comes from the same price study as every other token.</p>`;
  h += `<div class="stats"><div class="stat"><div class="v">${C.collapsed} of ${C.inStudy}</div><div class="l">in the study collapsed</div></div><div class="stat"><div class="v">${C.medianDaysPeakToCollapse === null ? "—" : daysText(Math.round(C.medianDaysPeakToCollapse))}</div><div class="l">median, peak to collapse</div></div><div class="stat"><div class="v">${C.withAvoidPage}</div><div class="l">have an AVOID.NET page</div></div></div>`;
  h += `<h2>Days from peak to collapse</h2><div class="chart" id="c-celeb"></div>`;
  h += `<h2>Each token</h2><div class="celebs">`;
  for (const c of S.celebrities) {
    const links = [c.avoid ? `<a href="${esc(c.avoid.url)}" rel="noopener">AVOID.NET page</a>` : `<span class="muted">no AVOID.NET page</span>`, `<a href="${esc(c.sentinelUrl)}" rel="noopener">Sentinel brief</a>`, `<a href="${esc(c.coingeckoUrl)}" rel="noopener">CoinGecko</a>`];
    if (c.receipt) links.push(`<a href="#rc-${esc(c.receipt)}">receipt</a>`);
    h += `<article class="card celeb"><div class="token-head"><h3>${esc(c.symbol)}</h3><span class="muted">${esc(c.person)}</span>${c.inStudy ? `<span class="big">${fromPeakText(c.fromPeak)} <span class="muted">vs peak today</span></span>` : ""}</div>`;
    if (c.inStudy) h += `<p>First price ${day(c.firstDay)} · peaked ${day(c.peakDay)} (day ${num(c.daysToPeak)}) · ${c.collapseDay ? `collapsed ${day(c.collapseDay)}, ${daysText(c.daysPeakToCollapse)} after peaking` : "has not collapsed"}</p>`;
    else h += `<p class="muted">— ${esc(c.notInStudyReason)}</p>`;
    h += `<p class="links">${links.join(" · ")}</p></article>`;
  }
  h += `</div><p class="muted">“Today” is ${day(S.asOf)}, the day of the snapshot. AVOID.NET pages were matched by token address where possible, otherwise by name and checked against the page.</p>`;
  h += receiptList(S, S.celebrities.map((c) => c.receipt).filter(Boolean), "celeb-receipts");
  h += filesNote(S, ["/data/celebrity-coins.json", "/data/results/lifecycle.json"]);
  $("#app").innerHTML = h;
  celebChart($("#c-celeb"), S);
  document.querySelectorAll('a[href^="#rc-"]').forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); const d = $("#celeb-receipts"); d.open = true; document.getElementById(a.getAttribute("href").slice(1))?.scrollIntoView({ block: "center" }); }));
};

PAGES.method = (S) => {
  const M = S.method, snap = M.snapshot;
  let h = `<h1>Method and receipts</h1><p class="lede">How the sample was chosen, what each word means, and how to check every figure on this site against the data it came from.</p>`;
  h += `<h2>The sample</h2><p>Every token CoinGecko listed on ${day(snap.date)} in its <code>${M.universe.categories.map(esc).join("</code> and <code>")}</code> categories: ${num(M.universe.tokens)} tokens. ${num(M.universe.withHistory)} had enough daily prices to measure; ${num(M.universe.excludedShortHistory)} did not. The token list was not picked by hand; only the celebrity list was.</p>`;
  h += `<p><b>Deep on-chain sample.</b> Holder history and pool data were pulled for a smaller set: ${num(M.deep.living)} living tokens (${esc(M.deep.rules.living)}), ${num(M.deep.sample)} collapsed tokens (${esc(M.deep.rules.sample)}; ${num(M.deep.collapsedEligible)} were eligible; seed <code>${M.deep.seed}</code>, so the same ${num(M.deep.sampleSize)} come out on every rebuild), and ${num(M.deep.matched)} tokens with an AVOID.NET page. The list is in <a href="/data/deep-selection.json">/data/deep-selection.json</a>.</p>`;
  h += `<p><b>AVOID.NET pages.</b> ${esc(M.matches.note)} ${num(M.matches.confirmed)} confirmed, ${num(M.matches.rejected)} rejected (<a href="/data/avoid-matches.json">list with reasons</a>).</p>`;
  h += `<h2>Definitions</h2><dl><dt><b>Peak and collapse</b></dt><dd>${esc(M.lifecycleMethod)}</dd><dt><b>Move against SOL</b></dt><dd>${esc(M.eventMethod)}</dd><dt><b>Warning signs</b></dt><dd>${esc(M.signalMethod)}</dd></dl>`;
  h += `<h2>Snapshot fingerprint</h2><div class="table-wrap"><table><tbody>
    <tr><td>Snapshot day</td><td>${day(snap.date)}</td></tr>
    <tr><td>Pulled</td><td>${esc(snap.startedAt)} to ${esc(snap.finishedAt)}</td></tr>
    <tr><td>Responses fingerprinted</td><td>${num(snap.responses)}</td></tr>
    <tr><td>CoinGecko calls in the run</td><td>${snap.coingeckoCalls === null ? "— (usage endpoint unavailable)" : num(snap.coingeckoCalls)}</td></tr>
    <tr><td>Fingerprint (SHA-256)</td><td class="mono">${esc(snap.fingerprint)}</td></tr></tbody></table></div>`;
  h += `<p>${esc(snap.note)} The fingerprint is the SHA-256 of every response's URL and SHA-256, one per line, sorted by URL. To check it:</p>`;
  h += `<pre>node -e 'const m=require("./data/snapshot-manifest.json");console.log(require("crypto").createHash("sha256").update(m.receipts.map(r=>r.url+"\\n"+r.bodySha256).join("\\n")).digest("hex"))'</pre>`;
  h += `<h2>Reproduce it</h2><pre>git clone ${esc(S.links.repo)}
cd long-tail-ledger && npm install
COINGECKO_PRO_API_KEY=… npm run snapshot   # pulls every response into a local cache
npm run study                               # rewrites data/results/ and data/thresholds.json
npm start                                   # this website, on PORT (default 3000)</pre><p>A rebuild on a later day pulls newer prices, so its fingerprint and figures will differ; the method and seed stay the same.</p>`;
  h += `<h2>Limits</h2><ul>
    <li>“First price” is when CoinGecko's history for a token starts, not necessarily its launch.</li>
    <li>Only tokens CoinGecko lists are included. Tokens that died before CoinGecko listed them are missing, so the real collapse rate is likely higher.</li>
    <li>Daily closing prices only: moves within a day are not seen.</li>
    <li>${num(S.lifecycle.noPriceInLast7Days)} tokens had no CoinGecko price in the last 7 days before the snapshot; their “today” is their last price.</li>
    <li>Event groups are small (the largest has ${num(Math.max(...S.events.categories.map((c) => c.n)))} events). Read them as cases, not rules.</li>
    <li>Liquidity: ${esc(M.liquidity)}</li>
    <li>Warning signs are measured on the past and are not predictions or financial advice.</li></ul>`;
  h += `<h2>Endpoints used</h2><div class="table-wrap"><table><thead><tr><th>Source and endpoint</th><th>Responses</th></tr></thead><tbody>${M.endpoints.map((e) => `<tr><td><b>${esc(e.source === "coingecko" ? "CoinGecko" : "AVOID.NET")}</b> ${esc(e.endpoint)}<div class="mono muted">${esc(e.example.replace(/^https:\/\/[^/]+/, ""))}</div></td><td class="num">${num(e.count)}</td></tr>`).join("")}</tbody></table></div>`;
  h += `<p class="muted">The site itself makes no CoinGecko calls: it only serves the results computed from the snapshot.</p>`;
  h += `<h2>Data files</h2><ul>${["/data/summary.json", ...M.files].map((f) => `<li><a href="${f}">${f}</a></li>`).join("")}</ul>`;
  h += `<h2>Attribution and licence</h2><p>Data provided by <a href="${esc(S.links.coingeckoApi)}" rel="noopener">CoinGecko</a>. Raw CoinGecko responses are not published (CoinGecko API terms); only figures calculated from them. Event timelines come from <a href="${esc(S.links.avoid)}" rel="noopener">AVOID.NET</a>'s public API. Code and results: <a href="${esc(S.links.repo)}" rel="noopener">github.com/Chadjective/long-tail-ledger</a>, MIT licence.</p>`;
  $("#app").innerHTML = h;
};

// ---------- router ----------
let SUMMARY = null;
function route() {
  const name = (location.hash.replace(/^#\/?/, "").split(/[?/]/)[0] || "findings");
  const page = PAGES[name] ? name : "findings";
  document.querySelectorAll("nav a").forEach((a) => a.classList.toggle("active", a.dataset.route === page));
  charts = []; hideTip();
  if (!SUMMARY) return;
  PAGES[page](SUMMARY);
  document.title = page === "findings" ? "Long Tail Ledger" : `${document.querySelector(`nav a[data-route="${page}"]`).textContent} · Long Tail Ledger`;
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", route);
fetch("/data/summary.json").then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }).then((s) => {
  SUMMARY = s;
  $("#asof").textContent = `Results as of ${day(s.asOf)}`;
  route();
}).catch((e) => { $("#app").innerHTML = `<p class="error">Could not load the study results (${esc(e.message)}).</p>`; });
