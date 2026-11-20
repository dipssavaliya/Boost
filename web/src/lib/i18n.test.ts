import { describe, expect, it } from "vitest";
import { translate } from "./i18n-core";
import fr from "./locales/fr";

const holes = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("French text", () => {
  it("keeps every {placeholder} of the English sentence", () => {
    const broken = Object.entries(fr).filter(([en, text]) => holes(en).join() !== holes(text).join());
    expect(broken).toEqual([]);
  });

  it("fills placeholders and falls back to English", () => {
    expect(translate("fr", "Step {n} of {total}", { n: 2, total: 4 })).toBe("Étape 2 sur 4");
    expect(translate("fr", "A sentence Boost doesn't know yet")).toBe("A sentence Boost doesn't know yet");
    expect(translate("en", "Step {n} of {total}", { n: 2, total: 4 })).toBe("Step 2 of 4");
  });
});
