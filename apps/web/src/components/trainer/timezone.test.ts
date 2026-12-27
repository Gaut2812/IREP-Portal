import { describe, expect, it } from "vitest";
import { collegeInstant, shiftClock, fromCollege, toCollegeNaive, wallToInstant, zoned } from "./timezone";

describe("trainer time zone conversion", () => {
  it("reads college timetable times as IST", () => {
    expect(new Date(collegeInstant("2026-12-22T16:00:00")).toISOString()).toBe("2026-12-22T10:30:00.000Z");
  });

  it("shows a college time in another zone, across midnight", () => {
    expect(fromCollege("2026-12-22T16:00:00", "Asia/Dubai")).toEqual({ date: "2026-12-22", time: "14:30" });
    expect(fromCollege("2026-12-22T09:00:00", "America/New_York")).toEqual({ date: "2026-12-21", time: "22:30" });
    expect(fromCollege("2026-12-22T09:00:00", "Asia/Kolkata")).toEqual({ date: "2026-12-22", time: "09:00" });
  });

  it("turns a time typed in the trainer's zone into college time", () => {
    expect(toCollegeNaive(wallToInstant("2026-12-22", "14:30", "Asia/Dubai"))).toBe("2026-12-22T16:00:00");
    expect(toCollegeNaive(wallToInstant("2026-12-21", "22:30", "America/New_York"))).toBe("2026-12-22T09:00:00");
  });

  it("handles daylight saving time", () => {
    // London is on BST (+1) in July and GMT in January
    expect(zoned(wallToInstant("2026-07-01", "10:00", "Europe/London"), "UTC")).toEqual({ date: "2026-07-01", time: "09:00" });
    expect(zoned(wallToInstant("2026-01-15", "10:00", "Europe/London"), "UTC")).toEqual({ date: "2026-01-15", time: "10:00" });
    expect(fromCollege("2026-07-01T15:30:00", "Europe/London")).toEqual({ date: "2026-07-01", time: "11:00" });
  });

  it("moves the dashboard's college clock times into the trainer's zone", () => {
    expect(shiftClock("2026-12-22", "9:00 AM", "Asia/Kolkata")).toBe("9:00 AM");
    expect(shiftClock("2026-12-22", "4:00 PM", "Asia/Dubai")).toBe("2:30 PM");
    expect(shiftClock("2026-12-22", "9:00 AM", "America/New_York")).toBe("10:30 PM (-1 day)");
    expect(shiftClock("2026-12-22", "12:00 PM", "Asia/Dubai")).toBe("10:30 AM");
  });
});
