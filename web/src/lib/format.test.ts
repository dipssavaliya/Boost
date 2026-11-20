import { describe, expect, it } from "vitest";
import { addDays, clock, duration, fromLocalInput, hourLabel, isPast, range, rangeLong, setFormatZone, startOfWeek, toLocalInput, zoneDay, zoneMinute, zoneMoment } from "./format";
import { lengthLabel, stamp, timeLeft } from "./meetingFormat";
import type { MeetingSummary } from "./meetings";
import { mmss } from "./voice";

describe("time words", () => {
  it("shows task lengths in plain words", () => {
    expect(duration(45)).toContain("45");
    expect(duration(90)).toContain("1");
  });

  it("moves across months", () => {
    expect(addDays("2026-10-31", 1)).toBe("2026-11-01");
    expect(startOfWeek("2026-10-22")).toBe("2026-10-19");
  });

  it("always says AM or PM, never 13:00", () => {
    expect(clock(13 * 60)).toBe("1:00 PM");
    expect(clock(0)).toBe("12:00 AM");
    expect(clock(12 * 60 + 5)).toBe("12:05 PM");
    expect(hourLabel(9)).toBe("9 AM");
    expect(hourLabel(12)).toBe("12 PM");
    expect(hourLabel(13)).toBe("1 PM");
    expect(hourLabel(0)).toBe("12 AM");
  });

  it("says AM or PM once when both ends are in the same half of the day", () => {
    expect(range(15 * 60, 15 * 60 + 30)).toBe("3:00 – 3:30 PM");
    expect(rangeLong(11 * 60 + 30, 12 * 60 + 15)).toBe("11:30 AM – 12:15 PM");
    expect(rangeLong(23 * 60, 24 * 60)).toBe("11:00 PM – 12:00 AM");
  });
});

describe("time zone", () => {
  it("reads a moment in the chosen zone, whatever this computer is set to", () => {
    setFormatZone("America/Toronto");
    expect(zoneDay("2026-11-04T03:30:00Z")).toBe("2026-11-03");
    expect(zoneMinute("2026-11-04T03:30:00Z")).toBe(22 * 60 + 30);
    setFormatZone("Asia/Kolkata");
    expect(zoneDay("2026-11-04T03:30:00Z")).toBe("2026-11-04");
    expect(zoneMinute("2026-11-04T03:30:00Z")).toBe(9 * 60);
    setFormatZone(undefined);
  });

  it("turns a day and time in the zone into the right moment, also when the clocks change", () => {
    setFormatZone("America/Toronto");
    expect(zoneMoment("2026-11-03", 17 * 60).toISOString()).toBe("2026-11-03T22:00:00.000Z");
    expect(zoneMoment("2026-07-03", 17 * 60).toISOString()).toBe("2026-07-03T21:00:00.000Z");
    expect(zoneMoment("2026-11-01", 3 * 60).toISOString()).toBe("2026-11-01T08:00:00.000Z");
    expect(fromLocalInput("2026-11-03T17:00")).toBe("2026-11-03T22:00:00.000Z");
    expect(toLocalInput("2026-11-03T22:00:00.000Z")).toBe("2026-11-03T17:00");
    setFormatZone(undefined);
  });
});

describe("meeting times", () => {
  it("formats transcript stamps", () => {
    expect(stamp(5)).toBe("0:05");
    expect(stamp(70)).toBe("1:10");
    expect(stamp(3725)).toBe("1:02:05");
    expect(mmss(125)).toBe("2:05");
  });

  it("formats meeting length", () => {
    expect(lengthLabel(null)).toBeNull();
    expect(lengthLabel(2520)).toBe("42 min");
    expect(lengthLabel(4500)).toBe("1 h 15 min");
  });

  it("estimates time left from progress so far", () => {
    const base = { status: "transcribing", progress: 50, startedAt: new Date(0).toISOString() } as MeetingSummary;
    expect(timeLeft(base, 120_000)).toBe("about 2 min");
    expect(timeLeft({ ...base, progress: 2 }, 120_000)).toBeNull();
    expect(timeLeft({ ...base, status: "notes" }, 120_000)).toBeNull();
  });
});

describe("times that have passed", () => {
  it("knows an earlier time today or an earlier day has gone by, in the chosen time zone", () => {
    setFormatZone("America/Toronto");
    const now = new Date("2026-11-03T21:00:00Z"); // 4:00 PM in Toronto
    expect(isPast("2026-11-03", 15 * 60, now)).toBe(true);
    expect(isPast("2026-11-03", 16 * 60, now)).toBe(false);
    expect(isPast("2026-11-03", 16 * 60 + 30, now)).toBe(false);
    expect(isPast("2026-11-02", 23 * 60, now)).toBe(true);
    expect(isPast("2026-11-04", 0, now)).toBe(false);
    setFormatZone(undefined);
  });
});
