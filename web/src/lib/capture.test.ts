import { describe, expect, it } from "vitest";
import { keyLabels, matchesKey } from "./capture";
import fr from "./locales/fr";

const press = (keys: Partial<KeyboardEvent>) => ({ ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, repeat: false, code: "", key: "", ...keys }) as KeyboardEvent;

describe("Capture shortcut", () => {
  it("opens with Ctrl Shift Space, however the space key is reported", () => {
    expect(matchesKey(press({ ctrlKey: true, shiftKey: true, code: "Space", key: " " }), "ctrl+shift+space")).toBe(true);
    expect(matchesKey(press({ ctrlKey: true, shiftKey: true, code: "", key: " " }), "ctrl+shift+space")).toBe(true);
    expect(matchesKey(press({ metaKey: true, shiftKey: true, code: "Space", key: " " }), "ctrl+shift+space")).toBe(true);
  });

  it("doesn't open for other keys or a held key", () => {
    expect(matchesKey(press({ shiftKey: true, code: "Space", key: " " }), "ctrl+shift+space")).toBe(false);
    expect(matchesKey(press({ ctrlKey: true, shiftKey: true, altKey: true, code: "Space", key: " " }), "ctrl+shift+space")).toBe(false);
    expect(matchesKey(press({ ctrlKey: true, shiftKey: true, code: "Space", key: " ", repeat: true }), "ctrl+shift+space")).toBe(false);
  });

  it("knows the other two choices", () => {
    expect(matchesKey(press({ ctrlKey: true, altKey: true, code: "Space", key: " " }), "ctrl+alt+space")).toBe(true);
    expect(matchesKey(press({ ctrlKey: true, shiftKey: true, code: "KeyK", key: "K" }), "ctrl+shift+k")).toBe(true);
  });

  it("names the keys in words, with Cmd on a Mac, in English and French", () => {
    expect(keyLabels(false)["ctrl+shift+space"]).toBe("Ctrl + Shift + Space");
    expect(keyLabels(true)["ctrl+shift+space"]).toBe("Cmd + Shift + Space");
    for (const mac of [false, true]) {
      for (const label of Object.values(keyLabels(mac))) {
        expect(label).not.toMatch(/[⇧⌘↑]/);
        expect(label in fr).toBe(true);
      }
    }
  });
});

describe("Capture box drafts and Enter", () => {
  it("keeps what wasn't saved, and lets it go", async () => {
    const items = new Map<string, string>();
    (globalThis as { sessionStorage?: Storage }).sessionStorage = {
      getItem: (k: string) => items.get(k) ?? null,
      setItem: (k: string, v: string) => void items.set(k, v),
      removeItem: (k: string) => void items.delete(k),
    } as unknown as Storage;
    const { keepDraft, takeDraft, dropDraft } = await import("./capture");
    expect(takeDraft()).toBeNull();
    keepDraft({ note: "Ask Sam about the logo", file: null, kind: "text", app: null, duration: null });
    expect(takeDraft()?.note).toBe("Ask Sam about the logo");
    expect(items.get("boost.captureDraft")).toBe("Ask Sam about the logo");
    dropDraft();
    expect(takeDraft()).toBeNull();
    keepDraft({ note: "   ", file: null, kind: "text", app: null, duration: null });
    expect(takeDraft()).toBeNull();
  });

  it("doesn't save while an accent or another script is being typed", async () => {
    const { enterSaves } = await import("./capture");
    expect(enterSaves({ key: "Enter", shiftKey: false })).toBe(true);
    expect(enterSaves({ key: "Enter", shiftKey: true })).toBe(false);
    expect(enterSaves({ key: "Enter", shiftKey: false, isComposing: true })).toBe(false);
    expect(enterSaves({ key: "Enter", shiftKey: false, keyCode: 229 })).toBe(false);
  });
});
