import { describe, expect, it } from "vitest";
import type { FocusState, FocusTimer } from "../../lib/focus";
import { setFormatZone } from "../../lib/format";
import { clashFor } from "./AddTime";

const NOW = Date.parse("2026-11-03T19:00:00Z"); // 2:00 PM in Toronto

// A 30-minute timer started at 1:50 PM: 20 minutes left at 2:00 PM.
const timer = { plannedMinutes: 30, extraMinutes: 0, elapsedSeconds: 600, state: "paused", resumedAt: null, openEnded: false } as unknown as FocusTimer;

function stateWith(next: Partial<FocusState["next"]> | null): FocusState {
  return { next: next ? { title: "Demo prep", start: 14 * 60 + 30, event: false, fixed: false, ...next } : null } as unknown as FocusState;
}

describe("adding time to a focus timer", () => {
  it("says nothing when the extra time still ends before the next thing", () => {
    setFormatZone("America/Toronto");
    expect(clashFor(stateWith(null), timer, 60, NOW)).toBeNull();
    expect(clashFor(stateWith({}), timer, 10, NOW)).toBeNull();
    setFormatZone(undefined);
  });

  it("warns when it runs into the next task, and says how much fits before a meeting", () => {
    setFormatZone("America/Toronto");
    const task = clashFor(stateWith({}), timer, 15, NOW)!;
    expect(task).toMatchObject({ minutes: 15, title: "Demo prep", end: 14 * 60 + 35, meeting: false, movesByItself: false, fits: 10 });
    // A planned task's timer moves a flexible next task by itself; one at a set time needs moving first.
    const planned = { ...timer, taskId: "t1" } as FocusTimer;
    expect(clashFor(stateWith({}), planned, 15, NOW)!.movesByItself).toBe(true);
    expect(clashFor(stateWith({ fixed: true }), planned, 15, NOW)!.movesByItself).toBe(false);
    const meeting = clashFor(stateWith({ title: "Client call", event: true }), timer, 15, NOW)!;
    expect(meeting).toMatchObject({ meeting: true, fits: 10 });
    setFormatZone(undefined);
  });
});
