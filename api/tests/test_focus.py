import pytest

from boost.focus.service import Focus
from boost.jobs.runner import run_all
from boost.store.base import AlreadyExists

WATCH = {"X-Boost-Watcher": "focus:tab-one"}


@pytest.fixture
def day_plan(ruth, clock_at):
    clock_at("2026-10-22T09:55")
    reply = ruth.post(
        "/api/tasks",
        json={
            "title": "Reply to client email about the timeline",
            "listId": "work",
            "minutes": 45,
            "steps": [
                {"title": "Read the email carefully"},
                {"title": "Check the project timeline"},
                {"title": "Draft a clear, short reply"},
                {"title": "Read for tone, then send"},
            ],
        },
    ).json()
    priya = ruth.post(
        "/api/tasks", json={"title": "Reply to Priya about staging access", "listId": "work", "minutes": 10}
    ).json()
    plan = ruth.put(
        "/api/plans/today", json={"taskIds": [reply["id"], priya["id"]], "start": 600, "finish": 1020, "buffer": 5}
    ).json()
    assert [b["start"] for b in plan["blocks"] if b["kind"] == "task"] == [600, 650]
    return reply, priya


def started(ruth, task_id):
    return ruth.post("/api/focus/auto-start", json={"taskId": task_id}, headers=WATCH).json()


def test_time_to_start_and_starting_by_itself(ruth, clock_at, day_plan, store):
    reply, priya = day_plan
    clock_at("2026-10-22T10:02")
    store.reset_counts()
    state = ruth.get("/api/focus").json()
    # Reading never starts anything: the website starts it only while the student is using Boost.
    assert store.writes == 0
    assert state["current"] is None and state["due"]["taskId"] == reply["id"] and state["autoStart"] is True
    assert ruth.post("/api/focus/auto-start", json={"taskId": priya["id"]}).json()["current"] is None
    state = started(ruth, reply["id"])
    current = state["current"]
    assert current["taskId"] == reply["id"] and current["startedHow"] == "auto"
    assert current["startedAt"] == "2026-10-22T14:02:00Z" and current["id"] == f"t-2026-10-22-{reply['id']}-1"
    assert current["plannedMinutes"] == 45 and current["stepCount"] == 4 and current["stepIndex"] == 0
    assert state["next"]["title"] == "Reply to Priya about staging access" and state["next"]["start"] == 650
    assert state["headsUp"] is False and state["due"] is None
    # Paused on purpose: the next planned task is offered, but never starts by itself.
    paused = ruth.post("/api/focus/pause").json()
    assert paused["current"]["state"] == "paused" and paused["current"]["pauseReason"] == "you"
    clock_at("2026-10-22T10:51")
    assert ruth.get("/api/focus").json()["due"]["taskId"] == priya["id"]
    assert ruth.post("/api/focus/auto-start", json={"taskId": priya["id"]}).json()["current"]["taskId"] == reply["id"]


def test_not_now_is_not_offered_again_today(ruth, clock_at, day_plan):
    reply, _ = day_plan
    clock_at("2026-10-22T10:03")
    assert ruth.post("/api/focus/not-now", json={"taskId": reply["id"]}).json()["due"] is None
    assert ruth.get("/api/focus").json()["due"] is None
    # Turned off in Focus settings: the card still shows, but nothing starts by itself.
    ruth.put("/api/me/focus", json={"autoStart": False, "autoNext": True, "headsUp": 5, "floating": False})
    clock_at("2026-10-22T10:51")
    state = ruth.get("/api/focus").json()
    assert state["due"]["title"].startswith("Reply to Priya") and state["autoStart"] is False
    assert ruth.post("/api/focus/auto-start", json={"taskId": state["due"]["taskId"]}).json()["current"] is None


def test_two_quick_starts_make_one_timer(ruth, clock_at, day_plan, store):
    reply, _ = day_plan
    clock_at("2026-10-22T10:02")
    first = ruth.post("/api/focus/start", json={"taskId": reply["id"]}, headers=WATCH).json()
    second = ruth.post("/api/focus/start", json={"taskId": reply["id"]}, headers=WATCH).json()
    assert first["current"]["id"] == second["current"]["id"]
    assert len(store.query("users/ruth/focusSessions")) == 1
    # Two requests that both looked before either saved: the second can't make another one.
    late = Focus(store, "ruth", store.get("users/ruth"))
    with pytest.raises(AlreadyExists):
        late._create(reply["id"], reply["title"], 45, "manual")
    assert len(store.query("users/ruth/focusSessions")) == 1


def test_heads_up_extend_undo_and_no_limit(ruth, clock_at, day_plan):
    reply, _ = day_plan
    clock_at("2026-10-22T10:02")
    started(ruth, reply["id"])
    clock_at("2026-10-22T10:46")
    state = ruth.get("/api/focus").json()
    assert state["headsUp"] is True and state["next"]["minutesAway"] == 4

    extended = ruth.post("/api/focus/extend", json={"minutes": 5}).json()
    assert extended["current"]["extraMinutes"] == 5
    assert extended["change"]["message"] == 'Added 5 minutes. "Reply to Priya about staging access" moved to 10:55 AM.'
    undone = ruth.post(f"/api/focus/undo/{extended['change']['id']}").json()
    assert undone["current"]["extraMinutes"] == 0 and undone["next"]["start"] == 650

    # Extra time has no limit: +15, then more, then any number of minutes.
    ruth.post("/api/focus/extend", json={"minutes": 15})
    state = ruth.get("/api/focus").json()
    assert state["current"]["canExtend"] is True
    assert ruth.post("/api/focus/extend", json={"minutes": 5}).status_code == 200
    custom = ruth.post("/api/focus/extend", json={"minutes": 40}).json()
    assert custom["current"]["extraMinutes"] == 60
    assert ruth.post("/api/focus/extend", json={"minutes": 241}).status_code == 422
    moved = ruth.post("/api/focus/move-next").json()
    assert moved["current"]["canExtend"] is True
    assert "moved to" in moved["change"]["message"]

    ruth.post("/api/focus/dismiss-heads-up")
    assert ruth.get("/api/focus").json()["headsUp"] is False


def test_steps_finish_and_break(ruth, clock_at, day_plan):
    reply, priya = day_plan
    clock_at("2026-10-22T10:02")
    started(ruth, reply["id"])
    for expected in (1, 2, 3):
        assert ruth.post("/api/focus/next-step").json()["current"]["stepIndex"] == expected
    clock_at("2026-10-22T10:40")
    state = ruth.post("/api/focus/next-step").json()
    assert state["current"] is None
    assert ruth.get(f"/api/tasks/{reply['id']}").json()["status"] == "done"
    assert state["rest"]["minutes"] == 5 and state["rest"]["finishedTitle"].startswith("Reply to client")
    assert state["rest"]["next"]["taskId"] == priya["id"]

    more = ruth.post("/api/focus/break/more", json={"minutes": 5}).json()
    assert more["rest"]["minutes"] == 10
    now = ruth.post("/api/focus/break/start-now").json()
    assert now["rest"] is None and now["current"]["taskId"] == priya["id"]
    assert now["current"]["startedHow"] == "manual"


def test_breaks_end_on_the_server(ruth, clock_at, day_plan, store):
    reply, priya = day_plan
    clock_at("2026-10-22T10:02")
    started(ruth, reply["id"])
    clock_at("2026-10-22T10:40")
    assert ruth.post("/api/focus/finish", json={"outcome": "early"}).json()["rest"]["minutes"] == 5
    # The break page was closed: a break past its time disappears by itself after two minutes.
    clock_at("2026-10-22T10:47:30")
    store.reset_counts()
    assert ruth.get("/api/focus").json()["rest"] is None
    assert store.writes == 0
    # Starting the next task by itself happens only right after a break, from the break page.
    assert ruth.post("/api/focus/break/end", json={"startNext": True}).json()["current"] is None
    plan = ruth.get("/api/plans/today").json()
    assert [(b["start"], b["end"]) for b in plan["blocks"] if b["key"].startswith("took-")] == [(640, 645)]
    clock_at("2026-10-22T10:50")
    assert ruth.get("/api/focus").json()["due"]["taskId"] == priya["id"]


def test_next_task_starts_right_after_the_break(ruth, clock_at, day_plan):
    reply, priya = day_plan
    clock_at("2026-10-22T10:02")
    started(ruth, reply["id"])
    clock_at("2026-10-22T10:40")
    ruth.post("/api/focus/finish", json={"outcome": "done"})
    clock_at("2026-10-22T10:44")
    early = ruth.post("/api/focus/break/end", json={"startNext": True}).json()
    assert early["current"] is None and early["rest"]["minutes"] == 5  # not over yet
    # Opened again long after: the break is gone, and nothing starts by itself.
    clock_at("2026-10-22T10:48")
    late = ruth.post("/api/focus/break/end", json={"startNext": True}, headers=WATCH).json()
    assert late["rest"] is None and late["current"] is None


def test_break_page_starts_the_next_task(ruth, clock_at, day_plan):
    reply, priya = day_plan
    clock_at("2026-10-22T10:02")
    started(ruth, reply["id"])
    clock_at("2026-10-22T10:40")
    ruth.post("/api/focus/finish", json={"outcome": "done"})
    clock_at("2026-10-22T10:45:01")
    state = ruth.post("/api/focus/break/end", json={"startNext": True}, headers=WATCH).json()
    assert state["rest"] is None and state["current"]["taskId"] == priya["id"]
    assert state["current"]["startedHow"] == "auto"


def test_stop_asks_and_stop_for_now(ruth, clock_at, day_plan):
    reply, priya = day_plan
    clock_at("2026-10-22T10:02")
    started(ruth, reply["id"])
    clock_at("2026-10-22T10:12")
    # "Stop for now": set aside with its time, carried on later.
    aside = ruth.post("/api/focus/aside").json()
    assert aside["current"] is None and [a["title"] for a in aside["aside"]] == [reply["title"]]
    assert aside["aside"][0]["state"] == "aside" and aside["aside"][0]["elapsedSeconds"] == 600
    assert ruth.get(f"/api/tasks/{reply['id']}").json()["status"] == "doing"
    clock_at("2026-10-22T11:00")
    back = ruth.post("/api/focus/resume", json={"id": aside["aside"][0]["id"]}, headers=WATCH).json()
    assert back["current"]["state"] == "running" and back["current"]["elapsedSeconds"] == 600 and back["aside"] == []
    # "No, stop it": the timer closes and the task stays open. Starting it again carries on the
    # same timer, with the time kept: never two timers for one task on one day.
    clock_at("2026-10-22T11:05")
    stopped = ruth.post("/api/focus/finish", json={"outcome": "stopped"}).json()
    assert stopped["current"] is None and stopped["rest"] is None
    assert ruth.get(f"/api/tasks/{reply['id']}").json()["status"] == "doing"
    clock_at("2026-10-22T13:00")
    again = ruth.post("/api/focus/start", json={"taskId": reply["id"]}, headers=WATCH).json()
    assert again["current"]["id"] == f"t-2026-10-22-{reply['id']}-1" and again["current"]["elapsedSeconds"] == 900


def test_counts_only_while_watched(ruth, clock_at, store, real_watching):
    clock_at("2026-10-22T10:00")
    ruth.post("/api/focus/start", json={"title": "Read the style guide", "minutes": 25}, headers=WATCH)
    for at in ("10:00:30", "10:01", "10:01:30"):
        clock_at(f"2026-10-22T{at}")
        assert (
            ruth.post("/api/focus/watch", json={"activeAt": "2026-10-22T14:00:00Z"}, headers=WATCH).status_code == 204
        )
    # The browser closed without a word: about two minutes later the timer shows as paused, and it
    # counted only up to the last check-in. Reading doesn't save that; the next change does.
    clock_at("2026-10-22T10:04")
    store.reset_counts()
    timer = ruth.get("/api/focus").json()["current"]
    assert store.writes == 0
    assert timer["state"] == "paused" and timer["pauseReason"] == "away" and timer["elapsedSeconds"] == 90
    assert store.query("users/ruth/focusSessions")[0]["state"] == "running"
    resumed = ruth.post("/api/focus/resume", json={}, headers=WATCH).json()["current"]
    assert resumed["state"] == "running" and resumed["elapsedSeconds"] == 90


def test_a_reload_does_not_pause(ruth, clock_at, real_watching):
    clock_at("2026-10-22T10:00")
    ruth.post("/api/focus/start", json={"title": "Sort the photos", "minutes": 25}, headers=WATCH)
    clock_at("2026-10-22T10:01")
    assert ruth.post("/api/focus/unseen", headers=WATCH).status_code == 204
    clock_at("2026-10-22T10:01:03")
    ruth.post("/api/focus/watch", json={}, headers=WATCH)
    clock_at("2026-10-22T10:02")
    assert ruth.get("/api/focus").json()["current"]["state"] == "running"
    # Closed for real: it stopped counting when the page closed.
    ruth.post("/api/focus/unseen", headers=WATCH)
    clock_at("2026-10-22T10:02:30")
    timer = ruth.get("/api/focus").json()["current"]
    assert timer["state"] == "paused" and timer["pauseReason"] == "away" and timer["elapsedSeconds"] == 120


def test_runs_ten_minutes_over_before_pausing_when_idle(ruth, clock_at):
    clock_at("2026-10-22T10:00")
    ruth.post("/api/focus/start", json={"title": "Fix the chart labels", "minutes": 20}, headers=WATCH)
    clock_at("2026-10-22T10:29")
    assert ruth.get("/api/focus").json()["current"]["state"] == "running"  # 9 minutes over
    clock_at("2026-10-22T10:45")
    timer = ruth.get("/api/focus").json()["current"]
    assert timer["state"] == "paused" and timer["pauseReason"] == "idle" and timer["elapsedSeconds"] == 30 * 60
    # Someone using Boost keeps it going past the grace.
    clock_at("2026-10-22T13:00")
    ruth.post("/api/focus/start", json={"title": "Write the summary", "minutes": 20}, headers=WATCH)
    clock_at("2026-10-22T13:35")
    ruth.post("/api/focus/watch", json={"activeAt": "2026-10-22T17:34:00Z"}, headers=WATCH)
    clock_at("2026-10-22T13:40")
    assert ruth.get("/api/focus").json()["current"]["state"] == "running"
    clock_at("2026-10-22T13:45")
    assert ruth.get("/api/focus").json()["current"]["pauseReason"] == "idle"


def test_a_late_pause_cannot_undo_a_newer_resume(ruth, clock_at, store):
    clock_at("2026-10-22T10:00")
    ruth.post("/api/focus/start", json={"title": "Plan the week", "minutes": 25}, headers=WATCH)
    # One window read the timer as running...
    stale = Focus(store, "ruth", store.get("users/ruth"))
    old = stale._current_doc()
    # ...meanwhile another window paused it and resumed it.
    clock_at("2026-10-22T10:05")
    ruth.post("/api/focus/pause")
    clock_at("2026-10-22T10:10")
    ruth.post("/api/focus/resume", json={}, headers=WATCH)
    # The first window's pause arrives late, based on the old reading: it changes nothing.
    assert stale._pause(old) is None
    timer = store.query("users/ruth/focusSessions")[0]
    assert timer["state"] == "running" and timer["resumedAt"] == "2026-10-22T14:10:00Z"
    assert timer["elapsedSeconds"] == 300


def test_midnight_stops_a_running_timer_with_a_notice(ruth, clock_at, store):
    clock_at("2026-10-22T23:40")
    task = ruth.post("/api/tasks", json={"title": "Finish the slides"}).json()
    ruth.post("/api/focus/start", json={"taskId": task["id"]}, headers=WATCH)
    clock_at("2026-10-23T00:20")
    assert ruth.get("/api/focus").json()["current"] is None
    run_all(store)
    timer = store.query("users/ruth/focusSessions")[0]
    assert timer["state"] == "finished" and timer["elapsedSeconds"] == 20 * 60
    notice = next(n for n in store.query("users/ruth/notices") if n["kind"] == "focus")
    assert notice["title"] == 'Your timer for "Finish the slides" stopped at midnight'
    assert notice["link"] == f"/tasks/{task['id']}" and notice["linkLabel"] == "Open it"
    # Only once.
    run_all(store)
    assert len([n for n in store.query("users/ruth/notices") if n["kind"] == "focus"]) == 1


def test_anytime_timer_and_switching(ruth, clock_at, day_plan):
    reply, _ = day_plan
    clock_at("2026-10-22T10:02")
    started(ruth, reply["id"])
    tidy = ruth.post("/api/tasks", json={"title": "Tidy desktop files", "when": "anytime", "minutes": 20}).json()
    state = ruth.get("/api/focus").json()
    assert [a["title"] for a in state["anytime"]] == ["Tidy desktop files"]
    switched = ruth.post("/api/focus/start", json={"taskId": tidy["id"]}, headers=WATCH).json()
    assert switched["current"]["title"] == "Tidy desktop files" and switched["current"]["openEnded"] is True
    assert [(o["state"], o["pauseReason"]) for o in switched["others"]] == [("paused", "switch")]
    assert ruth.post("/api/focus/extend", json={"minutes": 5}).status_code == 400
    back = ruth.post("/api/focus/switch", json={"id": switched["others"][0]["id"]}, headers=WATCH).json()
    assert back["current"]["title"].startswith("Reply to client") and back["others"][0]["title"] == "Tidy desktop files"


def test_free_timer_and_ticking_off_elsewhere(ruth, clock_at):
    clock_at("2026-10-22T13:00")
    state = ruth.post("/api/focus/start", json={"title": "Read the style guide", "minutes": 20}).json()
    assert state["current"]["plannedMinutes"] == 20 and state["current"]["taskId"] is None
    task = ruth.post("/api/tasks", json={"title": "Fix the chart labels"}).json()
    ruth.post("/api/focus/start", json={"taskId": task["id"]})
    ruth.patch(f"/api/tasks/{task['id']}", json={"status": "done"})
    state = ruth.get("/api/focus").json()
    assert state["current"]["title"] == "Read the style guide"  # the done one isn't shown
    assert ruth.post("/api/focus/floating", json={"on": True}).json()["floating"] is True


def test_the_timer_screen_reads_only_what_it_needs(ruth, clock_at, store):
    clock_at("2026-10-01T09:00")
    for n in range(40):
        done = ruth.post("/api/tasks", json={"title": f"Old task {n}"}).json()
        ruth.patch(f"/api/tasks/{done['id']}", json={"status": "done"})
    clock_at("2026-10-22T10:00")
    ruth.post("/api/tasks", json={"title": "Write notes", "day": "2026-10-22", "minutes": 30})
    ruth.get("/api/focus")
    store.reset_counts()
    ruth.get("/api/focus")
    assert store.writes == 0 and store.reads < 25
    store.reset_counts()
    ruth.get("/api/plans/today")
    assert store.writes == 0 and store.reads < 25
