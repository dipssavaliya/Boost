import { beforeEach, describe, expect, it } from "vitest";
import { claimOnce } from "./alerts";

function memoryStorage() {
  const items = new Map<string, string>();
  return {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
    clear: () => items.clear(),
    key: () => null,
    length: 0,
  } as unknown as Storage;
}

describe("One sound per event", () => {
  beforeEach(() => {
    (globalThis as { localStorage?: Storage }).localStorage = memoryStorage();
  });

  it("plays once, however often it is asked", async () => {
    expect(await claimOnce("end-t1-0", { settle: 1 })).toBe(true);
    expect(await claimOnce("end-t1-0", { settle: 1 })).toBe(false);
    expect(await claimOnce("end-t1-5", { settle: 1 })).toBe(true);
  });

  it("forgets events after a day", async () => {
    const day = 24 * 60 * 60 * 1000;
    expect(await claimOnce("heads-a", { now: 1_000, settle: 1 })).toBe(true);
    await claimOnce("heads-b", { now: 1_000 + day + 1, settle: 1 });
    const kept = JSON.parse(localStorage.getItem("boost.alerts") || "{}");
    expect(Object.keys(kept)).toEqual(["heads-b"]);
  });
});
