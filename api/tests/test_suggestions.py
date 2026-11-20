def _mentor(client, ruth):
    as_priya = {"Authorization": "Bearer priya"}
    client.get("/api/me", headers=as_priya)
    link = ruth.post("/api/mentor-links", json={"email": "priya@example.com"}).json()
    client.post(f"/api/mentor-links/{link['id']}/accept", headers=as_priya)
    return as_priya


def test_mentor_suggestion_add_and_undo(ruth, client, clock_at):
    clock_at("2026-10-22T10:00")
    as_priya = _mentor(client, ruth)
    sent = client.post(
        "/api/suggestions/sent",
        headers=as_priya,
        json={
            "studentId": "ruth",
            "title": "Sit in on the design review on Monday",
            "listId": "work",
            "day": "2026-10-26",
        },
    ).json()
    assert sent["fromName"] == "Priya"
    waiting = ruth.get("/api/suggestions").json()
    assert [(s["kind"], s["title"]) for s in waiting] == [("mentor", "Sit in on the design review on Monday")]
    answer = ruth.post(f"/api/suggestions/{sent['id']}/add").json()
    assert answer["task"]["day"] == "2026-10-26" and answer["task"]["source"] == "mentor"
    assert ruth.get("/api/suggestions").json() == []
    # Priya can see it was added.
    assert client.get("/api/suggestions/sent", headers=as_priya).json()[0]["status"] == "added"
    # Undo takes the task away again.
    ruth.post(f"/api/suggestions/{sent['id']}/undo")
    assert ruth.get(f"/api/tasks/{answer['task']['id']}").status_code == 404
    assert len(ruth.get("/api/suggestions").json()) == 1


def test_not_now_is_private(ruth, client, clock_at):
    clock_at("2026-10-22T10:00")
    as_priya = _mentor(client, ruth)
    sent = client.post(
        "/api/suggestions/sent", headers=as_priya, json={"studentId": "ruth", "title": "Read the style guide"}
    ).json()
    ruth.post(f"/api/suggestions/{sent['id']}/not-now")
    assert ruth.get("/api/suggestions").json() == []
    assert client.get("/api/suggestions/sent", headers=as_priya).json()[0]["status"] == "open"
    notice = next(n for n in ruth.get("/api/notices").json() if n["link"] == f"/tasks?suggestion={sent['id']}")
    assert notice["title"] == "Priya suggested: Read the style guide"
    # The link from Notifications shows it again.
    assert [s["id"] for s in ruth.get(f"/api/suggestions?include={sent['id']}").json()] == [sent["id"]]


def test_only_their_mentor_can_suggest(ruth, client):
    as_sam = {"Authorization": "Bearer sam"}
    client.get("/api/me", headers=as_sam)
    res = client.post("/api/suggestions/sent", headers=as_sam, json={"studentId": "ruth", "title": "Do my work"})
    assert res.status_code == 403


def test_boost_idea_from_calendar(ruth, store, clock_at):
    clock_at("2026-10-22T10:00")
    store.set(
        "users/ruth/events/google-abc",
        {
            "provider": "google",
            "title": "Mid-internship review",
            "start": "2026-11-03T14:00:00Z",
            "end": "2026-11-03T15:00:00Z",
        },
    )
    store.set(
        "users/ruth/events/google-def",
        {"provider": "google", "title": "Lunch", "start": "2026-10-23T16:00:00Z", "end": "2026-10-23T17:00:00Z"},
    )
    ideas = ruth.get("/api/suggestions").json()
    assert [(i["kind"], i["title"], i["minutes"], i["difficulty"]) for i in ideas] == [
        ("boost", "Write 3 questions for your mid-internship review (Nov 3)", 20, "easy")
    ]
    assert ideas[0]["reason"] == "because the review is on your calendar"
    added = ruth.post(f"/api/suggestions/{ideas[0]['id']}/add").json()
    assert added["task"]["listId"] == "work" and added["task"]["deadline"] == "2026-11-03T14:00:00Z"
    ruth.post(f"/api/suggestions/{ideas[0]['id']}/undo")
    ruth.post(f"/api/suggestions/{ideas[0]['id']}/not-now")
    # "No thanks" means never again, even after the next look at the calendar.
    assert ruth.get("/api/suggestions").json() == []


def test_boost_idea_in_french(ruth, store, clock_at):
    clock_at("2026-10-22T10:00")
    ruth.put("/api/me/preferences", json={"language": "fr"})
    store.set(
        "users/ruth/events/google-abc",
        {
            "provider": "google",
            "title": "Mid-internship review",
            "start": "2026-11-03T14:00:00Z",
            "end": "2026-11-03T15:00:00Z",
        },
    )
    assert (
        ruth.get("/api/suggestions").json()[0]["title"]
        == "Écrire 3 questions pour votre mid-internship review (3 nov.)"
    )
