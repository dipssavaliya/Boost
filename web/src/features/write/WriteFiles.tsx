import { useRef, useState } from "react";
import { Notice } from "../../components/ui";
import { useT } from "../../lib/i18n";
import { combine, NOTE_ACCEPT, NoteFileCard, NotesDrop, useNoteFiles, type NoteFiles } from "../tasks/NotesFiles";

/** How much of the files' words goes with one request. */
const CONTEXT_CHARS = 8000;

/** Photos and PDFs added as background for one message, and the words read from them, ready to send. */
export function useWriteFiles(aiOn: boolean) {
  const notes = useNoteFiles(aiOn);
  const all = combine(notes.items, "");
  return { notes, context: all ? all.slice(0, CONTEXT_CHARS) : null, cut: all.length > CONTEXT_CHARS };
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
  return (
    <div className="field write-files">
      <p className="field__label">
        {t("Photos or PDFs")} <span className="field__optional">({t("optional")})</span>
      </p>
      <p className="field__hint">{t("Add screenshots, photos or PDFs that help, like an email thread or a policy. Boost reads the words and uses them as background.")}</p>
      {!notes.full && (
        <NotesDrop
          over={over}
          setOver={setOver}
          onPick={() => input.current?.click()}
          onFiles={(picked) => void notes.add(picked)}
          label={count ? t("Add more photos or PDFs (up to 5 in all).") : t("Drop photos or PDFs here, or press to choose them. Up to 5.")}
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
            <NoteFileCard key={f.id} file={f} index={i} notes={notes} fold />
          ))}
        </ol>
      )}
      {files.cut && <p className="small muted">{t("That's a lot of text. Boost uses the first 8,000 characters from your files.")}</p>}
    </div>
  );
}
