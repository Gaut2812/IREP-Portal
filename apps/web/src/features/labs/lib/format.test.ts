import { describe, expect, it } from "vitest";
import { dayDiff, fmtAgo, fmtAgoDays, fmtDay, fmtDayMonth, fmtDayTime, fmtGbPair, fmtHour, fmtTime, fmtWeekday, fmtWeekdayShort, fmtWindow } from "./format";

// 2026-12-12 14:00 India time
const NOW = Date.parse("2026-12-12T08:30:00Z");

describe("lab formatting (India time)", () => {
  it("formats times and days like the reference", () => {
    expect(fmtTime("2026-12-12T11:30:00Z")).toBe("5:00 PM");
    expect(fmtDayTime("2026-12-12T11:30:00Z", NOW)).toBe("today, 5:00 PM");
    expect(fmtDayTime("2026-12-13T04:30:00Z", NOW)).toBe("tomorrow, 10:00 AM");
    expect(fmtDay("2026-12-15T04:30:00Z", NOW)).toBe("Tue 15 Dec");
    expect(fmtDayMonth("2026-11-29T09:00:00Z")).toBe("29 Nov");
    expect(fmtWeekday("2026-12-14T00:30:00Z")).toBe("Monday");
  });

  it("uses the India calendar day, not UTC's", () => {
    // 23:00 UTC on the 12th is already the 13th in India
    expect(dayDiff("2026-12-12T23:00:00Z", NOW)).toBe(1);
  });

  it("formats ages and sizes", () => {
    expect(fmtAgoDays(NOW - 2 * 3600_000, NOW)).toBe("today");
    expect(fmtAgoDays(NOW - 86_400_000, NOW)).toBe("yesterday");
    expect(fmtAgoDays(NOW - 6 * 86_400_000, NOW)).toBe("6 days ago");
    expect(fmtGbPair(410, 2048)).toBe("0.4 / 2 GB");
  });

  it("formats the Lab board's windows and ages like p11 and p13", () => {
    expect(fmtHour("2026-12-12T04:30:00Z")).toBe("10 AM");
    expect(fmtHour("2026-12-12T05:00:00Z")).toBe("10:30 AM");
    expect(fmtWeekdayShort("2026-12-19T04:30:00Z")).toBe("Sat");
    expect(fmtWindow("2026-12-12T04:30:00Z", "2026-12-12T11:30:00Z", NOW)).toBe("Today 10 AM – 5 PM");
    expect(fmtWindow("2026-12-13T04:30:00Z", "2026-12-13T07:30:00Z", NOW)).toBe("Sun 13 Dec, 10 AM – 1 PM");
    expect(fmtWindow("2026-11-29T04:30:00Z", "2026-11-29T11:30:00Z", NOW)).toBe("29 Nov");
    expect(fmtAgo(NOW - 10 * 60_000, NOW)).toBe("10 min ago");
    expect(fmtAgo(NOW - 61 * 60_000, NOW)).toBe("1 h ago");
    expect(fmtAgo(NOW - 24 * 3_600_000, NOW)).toBe("yesterday");
  });
});
