import { describe, expect, it } from "vitest";
import { placeCard } from "./placement";

const card = { width: 340, height: 220 };

describe("where the tour card goes", () => {
  it("sits beside a link in the side menu, level with it", () => {
    const spot = placeCard({ top: 300, left: 16, width: 240, height: 44 }, card, { width: 1440, height: 900 });
    expect(spot).toEqual({ side: "right", left: 272, top: 212 });
  });

  it("goes above a button in the phone bar", () => {
    const spot = placeCard({ top: 780, left: 150, width: 75, height: 64 }, card, { width: 390, height: 844 });
    expect(spot.side).toBe("above");
    expect(spot.top).toBe(780 - 16 - 220);
    expect(spot.left).toBe(17.5);
  });

  it("goes below when there is no room above", () => {
    const spot = placeCard({ top: 20, left: 300, width: 60, height: 40 }, card, { width: 390, height: 844 });
    expect(spot.side).toBe("below");
    expect(spot.top).toBe(76);
  });

  it("stays in the middle when nothing is highlighted", () => {
    expect(placeCard(null, card, { width: 1000, height: 800 })).toEqual({ side: "center", left: 330, top: 290 });
  });

  it("never leaves the screen", () => {
    const spot = placeCard({ top: 880, left: 16, width: 240, height: 44 }, card, { width: 1440, height: 900 });
    expect(spot.top + card.height).toBeLessThanOrEqual(900 - 16);
    const tiny = placeCard(null, { width: 340, height: 600 }, { width: 320, height: 500 });
    expect(tiny.left).toBe(16);
    expect(tiny.top).toBe(16);
  });
});
