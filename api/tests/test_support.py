import io
import zipfile


def _docx(paragraphs: list[tuple[str, bool]]) -> bytes:
    body = "".join(
        f"<w:p>{'<w:pPr><w:numPr/></w:pPr>' if listed else ''}<w:r><w:t>{text}</w:t></w:r></w:p>"
        for text, listed in paragraphs
    )
    xml = f'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>{body}</w:body></w:document>'
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("word/document.xml", xml)
    return buf.getvalue()


def _xlsx(rows: list[list[str]]) -> bytes:
    shared = [cell for row in rows for cell in row]
    ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    sst = f'<sst xmlns="{ns}">' + "".join(f"<si><t>{s}</t></si>" for s in shared) + "</sst>"
    cells, i = [], 0
    for r, row in enumerate(rows, start=1):
        cs = []
        for c, _ in enumerate(row):
            cs.append(f'<c r="{chr(65 + c)}{r}" t="s"><v>{i}</v></c>')
            i += 1
        cells.append(f'<row r="{r}">{"".join(cs)}</row>')
    sheet = f'<worksheet xmlns="{ns}"><sheetData>{"".join(cells)}</sheetData></worksheet>'
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("xl/sharedStrings.xml", sst)
        z.writestr("xl/worksheets/sheet1.xml", sheet)
    return buf.getvalue()


def test_my_files_upload_preview_and_delete(ruth):
    data = _docx([("When someone asks me to take on more", False), ("Thanks for thinking of me.", True)])
    f = ruth.post(
        "/api/support/files",
        data={"name": "Script: saying no", "kind": "script", "tags": "#work, #Scripts"},
        files={"file": ("saying-no.docx", data, "application/octet-stream")},
    ).json()
    assert (f["name"], f["kind"], f["typeName"], f["tags"]) == (
        "Script: saying no",
        "script",
        "Word file",
        ["work", "scripts"],
    )
    p = ruth.get(f"/api/support/files/{f['id']}/preview").json()
    assert p["kind"] == "blocks" and p["blocks"] == [
        {"type": "p", "text": "When someone asks me to take on more"},
        {"type": "li", "text": "Thanks for thinking of me."},
    ]
    sheet = ruth.post(
        "/api/support/files",
        data={"kind": "project"},
        files={
            "file": (
                "Client project timeline.xlsx",
                _xlsx([["Step", "Owner"], ["Client demo", "Ruth"]]),
                "application/octet-stream",
            )
        },
    ).json()
    assert sheet["name"] == "Client project timeline"
    assert ruth.get(f"/api/support/files/{sheet['id']}/preview").json()["rows"] == [
        ["Step", "Owner"],
        ["Client demo", "Ruth"],
    ]
    starred = ruth.patch(f"/api/support/files/{sheet['id']}", json={"starred": True}).json()
    assert starred["starred"] and [x["id"] for x in ruth.get("/api/support/files").json()][0] == sheet["id"]
    down = ruth.get(f"/api/support/files/{f['id']}/download")
    assert down.content == data and "attachment" in down.headers["content-disposition"]
    assert (
        ruth.post("/api/support/files", files={"file": ("run.exe", b"MZ", "application/octet-stream")}).status_code
        == 400
    )
    assert ruth.delete(f"/api/support/files/{f['id']}").status_code == 204
    assert ruth.get(f"/api/support/files/{f['id']}").status_code == 404


def test_broken_file_has_no_preview(ruth):
    f = ruth.post("/api/support/files", files={"file": ("notes.docx", b"not a zip", "application/octet-stream")}).json()
    assert ruth.get(f"/api/support/files/{f['id']}/preview").json()["kind"] == "none"


def test_ask_for_help_goes_to_the_support_team(ruth, store, monkeypatch):
    from boost.config import get_settings
    from boost.jobs import mail

    sent = []
    monkeypatch.setattr(mail, "send", lambda to, subject, text, **kw: sent.append((to, subject, text, kw)) or True)
    monkeypatch.setattr(get_settings(), "support_email", "help@boost.example")
    res = ruth.post(
        "/api/support/requests",
        json={
            "area": "meetings",
            "summary": "  Upload   stops at 90% ",
            "details": "The progress bar stops and nothing happens.",
            "tried": "Uploading a 40 minute MP3",
            "page": "/meetings",
            "device": "Chrome 140 on Windows",
        },
    )
    assert res.status_code == 201
    req = res.json()
    assert req["summary"] == "Upload stops at 90%" and req["status"] == "sent"
    assert req["reference"].startswith("B-") and len(req["reference"]) == 7

    to, subject, text, kw = sent[0]
    assert to == "help@boost.example" and subject == f"[Boost support] {req['reference']}: Upload stops at 90%"
    assert "Part of Boost: Meetings and recordings" in text and "Browser: Chrome 140 on Windows" in text
    assert kw["reply_to"] == "ruth@example.com" and kw["footer"] is False

    # Saved for the team too, with the description encrypted.
    doc = store.query("supportRequests")[0]
    assert doc["studentId"] == "ruth" and doc["details"].startswith("enc1:")
    assert [r["id"] for r in ruth.get("/api/support/requests").json()] == [req["id"]]


def test_ask_for_help_checks_the_form_and_works_without_email(ruth, client, monkeypatch):
    from boost.jobs import mail

    sent = []
    monkeypatch.setattr(mail, "send", lambda *a, **kw: sent.append(a) or True)
    bad = ruth.post("/api/support/requests", json={"summary": "   ", "details": "x"})
    assert bad.status_code == 422
    assert ruth.post("/api/support/requests", json={"summary": "Broken", "details": "  "}).status_code == 422
    ok = ruth.post("/api/support/requests", json={"summary": "Calendar won't load", "details": "Blank page"})
    assert ok.status_code == 201 and ok.json()["area"] == "other"
    assert sent == []  # no SUPPORT_EMAIL here: saved, not emailed
    # Each person only sees their own requests.
    assert client.get("/api/support/requests", headers={"Authorization": "Bearer sam"}).json() == []


def test_old_help_and_learning_addresses_are_gone(ruth):
    for method, path in [
        ("post", "/api/support/help"),
        ("get", "/api/support/sessions"),
        ("get", "/api/support/progress"),
        ("get", "/api/support/offers"),
        ("get", "/api/support/energy"),
    ]:
        assert getattr(ruth, method)(path).status_code in (404, 405), path


def test_any_file_name_downloads(ruth):
    """Curly apostrophes, Hindi and emoji in a name used to break the download (headers are Latin-1 only)."""
    from urllib.parse import unquote

    for name in ("Ruth’s plan.txt", "नोट्स.txt", "📅 week plan.txt", 'say "hi"; ok.txt'):
        f = ruth.post("/api/support/files", files={"file": (name, b"hello", "text/plain")}).json()
        for inline in ("false", "true"):
            down = ruth.get(f"/api/support/files/{f['id']}/download", params={"inline": inline})
            assert down.status_code == 200 and down.content == b"hello"
            header = down.headers["content-disposition"]
            header.encode("latin-1")
            assert header.startswith("inline;" if inline == "true" else "attachment;")
            assert unquote(header.split("filename*=UTF-8''")[1]) == f["original"]
    from boost.files.names import plain_name

    assert plain_name("Ruth’s plan.pdf") == "Ruth's plan.pdf"
    assert plain_name("नोट्स.pdf") == "file.pdf"
    assert plain_name("📅 week.docx") == "week.docx"


def test_empty_values_never_break_my_files(ruth, store):
    f = ruth.post("/api/support/files", files={"file": ("plan.txt", b"x", "text/plain")}).json()
    path = f"/api/support/files/{f['id']}"
    # Empty values are ignored, not saved.
    same = ruth.patch(path, json={"name": None, "kind": None, "tags": None, "starred": None})
    assert same.status_code == 200 and same.json()["name"] == "plan" and same.json()["kind"] == "other"
    assert ruth.patch(path, json={"name": "   "}).status_code == 422
    # Rename, kind and tags from the screen.
    change = {"name": " Morning  routine ", "kind": "routine", "tags": ["#Work", "weekly", "work"]}
    changed = ruth.patch(path, json=change).json()
    assert changed["name"] == "Morning routine"
    assert changed["kind"] == "routine" and changed["tags"] == ["work", "weekly"]
    # A file saved earlier with empty values still lists and opens.
    store.update(f"users/ruth/files/{f['id']}", {"name": None, "kind": None, "tags": None, "starred": None})
    listed = ruth.get("/api/support/files")
    assert listed.status_code == 200 and listed.json()[0]["name"] == "plan" and listed.json()[0]["tags"] == []
    assert ruth.get(path).status_code == 200


def test_help_request_says_when_it_was_not_emailed(ruth, monkeypatch, clock_at):
    from boost.config import get_settings
    from boost.jobs import mail

    body = {"area": "files", "summary": "Download fails", "details": "The file with an emoji won't open."}
    clock_at("2026-10-22T10:00")
    saved = ruth.post("/api/support/requests", json=body).json()
    assert saved["emailed"] is False and saved["reference"].startswith("B-")
    settings = get_settings()
    monkeypatch.setattr(settings, "support_email", "help@example.org")
    monkeypatch.setattr(settings, "smtp_host", "smtp.example.org")
    monkeypatch.setattr(settings, "mail_from", "Boost <boost@example.org>")
    sent: list = []
    monkeypatch.setattr(mail, "send", lambda to, subject, text, **kw: sent.append((to, subject)) or True)
    clock_at("2026-10-22T10:05")
    assert ruth.post("/api/support/requests", json=body).json()["emailed"] is True
    assert sent and sent[0][0] == "help@example.org"
    assert [r["emailed"] for r in ruth.get("/api/support/requests").json()] == [True, False]
