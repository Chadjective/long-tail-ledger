import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { buildSummary, collapseCurve, histogram, monthRange, loadInputs, pctText, signalPhrase, thresholdText, PEAK_BINS, type LifecycleToken } from "../summary.js";

const tok = (firstDay: string, peakDay: string, collapseDay: string | null, lastDay: string): LifecycleToken =>
  ({ id: peakDay, symbol: "x", name: "x", mint: null, firstDay, peakDay, collapseDay, lastDay, fromPeak: -0.95 });

describe("calculations", () => {
  it("bins values inclusively", () => {
    const h = histogram([0, 0, 1, 2, 3, 400], PEAK_BINS);
    expect(h.find((b) => b.label === "Same day")!.n).toBe(2);
    expect(h.find((b) => b.label === "2–3 days")!.n).toBe(2);
    expect(h.find((b) => b.label === "Over a year")!.n).toBe(1);
    expect(h.reduce((a, b) => a + b.n, 0)).toBe(6);
  });

  it("collapse curve counts only tokens followed long enough", () => {
    const tokens = [
      tok("2025-01-01", "2025-01-02", "2025-01-05", "2025-03-01"), // collapses 3 days after peak
      tok("2025-01-01", "2025-01-02", null, "2025-03-01"),         // never collapses, followed ~58 days
      tok("2025-01-01", "2025-02-25", null, "2025-03-01"),         // recent peak, followed 4 days
    ];
    const c = collapseCurve(tokens, 10);
    expect(c[0]).toEqual({ day: 0, share: 0, followed: 3 });
    expect(c[3]!.share).toBeCloseTo(1 / 3);
    expect(c[10]).toEqual({ day: 10, share: 0.5, followed: 2 }); // the recent peak drops out
  });

  it("fills every month between the first and last", () => {
    expect(monthRange(["2024-11", "2025-02"])).toEqual(["2024-11", "2024-12", "2025-01", "2025-02"]);
    expect(monthRange([])).toEqual([]);
  });

  it("formats shares and thresholds without inventing precision", () => {
    expect(pctText(0.9357)).toBe("94%");
    expect(pctText(null)).toBe("—");
    expect(thresholdText(-0.0087)).toBe("0.9%");
    expect(thresholdText(-0.7778)).toBe("78%");
    expect(signalPhrase("from_peak_so_far", -0.7778, "below")).toBe("price 78% or more below its highest so far");
    expect(signalPhrase("x", null, "below")).toBe("—");
  });
});

describe("summary from the published study", () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const inp = loadInputs(root);
  const s = buildSummary(inp);

  it("takes the headline from the data", () => {
    expect(s.headline.tokens).toBe(inp.lifecycle.withHistory);
    expect(s.headline.title).toContain(inp.lifecycle.withHistory.toLocaleString("en-US"));
  });

  it("peaks by month add up to every token with history", () => {
    expect(s.lifecycle.peaksByMonth.reduce((a, b) => a + b.n, 0)).toBe(inp.lifecycle.withHistory);
  });

  it("histogram and bands add up to every token with history", () => {
    expect(s.lifecycle.peakHistogram.reduce((a, b) => a + b.n, 0)).toBe(inp.lifecycle.withHistory);
    expect(s.lifecycle.fromPeakBands.reduce((a, b) => a + b.n, 0)).toBe(inp.lifecycle.withHistory);
  });

  it("collapse curve ends no lower than the collapsed share", () => {
    const last = s.lifecycle.collapseCurve.at(-1)!;
    expect(last.share!).toBeGreaterThanOrEqual(inp.lifecycle.collapsed.share - 1e-9);
  });

  it("event groups match the study and small groups are flagged", () => {
    for (const c of s.events.categories) {
      expect(c.n).toBe(inp.events.byCategory[c.key]!.n);
      expect(c.enough).toBe(c.n >= s.events.minGroup);
      expect(c.cases.length).toBe(c.n);
    }
    expect(s.events.categories.reduce((a, c) => a + c.n, 0)).toBe(inp.events.used);
    const left = s.events.left;
    expect(left.price_milestone + left.background + left.duplicate + left.outsideHistory).toBe(inp.events.totalEvents - inp.events.used);
  });

  it("marks which signs Sentinel uses from thresholds.json", () => {
    for (const r of s.signals.rows) expect(r.usedBySentinel).toBe(r.key in inp.thresholds.rules);
    expect(s.signals.rows.filter((r) => !r.usedBySentinel).map((r) => r.key)).toEqual(inp.thresholds.notUsed.map((r) => r.key));
  });

  it("celebrity outcomes come from the lifecycle tokens, with receipts", () => {
    expect(s.celebrities.length).toBe(inp.celebrities.tokens.length);
    for (const c of s.celebrities) {
      const t = inp.lifecycle.tokens.find((x) => x.id === c.coingecko_id);
      expect(c.inStudy).toBe(!!t);
      if (t) { expect(c.fromPeak).toBe(t.fromPeak); expect(c.receipt && s.receipts[c.receipt]!.url).toContain(`/coins/${c.coingecko_id}/market_chart`); }
      else expect(c.notInStudyReason).toBeTruthy();
    }
  });

  it("writes 4 to 6 findings, each pointing at a page", () => {
    expect(s.findings.length).toBeGreaterThanOrEqual(4);
    expect(s.findings.length).toBeLessThanOrEqual(6);
    for (const f of s.findings) expect(["lifecycle", "news", "signs", "celebrity"]).toContain(f.route);
  });
});
