import { describe, expect, it } from "vitest";
import { priceMarkup, usd, usdFull } from "../web/price.js";

describe("price labels", () => {
  it("writes log-axis ticks as readable prices", () => {
    expect([1e-7, 1e-5, 1e-4, 1e-3, 1e-2, 0.1, 1, 10].map(usd)).toEqual(["$0.0₆1", "$0.0₄1", "$0.0001", "$0.001", "$0.01", "$0.1", "$1.00", "$10.00"]);
  });
  it("keeps three significant digits for small prices", () => {
    expect(usd(0.0000123456)).toBe("$0.0₄123");
    expect(usd(0.0123456)).toBe("$0.0123");
    expect(usd(0.000999999)).toBe("$0.001");
    expect(usd(1234.5)).toBe("$1.2K");
  });
  it("shows the full price in tooltips", () => {
    expect(usdFull(0.0000123456)).toBe("$0.00001235");
    expect(usdFull(1.5e-9)).toBe("$0.0000000015");
    expect(usdFull(0.5)).toBe("$0.5");
    expect(usdFull(1.23456)).toBe("$1.2346");
    expect(usdFull(4321.5)).toBe("$4,321.50");
  });
  it("never uses exponent notation", () => {
    for (let e = -12; e <= 3; e++) for (const m of [1, 2.5, 9.99]) {
      expect(usd(m * 10 ** e)).not.toMatch(/e/i);
      expect(usdFull(m * 10 ** e)).not.toMatch(/e/i);
    }
  });
  it("draws the zero count as a lowered digit", () => {
    expect(priceMarkup("$0.0₄123")).toBe('$0.0<sub class="zeros">4</sub>123');
    expect(priceMarkup("$0.0₁₂5", true)).toBe('$0.0<tspan dy="3" font-size="8.5">12</tspan><tspan dy="-3">5</tspan>');
    expect(priceMarkup("$0.01 <b>")).toBe("$0.01 &lt;b&gt;");
  });
});
