import { useRef, useState } from "react";
import { Notice } from "../../components/ui";
import { currentLocale } from "../../lib/format";
import { useT } from "../../lib/i18n";
import { fitFiles, noRoom, NOTE_ACCEPT, NoteFileCard, NotesDrop, useNoteFiles, type NoteFiles } from "../tasks/NotesFiles";

/** The words from all the files together go with one request, up to this many characters. */
const CONTEXT_CHARS = 8000;

/**
 * Photos and PDFs added as background for one message, and the words read from them, ready to send.
 * Any number of files, as long as their words fit in 8,000 characters together; a file that would go over
 * isn't used.
 */
export function useWriteFiles(aiOn: boolean) {
  const notes = useNoteFiles(aiOn, { maxFiles: Infinity, maxChars: CONTEXT_CHARS });
  const fit = fitFiles(notes.items, CONTEXT_CHARS);
  return { notes, context: fit.text || null, used: fit.used, over: fit.over };
}

/**
 * The same place in every Write with Boost mode: screenshots, photos or PDFs that help, like an email thread
 * or a policy. Boost reads the words and writes with them as background; they can be checked and fixed.
 */
export function WriteFiles({ files }: { files: ReturnType<typeof useWriteFiles> }) {
  const t = useT();
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const notes: NoteFiles = files.notes;
  const count = notes.items.length;
  const number = (n: number) => n.toLocaleString(currentLocale());
  const left = CONTEXT_CHARS - files.used;
  const full = noRoom(files.used, CONTEXT_CHARS);
  return (
    <div className="field write-files">
      <p className="field__label">
        {t("Photos or PDFs")} <span className="field__optional">({t("optional")})</span>
      </p>
      <p className="field__hint">
        {t("Add screenshots, photos or PDFs that help, like an email thread or a policy. Add as many as you like, up to 8,000 characters of text in all. Boost reads the words and uses them as background.")}
      </p>
      {full ? (
        <Notice tone="attention">
          {t("There's no room for more files: {n} of the 8,000 characters are used. To add another, remove a file or shorten the words Boost read.", { n: number(files.used) })}
        </Notice>
      ) : (
        <NotesDrop
          over={over}
          setOver={setOver}
          onPick={() => input.current?.click()}
          onFiles={(picked) => void notes.add(picked)}
          label={count ? t("Add more photos or PDFs.") : t("Drop photos or PDFs here, or press to choose them.")}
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
          const picked = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (picked.length) void notes.add(picked);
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
            <NoteFileCard
              key={f.id}
              file={f}
              index={i}
              notes={notes}
              fold
              chars
              over={
                files.over.has(f.id)
                  ? t("Not used: this file has {n} characters and only {left} of the 8,000 are left. Remove it, or make room by removing another file or shortening its words.", {
                      n: number(f.text.trim().length),
                      left: number(Math.max(left, 0)),
                    })
                  : null
              }
            />
          ))}
        </ol>
      )}
      {count > 0 && (
        <p className={`small${full ? " tone-attention strong" : " muted"}`} role="status">
          {t("{n} of {max} characters", { n: number(files.used), max: number(CONTEXT_CHARS) })}
        </p>
      )}
    </div>
  );
}
