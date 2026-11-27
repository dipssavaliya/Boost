import { describe, expect, it } from "vitest";
import { combine, fitFiles, type NoteFile } from "./NotesFiles";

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

describe("files for Write with Boost, up to a number of characters in all", () => {
  const many = (sizes: number[]) => sizes.map((n, i) => file("x".repeat(n), { id: i + 1 }));

  it("takes any number of files while their words fit", () => {
    const fit = fitFiles(many([100, 200, 300, 400, 500, 600, 700]), 8000);
    expect(fit.over.size).toBe(0);
    expect(fit.used).toBe(2800 + 6 * 2); // the files' words, with a blank line between them
  });

  it("leaves out a file that would go over, and a later shorter one can still fit", () => {
    const fit = fitFiles(many([5000, 4000, 2000]), 8000);
    expect([...fit.over]).toEqual([2]);
    expect(fit.used).toBe(7002);
    expect(fit.text.length).toBeLessThanOrEqual(8000);
  });

  it("counts only files that were read", () => {
    const fit = fitFiles([file("x".repeat(7000), { state: "reading" }), file("hello", { id: 2 })], 8000);
    expect(fit.text).toBe("hello");
  });
});
