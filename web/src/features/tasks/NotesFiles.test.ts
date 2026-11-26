import { describe, expect, it } from "vitest";
import { combine, type NoteFile } from "./NotesFiles";

const file = (text: string, change: Partial<NoteFile> = {}): NoteFile => ({
  id: 1,
  name: "page.jpg",
  kind: "photo",
  file: {} as File,
  preview: null,
  state: "read",
  text,
  lines: text.split("\n").length,
  pages: 1,
  problem: null,
  code: null,
  ...change,
});

describe("one brain dump from several files and typed notes", () => {
  it("keeps the files in order, then the typed notes", () => {
    expect(combine([file("Email Sam\n"), file("  Book the room ")], "dentist sometime")).toBe("Email Sam\n\nBook the room\n\ndentist sometime");
  });

  it("leaves out files still being read or not read, but keeps the typed part of a half-scanned PDF", () => {
    const items = [
      file("not yet", { state: "reading" }),
      file("", { state: "problem", code: "helper_off" }),
      file("Call the bank", { kind: "pdf", state: "problem", code: "partly" }),
    ];
    expect(combine(items, "")).toBe("Call the bank");
    expect(combine([], "  just typed  ")).toBe("just typed");
    expect(combine([file("   ")], "")).toBe("");
  });
});
