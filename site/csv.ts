/**
 * CSV downloads of the DERIVED results only. Each file starts with the
 * attribution line. Raw CoinGecko responses are never written here.
 */
import type { SiteSummary } from "./summary.js";

export const CSV_ATTRIBUTION = "# Data provided by CoinGecko (https://www.coingecko.com/en/api). Derived results from Long Tail Ledger (MIT); raw CoinGecko responses are not redistributed, under CoinGecko's API terms.";

/** Quote a CSV cell when it holds a comma, quote or line break; neutralise spreadsheet formulas. */
export function cell(v: unknown): string {
  if (v === null || v === undefined) return "";
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: unknown[][], note: string): string {
  return [CSV_ATTRIBUTION, `# ${note}`, header.map(cell).join(","), ...rows.map((r) => r.map(cell).join(","))].join("\n") + "\n";
}

export interface CsvFile { name: string; title: string; body: string }

export function buildCsvs(s: SiteSummary): CsvFile[] {
  const files: CsvFile[] = [];
  const L = s.lifecycle;
  files.push({ name: "lifecycle-bands.csv", title: "How far below peak tokens are today", body: toCsv(
    ["band", "from_peak_above", "from_peak_at_most", "tokens", "share"],
    L.fromPeakBands.map((b) => [b.label, b.from, b.to, b.n, b.share]),
    `Lifecycle as of ${s.asOf}: ${L.withHistory} tokens with price history. ${L.method}`) });
  files.push({ name: "lifecycle-peak-timing.csv", title: "Days from first price to peak", body: toCsv(
    ["days_from", "days_to", "label", "tokens"],
    L.peakHistogram.map((b) => [b.from, b.to >= Number.MAX_SAFE_INTEGER ? "" : b.to, b.label, b.n]),
    `Lifecycle as of ${s.asOf}.`) });
  files.push({ name: "event-study-rows.csv", title: "Every measured AVOID.NET event", body: toCsv(
    ["event_id", "date", "coingecko_id", "symbol", "kind", "abnormal_1d", "abnormal_7d", "abnormal_30d", "token_7d", "sol_7d", "avoid_page", "source_url", "event"],
    s.events.categories.flatMap((c) => c.cases.map((e) => [e.id, e.date, e.coingecko_id, e.symbol, c.label, e.after[1]?.abnormal, e.after[7]?.abnormal, e.after[30]?.abnormal, e.after[7]?.token, e.after[7]?.sol, `https://avoid.net/${e.slug}`, e.source_url, e.event])),
    `Event study as of ${s.asOf}. ${s.events.method} Returns are fractions (0.1 = +10%).`) });
  files.push({ name: "event-study-groups.csv", title: "Event study by kind of news", body: toCsv(
    ["kind", "events", "enough_for_median", "median_1d", "median_7d", "median_30d", "p25_30d", "p75_30d", "share_worse_than_sol_30d"],
    s.events.categories.map((c) => [c.label, c.n, c.enough, c.enough ? c.after1.median : "", c.enough ? c.after7.median : "", c.enough ? c.after30.median : "", c.enough ? c.after30.p25 : "", c.enough ? c.after30.p75 : "", c.after30.shareNegative]),
    `Groups under ${s.events.minGroup} events have no typical figure; see event-study-rows.csv.`) });
  files.push({ name: "signal-rates.csv", title: "Warning signs: hit and false-alarm rates", body: toCsv(
    ["key", "label", "fires_when", "threshold", "direction", "hit_rate", "false_alarm_rate", "collapse_windows", "control_windows", "used_by_sentinel", "not_used_reason"],
    s.signals.rows.map((r) => [r.key, r.label, r.phrase, r.threshold, r.direction, r.hitRate, r.falseAlarmRate, r.collapseWindows, r.controlWindows, r.usedBySentinel, r.notUsedReason]),
    `Signal study as of ${s.asOf}. ${s.signals.method}`) });
  files.push({ name: "celebrity-outcomes.csv", title: "Celebrity coins", body: toCsv(
    ["symbol", "person", "coingecko_id", "mint", "in_study", "first_price_day", "peak_day", "collapse_day", "days_peak_to_collapse", "from_peak_today", "avoid_page", "note"],
    s.celebrities.map((c) => [c.symbol, c.person, c.coingecko_id, c.mint, c.inStudy, c.firstDay, c.peakDay, c.collapseDay, c.daysPeakToCollapse, c.fromPeak, c.avoid?.url ?? "", c.notInStudyReason ?? ""]),
    `Outcomes as of ${s.asOf} from the lifecycle study.`) });
  files.push({ name: "pumpfun-survival.csv", title: "Pump.fun survival at 30 and 90 days", body: toCsv(
    ["days_after_first_price", "tokens_followed", "still_trading", "share_still_trading", "actively_traded", "share_actively_traded"],
    s.survival.horizons.map((h) => [h.days, h.followed, h.trading, h.share, h.active.trading, h.active.share]),
    `Pump.fun survival as of ${s.survival.asOf}. ${s.survival.method}`) });
  return files;
}
