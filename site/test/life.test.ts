import { describe, expect, it } from "vitest";
import { collapsedByAge, placeToken, stageOf } from "../life.js";
import { addDays, collapseRates } from "../prediction.js";

const panel = [
  "token_id,window_end,age_days,price_vs_sol_14d,from_peak_so_far,volume_trend_7d,holders_14d,days_to_collapse,days_observed_after",
  "a,2025-01-01,200,0,-0.8,0,,10,400",
  "b,2025-01-01,250,0,-0.85,0,,,400",
  "c,2025-01-01,300,0,-0.8,0,,25,400",
  "d,2025-01-01,300,0,-0.3,0,,,400",
].join("\n");
const rates = collapseRates(panel);
const series = (start: string, v: number[]) => new Map(v.map((x, i) => [addDays(start, i), x]));

describe("where is my token in its life", () => {
  it("names the stage from the distance below the peak", () => {
    expect(stageOf(-0.1, false)).toBe("near peak");
    expect(stageOf(-0.5, false)).toBe("sliding");
    expect(stageOf(-0.85, false)).toBe("deep below peak");
    expect(stageOf(-0.9, false)).toBe("collapsed");
    expect(stageOf(-0.5, true)).toBe("collapsed");
  });

  it("counts the study's tokens collapsed by an age, among those followed that long", () => {
    const by = collapsedByAge([
      { id: "x", firstDay: "2025-01-01", peakDay: "2025-01-02", collapseDay: "2025-01-11", lastDay: "2025-12-31" },
      { id: "y", firstDay: "2025-01-01", peakDay: "2025-01-02", collapseDay: null, lastDay: "2025-12-31" },
      { id: "z", firstDay: "2025-01-01", peakDay: "2025-01-02", collapseDay: null, lastDay: "2025-01-05" },
    ]);
    expect(by(20)).toEqual({ share: 0.5, n: 2 });
    expect(by(2)).toEqual({ share: 0, n: 3 });
  });

  it("places a token against the record for the same age and distance below peak", () => {
    const prices = Array.from({ length: 260 }, (_, i) => (i === 10 ? 100 : 18));
    const p = placeToken(series("2025-01-01", prices), addDays("2025-01-01", 259), rates, () => ({ share: 0.9, n: 10 }))!;
    expect(p.ageDays).toBe(259);
    expect(p.fromPeak).toBeCloseTo(-0.82, 4);
    expect(p.stage).toBe("deep below peak");
    expect(p.bands).toEqual({ fromPeak: "-0.9..-0.75", age: "180..365" });
    expect(p.record.find((r) => r.horizon === 14)).toMatchObject({ cases: 3, collapsed: 1 });
    expect(p.record.find((r) => r.horizon === 30)).toMatchObject({ cases: 3, collapsed: 2, enough: false });
  });

  it("gives no record once a token has collapsed", () => {
    const prices = [100, 50, 8, 20, 30];
    const p = placeToken(series("2025-01-01", prices), "2025-01-05", rates, () => ({ share: 1, n: 1 }))!;
    expect(p.stage).toBe("collapsed");
    expect(p.collapseDay).toBe("2025-01-03");
    expect(p.record).toEqual([]);
  });
});
