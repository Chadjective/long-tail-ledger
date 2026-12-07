import { describe, expect, it } from "vitest";
import { addDays, assess, canonicalJson, centralRange, chanceFor, countDistribution, expectation, firstCollapse, resolveToken, type RateTable } from "../prediction.js";

const series = (start: string, prices: number[]) => new Map(prices.map((p, i) => [addDays(start, i), p] as [string, number]));

describe("prediction", () => {
  it("a collapse before the study snapshot does not exclude a token; one after it does", () => {
    // Collapsed early (100 -> 5), then a new high (200); 3 Dec snapshot.
    const s = series("2026-11-25", [100, 5, 200, 150, 120, 110, 100, 90, 80, 70, 60, 50]); // to 2026-12-06
    expect(firstCollapse(s, "2026-12-06")).toBe("2026-11-26");
    expect(assess(s, "2026-12-06", "2026-12-03").status).toBe("in");
    const t = series("2026-11-25", [100, 90, 80, 70, 60, 50, 40, 30, 20, 15, 12, 9]);
    expect(assess(t, "2026-12-06", "2026-12-03")).toMatchObject({ status: "collapsed_before_baseline", collapseDay: "2026-12-06" });
  });

  it("measures distance below peak and age at the baseline close, ignoring later days", () => {
    const s = series("2026-11-01", [...Array(36).fill(100), 50, 999]); // 36 days of 100, then 50 on 12-07, 999 on 12-08
    expect(assess(s, "2026-12-06", "2026-12-03")).toMatchObject({ status: "in", fromPeak: 0, ageDays: 35 });
  });

  it("leaves out a token with no close in the 7 days up to the baseline", () => {
    const s = series("2026-11-01", Array(20).fill(100));
    expect(assess(s, "2026-12-06", "2026-12-03").status).toBe("no_recent_price");
  });

  it("the count distribution is exact and the range is central", () => {
    const d = countDistribution([0.5, 0.5]);
    expect(d).toEqual([0.25, 0.5, 0.25]);
    expect(centralRange(countDistribution(Array(100).fill(0.3)))).toEqual([24, 36]);
    expect(expectation([0.1, 0.2, 0.3], 14, "2026-12-06")).toMatchObject({ expected: 0.6, checkpoint: "2026-12-20" });
  });

  it("picks the chance from the right band", () => {
    const cell = (rate: number) => ({ "14": { n: 1, collapsed: 0, rate }, "30": { n: 1, collapsed: 0, rate } });
    const rates: RateTable = { "-0.9..-0.75": { "0..180": cell(0.25), "180..365": cell(0.14), "365+": cell(0.11) } } as any;
    expect(chanceFor(rates, -0.8, 400, 14)).toBe(0.11);
    expect(chanceFor(rates, -0.8, 10, 14)).toBe(0.25);
  });

  it("resolves a checkpoint: collapse after the baseline, no data when prices stop", () => {
    const s = series("2026-11-20", [...Array(17).fill(100), ...Array(10).fill(9)]);
    expect(resolveToken(s, "2026-12-06", "2026-12-20")).toBe("collapsed");
    const quiet = series("2026-11-20", Array(18).fill(100));
    expect(resolveToken(quiet, "2026-12-06", "2026-12-20")).toBe("no_data");
    const fine = series("2026-11-20", Array(31).fill(100));
    expect(resolveToken(fine, "2026-12-06", "2026-12-20")).toBe("not_collapsed");
  });

  it("canonical JSON sorts keys so the fingerprint is stable", () => {
    expect(canonicalJson({ b: 1, a: [2, { d: 3, c: 4 }] })).toBe('{"a":[2,{"c":4,"d":3}],"b":1}');
  });
});
