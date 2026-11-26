from boost.common.clock import add_days


def today(client) -> str:
    return client.get("/api/tasks/summary").json()["today"]


def test_built_in_lists(ruth):
    names = [x["name"] for x in ruth.get("/api/lists").json()]
    assert names == ["Work", "School", "Personal", "Health"]


def test_add_rename_and_remove_list(ruth):
    new = ruth.post("/api/lists", json={"name": "  Side   project ", "colour": "school"}).json()
    assert new["name"] == "Side project"
    task = ruth.post("/api/tasks", json={"title": "Sketch logo", "listId": new["id"]}).json()
    assert ruth.patch(f"/api/lists/{new['id']}", json={"name": "Portfolio"}).json()["name"] == "Portfolio"
    assert ruth.delete(f"/api/lists/{new['id']}").status_code == 204
    assert ruth.get(f"/api/tasks/{task['id']}").json()["listId"] is None


def test_remove_list_with_its_tasks(ruth):
    new = ruth.post("/api/lists", json={"name": "Old project", "colour": "work"}).json()
    gone = ruth.post("/api/tasks", json={"title": "Draft the outline", "listId": new["id"]}).json()
    kept = ruth.post("/api/tasks", json={"title": "Book a room", "listId": "work"}).json()
    assert ruth.delete(f"/api/lists/{new['id']}", params={"withTasks": "true"}).status_code == 204
    assert ruth.get(f"/api/tasks/{gone['id']}").status_code == 404
    assert ruth.get(f"/api/tasks/{kept['id']}").json()["listId"] == "work"


def test_deleted_starting_lists_stay_deleted(ruth):
    for list_id in ("work", "school", "personal", "health"):
        assert ruth.delete(f"/api/lists/{list_id}").status_code == 204
    assert ruth.get("/api/lists").json() == []
    assert ruth.delete("/api/lists/work").status_code == 404


def test_delete_task(ruth):
    task = ruth.post("/api/tasks", json={"title": "Old reminder"}).json()
    assert ruth.delete(f"/api/tasks/{task['id']}").status_code == 204
    assert ruth.get(f"/api/tasks/{task['id']}").status_code == 404
    assert ruth.delete(f"/api/tasks/{task['id']}").status_code == 404


def test_quick_add_goes_to_inbox(ruth):
    task = ruth.post("/api/tasks", json={"title": "Ask IT for a second monitor"}).json()
    assert task["when"] == "inbox" and task["day"] is None
    inbox = ruth.get("/api/tasks", params={"view": "inbox"}).json()
    assert [t["title"] for t in inbox] == ["Ask IT for a second monitor"]
    assert ruth.get("/api/tasks/summary").json()["views"]["inbox"] == 1


def test_task_with_everything(ruth):
    day = today(ruth)
    body = {
        "title": "Reply to client email about the timeline",
        "listId": "work",
        "day": day,
        "startMinute": 600,
        "minutes": 45,
        "priority": "high",
        "difficulty": "easy",
        "tags": ["#Client", "email", "client"],
        "colour": "work",
        "icon": "envelope",
        "notes": "The client asked if the launch can move to November 12.",
        "deadline": f"{add_days(day, 1)}T13:00:00Z",
        "reminders": [60, 1440],
        "emailReminders": True,
        "steps": [
            {"title": "Read the email", "minutes": 5, "difficulty": "easy"},
            {"title": "Draft a reply", "minutes": 20},
        ],
    }
    task = ruth.post("/api/tasks", json=body).json()
    assert task["when"] == "timed"
    assert task["tags"] == ["client", "email"]
    assert task["reminders"] == [1440, 60]
    assert task["notes"].startswith("The client")
    assert len(task["steps"]) == 2


def test_notes_are_encrypted_at_rest(ruth, store):
    task = ruth.post("/api/tasks", json={"title": "Private", "notes": "my secret note"}).json()
    raw = store.get(f"users/ruth/tasks/{task['id']}")
    assert raw["notes"].startswith("enc1:") and "secret" not in raw["notes"]
    assert ruth.get(f"/api/tasks/{task['id']}").json()["notes"] == "my secret note"


def test_timed_needs_day_and_time(ruth):
    res = ruth.post("/api/tasks", json={"title": "X", "when": "timed", "day": today(ruth)})
    assert res.status_code == 400
    assert "start time" in res.json()["error"]["message"]


def test_steps_add_tick_reorder_remove(ruth):
    task = ruth.post("/api/tasks", json={"title": "Prepare demo"}).json()
    task = ruth.post(
        f"/api/tasks/{task['id']}/steps", json={"steps": [{"title": "A"}, {"title": "B"}, {"title": "C"}]}
    ).json()
    ids = [s["id"] for s in task["steps"]]
    task = ruth.patch(f"/api/tasks/{task['id']}/steps/{ids[0]}", json={"done": True}).json()
    assert task["steps"][0]["done"] is True
    assert task["status"] == "doing"  # ticking a step starts the task
    task = ruth.post(f"/api/tasks/{task['id']}/steps/order", json={"ids": list(reversed(ids))}).json()
    assert [s["title"] for s in task["steps"]] == ["C", "B", "A"]
    task = ruth.delete(f"/api/tasks/{task['id']}/steps/{ids[1]}").json()
    assert [s["title"] for s in task["steps"]] == ["C", "A"]


def test_minutes_from_steps(ruth):
    task = ruth.post(
        "/api/tasks", json={"title": "T", "steps": [{"title": "a", "minutes": 5}, {"title": "b", "minutes": 10}]}
    ).json()
    day = today(ruth)
    ruth.patch(f"/api/tasks/{task['id']}", json={"day": day})
    plan = ruth.get("/api/plans/today").json()
    assert [b["minutes"] for b in plan["blocks"] if b["kind"] == "task"] == [15]


def test_views(ruth):
    day = today(ruth)
    ruth.post("/api/tasks", json={"title": "today", "day": day})
    ruth.post("/api/tasks", json={"title": "later", "day": add_days(day, 3)})
    ruth.post("/api/tasks", json={"title": "flexible", "when": "anytime"})
    ruth.post("/api/tasks", json={"title": "inbox"})
    names = lambda view: [t["title"] for t in ruth.get("/api/tasks", params={"view": view}).json()]  # noqa: E731
    assert names("today") == ["today", "flexible"]
    assert names("upcoming") == ["later"]
    assert names("anytime") == ["flexible"]
    assert names("inbox") == ["inbox"]


def test_done_and_let_go(ruth):
    task = ruth.post("/api/tasks", json={"title": "Read module 3"}).json()
    done = ruth.patch(f"/api/tasks/{task['id']}", json={"status": "done"}).json()["task"]
    assert done["doneAt"]
    ruth.patch(f"/api/tasks/{task['id']}", json={"status": "letGo"})
    assert ruth.get("/api/tasks", params={"view": "letGo"}).json()[0]["id"] == task["id"]
    assert ruth.get("/api/tasks", params={"view": "inbox"}).json() == []


def test_repeating_task_creates_next(ruth):
    day = today(ruth)
    task = ruth.post("/api/tasks", json={"title": "Stand-up notes", "day": day, "repeat": {"rule": "daily"}}).json()
    result = ruth.patch(f"/api/tasks/{task['id']}", json={"status": "done"}).json()
    assert result["next"]["day"] == add_days(day, 1)
    assert result["next"]["status"] == "todo"
    assert result["next"]["repeat"]["rule"] == "daily"


def test_gentle_rollover(ruth, store):
    day = today(ruth)
    ruth.get("/api/me")
    old = ruth.post("/api/tasks", json={"title": "Unfinished", "day": day, "startMinute": 1439}).json()
    done = ruth.post("/api/tasks", json={"title": "Finished", "day": day}).json()
    ruth.patch(f"/api/tasks/{done['id']}", json={"status": "done"})
    # Two days pass.
    store.update(f"users/ruth/tasks/{old['id']}", {"day": add_days(day, -2), "startMinute": 600})
    store.update(f"users/ruth/tasks/{done['id']}", {"day": add_days(day, -1)})
    store.update("users/ruth", {"rolledForwardOn": None})
    moved = ruth.get(f"/api/tasks/{old['id']}").json()
    assert moved["day"] == add_days(day, -2)  # nothing moves until a view is opened
    titles = [t["title"] for t in ruth.get("/api/tasks", params={"view": "today"}).json()]
    assert titles == ["Unfinished"]
    moved = ruth.get(f"/api/tasks/{old['id']}").json()
    assert moved["day"] == day
    assert moved["movedFrom"] == add_days(day, -2)
    assert moved["when"] == "allDay"
    assert ruth.get(f"/api/tasks/{done['id']}").json()["day"] == add_days(day, -1)


def test_reorder(ruth):
    a = ruth.post("/api/tasks", json={"title": "a"}).json()
    b = ruth.post("/api/tasks", json={"title": "b"}).json()
    ruth.post("/api/tasks/order", json={"ids": [b["id"], a["id"]]})
    assert [t["title"] for t in ruth.get("/api/tasks", params={"view": "inbox"}).json()] == ["b", "a"]


def test_cannot_see_someone_elses_task(client):
    from conftest import as_user

    task = as_user(client, "ruth").post("/api/tasks", json={"title": "mine"}).json()
    other = as_user(client, "sam")
    assert other.get(f"/api/tasks/{task['id']}").status_code == 404


def test_repeating_task_ticked_twice_makes_one_copy(ruth):
    day = today(ruth)
    task = ruth.post("/api/tasks", json={"title": "Stand-up notes", "day": day, "repeat": {"rule": "daily"}}).json()
    path = f"/api/tasks/{task['id']}"
    first = ruth.patch(path, json={"status": "done"}).json()["next"]
    # Un-ticking takes the copy back; ticking again adds one copy, never two.
    ruth.patch(path, json={"status": "todo"})
    assert ruth.get(f"/api/tasks/{first['id']}").status_code == 404
    again = ruth.patch(path, json={"status": "done"}).json()["next"]
    ruth.patch(path, json={"status": "todo"})
    ruth.patch(path, json={"status": "done"})
    copies = [t for t in ruth.get("/api/tasks", params={"view": "all"}).json() if t["title"] == "Stand-up notes"]
    assert len([t for t in copies if t["day"] == add_days(day, 1)]) == 1
    assert again["day"] == add_days(day, 1)
    # A copy already started stays when the first one is un-ticked, and is used again when it is ticked.
    nxt = [t for t in copies if t["day"] == add_days(day, 1)][0]
    ruth.patch(f"/api/tasks/{nxt['id']}", json={"status": "doing"})
    ruth.patch(path, json={"status": "todo"})
    assert ruth.get(f"/api/tasks/{nxt['id']}").json()["status"] == "doing"
    assert ruth.patch(path, json={"status": "done"}).json()["next"]["id"] == nxt["id"]
    copies = [t for t in ruth.get("/api/tasks", params={"view": "all"}).json() if t["title"] == "Stand-up notes"]
    assert len(copies) == 2


def test_empty_values_never_break_tasks(ruth, store):
    day = today(ruth)
    task = ruth.post("/api/tasks", json={"title": "Write notes", "day": day, "steps": [{"title": "Open"}]}).json()
    path = f"/api/tasks/{task['id']}"
    step = task["steps"][0]["id"]
    # null for a field that can't be empty changes nothing; the rest can be cleared.
    body = {
        "title": None,
        "when": None,
        "priority": None,
        "status": None,
        "tags": None,
        "repeat": None,
        "reminders": None,
        "emailReminders": None,
        "minutes": None,
        "notes": None,
    }
    changed = ruth.patch(path, json=body).json()["task"]
    assert changed["title"] == "Write notes" and changed["priority"] == "medium" and changed["tags"] == []
    assert ruth.patch(path, json={"title": "  "}).status_code == 422
    assert ruth.patch(f"{path}/steps/{step}", json={"title": None, "done": None}).json()["steps"][0]["title"] == "Open"
    assert ruth.patch(f"{path}/steps/{step}", json={"title": " "}).status_code == 422
    assert ruth.patch("/api/lists/work", json={"name": None, "colour": None}).json()["name"] == "Work"
    assert ruth.patch("/api/lists/work", json={"name": "  "}).status_code == 422
    # Tasks, lists and steps saved earlier with empty values still show in Tasks and on the calendar.
    store.update(
        f"users/ruth/tasks/{task['id']}",
        {
            "title": None,
            "priority": None,
            "status": None,
            "tags": None,
            "repeat": None,
            "reminders": None,
            "emailReminders": None,
            "when": None,
            "order": None,
            "source": None,
            "updatedAt": None,
            "steps": [{"id": None, "title": None, "done": None}, None],
        },
    )
    store.update("users/ruth/lists/work", {"name": None, "colour": None, "order": None})
    shown = ruth.get(path).json()
    assert shown["title"] == "Untitled task" and shown["steps"][0]["title"] == "Untitled step"
    assert ruth.get("/api/tasks", params={"view": "all"}).status_code == 200
    assert ruth.get("/api/tasks/summary").status_code == 200
    assert ruth.get("/api/calendar", params={"start": day, "days": 7}).status_code == 200
    assert ruth.get("/api/plans/today").status_code == 200
    assert "Untitled list" in [x["name"] for x in ruth.get("/api/lists").json()]
    assert ruth.patch(f"{path}/steps/{shown['steps'][0]['id']}", json={"done": True}).status_code == 200


def test_a_day_that_has_gone_by(ruth, store):
    day = today(ruth)
    task = ruth.post("/api/tasks", json={"title": "Book the room", "day": add_days(day, 1)}).json()
    path = f"/api/tasks/{task['id']}"
    res = ruth.patch(path, json={"day": add_days(day, -1), "when": "allDay"})
    assert res.status_code == 400 and res.json()["error"]["code"] == "past_day"
    # Brought in with an old day (a reminder, a meeting): it lands on today, never lost.
    old = ruth.post("/api/tasks", json={"title": "Send the form", "day": add_days(day, -3)}).json()
    assert old["day"] == day and old["movedFrom"] == add_days(day, -3)
    # A finished task from an earlier day brought back comes to today too.
    done = ruth.post("/api/tasks", json={"title": "Pay the fee", "day": day}).json()
    ruth.patch(f"/api/tasks/{done['id']}", json={"status": "done"})
    store.update(f"users/ruth/tasks/{done['id']}", {"day": add_days(day, -2)})
    back = ruth.patch(f"/api/tasks/{done['id']}", json={"status": "todo"}).json()["task"]
    assert back["day"] == day and back["movedFrom"] == add_days(day, -2)
    titles = [t["title"] for t in ruth.get("/api/tasks", params={"view": "today"}).json()]
    assert "Send the form" in titles and "Pay the fee" in titles
