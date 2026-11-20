def test_invite_accept_and_end(ruth, client, store):
    as_priya = {"Authorization": "Bearer priya"}
    client.get("/api/me", headers=as_priya)  # Priya has signed in once
    link = ruth.post("/api/mentor-links", json={"email": "Priya@example.com"}).json()
    assert link["status"] == "pending" and link["mentorName"] == "Priya"
    assert ruth.post("/api/mentor-links", json={"email": "sam@example.com"}).status_code == 400

    # Priya sees the request (and a notice), and accepts.
    assert client.get("/api/notices", headers=as_priya).json()[0]["title"] == "Ruth asked you to be their mentor"
    mine = client.get("/api/mentor-links", headers=as_priya).json()
    assert [m["studentName"] for m in mine] == ["Ruth"]
    accepted = client.post(f"/api/mentor-links/{link['id']}/accept", headers=as_priya).json()
    assert accepted["status"] == "active"
    assert client.get("/api/me", headers=as_priya).json()["role"] == "mentor"
    assert ruth.get("/api/me").json()["mentor"]["name"] == "Priya"

    # Someone else can't accept or end it.
    as_sam = {"Authorization": "Bearer sam"}
    assert client.post(f"/api/mentor-links/{link['id']}/accept", headers=as_sam).status_code == 403
    assert client.delete(f"/api/mentor-links/{link['id']}", headers=as_sam).status_code == 403

    assert ruth.delete(f"/api/mentor-links/{link['id']}").status_code == 204
    assert ruth.get("/api/me").json()["mentor"] is None


def test_cannot_invite_yourself(ruth):
    assert ruth.post("/api/mentor-links", json={"email": "ruth@example.com"}).status_code == 400


def test_the_invite_is_emailed_with_a_link_to_accept(ruth, client, monkeypatch):
    from boost.jobs import mail

    sent = []
    monkeypatch.setattr(
        mail, "send", lambda to, subject, text, link=None, **kw: sent.append((to, subject, text, link, kw)) or True
    )
    link = ruth.post("/api/mentor-links", json={"email": "Sam@Example.com"}).json()
    assert link["emailed"] is True
    to, subject, text, page, kw = sent[0]
    assert to == "sam@example.com" and subject == "Ruth asked you to be their mentor in Boost"
    assert "sign in to Boost with this email address (sam@example.com)" in text
    assert page == "/mentor/requests" and kw["footer"] is False
    # The list doesn't say "emailed": it is only about the invite just sent.
    assert ruth.get("/api/mentor-links").json()[0]["emailed"] is None


def test_without_email_set_up_the_invite_still_saves(ruth):
    link = ruth.post("/api/mentor-links", json={"email": "sam@example.com"}).json()
    assert link["status"] == "pending" and link["emailed"] is False


def test_a_mentor_who_reads_french_gets_it_in_french(ruth, client, monkeypatch):
    from boost.jobs import mail

    as_priya = {"Authorization": "Bearer priya"}
    prefs = client.get("/api/me", headers=as_priya).json()["preferences"]
    assert client.put("/api/me/preferences", headers=as_priya, json={**prefs, "language": "fr"}).status_code == 200
    sent = []
    monkeypatch.setattr(mail, "send", lambda to, subject, text, link=None, **kw: sent.append((subject, kw)) or True)
    ruth.post("/api/mentor-links", json={"email": "priya@example.com"})
    assert sent[0][0] == "Ruth t'a demandé d'être son mentor dans Boost" and sent[0][1]["language"] == "fr"


def test_an_invited_person_who_makes_an_account_later_sees_the_request(ruth, client):
    link = ruth.post("/api/mentor-links", json={"email": "sam@example.com"}).json()
    as_sam = {"Authorization": "Bearer sam"}
    client.get("/api/me", headers=as_sam)  # Sam signs in for the first time
    notices = client.get("/api/notices", headers=as_sam).json()
    assert [(n["title"], n["link"]) for n in notices] == [("Ruth asked you to be their mentor", "/mentor/requests")]
    # Signing in again doesn't add it twice.
    client.get("/api/me", headers=as_sam)
    assert len(client.get("/api/notices", headers=as_sam).json()) == 1
    # Sam says no thanks: the request is gone for both.
    assert client.delete(f"/api/mentor-links/{link['id']}", headers=as_sam).status_code == 204
    assert ruth.get("/api/mentor-links").json() == []
