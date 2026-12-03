// Readable USD prices for meme tokens, where prices run from dollars down to millionths of a cent.
// Compact form (axes, tiles): 3 significant digits; four or more zeros after the decimal point are
// written as a subscript count, so 0.0000123 reads "$0.0₄123" (four zeros after the point, then 123).
// Full form (tooltips): plain decimals with 4 significant digits, so 0.0000123456 reads "$0.00001235".
const SUB = "₀₁₂₃₄₅₆₇₈₉";
const sub = (n) => String(n).split("").map((d) => SUB[Number(d)]).join("");

/** Leading zeros after the decimal point and the significant digits, for 0 < a < 1. */
function split(a, sig) {
  const r = Number(a.toPrecision(sig));
  if (r >= 1) return null;
  const zeros = -Math.floor(Math.log10(r)) - 1;
  const digits = String(Math.round(r * Math.pow(10, zeros + sig))).padStart(sig, "0").slice(0, sig).replace(/0+$/, "") || "0";
  return { zeros, digits };
}

/** "$0.0001", "$0.0₄1", "$0.0123", "$1.23", "$12.3K". */
export function usd(v) {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  const a = Math.abs(v), sign = v < 0 ? "−" : "";
  if (a >= 1e9) return sign + "$" + (a / 1e9).toFixed(2) + "B";
  if (a >= 1e6) return sign + "$" + (a / 1e6).toFixed(2) + "M";
  if (a >= 1e3) return sign + "$" + (a / 1e3).toFixed(1) + "K";
  if (a === 0) return "$0";
  const s = a < 1 ? split(a, 3) : null;
  if (!s) return sign + "$" + a.toFixed(2);
  return sign + "$0." + (s.zeros >= 4 ? "0" + sub(s.zeros) : "0".repeat(s.zeros)) + s.digits;
}

/** The full price for tooltips: plain decimals, no abbreviations. */
export function usdFull(v) {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  const a = Math.abs(v), sign = v < 0 ? "−" : "";
  if (a === 0) return "$0";
  const s = a < 1 ? split(a, 4) : null;
  if (!s) return sign + "$" + a.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: a >= 100 ? 2 : 4 });
  return sign + "$0." + "0".repeat(s.zeros) + s.digits;
}

/**
 * Escaped text with the zero count drawn as a real lowered digit, which reads better than the
 * Unicode subscript glyphs most fonts lack. svg=true gives <tspan>s for chart text, else <sub>.
 */
export function priceMarkup(text, svg = false) {
  const escd = String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  return escd.replace(/([₀-₉]+)(.*)$/, (_, m, rest) => {
    const n = [...m].map((ch) => SUB.indexOf(ch)).join("");
    return svg ? `<tspan dy="3" font-size="8.5">${n}</tspan><tspan dy="-3">${rest}</tspan>` : `<sub class="zeros">${n}</sub>${rest}`;
  });
}
