import { useEffect, useRef, useState, type DragEvent, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Button, Dialog, ErrorState, Icon, LoadingState, Notice, useToast } from "../../components/ui";
import { authHeaders, downloadFile, errorMessage } from "../../lib/api";
import { useT } from "../../lib/i18n";
import { fileSize, supportKeys, useFile, useFilePreview, useSupportAction, type FileKind, type MyFile } from "../../lib/support";
import { FILE_KINDS, RESOURCES, type Block } from "./content";
import { checkedOn, KIND_LABEL, SupportFrame } from "./SupportPage";

function Blocks({ blocks }: { blocks: Block[] }) {
  const t = useT();
  const out: ReactNode[] = [];
  let list: string[] = [];
  const flush = (key: number) => {
    if (list.length) {
      out.push(
        <ul key={`l${key}`} className="bullets">
          {list.map((x) => (
            <li key={x}>{t(x)}</li>
          ))}
        </ul>,
      );
      list = [];
    }
  };
  blocks.forEach((b, i) => {
    if (b.type === "li") {
      list.push(b.text);
      return;
    }
    flush(i);
    if (b.type === "h") out.push(<h2 key={i} className="h3">{t(b.text)}</h2>);
    else if (b.type === "note") out.push(<p key={i} className="tone-box small">{t(b.text)}</p>);
    else if (b.type === "table")
      out.push(
        <div key={i} className="table-wrap">
          <table className="plain-table">
            <thead>
              <tr>
                {b.head.map((h) => (
                  <th key={h} scope="col">
                    {t(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((r) => (
                <tr key={r[0]}>
                  {r.map((c, j) => (j === 0 ? <th key={j} scope="row">{t(c)}</th> : <td key={j}>{t(c)}</td>))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
    else out.push(<p key={i}>{t(b.text)}</p>);
  });
  flush(blocks.length);
  return <div className="reading stack-sm">{out}</div>;
}

export function ResourcePage() {
  const t = useT();
  const { slug } = useParams();
  const r = RESOURCES.find((x) => x.slug === slug);
  useEffect(() => {
    if (r) document.title = `${t(r.title)} · Boost`;
  }, [r, t]);
  return (
    <SupportFrame>
      <Link to="/support/resources" className="small">
        ← {t("Sapphire resources")}
      </Link>
      {!r ? (
        <Notice tone="info">{t("This resource couldn't be found.")}</Notice>
      ) : (
        <article className="card stack" aria-labelledby="res-h">
          <header className="article-head">
            <h2 id="res-h">{t(r.title)}</h2>
            <p className="small muted">
              {t("From Sapphire")} · {t(r.kind)} · {t(r.length)} · {t("checked {day}", { day: checkedOn(r.reviewed) })}
            </p>
          </header>
          <Blocks blocks={r.blocks} />
        </article>
      )}
    </SupportFrame>
  );
}

function FileBody({ file }: { file: MyFile }) {
  const t = useT();
  const preview = useFilePreview(file.id);
  if (preview.isLoading) return <LoadingState label={t("Opening the file")} />;
  if (preview.isError) return <ErrorState error={preview.error} onRetry={() => preview.refetch()} />;
  const p = preview.data!;
  const src = `/api/support/files/${file.id}/download?inline=true`;
  if (p.kind === "pdf" || p.kind === "image") return <ProtectedMedia kind={p.kind} src={src} name={file.name} />;
  if (p.kind === "table") {
    const [head, ...rows] = p.rows;
    return (
      <div className="table-wrap">
        <table className="plain-table">
          {head && (
            <thead>
              <tr>
                {head.map((h, i) => (
                  <th key={i} scope="col">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
          )}
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {r.map((c, j) => (
                  <td key={j}>{c}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  if (p.kind === "blocks") {
    const listed = p.blocks.every((b) => b.type === "li");
    if (listed)
      return (
        <ol className="numbered">
          {p.blocks.map((b, i) => (
            <li key={i}>{b.text}</li>
          ))}
        </ol>
      );
    return (
      <div className="reading stack-sm">
        {p.blocks.map((b, i) =>
          b.type === "h" ? (
            <h3 key={i} className="h3">
              {b.text}
            </h3>
          ) : b.type === "li" ? (
            <p key={i} className="reading__item">
              • {b.text}
            </p>
          ) : (
            <p key={i}>{b.text}</p>
          ),
        )}
      </div>
    );
  }
  return <p className="muted">{t("Boost can't show this kind of file here. Download it to open it.")}</p>;
}

/** PDFs and pictures need the sign-in token, so they're fetched first and shown from memory. */
function ProtectedMedia({ kind, src, name }: { kind: "pdf" | "image"; src: string; name: string }) {
  const t = useT();
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let made: string | null = null;
    let live = true;
    void (async () => {
      try {
        const res = await fetch(src, { headers: await authHeaders() });
        if (!res.ok) throw new Error("not ok");
        made = URL.createObjectURL(await res.blob());
        if (live) setUrl(made);
      } catch {
        if (live) setFailed(true);
      }
    })();
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [src]);
  if (failed) return <p className="muted">{t("The file couldn't be opened here. Download it to open it.")}</p>;
  if (!url) return <LoadingState label={t("Opening the file")} />;
  return kind === "pdf" ? <iframe className="pdf-frame" src={url} title={name} /> : <img className="file-image" src={url} alt={name} />;
}

/** Change a file's name, kind and tags. The file itself stays as it is. */
function EditFileDetails({ file, onDone }: { file: MyFile; onDone: () => void }) {
  const t = useT();
  const toast = useToast();
  const save = useSupportAction<MyFile>(supportKeys.files);
  const [name, setName] = useState(file.name);
  const [kind, setKind] = useState<FileKind>(file.kind);
  const [tags, setTags] = useState(file.tags.map((x) => `#${x}`).join(" "));
  const [problem, setProblem] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setProblem(null);
    if (!name.trim()) return setProblem(t("Please give the file a name."));
    try {
      await save.mutateAsync({
        path: `/files/${file.id}`,
        method: "PATCH",
        body: { name: name.trim(), kind, tags: tags.split(/[\s,]+/).filter(Boolean) },
      });
      toast(t("File details saved"));
      onDone();
    } catch (err) {
      setProblem(errorMessage(err));
    }
  }

  return (
    <form className="stack-sm edit-file" onSubmit={submit} aria-labelledby="edit-file-h">
      <h3 id="edit-file-h">{t("Edit details")}</h3>
      <div className="field">
        <label className="field__label" htmlFor="edit-file-name">
          {t("Name")}
        </label>
        <input
          id="edit-file-name"
          className="input"
          value={name}
          maxLength={120}
          autoFocus
          aria-invalid={problem ? true : undefined}
          onChange={(e) => (setName(e.target.value), setProblem(null))}
        />
      </div>
      <div className="field">
        <label className="field__label" htmlFor="edit-file-kind">
          {t("What kind of file?")}
        </label>
        <select id="edit-file-kind" className="input input--select" value={kind} onChange={(e) => setKind(e.target.value as FileKind)}>
          {FILE_KINDS.map((k) => (
            <option key={k.value} value={k.value}>
              {t(k.label)}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label className="field__label" htmlFor="edit-file-tags">
          {t("Tags")}
        </label>
        <p className="field__hint" id="edit-file-tags-hint">
          {t("Separate tags with spaces, for example #work #weekly.")}
        </p>
        <input id="edit-file-tags" className="input" value={tags} maxLength={300} aria-describedby="edit-file-tags-hint" onChange={(e) => setTags(e.target.value)} />
      </div>
      {problem && <Notice tone="error">{problem}</Notice>}
      <div className="row">
        <Button type="submit" size="sm" variant="primary" busy={save.isPending} busyLabel={t("Saving…")}>
          {t("Save details")}
        </Button>
        <Button size="sm" onClick={onDone}>
          {t("Cancel")}
        </Button>
      </div>
    </form>
  );
}

export function FilePage() {
  const t = useT();
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const file = useFile(id);
  const remove = useSupportAction(supportKeys.files);
  const [confirm, setConfirm] = useState(false);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (file.data) document.title = `${file.data.name} · Boost`;
  }, [file.data]);
  return (
    <SupportFrame>
      <Link to="/support/files" className="small">
        ← {t("My files")}
      </Link>
      {file.isLoading ? (
        <LoadingState label={t("Opening the file")} />
      ) : file.isError ? (
        <ErrorState error={file.error} onRetry={() => file.refetch()} />
      ) : (
        <article className="card stack" aria-labelledby="file-h">
          <header className="article-head card-head">
            <div>
              <h2 id="file-h">{file.data!.name}</h2>
              <p className="small muted">
                {[t(file.data!.typeName), t(KIND_LABEL[file.data!.kind]), ...file.data!.tags.map((x) => `#${x}`)].join(" · ")} · {t("private to you")}
              </p>
            </div>
            <div className="row">
              {!editing && (
                <Button size="sm" icon="edit" onClick={() => setEditing(true)}>
                  {t("Edit details")}
                </Button>
              )}
              <Button size="sm" icon="download" onClick={() => downloadFile(`/support/files/${file.data!.id}/download`, file.data!.original).catch((err) => toast(errorMessage(err), "error"))}>
                {t("Download")}
              </Button>
              <button type="button" className="link-button link-button--danger small" onClick={() => setConfirm(true)}>
                {t("Delete")}
              </button>
            </div>
          </header>
          {editing && <EditFileDetails file={file.data!} onDone={() => setEditing(false)} />}
          <FileBody file={file.data!} />
        </article>
      )}
      <Dialog
        open={confirm}
        title={t("Delete this file?")}
        onClose={() => setConfirm(false)}
        footer={
          <>
            <Button onClick={() => setConfirm(false)}>{t("Keep it")}</Button>
            <Button
              variant="danger"
              busy={remove.isPending}
              onClick={() =>
                remove.mutate({ path: `/files/${id}`, method: "DELETE" }, { onSuccess: () => navigate("/support/files", { replace: true }) })
              }
            >
              {t("Delete file")}
            </Button>
          </>
        }
      >
        <p>{t("The file is removed from Boost. This can't be undone.")}</p>
      </Dialog>
    </SupportFrame>
  );
}

export function AddFilePage() {
  const t = useT();
  const navigate = useNavigate();
  const add = useSupportAction<MyFile>(supportKeys.files);
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<FileKind>("notes");
  const [tags, setTags] = useState("");
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  function choose(f: File | undefined) {
    if (!f) return;
    setFile(f);
    setName(f.name.replace(/\.[^.]+$/, ""));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!file) return;
    const form = new FormData();
    form.append("file", file, file.name);
    form.append("name", name.trim());
    form.append("kind", kind);
    form.append("tags", tags);
    try {
      const saved = await add.mutateAsync({ path: "/files", method: "POST", body: form });
      navigate(`/support/files/${saved.id}`, { replace: true });
    } catch {
      // shown below
    }
  }

  return (
    <SupportFrame>
      <Link to="/support/files" className="small">
        ← {t("My files")}
      </Link>
      <form className="card stack" onSubmit={submit} aria-labelledby="add-h">
        <div>
          <h2 id="add-h">{t("Add a file")}</h2>
          <p className="small muted">{t("Only you can see your files.")}</p>
        </div>
        {file ? (
          <div className="row file-chosen">
            <Icon name="document" />
            <div>
              <p className="strong">{file.name}</p>
              <p className="small muted">{fileSize(file.size)}</p>
            </div>
            <button type="button" className="link-button small" onClick={() => input.current?.click()}>
              {t("Choose another")}
            </button>
          </div>
        ) : (
          <button
            type="button"
            className={`drop-zone${over ? " is-over" : ""}`}
            onClick={() => input.current?.click()}
            onDragOver={(e: DragEvent) => (e.preventDefault(), setOver(true))}
            onDragLeave={() => setOver(false)}
            onDrop={(e: DragEvent) => {
              e.preventDefault();
              setOver(false);
              choose(e.dataTransfer.files?.[0]);
            }}
          >
            <Icon name="upload" />
            <span className="small">{t("Choose a file, or drop it here. PDF, Word, Excel, CSV, text or a picture, up to 25 MB.")}</span>
          </button>
        )}
        <input ref={input} type="file" className="visually-hidden" tabIndex={-1} aria-hidden="true" onChange={(e) => choose(e.target.files?.[0])} />
        <div className="field">
          <label className="field__label" htmlFor="file-name">
            {t("Name")}
          </label>
          <input id="file-name" className="input" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field">
          <label className="field__label" htmlFor="file-kind">
            {t("What kind of file?")}
          </label>
          <select id="file-kind" className="input input--select" value={kind} onChange={(e) => setKind(e.target.value as FileKind)}>
            {FILE_KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {t(k.label)}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label className="field__label" htmlFor="file-tags">
            {t("Tags")}
          </label>
          <input id="file-tags" className="input" value={tags} maxLength={300} placeholder="#work #weekly" onChange={(e) => setTags(e.target.value)} />
        </div>
        {add.isError && <Notice tone="error">{errorMessage(add.error)}</Notice>}
        <div className="row">
          <Button type="submit" variant="primary" disabled={!file} busy={add.isPending} busyLabel={t("Saving…")}>
            {t("Save to My files")}
          </Button>
          <Button onClick={() => navigate("/support/files")}>{t("Cancel")}</Button>
        </div>
      </form>
    </SupportFrame>
  );
}
