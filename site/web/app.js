// Long Tail Ledger web client. No framework, no build step, no chart library.
// Study figures come from /data/summary.json (built by site/summary.ts from the committed results).
// Replay pages read /api/replay/<id>, which the server fetches live from CoinGecko and AVOID.NET.
import { usd, usdFull, priceMarkup } from "./price.js";
import { renderVerify } from "./verify-page.js";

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
const fromPeakText = (x) => (x === null || x === undefined ? "—" : x >= 0 ? "at peak" : "−" + (Math.abs(x) * 100).toFixed(1) + "%");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (d) => { if (!d) return "—"; const [y, m, dd] = String(d).split("-"); if (!m) return y; if (!dd) return `${MONTHS[Number(m) - 1]} ${y}`; return `${Number(dd)} ${MONTHS[Number(m) - 1]} ${y}`; };
const daysText = (n) => (n === null || n === undefined ? "—" : n === 1 ? "1 day" : `${num(n)} days`);
const truncate = (s, n) => (s.length > n ? s.slice(0, Math.max(1, n - 1)) + "…" : s);
const daysBetween = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 864e5);
const tag = (kind, text) => `<span class="av-tag ${kind}">${esc(text)}</span>`;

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
  if (t) { const r = t.getBoundingClientRect(); showTip(t.getAttribute("data-tip"), r.left + r.width / 2, r.top); } else if (!e.target.closest?.("[data-crosshair]")) hideTip();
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

/** A bar with a square baseline end and a small rounded data end. */
function barPath(x0, y, w, h, toLeft = false) {
  if (w <= 0.5) return "";
  const r = Math.min(2, w, h / 2);
  if (!toLeft) return `M${x0},${y}h${w - r}q${r},0 ${r},${r}v${h - 2 * r}q0,${r} ${-r},${r}h${-(w - r)}z`;
  return `M${x0},${y}h${-(w - r)}q${-r},0 ${-r},${r}v${h - 2 * r}q0,${r} ${r},${r}h${w - r}z`;
}

/** Horizontal bars, one series. rows: { label, value, text, tip, color }. Narrow screens put labels above bars. */
function hbars(el, rows, { max, label = "Bar chart", color = "var(--bar)", compact = false } = {}) {
  return chart(el, (W) => {
    const stack = W < 520;
    const labelW = stack ? 0 : Math.min(200, Math.round(W * 0.36));
    const valW = 70, barH = compact ? 10 : 12;
    const rowH = stack ? (compact ? 34 : 38) : compact ? 24 : 28;
    const plotW = Math.max(40, W - labelW - valW);
    const m = max ?? Math.max(1e-9, ...rows.map((r) => r.value ?? 0));
    const H = rows.length * rowH + 4;
    let s = svgOpen(W, H, label);
    rows.forEach((r, i) => {
      const y = i * rowH;
      const by = stack ? y + rowH - barH - 5 : y + (rowH - barH) / 2;
      const bw = r.value === null || r.value === undefined ? 0 : (Math.max(0, r.value) / m) * plotW;
      const maxChars = stack ? Math.floor(W / 7) : Math.floor((labelW - 10) / 7);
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

function niceStep(max, n) {
  const raw = max / n, p = Math.pow(10, Math.floor(Math.log10(raw || 1)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= raw) return m * p;
  return 10 * p;
}

/** Thin columns over time (one series) with year labels on the x-axis. */
function columns(el, pts, { label = "Column chart", color = "var(--bar)" } = {}) {
  return chart(el, (W) => {
    const H = 210, L = 40, B = 24, T = 10, plotW = W - L - 4, plotH = H - B - T;
    const max = Math.max(...pts.map((p) => p.value));
    const step = niceStep(max, 4), top = Math.ceil(max / step) * step;
    const slot = plotW / pts.length, bw = Math.max(1.5, Math.min(24, slot - 2));
    let s = svgOpen(W, H, label);
    for (let v = 0; v <= top; v += step) {
      const y = T + plotH - (v / top) * plotH;
      s += `<line class="grid" x1="${L}" x2="${W}" y1="${y}" y2="${y}"/><text x="${L - 6}" y="${y + 4}" text-anchor="end">${num(v)}</text>`;
    }
    pts.forEach((p, i) => {
      const x = L + i * slot + (slot - bw) / 2, h = (p.value / top) * plotH, y = T + plotH - h;
      s += `<g data-tip="${esc(p.tip)}" tabindex="0"><rect class="hit" x="${L + i * slot}" y="${T}" width="${slot}" height="${plotH}"/>`;
      s += h > 0 ? `<rect class="mark" fill="${color}" x="${x}" y="${y}" width="${bw}" height="${h}"/>` : "";
      s += `</g>`;
      if (p.tick) s += `<text x="${x + bw / 2}" y="${H - 6}" text-anchor="middle">${esc(p.tick)}</text>`;
    });
    s += `<line class="axis" x1="${L}" x2="${W}" y1="${T + plotH + 0.5}" y2="${T + plotH + 0.5}"/>`;
    return s + "</svg>";
  });
}

/**
 * Lines over a numeric x (days), y as a share 0..1. series: [{ key, color, label }] reading pts[i][key].
 * A crosshair snaps to the nearest day; arrow keys move it.
 */
function line(el, pts, { label = "Line chart", series, xTicks = [], labelAt = [], tipFor, area = true } = {}) {
  const c = chart(el, (W) => {
    const H = 230, L = 40, R = 14, T = 12, B = 26, plotW = W - L - R, plotH = H - T - B;
    const xMax = pts[pts.length - 1].day;
    const X = (d) => L + (d / xMax) * plotW, Y = (v) => T + plotH - v * plotH;
    let s = svgOpen(W, H, label);
    for (const v of [0, 0.25, 0.5, 0.75, 1]) s += `<line class="grid" x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end">${v * 100}%</text>`;
    for (const d of xTicks) s += `<text x="${X(d)}" y="${H - 6}" text-anchor="middle">${d}</text>`;
    for (const sr of series) {
      const good = pts.filter((p) => p[sr.key] !== null && p[sr.key] !== undefined);
      if (!good.length) continue;
      const path = good.map((p) => `${X(p.day).toFixed(1)},${Y(p[sr.key]).toFixed(1)}`).join("L");
      if (area && series.length === 1) s += `<path d="M${path}L${X(good[good.length - 1].day)},${Y(0)}L${X(good[0].day)},${Y(0)}z" fill="${sr.color}" opacity=".1"/>`;
      s += `<path d="M${path}" fill="none" stroke="${sr.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    }
    s += `<line class="axis" x1="${L}" x2="${W - R}" y1="${Y(0) + 0.5}" y2="${Y(0) + 0.5}"/>`;
    // Point labels: each tries a few spots around its dot and takes the first one that stays inside
    // the plot and clears every dot and every label already placed, so none collide at any width.
    const marks = labelAt.map(([d, key, text]) => {
      const p = pts.find((q) => q.day === d), sr = series.find((x) => x.key === key);
      return p && sr && p[key] !== null && p[key] !== undefined ? { x: X(d), y: Y(p[key]), sr, str: text(p[key]) } : null;
    }).filter(Boolean);
    const boxes = marks.map((m) => ({ x0: m.x - 6, x1: m.x + 6, y0: m.y - 6, y1: m.y + 6 }));
    const hits = (b) => boxes.some((o) => b.x0 < o.x1 && o.x0 < b.x1 && b.y0 < o.y1 && o.y0 < b.y1);
    for (const m of marks) {
      s += `<circle cx="${m.x}" cy="${m.y}" r="4.5" fill="${m.sr.color}" stroke="var(--surface)" stroke-width="2"/>`;
      const w = m.str.length * 6.7, above = series.length > 1 && m.sr === series[0];
      const dys = above ? [-10, 18, -24, 32] : [18, -10, 32, -24];
      const cands = [];
      for (const dy of dys) for (const end of [m.x > W - R - w - 8, m.x <= W - R - w - 8]) cands.push({ dy, end });
      let pick = null;
      for (const c of cands) {
        const tx = m.x + (c.end ? -8 : 8), ty = m.y + c.dy;
        const b = { x0: c.end ? tx - w : tx, x1: c.end ? tx : tx + w, y0: ty - 10, y1: ty + 3 };
        if (b.x0 < L + 2 || b.x1 > W - R + 2 || b.y0 < T - 2 || b.y1 > T + plotH - 1 || hits(b)) continue;
        pick = { tx, ty, b, end: c.end }; break;
      }
      if (!pick) continue; // no free spot: the value is still in the tooltip and the table
      boxes.push(pick.b);
      s += `<text class="val halo" x="${pick.tx}" y="${pick.ty}" text-anchor="${pick.end ? "end" : "start"}">${esc(m.str)}</text>`;
    }
    s += `<line data-x class="axis" x1="0" x2="0" y1="${T}" y2="${T + plotH}" visibility="hidden"/>`;
    s += series.map((sr, i) => `<circle data-dot="${i}" r="4.5" fill="${sr.color}" stroke="var(--surface)" stroke-width="2" visibility="hidden"/>`).join("");
    s += `<rect data-crosshair x="${L}" y="${T}" width="${plotW}" height="${plotH}" fill="transparent" data-l="${L}" data-w="${plotW}" data-t="${T}" data-h="${plotH}" data-max="${xMax}" tabindex="0" aria-label="Move along the curve with the arrow keys"/>`;
    return s + "</svg>";
  });
  const move = (svg, d, cx, cy) => {
    const r = svg.querySelector("[data-crosshair]");
    const L = +r.dataset.l, w = +r.dataset.w, T = +r.dataset.t, h = +r.dataset.h, max = +r.dataset.max;
    d = Math.max(0, Math.min(max, Math.round(d)));
    const p = pts[d]; if (!p) return;
    const x = L + (d / max) * w;
    const ln = svg.querySelector("[data-x]");
    ln.setAttribute("x1", x); ln.setAttribute("x2", x); ln.setAttribute("visibility", "visible");
    let yTop = T + h;
    series.forEach((sr, i) => {
      const dot = svg.querySelector(`[data-dot="${i}"]`), v = p[sr.key];
      if (v === null || v === undefined) { dot.setAttribute("visibility", "hidden"); return; }
      const y = T + h - v * h; yTop = Math.min(yTop, y);
      dot.setAttribute("cx", x); dot.setAttribute("cy", y); dot.setAttribute("visibility", "visible");
    });
    r.dataset.cur = d;
    const box = svg.getBoundingClientRect(), scale = box.width / svg.viewBox.baseVal.width;
    showTip(tipFor(p), cx ?? box.left + x * scale, cy ?? box.top + yTop * scale);
  };
  wireCrosshair(el, move, 30);
  return c;
}

function wireCrosshair(el, move, start) {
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
    move(r.ownerSVGElement, (+(r.dataset.cur ?? start)) + (e.key === "ArrowRight" ? 1 : -1) * (e.shiftKey ? 30 : 1));
  });
  el.addEventListener("focusin", (e) => { const r = e.target.closest("[data-crosshair]"); if (r) move(r.ownerSVGElement, +(r.dataset.cur ?? start)); });
}

/**
 * Moves against SOL by group: a bar to the median for groups with enough events,
 * one dot per event for smaller groups. Axis capped at ±100%; larger moves are
 * drawn at the edge as arrows and given in full in the tooltip and table.
 */
function diverging(el, rows, { label = "Diverging chart" } = {}) {
  return chart(el, (W) => {
    const LIM = 1, P = 30, rowH = 44, barH = 12, top = 4, axisH = 22;
    const plotW = W - 2 * P, X = (v) => P + ((Math.max(-LIM, Math.min(LIM, v)) + LIM) / (2 * LIM)) * plotW, zero = X(0);
    const H = top + rows.length * rowH + axisH;
    const col = (v) => (v < 0 ? "var(--risk)" : "var(--info)");
    let s = svgOpen(W, H, label);
    for (const v of [-1, -0.5, 0, 0.5, 1]) s += `<line class="${v === 0 ? "axis" : "grid"}" x1="${X(v)}" x2="${X(v)}" y1="${top}" y2="${top + rows.length * rowH}"/><text x="${X(v)}" y="${H - 6}" text-anchor="middle">${v === 0 ? "0%" : pctS(v)}</text>`;
    rows.forEach((r, i) => {
      const y = top + i * rowH, by = y + rowH - barH - 6;
      const head = `${r.label} · ${r.n} event${r.n === 1 ? "" : "s"}${r.enough ? "" : " · each shown"}`;
      s += `<text class="strong" x="${P}" y="${y + 13}">${esc(truncate(head, Math.floor(plotW / 6.8)))}</text>`;
      if (r.enough && r.median !== null) {
        const v = r.median, x = X(v), w = Math.abs(x - zero), neg = v < 0;
        s += `<g data-tip="${esc(r.tip)}" tabindex="0"><rect class="hit" x="${P}" y="${by - 4}" width="${plotW}" height="${barH + 8}"/>`;
        s += `<path class="mark" fill="${col(v)}" d="${barPath(zero, by, w, barH, neg)}"/>`;
        s += `<text class="val" x="${neg ? x - 6 : x + 6}" y="${by + barH / 2 + 4}" text-anchor="${neg ? "end" : "start"}">${pctS(v)}</text></g>`;
      } else {
        const placed = [];
        for (const c of r.cases) {
          if (c.v === null || c.v === undefined) continue;
          const x = X(c.v), clipped = Math.abs(c.v) > LIM;
          const near = placed.filter((px) => Math.abs(px - x) < 10).length; placed.push(x);
          const cy = by + barH / 2 + (near ? (near % 2 ? -7 : 7) * Math.ceil(near / 2) : 0);
          s += `<g data-tip="${esc(c.tip)}" tabindex="0"><circle class="hit" cx="${x}" cy="${cy}" r="12"/>`;
          s += clipped
            ? `<path class="mark" d="M${x + (c.v > 0 ? 7 : -7)},${cy}l${c.v > 0 ? -10 : 10},-6v12z" fill="${col(c.v)}" stroke="var(--surface)" stroke-width="1.5"/>`
            : `<circle class="mark" cx="${x}" cy="${cy}" r="5" fill="${col(c.v)}" stroke="var(--surface)" stroke-width="2"/>`;
          s += `</g>`;
        }
      }
    });
    return s + "</svg>";
  });
}

/** Two rates per row on one 0–100% scale: caught before collapse (risk colour) vs false alarms (grey). */
function dumbbell(el, rows, { label = "Dot chart" } = {}) {
  return chart(el, (W) => {
    const P = 44, rowH = 52, top = 4, axisH = 22, plotW = W - 2 * P, X = (v) => P + v * plotW;
    const H = top + rows.length * rowH + axisH;
    let s = svgOpen(W, H, label);
    for (const v of [0, 0.25, 0.5, 0.75, 1]) s += `<line class="grid" x1="${X(v)}" x2="${X(v)}" y1="${top}" y2="${top + rows.length * rowH}"/><text x="${X(v)}" y="${H - 6}" text-anchor="middle">${v * 100}%</text>`;
    rows.forEach((r, i) => {
      const y = top + i * rowH, cy = y + rowH - 16;
      s += `<text class="strong" x="${P}" y="${y + 14}">${esc(truncate(r.label, Math.floor(plotW / 6.8)))}</text>`;
      s += `<line x1="${X(Math.min(r.a, r.b))}" x2="${X(Math.max(r.a, r.b))}" y1="${cy}" y2="${cy}" stroke="var(--axis)" stroke-width="2"/>`;
      const lo = r.a < r.b ? "a" : "b";
      for (const k of ["b", "a"]) {
        const v = r[k], x = X(v), left = k === lo;
        s += `<g data-tip="${esc(k === "a" ? r.tipA : r.tipB)}" tabindex="0"><circle class="hit" cx="${x}" cy="${cy}" r="12"/>`;
        s += k === "a"
          ? `<circle class="mark" cx="${x}" cy="${cy}" r="6" fill="var(--risk)" stroke="var(--surface)" stroke-width="2"/>`
          : `<rect class="mark" x="${x - 5.5}" y="${cy - 5.5}" width="11" height="11" fill="var(--bar)" stroke="var(--surface)" stroke-width="2"/>`;
        s += `<text class="val" x="${left ? x - 11 : x + 11}" y="${cy + 4}" text-anchor="${left ? "end" : "start"}">${pct(v)}</text></g>`;
      }
    });
    return s + "</svg>";
  });
}

/**
 * A daily series against calendar days (replay). log=true for prices. markers: [{ day, n, tip }]
 * are dots on the line; vlines: [{ day, label, color }] are labelled day rules.
 */
function dayChart(el, points, { label, color = "var(--c-text)", log = false, fmt = (v) => num(v), tickFmt, markers = [], vlines = [], domain, height = 240, tipName = "" } = {}) {
  const firstD = domain?.[0] ?? points[0][0], lastD = domain?.[1] ?? points[points.length - 1][0];
  const span = Math.max(1, daysBetween(firstD, lastD));
  const valueOn = new Map(points);
  const holder = {};
  const c = chart(el, (W) => {
    const L = 58, R = 12, T = 16, B = log ? 30 : 24, plotW = W - L - R, plotH = height - T - B; // log ticks can carry a lowered zero count
    const vals = points.map(([, v]) => v).filter((v) => (log ? v > 0 : Number.isFinite(v)));
    let lo = Math.min(...vals), hi = Math.max(...vals);
    let Y, ticks = [];
    if (log) {
      const a = Math.floor(Math.log10(lo)), b = Math.ceil(Math.log10(hi));
      const lo2 = a, hi2 = b === a ? a + 1 : b;
      Y = (v) => T + plotH - ((Math.log10(v) - lo2) / (hi2 - lo2)) * plotH;
      const stepE = Math.max(1, Math.ceil((hi2 - lo2) / 5));
      for (let e = lo2; e <= hi2; e += stepE) ticks.push(Math.pow(10, e));
    } else {
      if (lo === hi) { lo = 0; hi = hi || 1; }
      const step = niceStep(hi - Math.min(0, lo), 4); const lo2 = Math.min(0, Math.floor(lo / step) * step), hi2 = Math.ceil(hi / step) * step;
      Y = (v) => T + plotH - ((v - lo2) / (hi2 - lo2)) * plotH;
      for (let v = lo2; v <= hi2 + 1e-9; v += step) ticks.push(v);
    }
    const X = (d) => L + (daysBetween(firstD, d) / span) * plotW;
    let s = svgOpen(W, height, label);
    for (const v of ticks) s += `<line class="grid" x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end">${priceMarkup((tickFmt ?? fmt)(v), true)}</text>`;
    const y0 = Number(firstD.slice(0, 4)), y1 = Number(lastD.slice(0, 4));
    for (let y = y0 + 1; y <= y1; y++) { const x = X(`${y}-01-01`); s += `<line class="grid" x1="${x}" x2="${x}" y1="${T}" y2="${T + plotH}"/><text x="${x}" y="${height - 6}" text-anchor="middle">${y}</text>`; }
    if (daysBetween(firstD, `${y0 + 1}-01-01`) / span * plotW > 40) s += `<text x="${L}" y="${height - 6}">${y0}</text>`;
    for (const vl of vlines) {
      const x = X(vl.day);
      s += `<line x1="${x}" x2="${x}" y1="${T}" y2="${T + plotH}" stroke="${vl.color}" stroke-width="1"/><text x="${Math.min(W - R - 2, x + 4)}" y="${T - 4}" text-anchor="${x > W - 80 ? "end" : "start"}" style="fill:${vl.color}">${esc(vl.label)}</text>`;
    }
    const path = points.filter(([, v]) => !log || v > 0).map(([d, v]) => `${X(d).toFixed(1)},${Y(v).toFixed(1)}`).join("L");
    s += `<path d="M${path}" fill="none" stroke="${color}" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/>`;
    s += `<line class="axis" x1="${L}" x2="${W - R}" y1="${T + plotH + 0.5}" y2="${T + plotH + 0.5}"/>`;
    s += `<line data-x class="axis" x1="0" x2="0" y1="${T}" y2="${T + plotH}" visibility="hidden"/><circle data-dot="0" r="4" fill="${color}" stroke="var(--surface)" stroke-width="2" visibility="hidden"/>`;
    s += `<rect data-crosshair x="${L}" y="${T}" width="${plotW}" height="${plotH}" fill="transparent" data-l="${L}" data-w="${plotW}" data-t="${T}" data-h="${plotH}" data-max="${span}" tabindex="0" aria-label="Move along the chart with the arrow keys"/>`;
    for (const m of markers) {
      const v = nearestValue(valueOn, m.day); if (v === null || (log && v <= 0)) continue;
      const x = X(m.day), y = Y(v);
      s += `<g data-tip="${esc(m.tip)}" tabindex="0"><circle class="hit" cx="${x}" cy="${y}" r="11"/><circle class="mark" cx="${x}" cy="${y}" r="5" fill="var(--info)" stroke="var(--surface)" stroke-width="2"/></g>`;
    }
    holder.geom = { L, T, plotW, plotH, Y, log };
    return s + "</svg>";
  });
  const geomFor = () => holder.geom;
  const move = (svg, d, cx, cy) => {
    const g = geomFor();
    d = Math.max(0, Math.min(span, Math.round(d)));
    const dd = new Date(Date.parse(firstD + "T00:00:00Z") + d * 864e5).toISOString().slice(0, 10);
    const v = valueOn.get(dd);
    const x = g.L + (d / span) * g.plotW;
    const ln = svg.querySelector("[data-x]"); ln.setAttribute("x1", x); ln.setAttribute("x2", x); ln.setAttribute("visibility", "visible");
    const dot = svg.querySelector("[data-dot]");
    svg.querySelector("[data-crosshair]").dataset.cur = d;
    const box = svg.getBoundingClientRect(), scale = box.width / svg.viewBox.baseVal.width;
    if (v === undefined || (g.log && v <= 0)) { dot.setAttribute("visibility", "hidden"); showTip(`No ${tipName || "value"}\n${day(dd)}`, cx ?? box.left + x * scale, cy ?? box.top + g.T * scale); return; }
    const y = g.Y(v);
    dot.setAttribute("cx", x); dot.setAttribute("cy", y); dot.setAttribute("visibility", "visible");
    const ev = markers.filter((m) => m.day === dd).map((m) => `Event ${m.n}`).join(", ");
    showTip(`${fmt(v)}\n${day(dd)}${ev ? `\n${ev}` : ""}`, cx ?? box.left + x * scale, cy ?? box.top + y * scale);
  };
  wireCrosshair(el, move, span);
  return c;
}
function nearestValue(map, d) {
  for (let g = 0; g < 4; g++) { const k = new Date(Date.parse(d + "T00:00:00Z") - g * 864e5).toISOString().slice(0, 10); if (map.has(k)) return map.get(k); }
  return null;
}

/** Liquidity adds (up triangles) and removals (down triangles) over time, sized by USD on a sqrt scale. */
function liquidityStrip(el, events, { label = "Liquidity events" } = {}) {
  const ev = events.filter((e) => e.at && Number.isFinite(e.usd)).sort((a, b) => a.at.localeCompare(b.at));
  const t0 = Date.parse(ev[0].at), t1 = Math.max(t0 + 864e5, Date.parse(ev[ev.length - 1].at));
  const maxUsd = Math.max(1, ...ev.map((e) => e.usd));
  return chart(el, (W) => {
    const H = 120, L = 12, R = 12, mid = 52, plotW = W - L - R;
    const X = (t) => L + ((t - t0) / (t1 - t0)) * plotW;
    let s = svgOpen(W, H, label);
    s += `<line class="axis" x1="${L}" x2="${W - R}" y1="${mid}" y2="${mid}"/>`;
    s += `<text x="${L}" y="12">Added</text><text x="${L}" y="${mid + 44}">Removed</text>`;
    s += `<text x="${L}" y="${H - 4}">${esc(day(ev[0].at.slice(0, 10)))}</text><text x="${W - R}" y="${H - 4}" text-anchor="end">${esc(day(ev[ev.length - 1].at.slice(0, 10)))}</text>`;
    for (const e of ev) {
      const x = X(Date.parse(e.at)), sz = 3 + Math.sqrt(e.usd / maxUsd) * 12, add = e.kind === "add";
      const y = add ? mid - 6 - sz : mid + 6;
      const pth = add ? `M${x},${y}l${sz / 1.2},${sz}h${-sz * 1.66}z` : `M${x},${y + sz}l${sz / 1.2},${-sz}h${-sz * 1.66}z`;
      s += `<g data-tip="${esc(`${usd(e.usd)} ${add ? "added" : "removed"}\n${e.at.replace("T", " ").slice(0, 16)} UTC`)}" tabindex="0"><circle class="hit" cx="${x}" cy="${y + sz / 2}" r="12"/><path class="mark" d="${pth}" fill="${add ? "var(--good)" : "var(--risk)"}" opacity=".85"/></g>`;
    }
    return s + "</svg>";
  });
}

const legend = (items) => `<div class="legend">${items.map(([kind, color, text]) => `<span class="key"><span class="${kind}" style="background:${color}"></span>${esc(text)}</span>`).join("")}</div>`;
const tableView = (head, rows, title = "Show the numbers as a table") =>
  `<details class="tbl"><summary>${esc(title)}</summary><div class="av-table-wrap"><table class="av-table"><thead><tr>${head.map((h, i) => `<th${i > 0 ? ' class="num"' : ""}>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td${i > 0 ? ' class="num"' : ""}>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div></details>`;

// ---------- chart builders shared by pages ----------
function peakChart(el, S, opts = {}) {
  const L = S.lifecycle;
  hbars(el, L.peakHistogram.map((b) => ({ label: b.label, value: b.n, text: num(b.n), tip: `${num(b.n)} tokens (${pct(b.n / L.withHistory)})\nPeaked ${b.label === "Same day" ? "on the day of their first price" : b.label.toLowerCase() + " after their first price"}` })), { label: "Tokens by days from first price to peak", ...opts });
}
function curveChart(el, S, opts = {}) {
  line(el, S.lifecycle.collapseCurve, { label: "Share of tokens collapsed by days after peak", series: [{ key: "share", color: "var(--risk)" }], xTicks: [0, 90, 180, 270, 365],
    labelAt: (opts.labelAt ?? [30, 365]).map((d) => [d, "share", (v) => `${pct(v)} by day ${d}`]),
    tipFor: (p) => `${pct(p.share)} collapsed\nwithin ${daysText(p.day)} of peak\n${num(p.followed)} tokens followed this long` });
}
function bandChart(el, S, opts = {}) {
  hbars(el, S.lifecycle.fromPeakBands.map((b) => ({ label: b.label, value: b.n, text: num(b.n), color: b.to <= -0.9 ? "var(--risk)" : "var(--bar)", tip: `${num(b.n)} tokens (${pct(b.share)})\n${b.label} their peak today${b.to <= -0.9 ? "\nCollapsed (10% of peak or less)" : ""}` })), { label: "Tokens by distance below peak today", ...opts });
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
const signLegend = () => legend([["dotk", "var(--risk)", "Showed up before a collapse"], ["sw", "var(--bar)", "False alarm: showed up on a token that never collapsed"]]);
function celebChart(el, S, opts = {}) {
  const rows = S.celebrities.filter((c) => c.daysPeakToCollapse !== null).sort((a, b) => a.daysPeakToCollapse - b.daysPeakToCollapse);
  hbars(el, rows.map((c) => ({ label: `${c.symbol} · ${c.person}`, value: c.daysPeakToCollapse, text: daysText(c.daysPeakToCollapse), tip: `${daysText(c.daysPeakToCollapse)} from peak to collapse\n${c.symbol}, ${c.person}\nPeak ${day(c.peakDay)}, collapse ${day(c.collapseDay)}\n${fromPeakText(c.fromPeak)} from peak today` })), { label: "Celebrity coins: days from peak to collapse", ...opts });
}
function survivalChart(el, S, opts = {}) {
  const V = S.survival;
  line(el, V.curve, { label: "Share of pump.fun tokens still trading, by days after first price", area: false,
    series: [{ key: "trades", color: "var(--good)" }, { key: "active", color: "var(--info)" }], xTicks: [0, 90, 180, 270, 365],
    labelAt: (opts.labelAt ?? [30, 90]).flatMap((d) => [[d, "trades", (v) => `${pct(v)} trading at day ${d}`], [d, "active", (v) => `${pct(v)} active`]]),
    tipFor: (p) => `Day ${p.day} after first price\n${pct(p.trades)} still trading\n${pct(p.active)} actively traded\n${num(p.followed)} tokens followed this long` });
}
const survivalLegend = (V) => legend([["linek", "var(--good)", `Still trading (median volume ≥ ${usd(V.thresholds.tradesMinVolume)}/day)`], ["linek", "var(--info)", `Actively traded (≥ ${usd(V.thresholds.activeMinVolume)}/day)`]]);

// ---------- receipts ----------
function filesNote(S, files) {
  const m = S.method.snapshot;
  return `<details class="receipts"><summary>Receipts for this page</summary><p>Figures on this page are read from ${files.map((f) => `<a href="${f}">${f}</a>`).join(", ")}, computed from one CoinGecko snapshot: ${num(m.responses)} responses fetched ${day(m.date)}, fingerprint <span class="mono">${esc(m.fingerprint)}</span>. The URL, time and SHA-256 of every response are in <a href="/data/snapshot-manifest.json">/data/snapshot-manifest.json</a>. <a href="#/method">How to check it</a>.</p></details>`;
}
function receiptList(S, keys, id) {
  const list = keys.map((k) => S.receipts[k]).filter(Boolean);
  if (!list.length) return "";
  return `<details class="receipts" id="${esc(id)}"><summary>Receipts (${list.length})</summary><ol>${list.map((r) => `<li id="rc-${esc(r.bodySha256.slice(0, 12))}">${esc(r.endpoint)} · ${esc(r.url)} · fetched ${esc(r.fetchedAt)} · sha256 ${esc(r.bodySha256)}</li>`).join("")}</ol></details>`;
}
const card = (inner, cls = "") => `<section class="av-card ${cls}">${inner}</section>`;

// ---------- pages ----------
const PAGES = {};

PAGES.findings = (S) => {
  const route = { lifecycle: "Lifecycle", news: "News", signs: "Warning signs", celebrity: "Celebrities" };
  let h = `<section class="av-hero"><p class="av-label">Long Tail Ledger · results as of ${day(S.asOf)}</p><h1>${esc(S.headline.title)}</h1>`;
  h += `<p class="lede">Every Solana meme token CoinGecko lists, followed from first price to today, with what happened around AVOID.NET's dated events.</p>`;
  h += `<form class="picker" id="pick"><select id="pick-token" aria-label="Replay a token">${S.replay.map((t) => `<option value="${esc(t.id)}">${esc(t.symbol)} · ${esc(t.person ?? t.name)}</option>`).join("")}</select><button class="av-btn" type="submit">Replay a token →</button></form>`;
  h += `<p class="av-label" style="text-align:center;margin-top:16px">Where is my token in its life?</p>` + lifeForm();
  h += `<p class="hero-stats"><b>${num(S.method.universe.tokens)}</b> tokens listed · <b>${num(S.lifecycle.withHistory)}</b> measured · <b>${num(S.lifecycle.collapsed.n)}</b> collapsed · <b>${num(S.events.used)}</b> AVOID.NET events measured</p><p class="faint" style="text-align:center">snapshot ${esc(S.method.snapshot.fingerprint.slice(0, 12))}… · <a href="#/method">method and receipts →</a></p></section>`;
  h += `<p class="av-label" style="margin-top:32px">Findings</p>`;
  S.findings.forEach((f, i) => {
    h += card(`<div><p class="av-label">Finding ${String(i + 1).padStart(2, "0")}</p><p class="say">${esc(f.text)}</p><p class="detail prose muted">${esc(f.detail)}</p><a class="more" href="#/${f.route}">${esc(route[f.route])} →</a></div><div><p class="cap" id="cap-${f.key}"></p><div class="chart" id="fc-${f.key}"></div></div>`, "finding");
  });
  h += filesNote(S, ["/data/summary.json", "/data/results/lifecycle.json", "/data/results/event-study.json", "/data/results/signals.json"]);
  $("#app").innerHTML = h;
  $("#pick").addEventListener("submit", (e) => { e.preventDefault(); location.hash = `#/replay/${$("#pick-token").value}`; });
  wireLifeForm();
  const cap = (k, t) => { const e = $(`#cap-${k}`); if (e) e.textContent = t; };
  const has = (k) => $(`#fc-${k}`);
  if (has("collapse")) { cap("collapse", "How far below its peak each token is today (red: collapsed)"); bandChart(has("collapse"), S, { compact: true }); }
  if (has("peak")) { cap("peak", "Days from first price to peak"); peakChart(has("peak"), S, { compact: true }); }
  if (has("collapse-time")) { cap("collapse-time", "Share of tokens collapsed, by days after their peak"); curveChart(has("collapse-time"), S); }
  if (has("news")) { cap("news", `Median move against SOL in the 30 days after each kind of news (groups of ${S.events.minGroup} or more)`); diverging(has("news"), newsRows(S, 30, true)); }
  if (has("signs")) { const e = has("signs"); cap("signs", "Signs Sentinel uses"); e.insertAdjacentHTML("beforebegin", signLegend()); signChart(e, S, S.signals.rows.filter((r) => r.usedBySentinel)); }
  if (has("celebrity")) { cap("celebrity", "Days from peak to collapse"); celebChart(has("celebrity"), S, { compact: true }); }
};

PAGES.lifecycle = (S) => {
  const L = S.lifecycle;
  let h = `<p class="av-label">Lifecycle</p><h1>How fast meme tokens peak, and how long until they collapse</h1>`;
  h += `<p class="lede prose" style="margin-left:0">${num(L.withHistory)} Solana meme tokens, followed day by day from the first price CoinGecko has for them. A token has <b>collapsed</b> on the first day after its peak that its price is at or below 10% of that peak.</p>`;
  h += `<div class="av-stats">
    <div class="av-stat"><div class="num" style="color:var(--risk)">${pct(L.collapsed.share)}</div><div class="cap">collapsed (${num(L.collapsed.n)})</div></div>
    <div class="av-stat"><div class="num">${daysText(L.daysFirstToPeak.median)}</div><div class="cap">median, first price to peak</div></div>
    <div class="av-stat"><div class="num">${daysText(L.daysPeakToCollapse.median)}</div><div class="cap">median, peak to collapse</div></div>
    <div class="av-stat"><div class="num">${num(L.noPriceInLast7Days)}</div><div class="cap">no price in the last 7 days</div></div></div>`;
  h += card(`<h2 style="margin-top:0">Most tokens peak almost at once</h2><p class="prose">Half reached their highest daily price within ${daysText(L.daysFirstToPeak.median)} of their first price; a quarter peaked on day ${L.daysFirstToPeak.p25}, and three in four by day ${L.daysFirstToPeak.p75}.</p><div class="chart" id="c-peak"></div>` +
    tableView(["Days from first price to peak", "Tokens", "Share"], L.peakHistogram.map((b) => [esc(b.label), num(b.n), pct(b.n / L.withHistory)])));
  const marks = [7, 14, 30, 60, 90, 180, 365];
  h += card(`<h2 style="margin-top:0">Collapse usually follows within weeks</h2><p class="prose">Of the tokens that collapsed, half did so within ${daysText(L.daysPeakToCollapse.median)} of peaking (a quarter within ${daysText(L.daysPeakToCollapse.p25)}, three in four within ${daysText(L.daysPeakToCollapse.p75)}). The curve counts, for each day after the peak, only tokens we could follow at least that long, so recent launches do not pull it down.</p><div class="chart" id="c-curve"></div>` +
    tableView(["Days after peak", "Collapsed by then", "Tokens followed"], marks.map((d) => L.collapseCurve[d]).map((p) => [daysText(p.day), pct(p.share), num(p.followed)])));
  h += card(`<h2 style="margin-top:0">Where tokens sit today</h2><p class="prose">${num(L.down90.n)} tokens (${pct(L.down90.share)}) are 90% or more below their peak.</p>${legend([["sw", "var(--risk)", "Collapsed at some point"], ["sw", "var(--good)", "Never fell to 10% of peak"]])}<div class="seg" id="c-seg"></div><div class="chart" id="c-bands"></div>` +
    tableView(["Below peak today", "Tokens", "Share"], L.fromPeakBands.map((b) => [esc(b.label), num(b.n), pct(b.share)])));
  h += card(`<h2 style="margin-top:0">When tokens peaked</h2><p class="prose">Number of tokens whose highest daily price fell in each month.</p><div class="chart" id="c-months"></div>` +
    tableView(["Month", "Tokens peaking"], L.peaksByMonth.map((m) => [esc(m.month), num(m.n)])));
  h += `<h2>Definitions</h2><p class="prose">${esc(L.method)} ${num(L.excludedShortHistory)} of ${num(L.universe)} tokens had too short a price history to measure and are left out.</p>`;
  h += filesNote(S, ["/data/results/lifecycle.json"]);
  $("#app").innerHTML = h;
  peakChart($("#c-peak"), S);
  curveChart($("#c-curve"), S, { labelAt: [30, 90, 365] });
  const seg = $("#c-seg"), a = L.collapsed.share, b = 1 - a;
  seg.innerHTML = `<div style="flex:${a};background:var(--risk)" data-tip="${esc(`${num(L.collapsed.n)} tokens (${pct(a)})\nCollapsed at some point`)}" tabindex="0">${a > 0.15 ? `${pct(a)} collapsed` : ""}</div><div style="flex:${b};background:var(--good)" data-tip="${esc(`${num(L.withHistory - L.collapsed.n)} tokens (${pct(b)})\nNever fell to 10% of peak`)}" tabindex="0">${b > 0.15 ? pct(b) : ""}</div>`;
  seg.setAttribute("role", "img"); seg.setAttribute("aria-label", `${pct(a)} collapsed, ${pct(b)} never did`);
  bandChart($("#c-bands"), S);
  columns($("#c-months"), L.peaksByMonth.map((m) => ({ value: m.n, tick: m.month.endsWith("-01") ? m.month.slice(0, 4) : null, tip: `${num(m.n)} tokens peaked\n${MONTHS[Number(m.month.slice(5)) - 1]} ${m.month.slice(0, 4)}` })), { label: "Tokens peaking by month" });
};

let horizon = 30;
PAGES.news = (S) => {
  const E = S.events;
  const big = [...E.categories].sort((a, b) => b.n - a.n).find((c) => c.key !== "other") ?? E.categories[0];
  const ex = big?.cases.find((c) => c.after[7]?.abnormal !== null && c.after[7]?.abnormal !== undefined && Math.abs(c.after[7].abnormal) < 1);
  let h = `<p class="av-label">News and price</p><h1>What news does to price</h1>`;
  h += `<p class="lede prose" style="margin-left:0">AVOID.NET keeps dated, sourced timelines for the tokens it covers. We took ${num(E.totalEvents)} events from ${num(S.method.matches.confirmed)} token pages, sorted them into kinds of news, and measured how each token's price moved in the days after, compared with SOL.</p>`;
  h += `<h2>Why compare with SOL?</h2><div class="prose"><p>Meme tokens rise and fall with the Solana market. To see what the news itself did, we subtract SOL's move over the same days. This is the <b>move against SOL</b>.`;
  if (ex) h += ` For example, after “${esc(truncate(ex.event, 120))}” (${day(ex.date)}), ${esc((ex.symbol ?? ex.coingecko_id).toUpperCase())} moved ${pctS(ex.after[7].token)} over 7 days while SOL moved ${pctS(ex.after[7].sol)}: a move against SOL of ${pctS(ex.after[7].abnormal)}.`;
  h += `</p><p>For each kind of news we show the <b>median</b>: half the events did better, half worse. Groups with fewer than ${E.minGroup} events have no typical figure; each event is shown as its own dot.</p></div>`;
  h += card(`<div class="filters"><span class="av-label" style="margin:0">Days after the news</span><div class="toggle" role="group" aria-label="Days after the news">${[1, 7, 30].map((d) => `<button type="button" class="av-btn" data-h="${d}" aria-pressed="${d === horizon}">${d} day${d === 1 ? "" : "s"}</button>`).join("")}</div></div>` +
    legend([["sw", "var(--info)", "Better than SOL"], ["sw", "var(--risk)", "Worse than SOL"]]) +
    `<div class="chart" id="c-news"></div><p class="faint">The axis stops at ±100%. Larger moves are drawn as arrows at the edge; the full figure is in the tooltip and the table.</p><div id="t-news"></div>`);
  h += `<h2>The kinds of news</h2><ul class="cat-list">${E.categories.map((c) => `<li><b>${esc(c.label)}</b><span class="prose">${esc(c.about)}</span> <span class="faint">${num(c.n)} event${c.n === 1 ? "" : "s"}</span></li>`).join("")}</ul>`;
  h += `<p class="prose">Left out: ${num(E.left.price_milestone)} price milestones (all-time highs and lows, where the price move is the event itself), ${num(E.left.background)} background entries, ${num(E.left.duplicate)} duplicates of the same news on the same day, and ${num(E.left.outsideHistory)} events dated outside the token's CoinGecko price history. ${E.categoriesReviewedByPerson ? "Each event's kind, and the reason for it, is listed in <code>scripts/categorise/categories.json</code>; the list was reviewed by a person, who also set the rules for hard cases." : "Kinds were proposed automatically and have not yet been reviewed by a person."}</p>`;
  h += `<h2>Every event, by kind</h2>`;
  for (const c of E.categories) {
    h += `<details class="av-card"><summary><b>${esc(c.label)}</b> <span class="muted">· ${num(c.n)} event${c.n === 1 ? "" : "s"}${c.enough ? ` · median after 30 days ${pctS(c.after30.median)}` : ""}</span></summary><ul class="cases">`;
    for (const e of c.cases) {
      h += `<li><b>${esc((e.symbol ?? e.coingecko_id).toUpperCase())}</b> · ${day(e.date)} · <span class="prose">${esc(e.event)}</span> ${e.source_url ? `<a href="${esc(e.source_url)}" rel="noopener nofollow">source</a> · ` : ""}<a href="https://avoid.net/${encodeURIComponent(e.slug)}" rel="noopener">AVOID.NET page</a> · <a href="#/replay/${encodeURIComponent(e.coingecko_id)}">replay</a><br><span class="muted">Against SOL: 1 day ${pctS(e.after[1]?.abnormal)} · 7 days ${pctS(e.after[7]?.abnormal)} · 30 days ${pctS(e.after[30]?.abnormal)}</span>${receiptList(S, e.receipts, `rc-${e.id}`)}</li>`;
    }
    h += `</ul></details>`;
  }
  h += `<h2>Method</h2><p class="prose">${esc(E.method)}</p>` + filesNote(S, ["/data/results/event-study.json"]);
  $("#app").innerHTML = h;
  const draw = () => {
    charts = charts.filter((c) => c.el.id !== "c-news");
    diverging($("#c-news"), newsRows(S, horizon), { label: `Median move against SOL ${horizon} days after the news, by kind` });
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
  let h = `<p class="av-label">Warning signs</p><h1>Warning signs before a collapse</h1>`;
  h += `<p class="lede prose" style="margin-left:0">Which measurable changes tended to show up a week before a token collapsed, and how often the same change showed up on tokens that never collapsed. A sign is only worth using if the first rate is clearly higher than the second.</p>`;
  h += `<h2>How we measured</h2><div class="prose"><p>For every token that collapsed, we looked at the ${G.windowDays} days ending ${G.leadDays} days before its collapse. For comparison, we took random ${G.windowDays}-day stretches from tokens that never collapsed. For each measure we picked the cut-off that best separates the two groups, then report both rates:</p>
  <ul><li><b>Caught before collapse</b>: share of collapses where the sign showed up.</li><li><b>False alarms</b>: share of stretches from tokens that never collapsed where it showed up anyway.</li></ul></div>`;
  h += card(signLegend() + `<div class="chart" id="c-signs"></div>`);
  h += `<div class="av-table-wrap" style="margin-top:16px"><table class="av-table"><thead><tr><th>Sign</th><th class="num">Caught</th><th class="num">False alarms</th><th>Sentinel</th></tr></thead><tbody>`;
  for (const r of G.rows) h += `<tr><td><b>${esc(r.label)}</b><div class="muted">Shows up when the ${esc(r.phrase)}. Measured on ${num(r.collapseWindows)} collapses and ${num(r.controlWindows)} comparison stretches.</div></td><td class="num">${pct(r.hitRate)}</td><td class="num">${pct(r.falseAlarmRate)}</td><td>${r.usedBySentinel ? tag("ok", "used") : tag("neutral", "not used")}</td></tr>`;
  h += `</tbody></table></div><p class="faint">A sign is used only if its catch rate beats its false-alarm rate by at least ${pct(G.minSeparation)} points.</p>`;
  h += `<h2>Signs not used, and why</h2><div class="av-rows">`;
  for (const r of G.rows.filter((x) => !x.usedBySentinel)) h += `<div class="av-row"><span class="grow"><b>${esc(r.label)}</b><br><span class="muted prose">It ${r.notUsedReason ? esc(r.notUsedReason) : "was not used"} (caught ${pct(r.hitRate)}, but ${pct(r.falseAlarmRate)} false alarms).</span></span>${tag("neutral", "not used")}</div>`;
  h += `<div class="av-row"><span class="grow"><b>Liquidity removals</b><br><span class="muted prose">${esc(G.liquidity)}</span></span>${tag("neutral", "not studied")}</div></div>`;
  const holders = G.rows.find((r) => r.key === "holders_14d");
  if (holders) h += `<p class="faint">Holder history exists only for the deep on-chain sample, so the holder sign rests on ${num(holders.collapseWindows)} collapses and ${num(holders.controlWindows)} comparison stretches, far fewer than the price signs.</p>`;
  h += `<div class="av-callout info"><b>Used live by AVOID Sentinel.</b> <span class="prose"><a href="${esc(S.links.sentinel)}" rel="noopener">AVOID Sentinel</a> checks any Solana token against the signs marked [USED], with these exact cut-offs (published as <a href="/data/thresholds.json">/data/thresholds.json</a>), and shows both rates next to each result. These are measured signs, not predictions, and not financial advice.</span></div>`;
  h += `<h2>Method</h2><p class="prose">${esc(G.method)}</p>` + filesNote(S, ["/data/results/signals.json", "/data/thresholds.json"]);
  $("#app").innerHTML = h;
  signChart($("#c-signs"), S, G.rows);
};

PAGES.celebrity = (S) => {
  const C = S.celebSummary;
  let h = `<p class="av-label">Celebrity coins</p><h1>Celebrity coins</h1><p class="lede prose" style="margin-left:0">${C.listed} tokens launched or promoted by a well-known person or a state, chosen by hand. What happened to each comes from the same price study as every other token.</p>`;
  h += `<div class="av-stats"><div class="av-stat"><div class="num" style="color:var(--risk)">${C.collapsed} of ${C.inStudy}</div><div class="cap">in the study collapsed</div></div><div class="av-stat"><div class="num">${C.medianDaysPeakToCollapse === null ? "—" : daysText(Math.round(C.medianDaysPeakToCollapse))}</div><div class="cap">median, peak to collapse</div></div><div class="av-stat"><div class="num">${C.withAvoidPage}</div><div class="cap">have an AVOID.NET page</div></div></div>`;
  h += card(`<p class="av-label">Days from peak to collapse</p><div class="chart" id="c-celeb"></div>`);
  h += `<p class="av-label" style="margin-top:28px">Each token</p><div class="av-rows">`;
  for (const c of S.celebrities) {
    const links = [`<a href="#/replay/${encodeURIComponent(c.coingecko_id)}">replay</a>`, c.avoid ? `<a href="${esc(c.avoid.url)}" rel="noopener">AVOID.NET page</a>` : `<span class="faint">no AVOID.NET page</span>`, `<a href="${esc(c.sentinelUrl)}" rel="noopener">Sentinel brief</a>`, `<a href="${esc(c.coingeckoUrl)}" rel="noopener">CoinGecko</a>`];
    if (c.receipt) links.push(`<a href="#rc-${esc(c.receipt)}" data-rc>receipt</a>`);
    h += `<div class="av-row ${c.collapseDay ? "critical" : c.inStudy ? "ok" : ""}"><span class="grow"><b>${esc(c.symbol)}</b> <span class="muted">${esc(c.person)}</span><br>`;
    h += c.inStudy
      ? `<span class="muted" style="font-size:13px">First price ${day(c.firstDay)} · peak ${day(c.peakDay)} (day ${num(c.daysToPeak)}) · ${c.collapseDay ? `collapsed ${day(c.collapseDay)}, ${daysText(c.daysPeakToCollapse)} after peak` : "has not collapsed"}</span>`
      : `<span class="muted" style="font-size:13px">— ${esc(c.notInStudyReason)}</span>`;
    h += `<span class="links">${links.join("")}</span></span><span class="right">${c.inStudy ? `<span class="av-score">${fromPeakText(c.fromPeak)}</span>` : ""}${c.collapseDay ? tag("critical", "collapsed") : c.inStudy ? tag("ok", "not collapsed") : tag("neutral", "not in study")}</span></div>`;
  }
  h += `</div><p class="faint">Percentages are today's price against the peak; “today” is ${day(S.asOf)}, the day of the snapshot. AVOID.NET pages were matched by token address where possible, otherwise by name and checked against the page.</p>`;
  h += receiptList(S, S.celebrities.map((c) => c.receipt).filter(Boolean), "celeb-receipts");
  h += filesNote(S, ["/data/celebrity-coins.json", "/data/results/lifecycle.json"]);
  $("#app").innerHTML = h;
  celebChart($("#c-celeb"), S);
  document.querySelectorAll("a[data-rc]").forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); const d = $("#celeb-receipts"); d.open = true; document.getElementById(a.getAttribute("href").slice(1))?.scrollIntoView({ block: "center" }); }));
};

// ---------- replay ----------
let replayStatus = null;
async function getReplayStatus() {
  if (replayStatus) return replayStatus;
  try { const r = await fetch("/api/replay"); replayStatus = r.ok ? await r.json() : { configured: false }; } catch { replayStatus = { configured: false }; }
  return replayStatus;
}

PAGES.replay = async (S, arg) => {
  if (arg) return replayToken(S, arg);
  const st = await getReplayStatus();
  let h = `<p class="av-label">Token replay</p><h1>Replay a token</h1><p class="lede prose" style="margin-left:0">Each token AVOID.NET has a page for, plus the celebrity coins: its daily price with AVOID.NET's dated events marked, its holder count, liquidity where CoinGecko tracks it, and its lifecycle numbers. Price and holder history are fetched from CoinGecko when you open a token and are not stored as files.</p>`;
  if (!st.configured) h += `<div class="av-callout warning">Live data not configured on this server, so replays cannot load. The study pages work as normal.</div>`;
  h += `<div class="av-rows">`;
  for (const t of S.replay) {
    const s = t.study;
    h += `<a class="av-row ${s?.collapseDay ? "critical" : s ? "ok" : ""}" href="#/replay/${encodeURIComponent(t.id)}" style="text-decoration:none;color:inherit"><span class="grow"><b>${esc(t.symbol)}</b> <span class="muted">${esc(t.person ?? t.name)}</span></span><span class="right">${s ? `<span class="av-score">${fromPeakText(s.fromPeak)}</span>` : ""}${s?.collapseDay ? tag("critical", "collapsed") : s ? tag("ok", "not collapsed") : tag("neutral", "not in study")}${t.avoidUrl ? tag("info", "avoid page") : ""}</span></a>`;
  }
  h += `</div><p class="faint">Percentages are against the peak, from the study snapshot of ${day(S.asOf)}. A replay shows the live figure.</p>`;
  $("#app").innerHTML = h;
};

async function replayToken(S, id) {
  const t = S.replay.find((x) => x.id === id);
  if (!t) { $("#app").innerHTML = `<p class="error">No replay for that token.</p><p><a href="#/replay">All replays →</a></p>`; return; }
  const links = `<div class="links">${t.avoidUrl ? `<a href="${esc(t.avoidUrl)}" rel="noopener">AVOID.NET page →</a>` : `<span class="faint">no AVOID.NET page</span>`}<a href="${esc(t.sentinelUrl)}" rel="noopener">Sentinel brief →</a><a href="https://www.coingecko.com/en/coins/${encodeURIComponent(t.id)}" rel="noopener">CoinGecko →</a><a href="#/replay">all replays</a></div>`;
  const head = `<p class="av-label"><a href="#/replay">Token replay</a> / ${esc(t.symbol)}</p><h1>${esc(t.name)} (${esc(t.symbol)})</h1><p class="mono muted">${esc(t.mint)}${t.person ? ` · ${esc(t.person)}` : ""}</p>${links}`;
  const studyBox = t.study ? `<div class="av-stats">
      <div class="av-stat"><div class="num">${day(t.study.peakDay)}</div><div class="cap">peak (study)</div></div>
      <div class="av-stat"><div class="num" style="${t.study.collapseDay ? "color:var(--risk)" : ""}">${t.study.collapseDay ? day(t.study.collapseDay) : "none"}</div><div class="cap">collapse (study)</div></div>
      <div class="av-stat"><div class="num">${fromPeakText(t.study.fromPeak)}</div><div class="cap">from peak on ${day(S.asOf)}</div></div></div>` : `<p class="muted">Not in the study's token list.</p>`;
  $("#app").innerHTML = head + `<p class="skeleton">Fetching live data from CoinGecko and AVOID.NET…</p>`;
  let r;
  try {
    const res = await fetch(`/api/replay/${encodeURIComponent(id)}`);
    r = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(r.error || `HTTP ${res.status}`), { configured: r.configured });
  } catch (e) {
    $("#app").innerHTML = head + `<div class="av-callout warning">${e.configured === false ? "Live data not configured on this server, so the price and holder charts cannot load." : esc(e.message)}</div><p class="av-label" style="margin-top:20px">Lifecycle from the study</p>` + studyBox;
    return;
  }
  if (location.hash !== `#/replay/${id}`) return;
  const rc = new Map(r.receipts.map((x, i) => [x.id, i + 1]));
  const ref = (k) => (k && rc.has(k) ? `<sup class="rc"><a href="#rr-${rc.get(k)}" data-rr>[${rc.get(k)}]</a></sup>` : "");
  const l = r.lifecycle;
  let h = head;
  h += `<p class="faint">Live data fetched ${esc(r.fetchedAt.replace("T", " ").slice(0, 16))} UTC and kept in server memory until ${esc(r.expiresAt.replace("T", " ").slice(0, 16))} UTC. Data provided by <a href="https://www.coingecko.com/en/api">CoinGecko</a>.</p>`;
  if (l) {
    h += `<div class="av-stats">
      <div class="av-stat"><div class="num">${day(l.firstDay)}${ref(l.receipt)}</div><div class="cap">first price</div></div>
      <div class="av-stat"><div class="num">${day(l.peakDay)}</div><div class="cap">peak, day ${num(l.daysFirstToPeak)} (${priceMarkup(usd(l.peakPrice))})</div></div>
      <div class="av-stat"><div class="num" style="${l.collapseDay ? "color:var(--risk)" : "color:var(--good)"}">${l.collapseDay ? day(l.collapseDay) : "none"}</div><div class="cap">${l.collapseDay ? `collapse, ${daysText(l.daysPeakToCollapse)} after peak` : "no collapse (never at 10% of peak)"}</div></div>
      <div class="av-stat"><div class="num">${fromPeakText(l.fromPeak)}</div><div class="cap">from peak on ${day(l.lastDay)} (${priceMarkup(usd(l.lastPrice))})</div></div></div>`;
  }
  const chartEvents = r.events.filter((e) => e.onChart);
  r.events.forEach((e, i) => { e.n = i + 1; });
  if (r.price) {
    h += card(`<p class="av-label">Daily price, USD (log scale)${ref(r.price.receipt)}</p>${legend([["linek", "var(--c-text)", r.price.source === "ohlcv" ? "Daily close, main on-chain pool" : "Daily price"], ["dotk", "var(--info)", "AVOID.NET event (numbered below)"], ["linek", "var(--risk)", "Collapse day"]])}${r.price.points.some(([, v]) => v > 0 && v < 1e-4) ? `<p class="cap">Small prices are shortened: ${priceMarkup("$0.0₄1")} means four zeros after the decimal point, then 1: $0.00001. Hover the line for the full price.</p>` : ""}<div class="chart" id="c-price"></div>`);
  } else h += `<div class="av-callout">CoinGecko has no daily price history for this token.</div>`;
  h += card(`<p class="av-label">AVOID.NET events${r.eventsFrom === "study" ? " (as categorised in the study)" : r.eventsFrom === "avoid-live" ? " (live from AVOID.NET)" : ""}</p>` + (r.events.length
    ? `<ol class="events-list">${r.events.map((e) => `<li><span class="n">${e.n}</span><span class="d">${esc(day(e.date))}${e.onChart ? "" : "*"}</span><span class="e">${esc(e.event)} ${e.kind ? tag("neutral", e.kind) : ""} ${e.source_url ? `<a href="${esc(e.source_url)}" rel="noopener nofollow">source</a>` : ""}${ref(e.receipt)}</span></li>`).join("")}</ol>${r.events.some((e) => !e.onChart) ? `<p class="faint">* dated to the month or year only, so not placed on the chart.</p>` : ""}`
    : `<p class="muted">${t.slug ? "No dated events on the AVOID.NET page." : "AVOID.NET has no page for this token."}</p>`));
  if (r.holders) h += card(`<p class="av-label">Holders${ref(r.holders.receipt)}</p><div class="chart" id="c-holders"></div><p class="faint">CoinGecko's holder history starts in late 2024 and may not reach back to launch.</p>`);
  else h += card(`<p class="av-label">Holders</p><p class="muted">CoinGecko has no holder history for this token.</p>`);
  const L = r.liquidity;
  const adds = L.events.filter((e) => e.kind === "add"), rems = L.events.filter((e) => e.kind === "remove");
  h += card(`<p class="av-label">Liquidity${ref(L.reserveReceipt)}${L.receipts.map(ref).join("")}</p>` +
    (L.reserveUsd !== null ? `<p>Largest pool now: <b>${usd(L.reserveUsd)}</b>${L.dex ? ` <span class="muted">on ${esc(L.dex)}</span>` : ""}</p>` : "") +
    (L.tracked && L.events.length ? `${legend([["sw", "var(--good)", `Added: ${adds.length} (${usd(adds.reduce((a, e) => a + e.usd, 0))})`], ["sw", "var(--risk)", `Removed: ${rems.length} (${usd(rems.reduce((a, e) => a + e.usd, 0))})`]])}<div class="chart" id="c-liq"></div>` : L.tracked ? `<p class="muted">No adds or removals reported for the tracked pool.</p>` : "") +
    `<p class="faint">${esc(L.note)}</p>`);
  for (const n of r.notes) h += `<p class="faint">${esc(n)}</p>`;
  h += `<details class="receipts" id="replay-receipts"><summary>Receipts (${r.receipts.length})</summary><ol>${r.receipts.map((x, i) => `<li id="rr-${i + 1}">${esc(x.source)} ${esc(x.endpoint)} · ${esc(x.url)} · fetched ${esc(x.fetchedAt)} · sha256 ${esc(x.bodySha256)}</li>`).join("")}</ol></details>`;
  if (t.study) h += `<p class="av-label" style="margin-top:24px">Lifecycle in the study snapshot (${day(S.asOf)})</p>` + studyBox;
  $("#app").innerHTML = h;
  document.querySelectorAll("a[data-rr]").forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); $("#replay-receipts").open = true; document.getElementById(a.getAttribute("href").slice(1))?.scrollIntoView({ block: "center" }); }));
  const domain = r.price ? [r.price.points[0][0], r.price.points[r.price.points.length - 1][0]] : null;
  if (r.price) {
    dayChart($("#c-price"), r.price.points, { label: `${t.symbol} daily price with AVOID.NET events`, log: true, fmt: usdFull, tickFmt: (v) => usd(v).replace(/\.00$/, ""), tipName: "price",
      markers: chartEvents.filter((e) => e.date >= domain[0] && e.date <= domain[1]).map((e) => ({ day: e.date, n: e.n, tip: `Event ${e.n} · ${day(e.date)}\n${truncate(e.event, 140)}` })),
      vlines: [l?.collapseDay ? { day: l.collapseDay, label: "collapse", color: "var(--risk)" } : null, l ? { day: l.peakDay, label: "peak", color: "var(--c-text-muted)" } : null].filter(Boolean) });
  }
  if (r.holders) {
    const hp = r.holders.points;
    dayChart($("#c-holders"), hp, { label: `${t.symbol} holder count`, color: "var(--bar)", fmt: (v) => (v >= 1e6 ? (v / 1e6).toFixed(2).replace(/\.?0+$/, "") + "M" : v >= 1e4 ? (v / 1e3).toFixed(v >= 1e5 ? 0 : 1) + "K" : num(Math.round(v))), height: 180, tipName: "holder count",
      domain: domain && hp[0][0] >= domain[0] ? [domain[0] < hp[0][0] ? hp[0][0] : domain[0], hp[hp.length - 1][0] > domain[1] ? hp[hp.length - 1][0] : domain[1]] : undefined });
  }
  if (L.tracked && L.events.length) liquidityStrip($("#c-liq"), L.events, { label: `${t.symbol} liquidity adds and removals` });
}

PAGES.pumpfun = (S) => {
  const V = S.survival;
  const h30 = V.horizons.find((x) => x.days === 30), h90 = V.horizons.find((x) => x.days === 90);
  let h = `<p class="av-label">Pump.fun survival</p><h1>After leaving the launch stage, how many pump.fun tokens still trade?</h1>`;
  h += `<p class="lede prose" style="margin-left:0">${num(V.population.withHistory)} tokens in CoinGecko's pump.fun category, followed from their first CoinGecko price.</p>`;
  h += `<div class="av-stats">${[h30, h90].filter(Boolean).map((x) => `<div class="av-stat"><div class="num" style="color:var(--good)">${pct(x.share)}</div><div class="cap">still trading at day ${x.days} (${num(x.trading)} of ${num(x.followed)})</div></div><div class="av-stat"><div class="num">${pct(x.active.share)}</div><div class="cap">actively traded at day ${x.days} (${num(x.active.trading)})</div></div>`).join("")}</div>`;
  h += card(`<p class="av-label">Share still trading, by days after first price</p>${survivalLegend(V)}<div class="chart" id="c-surv"></div>` +
    tableView(["Days after first price", "Followed", "Still trading", "Actively traded"], V.horizons.map((x) => [String(x.days), num(x.followed), `${num(x.trading)} (${pct(x.share)})`, `${num(x.active.trading)} (${pct(x.active.share)})`])));
  h += `<h2>Definitions</h2><dl class="prose"><dt>Left the launch stage</dt><dd>${esc(V.definitions.leftLaunchStage)}</dd><dt>Still trades</dt><dd>${esc(V.definitions.stillTrades)}</dd><dt>Actively traded</dt><dd>${esc(V.definitions.activelyTraded)}</dd></dl>`;
  h += `<div class="av-callout warning"><b>What the data cannot support.</b> <span class="prose">${esc(V.definitions.notSupported)} The on-chain sample used as evidence (${num(V.evidence.deepSampleTokens)} tokens) is not a random sample of the category: it is the study's living tokens, its seeded sample of collapsed tokens and the AVOID-matched tokens.</span></div>`;
  h += `<h2>Method</h2><p class="prose">${esc(V.method)}</p><p class="faint">Computed by <code>scripts/pumpfun-survival.ts</code> from the same snapshot as the rest of the study, with every response checked against its SHA-256 in the manifest.</p>`;
  h += filesNote(S, ["/data/results/pumpfun-survival.json"]);
  $("#app").innerHTML = h;
  survivalChart($("#c-surv"), S);
};

PAGES.method = (S) => {
  const M = S.method, snap = M.snapshot;
  let h = `<p class="av-label">Method and receipts</p><h1>Method and receipts</h1><p class="lede prose" style="margin-left:0">How the sample was chosen, what each word means, and how to check every figure on this site against the data it came from.</p><div class="prose">`;
  h += `<h2>The sample</h2><p>Every token CoinGecko listed on ${day(snap.date)} in its <code>${M.universe.categories.map(esc).join("</code> and <code>")}</code> categories: ${num(M.universe.tokens)} tokens. ${num(M.universe.withHistory)} had enough daily prices to measure; ${num(M.universe.excludedShortHistory)} did not. The token list was not picked by hand; only the celebrity list was.</p>`;
  h += `<p><b>Deep on-chain sample.</b> Holder history and pool data were pulled for a smaller set: ${num(M.deep.living)} living tokens (${esc(M.deep.rules.living)}), ${num(M.deep.sample)} collapsed tokens (${esc(M.deep.rules.sample)}; ${num(M.deep.collapsedEligible)} were eligible; seed <code>${M.deep.seed}</code>, so the same ${num(M.deep.sampleSize)} come out on every rebuild), and ${num(M.deep.matched)} tokens with an AVOID.NET page. The list is in <a href="/data/deep-selection.json">/data/deep-selection.json</a>.</p>`;
  h += `<p><b>AVOID.NET pages.</b> ${esc(M.matches.note)} ${num(M.matches.confirmed)} confirmed, ${num(M.matches.rejected)} rejected (<a href="/data/avoid-matches.json">list with reasons</a>).</p>`;
  h += `<h2>Definitions</h2><dl><dt>Peak and collapse</dt><dd>${esc(M.lifecycleMethod)}</dd><dt>Move against SOL</dt><dd>${esc(M.eventMethod)}</dd><dt>Warning signs</dt><dd>${esc(M.signalMethod)}</dd><dt>Pump.fun survival</dt><dd>${esc(S.survival.method)} <a href="#/pumpfun">Details</a>.</dd></dl></div>`;
  h += `<h2>Snapshot fingerprint</h2><div class="av-table-wrap"><table class="av-table"><tbody>
    <tr><td>Snapshot day</td><td>${day(snap.date)}</td></tr>
    <tr><td>Pulled</td><td>${esc(snap.startedAt)} to ${esc(snap.finishedAt)}</td></tr>
    <tr><td>Responses fingerprinted</td><td>${num(snap.responses)}</td></tr>
    <tr><td>CoinGecko calls in the run</td><td>${snap.coingeckoCalls === null ? "— (usage endpoint unavailable)" : num(snap.coingeckoCalls)}</td></tr>
    <tr><td>Fingerprint (SHA-256)</td><td class="mono">${esc(snap.fingerprint)}</td></tr></tbody></table></div>`;
  h += `<p class="prose">${esc(snap.note)} The fingerprint is the SHA-256 of every response's URL and SHA-256, one per line, sorted by URL. To check it:</p>`;
  h += `<pre>node -e 'const m=require("./data/snapshot-manifest.json");console.log(require("crypto").createHash("sha256").update(m.receipts.map(r=>r.url+"\\n"+r.bodySha256).join("\\n")).digest("hex"))'</pre>`;
  h += `<h2>Reproduce it</h2><pre>git clone ${esc(S.links.repo)}
cd long-tail-ledger && npm install
COINGECKO_PRO_API_KEY=… npm run snapshot   # pulls every response into a local cache
npm run study                               # rewrites data/results/ and data/thresholds.json
npm run survival                            # data/results/pumpfun-survival.json
npm start                                   # this website, on PORT (default 3000)</pre><p class="prose">A rebuild on a later day pulls newer prices, so its fingerprint and figures will differ; the method and seed stay the same.</p>`;
  h += `<h2>Limits</h2><ul class="prose">
    <li>“First price” is when CoinGecko's history for a token starts, not necessarily its launch.</li>
    <li>Only tokens CoinGecko lists are included. Tokens that died before CoinGecko listed them are missing, so the real collapse rate is likely higher.</li>
    <li>Daily closing prices only: moves within a day are not seen.</li>
    <li>${num(S.lifecycle.noPriceInLast7Days)} tokens had no CoinGecko price in the last 7 days before the snapshot; their “today” is their last price.</li>
    <li>Event groups are small (the largest has ${num(Math.max(...S.events.categories.map((c) => c.n)))} events). Read them as cases, not rules.</li>
    <li>Liquidity: ${esc(M.liquidity)}</li>
    <li>Warning signs are measured on the past and are not predictions or financial advice.</li></ul>`;
  h += `<div class="prose"><h2 id="coingecko">How we use CoinGecko</h2><p>The whole study is built from CoinGecko data: which Solana meme tokens exist, their daily prices from first listing to today, and on-chain detail for a deeper sample.</p><div class="av-table-wrap"><table class="av-table"><thead><tr><th>CoinGecko endpoint</th><th>What it gives us</th></tr></thead><tbody><tr><td><code>/coins/markets?category=solana-meme-coins and pump-fun</code></td><td>The study&#x27;s token list: every token CoinGecko listed in those categories on the snapshot day.</td></tr><tr><td><code>/coins/list?include_platform=true</code></td><td>Each coin&#x27;s Solana token address.</td></tr><tr><td><code>/coins/{id}/market_chart</code></td><td>Daily prices of every token and of SOL: lifecycle, news study, warning signs, Pump.fun survival, the prediction, replays and &quot;Where is my token in its life?&quot;.</td></tr><tr><td><code>/onchain/networks/solana/tokens/{token}/info</code></td><td>&quot;Where is my token in its life?&quot;: finds the listed coin for a pasted address. Token details for the deeper sample.</td></tr><tr><td><code>/onchain/networks/solana/tokens/{token}/holders_chart</code></td><td>Holder-count history for the deeper sample and replays.</td></tr><tr><td><code>/onchain/networks/solana/tokens/{token}/pools</code></td><td>Each token&#x27;s largest pool.</td></tr><tr><td><code>/onchain/networks/solana/pools/{pool}/liquidity_events</code></td><td>Liquidity added and removed, where CoinGecko tracks the pool.</td></tr><tr><td><code>/onchain/networks/solana/tokens/{token}/ohlcv/day</code></td><td>Replay prices for tokens with no listed-coin chart.</td></tr><tr><td><code>/key</code></td><td>Checking the plan&#x27;s remaining calls while the snapshot is pulled.</td></tr></tbody></table></div><ul><li><b>Receipts.</b> Every figure links to the exact CoinGecko request, when it was made and the SHA-256 fingerprint of the response. API keys travel only in request headers, so receipts are safe to show.</li><li><b>Fresh data.</b> A response is reused for 1 minute to 12 hours depending on how fast that data changes, and never after 24 hours, as CoinGecko's API terms ask.</li><li><b>Nothing raw is published.</b> Raw CoinGecko responses are never committed to the repository or offered as downloads; only figures calculated from them are.</li></ul><p>Data provided by <a href="https://www.coingecko.com/en/api" rel="noopener">CoinGecko</a>.</p></div>`;
  h += `<h2>Endpoints used by the study</h2><div class="av-table-wrap"><table class="av-table"><thead><tr><th>Source and endpoint</th><th class="num">Responses</th></tr></thead><tbody>${M.endpoints.map((e) => `<tr><td><b>${esc(e.source === "coingecko" ? "CoinGecko" : "AVOID.NET")}</b> ${esc(e.endpoint)}<div class="mono muted">${esc(e.example.replace(/^https:\/\/[^/]+/, ""))}</div></td><td class="num">${num(e.count)}</td></tr>`).join("")}</tbody></table></div>`;
  h += `<p class="prose">The study pages make no CoinGecko calls: they only serve results computed from the snapshot. Replay pages call CoinGecko on the server when opened (<code>coins/{id}/market_chart</code>, or on-chain <code>ohlcv/day</code> when there is no chart; <code>holders_chart</code>; <code>pools</code>; <code>liquidity_events</code> where tracked) and AVOID.NET's public API, keep the result in memory for at most six hours, and show a receipt for each response. "Where is my token in its life?" calls <code>tokens/{token}/info</code> and <code>coins/{id}/market_chart</code> the same way.</p>`;
  h += `<h2>Attribution and licence</h2><p class="prose">Data provided by <a href="${esc(S.links.coingeckoApi)}" rel="noopener">CoinGecko</a>. Raw CoinGecko responses are not published (CoinGecko API terms); only figures calculated from them. Event timelines come from <a href="${esc(S.links.avoid)}" rel="noopener">AVOID.NET</a>'s public API. Code and results: <a href="${esc(S.links.repo)}" rel="noopener">github.com/Chadjective/long-tail-ledger</a>, MIT licence. Downloads are on the <a href="#/data">Data</a> page.</p>`;
  $("#app").innerHTML = h;
};

PAGES.data = async (S) => {
  let list = [];
  try { list = await (await fetch("/data/csv/")).json(); } catch { /* shown as empty */ }
  let h = `<p class="av-label">Data</p><h1>Download the results</h1><p class="lede prose" style="margin-left:0">The derived results behind every chart, as CSV and JSON. Each CSV starts with the attribution line.</p>`;
  h += `<div class="av-callout info"><span class="prose">These files hold only figures calculated by the study. The raw CoinGecko snapshot is <b>not redistributed</b>, under CoinGecko's API terms; <a href="/data/snapshot-manifest.json">the manifest</a> lists the URL, time and SHA-256 of every response so a rebuild can be checked. Data provided by <a href="https://www.coingecko.com/en/api">CoinGecko</a>.</span></div>`;
  h += `<p class="av-label" style="margin-top:24px">CSV</p><div class="av-rows">${list.map((f) => `<div class="av-row"><span class="grow">${esc(f.title)}</span><a class="av-btn" href="${esc(f.file)}" download>${esc(f.file.split("/").pop())} ↓</a></div>`).join("") || `<div class="av-row muted">No files.</div>`}</div>`;
  h += `<p class="av-label" style="margin-top:24px">JSON</p><div class="av-rows">${["/data/summary.json", ...S.method.files].map((f) => `<div class="av-row"><a href="${f}">${f}</a></div>`).join("")}</div>`;
  $("#app").innerHTML = h;
};

PAGES.prediction = async () => {
  let recs = [];
  try { recs = await (await fetch("/api/predictions")).json(); } catch { /* shown as empty */ }
  const rec = recs[recs.length - 1];
  if (!rec) { $("#app").innerHTML = `<p class="muted">No prediction yet.</p>`; return; }
  let P;
  try { P = await (await fetch(rec.json)).json(); } catch (e) { $("#app").innerHTML = `<p class="error">Could not load the prediction (${esc(e.message)}).</p>`; return; }
  const today = new Date().toISOString().slice(0, 10);
  const pctS = (x) => (x * 100).toFixed(0) + "%";
  let h = `<p class="av-label">Prediction</p><h1>A prediction, recorded before the outcome</h1>`;
  h += `<p class="lede prose" style="margin-left:0">A study is only as good as what it predicts. On ${esc(day(P.recordDate))} we wrote down how many of the study's surviving tokens would collapse in the next 14 and 30 days, fingerprinted the file and recorded the fingerprint on Solana. It cannot be changed after the fact; this page will show whether it held.</p>`;
  h += `<div class="av-callout info"><p class="prose">${esc(P.statement)}</p></div>`;
  h += `<div class="av-table-wrap"><table class="av-table"><thead><tr><th>Checkpoint</th><th class="num">Expected collapses</th><th class="num">Most likely (80%)</th><th>Result</th></tr></thead><tbody>`;
  for (const e of P.expectations) h += `<tr><td>${e.horizon} days · ${esc(day(e.checkpoint))}</td><td class="num">${e.expected.toFixed(1)}</td><td class="num">${e.range80[0]} to ${e.range80[1]}</td><td>${today > e.checkpoint ? "being checked" : `checked after ${esc(day(e.checkpoint))}`}</td></tr>`;
  h += `</tbody></table></div>`;
  h += `<h2>On Solana</h2><div class="av-table-wrap"><table class="av-table"><tbody>
    <tr><td>Memo</td><td class="mono">${esc(rec.memo)}</td></tr>
    <tr><td>Transaction</td><td>${rec.signature ? `<a href="${esc(rec.explorerUrl)}" rel="noopener">view on Solana Explorer</a> · <a href="#/verify/${esc(rec.signature)}">verify it here</a>` : esc(rec.note ?? "being recorded")}</td></tr>
    <tr><td>The exact file</td><td><a href="${esc(rec.json)}">${esc(rec.json)}</a> (its SHA-256 is the hash in the memo)</td></tr></tbody></table></div>`;
  h += `<h2>How the numbers were made</h2><ul class="prose">${Object.entries(P.rules).map(([k, v]) => `<li><b>${esc(k)}:</b> ${esc(v)}</li>`).join("")}</ul>`;
  h += `<details class="receipts"><summary>The ${P.cohort.length} tokens, with each one's chance</summary><div class="av-table-wrap"><table class="av-table"><thead><tr><th>Token</th><th class="num">Below peak</th><th class="num">Age (days)</th><th class="num">Chance, 14 days</th><th class="num">Chance, 30 days</th></tr></thead><tbody>${P.cohort.map((t) => `<tr><td>${esc(t.symbol)} <span class="muted mono">${esc(t.id)}</span></td><td class="num">${pctS(t.fromPeak)}</td><td class="num">${t.ageDays}</td><td class="num">${pctS(t.chance["14"])}</td><td class="num">${pctS(t.chance["30"])}</td></tr>`).join("")}</tbody></table></div></details>`;
  h += `<details class="receipts"><summary>${P.leftOut.length} tokens left out at the start, and why</summary><ul>${P.leftOut.map((t) => `<li>${esc(t.symbol)} <span class="muted mono">${esc(t.id)}</span>: ${t.reason === "collapsed_before_baseline" ? `collapsed on ${esc(t.collapseDay)}, between the study snapshot and the baseline` : "no CoinGecko price in the 7 days up to the baseline"}</li>`).join("")}</ul></details>`;
  h += `<p class="prose muted">Built with <code>npm run prediction</code> from ${P.sources.responses.length} CoinGecko responses (URL and SHA-256 of each are in the file) and the study's training panel (SHA-256 ${esc(P.sources.panelSha256.slice(0, 16))}…). Not financial advice. Data provided by <a href="https://www.coingecko.com/en/api">CoinGecko</a>.</p>`;
  $("#app").innerHTML = h;
};


// ---------- Where is my token in its life? ----------
const STAGE_TEXT = {
  "near peak": ["ok", "Near its peak", "Within 25% of its highest daily close."],
  sliding: ["warning", "Sliding", "25% to 75% below its highest daily close."],
  "deep below peak": ["warning", "Deep below its peak", "75% to 90% below its highest daily close: one more big drop from a collapse."],
  collapsed: ["critical", "Collapsed", "Has closed at or below 10% of its highest daily close."],
};
const lifeForm = (value = "") => `<form class="picker" id="life-form"><input type="text" id="life-mint" placeholder="Paste a Solana token address" aria-label="Solana token address" value="${esc(value)}" autocomplete="off" spellcheck="false"><button class="av-btn" type="submit">Where is it in its life? →</button></form>`;
const wireLifeForm = () => $("#life-form")?.addEventListener("submit", (e) => { e.preventDefault(); const v = $("#life-mint").value.trim(); if (v) location.hash = `#/life/${encodeURIComponent(v)}`; });

function lifeTimeline(r) {
  const w = 480, h = 78, x0 = 8, x1 = w - 8, span = Math.max(1, daysBetween(r.firstDay, r.day));
  const x = (d) => x0 + ((x1 - x0) * daysBetween(r.firstDay, d)) / span;
  const anchor = (X) => (X < w * 0.2 ? "start" : X > w * 0.8 ? "end" : "middle");
  const label = (X, y, color, text) => `<text x="${X}" y="${y}" text-anchor="${anchor(X)}" font-size="12" fill="${color}">${esc(text)}</text>`;
  const tick = (X, color) => `<line x1="${X}" x2="${X}" y1="32" y2="48" stroke="${color}" stroke-width="2"/>`;
  let g = `<svg viewBox="0 0 ${w} ${h}" width="100%" style="max-width:${w}px;display:block" role="img" aria-label="Timeline from first price on ${esc(r.firstDay)} to ${esc(r.day)}">`;
  g += `<line x1="${x0}" x2="${x1}" y1="40" y2="40" stroke="var(--c-border, #ccc)" stroke-width="4" stroke-linecap="round"/>`;
  if (r.collapseDay) g += `<line x1="${x(r.collapseDay)}" x2="${x1}" y1="40" y2="40" stroke="var(--risk)" stroke-width="4" stroke-linecap="round"/>`;
  const P = x(r.peakDay), F = x(r.firstDay);
  g += tick(F, "var(--c-text-muted, #777)") + label(F, 68, "var(--c-text-muted, #777)", `first price ${day(r.firstDay)}`);
  g += tick(P, "var(--good)") + label(P, 20, "var(--good)", `peak ${day(r.peakDay)}`);
  if (r.collapseDay) { const C = x(r.collapseDay); g += tick(C, "var(--risk)") + label(C, Math.abs(C - F) < 160 ? 20 : 68, "var(--risk)", `collapse ${day(r.collapseDay)}`); }
  g += `<circle cx="${x1 - 2}" cy="40" r="6" fill="var(--c-text)"/>` + label(x1, Math.abs(x1 - P) < 160 ? 68 : 20, "var(--c-text)", "now");
  return g + `</svg>`;
}

const sharePct = (x) => (x > 0.995 && x < 1 ? "over 99%" : pct(x));
PAGES.life = async (S, arg) => {
  let h = `<p class="av-label">Your token</p><h1>Where is my token in its life?</h1>`;
  h += `<p class="lede prose" style="margin-left:0">Paste a Solana meme token's address. You get its age, how far it is below its highest price, and what happened next to the study's tokens when they were in the same spot. A record of the past, not a forecast, and not financial advice.</p>`;
  h += lifeForm(arg ?? "");
  if (!arg) { h += `<p class="faint">Try <a href="#/life/G7vQWurMkMMm2dU3iZpXYFTHT9Biio4F4gZCrwFpKNwG">BIRB</a> or <a href="#/life/EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm">WIF</a>.</p>`; $("#app").innerHTML = h; wireLifeForm(); return; }
  $("#app").innerHTML = h + `<p class="skeleton">Fetching the token's daily prices from CoinGecko…</p>`; wireLifeForm();
  let r;
  try { const res = await fetch(`/api/life?mint=${encodeURIComponent(arg)}`); r = await res.json(); if (!res.ok) throw new Error(r.error || `HTTP ${res.status}`); }
  catch (e) { $("#app").innerHTML = h + `<p class="error">${esc(e.message)}</p>`; wireLifeForm(); return; }
  const name = r.coin ? `${esc(r.coin.name ?? r.coin.id)}${r.coin.symbol ? ` (${esc(r.coin.symbol)})` : ""}` : `<span class="mono">${esc(r.mint)}</span>`;
  let o = `<section class="av-card"><p class="av-label">Result</p><h2 style="margin-top:0">${name}</h2>`;
  if (r.status !== "ok") {
    o += r.notes.map((n) => `<p class="muted">${esc(n)}</p>`).join("");
  } else {
    const [kind, label, about] = STAGE_TEXT[r.stage];
    o += `<p>${tag(kind, label)} <span class="muted">${esc(about)}</span></p>`;
    o += `<div class="chart">${lifeTimeline(r)}</div>`;
    o += `<div class="av-stats"><div class="av-stat"><div class="num">${daysText(r.ageDays)}</div><div class="cap">old (since CoinGecko's first daily price)</div></div>`;
    o += `<div class="av-stat"><div class="num" style="${r.stage === "collapsed" ? "color:var(--risk)" : ""}">${fromPeakText(r.fromPeak)}</div><div class="cap">from its peak, ${daysText(r.daysSincePeak)} ago</div></div>`;
    if (r.study.collapsedByThisAge) o += `<div class="av-stat"><div class="num">${sharePct(r.study.collapsedByThisAge.share)}</div><div class="cap">of the study's tokens had collapsed by this age</div></div>`;
    o += `</div>`;
    if (r.stage === "collapsed") {
      o += `<p class="prose">It collapsed on ${day(r.collapseDay)}, ${daysText(daysBetween(r.peakDay, r.collapseDay))} after its peak. Among the study's ${num(S.lifecycle.withHistory)} tokens, ${pct(r.study.collapsedShare)} collapsed, a median of ${daysText(r.study.medianPeakToCollapse)} after their peak.</p>`;
    } else {
      if (r.study.collapsedByThisAge) o += `<p class="prose">By ${daysText(r.ageDays)} old, ${sharePct(r.study.collapsedByThisAge.share)} of the study's tokens had already collapsed. This one has not, so it is among the survivors so far.</p>`;
      if (r.record.length) {
        const [a, b] = r.record;
        o += `<p class="av-label" style="margin-top:20px">What happened next to tokens in the same spot</p>`;
        o += `<p class="prose">The study has <b>${num(a.cases)}</b> moments when one of its tokens was the same age band (${esc(r.bands.age.replace("..", " to ").replace("+", " or more"))} days) and the same distance below its peak (${esc(r.bands.fromPeak.split("..").map((v) => Math.round(Math.abs(Number(v)) * 100) + "%").reverse().join(" to "))} below) and had not collapsed. Afterwards:</p>`;
        o += `<div class="av-stats">${r.record.map((x) => `<div class="av-stat"><div class="num">${Math.round(x.rate * 100)} in 100</div><div class="cap">collapsed within ${x.horizon} days (${num(x.collapsed)} of ${num(x.cases)})</div></div>`).join("")}</div>`;
        o += `<p class="faint">These are the same rates as the <a href="#/prediction">prediction recorded on Solana</a>. They describe what happened to past tokens; this token may do better or worse.</p>`;
      }
      o += r.notes.map((n) => `<p class="muted">${esc(n)}</p>`).join("");
    }
  }
  o += `<p class="faint small">${r.study.inStudy ? "This token is one of the study's tokens. " : ""}Measured at the ${day(r.day)} daily close. Prices: CoinGecko ${r.coin ? `<a href="https://www.coingecko.com/en/coins/${encodeURIComponent(r.coin.id)}" rel="noopener">${esc(r.coin.id)}</a>` : ""}, fetched ${esc(r.fetchedAt.slice(0, 16).replace("T", " "))} UTC, kept in memory for up to 6 hours and never stored. <a href="https://avoid-sentinel-production.up.railway.app/#/?mint=${encodeURIComponent(r.mint)}" rel="noopener">Full risk brief on AVOID Sentinel →</a></p>`;
  o += `<details class="receipts" id="life-receipts"><summary>Receipts (${r.receipts.length})</summary><ol>${r.receipts.map((x) => `<li>${esc(x.source)} ${esc(x.endpoint)} · ${esc(x.url)} · fetched ${esc(x.fetchedAt)} · sha256 ${esc(x.bodySha256)}</li>`).join("")}</ol></details>`;
  o += `</section>`;
  $("#app").innerHTML = h + o; wireLifeForm();
};

// Verify runs entirely in the browser (Solana RPC + the products' public APIs); it needs no study data.
PAGES.verify = (S, arg) => renderVerify($("#app"), arg);

// ---------- router ----------
let SUMMARY = null;
async function route() {
  const parts = location.hash.replace(/^#\/?/, "").split(/[?/]/);
  const name = parts[0] || "findings";
  const page = PAGES[name] ? name : "findings";
  document.querySelectorAll(".av-nav a").forEach((a) => a.classList.toggle("active", a.dataset.route === page));
  charts = []; hideTip();
  if (!SUMMARY && page !== "verify") return;
  window.scrollTo(0, 0);
  await PAGES[page](SUMMARY, parts[1] ? decodeURIComponent(parts[1]) : null);
  const navName = document.querySelector(`.av-nav a[data-route="${page}"]`).textContent;
  document.title = page === "findings" ? "Long Tail Ledger · AVOID.NET" : `${navName} · Long Tail Ledger`;
}
window.addEventListener("hashchange", route);
fetch("/data/summary.json").then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }).then((s) => {
  SUMMARY = s;
  $("#asof").textContent = `Results as of ${day(s.asOf)}`;
  if (!isVerify()) route();
}).catch((e) => { if (!isVerify()) $("#app").innerHTML = `<p class="error">Could not load the study results (${esc(e.message)}).</p>`; });
const isVerify = () => /^#\/?verify(\/|$)/.test(location.hash);
if (isVerify()) route();
