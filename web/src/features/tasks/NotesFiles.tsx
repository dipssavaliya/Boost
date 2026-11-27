import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import { Link } from "react-router";
import { Button, Icon, IconButton, Notice } from "../../components/ui";
import { api, ApiError } from "../../lib/api";
import { currentLocale } from "../../lib/format";
import { useT } from "../../lib/i18n";

/** The brain dump takes this much text at once. */
export const DUMP_CHARS = 8000;
const NOTE_FILES = 5;
const FILE_MB = 10;
/** The hosted server takes about 32 MB in one request, so bigger sets go in more than one. */
const SEND_MB = 25;
/** The server reads up to 5 files in one request; more go in the next one. */
const PER_REQUEST = 5;
/** Phone photos are made smaller before they are sent: quicker to send and read, the words stay sharp. */
const LONG_SIDE = 2000;
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];
export const NOTE_ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif,application/pdf,.pdf";

interface PageRead {
  name: string;
  kind: "photo" | "pdf";
  pages: number;
  text: string;
  lines: number;
  readBy: "ai" | "pdf" | null;
  problem: string | null;
  code: string | null;
}

export interface NoteFile {
  id: number;
  name: string;
  kind: "photo" | "pdf";
  file: File;
  preview: string | null;
  state: "reading" | "read" | "problem";
  text: string;
  lines: number;
  pages: number;
  /** English, as the server wrote it; shown in the student's language. */
  problem: string | null;
  code: string | null;
}

let nextId = 1;

function kindOf(f: File): { kind: "photo" | "pdf"; type: string } | null {
  const name = f.name.toLowerCase();
  if (f.type === "application/pdf" || name.endsWith(".pdf")) return { kind: "pdf", type: "application/pdf" };
  if (PHOTO_TYPES.includes(f.type)) return { kind: "photo", type: f.type };
  if (name.endsWith(".heic")) return { kind: "photo", type: "image/heic" };
  if (name.endsWith(".heif")) return { kind: "photo", type: "image/heif" };
  return null;
}

async function shrink(file: File): Promise<File> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || typeof createImageBitmap !== "function") return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, LONG_SIDE / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.size <= 2 * 1024 * 1024) {
      bitmap.close();
      return file;
    }
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.fillStyle = "#ffffff"; // see-through parts of a screenshot become white, not black
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.85));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], `${file.name.replace(/\.[^.]+$/, "")}.jpg`, { type: "image/jpeg" });
  } catch {
    return file;
  }
}

/** The words a file adds: nothing until it is read (a half-scanned PDF still gives its typed part). */
function wordsOf(f: NoteFile): string {
  return f.state === "read" || f.code === "partly" ? f.text.trim() : "";
}

/** Everything for the brain dump in one text: each file's words in order, then the student's own notes. */
export function combine(items: NoteFile[], typed: string): string {
  return [...items.map(wordsOf), typed.trim()].filter(Boolean).join("\n\n");
}

/** Less room than this is no room: hardly any file's words would fit. */
const LEAST_ROOM = 100;

/** True when the characters left can't take another file. */
export function noRoom(used: number, max: number): boolean {
  return max - used < LEAST_ROOM;
}

/**
 * Files taken in order while their words fit in max characters together. A file that would go over is left
 * out (over), and a later, shorter one can still fit. text is what is sent; used is its length.
 */
export function fitFiles(items: NoteFile[], max: number): { text: string; used: number; over: Set<number> } {
  let text = "";
  const over = new Set<number>();
  for (const f of items) {
    const words = wordsOf(f);
    if (!words) continue;
    const next = text ? `${text}\n\n${words}` : words;
    if (next.length > max) over.add(f.id);
    else text = next;
  }
  return { text, used: text.length, over };
}

/**
 * Photos and PDFs of notes for one brain dump. Files added together are read together (one request);
 * the words come back per file so the student can check each one against the paper.
 */
export function useNoteFiles(aiOn: boolean | null, { maxFiles = NOTE_FILES, maxChars }: { maxFiles?: number; maxChars?: number } = {}) {
  const [items, setItems] = useState<NoteFile[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const count = useRef(0);
  count.current = items.length;
  const latest = useRef(items);
  latest.current = items;
  const urls = useRef(new Set<string>());

  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const patch = (id: number, change: Partial<NoteFile>) => setItems((all) => all.map((f) => (f.id === id ? { ...f, ...change } : f)));

  /** Reads one group of files. Returns the words each one gave. */
  const readGroup = useCallback(async (entries: NoteFile[]): Promise<string[]> => {
    const form = new FormData();
    entries.forEach((e) => form.append("files", e.file, e.file.name));
    try {
      const found = await api<PageRead[]>("/assist/read-pages", { method: "POST", body: form });
      return entries.map((e, i) => {
        const r = found[i];
        if (!r) {
          patch(e.id, { state: "problem", problem: "Something went wrong. Please try again.", code: "error" });
          return "";
        }
        const failed = Boolean(r.code) && r.code !== "partly";
        patch(e.id, { state: failed ? "problem" : "read", text: r.text, lines: r.lines, pages: r.pages, problem: r.problem, code: r.code });
        return failed ? "" : r.text.trim();
      });
    } catch (err) {
      const problem = err instanceof Error && err.message ? err.message : "Something went wrong. Please try again.";
      const code = err instanceof ApiError ? err.code : "error";
      entries.forEach((e) => patch(e.id, { state: "problem", problem, code }));
      return entries.map(() => "");
    }
  }, []);

  const read = useCallback(
    async (entries: NoteFile[]) => {
      const groups: NoteFile[][] = [];
      let size = 0;
      for (const e of entries) {
        if (!groups.length || groups[groups.length - 1].length >= PER_REQUEST || size + e.file.size > SEND_MB * 1024 * 1024) {
          groups.push([]);
          size = 0;
        }
        groups[groups.length - 1].push(e);
        size += e.file.size;
      }
      // With a character limit, files are read only while there is room: once the characters are used up,
      // the rest wait (no reading, so no cost) until a file is removed.
      let used = maxChars ? fitFiles(latest.current, maxChars).used : 0;
      for (const group of groups) {
        if (maxChars && noRoom(used, maxChars)) {
          group.forEach((e) => patch(e.id, { state: "problem", problem: "Not read: there's no room left in the 8,000 characters. Remove a file to make room, then press Try again.", code: "no_room" }));
          continue;
        }
        for (const words of await readGroup(group)) {
          if (!words || !maxChars) continue;
          const next = used + (used ? 2 : 0) + words.length;
          if (next <= maxChars) used = next;
        }
      }
    },
    [readGroup, maxChars],
  );

  const add = useCallback(
    async (picked: File[]) => {
      setNotice(null);
      const room = maxFiles - count.current;
      if (picked.length > room) setNotice("You can add up to 5 files at a time. Turn these into tasks first, then add the rest.");
      count.current += Math.min(picked.length, Math.max(room, 0)); // two quick drops in a row still stop at 5
      const fresh: NoteFile[] = [];
      for (const original of picked.slice(0, Math.max(room, 0))) {
        const sort = kindOf(original);
        const base = { id: nextId++, name: original.name, text: "", lines: 0, pages: 1, preview: null as string | null };
        if (!sort) {
          fresh.push({ ...base, kind: "photo", file: original, state: "problem", problem: "Please use photos (JPG, PNG, WebP or HEIC) or PDFs.", code: "bad_type" });
          continue;
        }
        const file = sort.kind === "photo" ? await shrink(original) : original;
        const typed = file.type ? file : new File([file], file.name, { type: sort.type });
        let preview: string | null = null;
        if (sort.kind === "photo" && !sort.type.includes("hei")) {
          preview = URL.createObjectURL(typed);
          urls.current.add(preview);
        }
        const entry: NoteFile = { ...base, kind: sort.kind, file: typed, preview, state: "reading", problem: null, code: null };
        if (typed.size > FILE_MB * 1024 * 1024) Object.assign(entry, { state: "problem", problem: "This file is too large. Please use one under 10 MB.", code: "too_big" });
        else if (sort.kind === "photo" && aiOn === false) Object.assign(entry, { state: "problem", problem: "Reading photos and scanned PDFs needs the AI helper.", code: "helper_off" });
        fresh.push(entry);
      }
      if (!fresh.length) return;
      setItems((all) => [...all, ...fresh]);
      await read(fresh.filter((f) => f.state === "reading"));
    },
    [aiOn, read, maxFiles],
  );

  const remove = useCallback((id: number) => {
    setItems((all) => {
      const gone = all.find((f) => f.id === id);
      if (gone?.preview) {
        URL.revokeObjectURL(gone.preview);
        urls.current.delete(gone.preview);
      }
      return all.filter((f) => f.id !== id);
    });
    setNotice(null);
  }, []);

  const retry = useCallback(
    (id: number) => {
      const entry = items.find((f) => f.id === id);
      if (!entry) return;
      patch(id, { state: "reading", problem: null, code: null });
      void read([entry]);
    },
    [items, read],
  );

  const clear = useCallback(() => {
    urls.current.forEach((u) => URL.revokeObjectURL(u));
    urls.current.clear();
    setItems([]);
    setNotice(null);
  }, []);

  return { items, notice, add, remove, retry, clear, setText: (id: number, text: string) => patch(id, { text }), reading: items.some((f) => f.state === "reading"), full: items.length >= maxFiles };
}

export type NoteFiles = ReturnType<typeof useNoteFiles>;

/** The place to drop or pick photos and PDFs of notes. */
export function NotesDrop({ over, setOver, onFiles, onPick, label }: { over: boolean; setOver: (o: boolean) => void; onFiles: (files: File[]) => void; onPick: () => void; label: string }) {
  return (
    <button
      type="button"
      className={`drop-zone${over ? " is-over" : ""}`}
      onClick={onPick}
      onDragOver={(e: DragEvent) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e: DragEvent) => {
        e.preventDefault();
        setOver(false);
        onFiles(Array.from(e.dataTransfer.files ?? []));
      }}
    >
      <Icon name="camera" />
      <span className="small">{label}</span>
    </button>
  );
}

function statusLine(t: ReturnType<typeof useT>, f: NoteFile, chars: boolean): string {
  if (f.state === "reading") return t("Reading…");
  if (f.state === "problem") return t("Not read");
  let lines = f.lines === 0 ? t("No words found") : f.lines === 1 ? t("1 line read") : t("{n} lines read", { n: f.lines });
  if (chars && f.lines > 0) lines += ` · ${t("{n} characters", { n: f.text.trim().length.toLocaleString(currentLocale()) })}`;
  if (f.kind === "photo") return lines;
  return `${f.pages === 1 ? t("1 page") : t("{n} pages", { n: f.pages })} · ${lines}`;
}

/**
 * One photo or PDF: its picture, name and what happened, a plain note if Boost couldn't read it, and its
 * words to check. fold: the words sit behind "See or fix the words" (Write with Boost, where they're background).
 * chars: its number of characters shows too. over: why its words aren't used (they don't fit).
 */
export function NoteFileCard({ file: f, index, notes, fold = false, chars = false, over = null }: { file: NoteFile; index: number; notes: NoteFiles; fold?: boolean; chars?: boolean; over?: string | null }) {
  const t = useT();
  const words = (
    <div className="field">
      <label htmlFor={`note-text-${f.id}`} className="field__label">
        {t("Words from {name}", { name: f.name })}
      </label>
      <textarea id={`note-text-${f.id}`} className="input input--area" rows={Math.min(10, Math.max(3, f.lines + 1))} value={f.text} onChange={(e) => notes.setText(f.id, e.target.value)} />
    </div>
  );
  return (
    <li className="note-file">
      <div className="note-file__head">
        {f.preview ? (
          <img src={f.preview} alt="" className="note-file__thumb" />
        ) : (
          <span className="note-file__thumb note-file__thumb--doc" aria-hidden="true">
            <Icon name={f.kind === "pdf" ? "document" : "camera"} />
          </span>
        )}
        <div className="note-file__about">
          <p className="strong note-file__name">
            {index + 1}. {f.name}
          </p>
          <p className="small muted">{statusLine(t, f, chars)}</p>
        </div>
        <IconButton icon="close" label={t("Remove {name}", { name: f.name })} onClick={() => notes.remove(f.id)} />
      </div>
      {f.problem && (
        <Notice tone={f.code === "partly" || f.code === "helper_off" ? "info" : "error"}>
          <span>{t(f.problem)}</span>{" "}
          {(f.code === "partly" || f.code === "helper_off") && <Link to="/settings/privacy#ai">{t("Turn it on in Settings")}</Link>}
          {(f.code === "assistant_unavailable" || f.code === "error" || f.code === "no_room") && (
            <span className="row" style={{ marginTop: "var(--space-2)" }}>
              <Button size="sm" onClick={() => notes.retry(f.id)}>
                {t("Try again")}
              </Button>
            </span>
          )}
        </Notice>
      )}
      {over && <Notice tone="attention">{over}</Notice>}
      {(f.state === "read" || f.code === "partly") &&
        (fold ? (
          <details className="note-file__words">
            <summary className="small strong">{t("See or fix the words Boost read")}</summary>
            {words}
          </details>
        ) : (
          words
        ))}
    </li>
  );
}

/**
 * The Photos and PDFs tab: several files at once, each file's words in its own box to check against the
 * paper, and the student's own typed notes with them. Turn into tasks uses all of it together.
 */
export function NotesPanel({
  notes,
  typed,
  onTyped,
  onTurn,
  onOneBox,
  busy,
  again,
  error,
}: {
  notes: NoteFiles;
  typed: string;
  onTyped: (text: string) => void;
  onTurn: () => void;
  onOneBox: () => void;
  busy: boolean;
  again: boolean;
  error: string | null;
}) {
  const t = useT();
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const all = combine(notes.items, typed);
  const tooLong = all.length > DUMP_CHARS;
  const count = notes.items.length;

  return (
    <div className="stack">
      {!notes.full && (
        <NotesDrop
          over={over}
          setOver={setOver}
          onPick={() => input.current?.click()}
          onFiles={(files) => void notes.add(files)}
          label={count ? t("Add more photos or PDFs (up to 5 in all).") : t("Drop photos or PDFs of your notes here, or press to choose them. You can pick up to 5 at once, from different pages.")}
        />
      )}
      <input
        ref={input}
        type="file"
        multiple
        accept={NOTE_ACCEPT}
        className="visually-hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length) void notes.add(files);
        }}
      />
      {notes.notice && <Notice tone="info">{t(notes.notice)}</Notice>}
      {notes.reading && (
        <p className="small muted" role="status">
          {t("Reading your files… This can take up to a minute.")}
        </p>
      )}
      {count > 0 && (
        <ol className="note-files" aria-label={t("Your photos and PDFs, in order")}>
          {notes.items.map((f, i) => (
            <NoteFileCard key={f.id} file={f} index={i} notes={notes} />
          ))}
        </ol>
      )}
      <div className="field">
        <label htmlFor="dump-own" className="field__label">
          {t("Your own notes")} <span className="field__optional">({t("optional")})</span>
        </label>
        <textarea id="dump-own" className="input input--area" rows={3} value={typed} maxLength={DUMP_CHARS} placeholder={t("Anything else on your mind")} onChange={(e) => onTyped(e.target.value)} />
      </div>
      {count > 0 && (
        <p className={`small${tooLong ? " tone-attention strong" : " muted"}`}>
          {t("{n} of {max} characters", { n: all.length.toLocaleString(currentLocale()), max: DUMP_CHARS.toLocaleString(currentLocale()) })}
        </p>
      )}
      {tooLong && <Notice tone="attention">{t("That's more than Boost can turn into tasks at once. Remove a file or shorten the text, then do the rest in a second go.")}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
      <div className="row">
        <Button className="btn--accent-outline" disabled={!all.trim() || tooLong || notes.reading} busy={busy} busyLabel={t("Thinking…")} onClick={onTurn}>
          {again ? t("Turn into tasks again") : t("Turn into tasks")}
        </Button>
        {count > 0 && all.trim() && !tooLong && (
          <button type="button" className="link-button strong" onClick={onOneBox}>
            {t("Edit it all in one box")}
          </button>
        )}
      </div>
      <p className="small muted">{t("Your AI helper reads photos and scanned PDFs. Typed PDFs are read by Boost itself. The files are deleted once the words are read.")}</p>
    </div>
  );
}
