from boost.common.clock import add_days
from boost.planning.schedule import Item, lay_out


def test_layout_flows_around_fixed_blocks():
    items = [
        Item("a", "task", 45, "a"),
        Item("m", "task", 15, "m", fixed_start=11 * 60),  # standup at 11:00
        Item("b", "task", 40, "b"),
        Item("c", "task", 30, "c"),
    ]
    layout = lay_out(items, start=10 * 60, finish=17 * 60, buffer=5)
    tasks = [(b.key, b.start, b.end) for b in layout.blocks if b.kind == "task"]
    assert tasks[0] == ("a", 600, 645)
    assert tasks[1] == ("m", 660, 675)
    # "b" (40 min) doesn't fit before the standup, so it goes after it.
    assert tasks[2] == ("b", 680, 720)
    assert tasks[3] == ("c", 725, 755)
    assert any(b.kind == "gap" for b in layout.blocks)
    assert layout.level == "comfortable"


def test_rest_every_90_minutes():
    items = [Item(str(i), "task", 50, str(i)) for i in range(4)]
    layout = lay_out(items, 540, 1020, buffer=0, rest_every=90, rest_minutes=10)
    kinds = [b.kind for b in layout.blocks]
    assert kinds.count("rest") == 1
    assert kinds.index("rest") == 2


def test_too_much_for_one_day():
    layout = lay_out([Item("a", "task", 600, "a")], 540, 1020)
    assert layout.level == "too_much"
    assert layout.blocks[0].after_finish


def make(client, title, **extra):
    return client.post("/api/tasks", json={"title": title, **extra}).json()


def today(client):
    return client.get("/api/tasks/summary").json()["today"]


def test_plan_my_day_flow(ruth, clock_at):
    clock_at("2026-10-22T08:00")  # before the plan starts, so nothing moves to "now"
    day = today(ruth)
    reply = make(ruth, "Reply to client", minutes=45, priority="high")
    read = make(ruth, "Read module 3", minutes=40, listId="school")
    standup = make(ruth, "Team standup", day=day, startMinute=11 * 60, minutes=15)
    later = make(ruth, "Tidy desktop files", minutes=20)

    cands = ruth.get("/api/plans/today/candidates").json()
    assert {t["title"] for t in cands["inboxAndAnytime"]} == {"Reply to client", "Read module 3", "Tidy desktop files"}

    # The standup is on today with a set time, so Plan My Day starts with it ticked.
    assert [t["title"] for t in cands["planned"]] == ["Team standup"]
    body = {"start": 600, "finish": 1020, "buffer": 5, "taskIds": [reply["id"], read["id"], standup["id"]]}
    preview = ruth.post("/api/plans/today/preview", json=body).json()
    assert preview["saved"] is False
    assert ruth.get(f"/api/tasks/{reply['id']}").json()["day"] is None  # preview changes nothing

    plan = ruth.put("/api/plans/today", json=body).json()
    titles = [b["task"]["title"] for b in plan["blocks"] if b["kind"] == "task"]
    assert titles == ["Reply to client", "Team standup", "Read module 3"]
    assert plan["workload"]["workMinutes"] == 100
    assert plan["workload"]["message"].startswith("Comfortable")
    assert ruth.get(f"/api/tasks/{reply['id']}").json()["day"] == day
    assert ruth.get(f"/api/tasks/{later['id']}").json()["when"] == "inbox"
    assert ruth.get(f"/api/tasks/{standup['id']}").json()["startMinute"] == 660

    # Settings are remembered for the next day.
    assert ruth.get(f"/api/plans/{add_days(day, 1)}").json()["settings"]["start"] == 600


def test_unticked_tasks_leave_the_day_and_the_calendar(ruth, clock_at):
    clock_at("2026-10-22T08:00")
    day = today(ruth)
    tomorrow = add_days(day, 1)
    call = make(ruth, "Call the bank", day=day, startMinute=15 * 60, minutes=30)
    report = make(ruth, "Write the report", day=day, startMinute=13 * 60, minutes=60)
    notes = make(ruth, "Tidy notes", day=day, minutes=20)
    email = make(ruth, "Answer emails", minutes=20)
    settings = {"start": 540, "finish": 1020, "buffer": 5}

    # Unticked, the set-time task is no longer in the day being planned.
    preview = ruth.post("/api/plans/today/preview", json={**settings, "taskIds": [email["id"]]}).json()
    assert [b["task"]["title"] for b in preview["blocks"] if b["kind"] == "task"] == ["Answer emails"]

    moves = [
        {"taskId": report["id"], "day": tomorrow, "startMinute": 10 * 60},
        {"taskId": notes["id"], "day": tomorrow},
    ]
    plan = ruth.put("/api/plans/today", json={**settings, "taskIds": [email["id"]], "moves": moves}).json()
    assert [b["task"]["title"] for b in plan["blocks"] if b["kind"] == "task"] == ["Answer emails"]

    # No day picked: back to the Inbox, with no day and no time.
    back = ruth.get(f"/api/tasks/{call['id']}").json()
    assert (back["when"], back["day"], back["startMinute"]) == ("inbox", None, None)
    assert "Call the bank" in [t["title"] for t in ruth.get("/api/tasks", params={"view": "inbox"}).json()]
    # A day and a time: it shows on that day's calendar at that time; a day only: all day.
    moved = ruth.get(f"/api/tasks/{report['id']}").json()
    assert (moved["when"], moved["day"], moved["startMinute"]) == ("timed", tomorrow, 600)
    assert ruth.get(f"/api/tasks/{notes['id']}").json()["when"] == "allDay"

    cal = ruth.get("/api/calendar", params={"start": day, "days": 2}).json()
    on_today = [b["task"]["title"] for b in cal["days"][0]["blocks"] if b.get("task")]
    assert "Call the bank" not in on_today and "Write the report" not in on_today
    assert [(b["task"]["title"], b["start"]) for b in cal["days"][1]["blocks"] if b.get("task")] == [
        ("Write the report", 600)
    ]
    assert [t["title"] for t in cal["days"][1]["allDay"]] == ["Tidy notes"]
    assert "Call the bank" in [t["title"] for t in cal["unscheduled"]]


def test_moving_a_task_off_the_day_needs_another_day_still_to_come(ruth, clock_at):
    clock_at("2026-10-22T08:00")
    day = today(ruth)
    task = make(ruth, "Call the bank", day=day, startMinute=15 * 60, minutes=30)
    settings = {"start": 540, "finish": 1020, "taskIds": []}
    for target, code in ((day, "same_day"), (add_days(day, -1), "past_day")):
        reply = ruth.put("/api/plans/today", json={**settings, "moves": [{"taskId": task["id"], "day": target}]})
        assert reply.status_code == 400
        assert reply.json()["error"]["code"] == code
    # Nothing changed when it was refused.
    assert ruth.get(f"/api/tasks/{task['id']}").json()["startMinute"] == 15 * 60


def test_ticked_tasks_go_on_the_day_and_time_picked(ruth, clock_at):
    clock_at("2026-10-22T08:00")
    day = today(ruth)
    tomorrow = add_days(day, 1)
    call = make(ruth, "Call the bank", minutes=30)
    form = make(ruth, "Fill in the form", minutes=20, when="anytime")
    notes = make(ruth, "Tidy notes", minutes=20)
    settings = {"start": 540, "finish": 1020, "buffer": 5}
    places = [
        {"taskId": call["id"], "day": day, "startMinute": 14 * 60},
        {"taskId": form["id"], "day": tomorrow},
        {"taskId": notes["id"], "day": day},
    ]
    body = {**settings, "taskIds": [call["id"], form["id"], notes["id"]], "placements": places}

    def tasks_in(plan):
        return [(b["task"]["title"], b["start"], b["fixed"]) for b in plan["blocks"] if b["kind"] == "task"]

    expected = [("Tidy notes", 540, False), ("Call the bank", 840, True)]
    assert tasks_in(ruth.post("/api/plans/today/preview", json=body).json()) == expected
    assert tasks_in(ruth.put("/api/plans/today", json=body).json()) == expected

    got = {
        t["title"]: (t["when"], t["day"], t["startMinute"])
        for t in ruth.get("/api/tasks", params={"view": "all"}).json()
    }
    assert got["Call the bank"] == ("timed", day, 840)
    assert got["Tidy notes"] == ("allDay", day, None)
    assert got["Fill in the form"] == ("allDay", tomorrow, None)
    cal = ruth.get("/api/calendar", params={"start": day, "days": 2}).json()
    assert [t["title"] for t in cal["days"][1]["allDay"]] == ["Fill in the form"]

    # A day that has gone by is refused.
    late = {**body, "placements": [{"taskId": call["id"], "day": add_days(day, -1)}]}
    assert ruth.put("/api/plans/today", json=late).status_code == 400


def test_plan_my_day_lists_only_tasks_with_no_day_below_this_days_tasks(ruth, clock_at):
    clock_at("2026-10-22T08:00")
    day = today(ruth)
    later = add_days(day, 2)
    due = f"{add_days(day, 3)}T17:00:00-04:00"
    make(ruth, "Scheduled later, due soon", day=later, startMinute=600, deadline=due)
    make(ruth, "No day, due soon", deadline=due)
    make(ruth, "Anytime on a later day", day=later, when="anytime")
    make(ruth, "Anytime, no day", when="anytime")
    make(ruth, "In the Inbox")
    cands = ruth.get("/api/plans/today/candidates").json()
    assert [t["title"] for t in cands["dueSoon"]] == ["No day, due soon"]
    assert sorted(t["title"] for t in cands["inboxAndAnytime"]) == ["Anytime, no day", "In the Inbox"]
    # The Anytime list in Tasks also keeps to tasks with no day.
    assert [t["title"] for t in ruth.get("/api/tasks", params={"view": "anytime"}).json()] == ["Anytime, no day"]
    assert ruth.get("/api/tasks/summary").json()["views"]["anytime"] == 1


def test_extend_reshuffles_and_undo(ruth, clock_at):
    clock_at("2026-10-22T08:00")
    a = make(ruth, "First", minutes=30)
    b = make(ruth, "Second", minutes=30)
    ruth.put("/api/plans/today", json={"start": 540, "finish": 1020, "taskIds": [a["id"], b["id"]]})
    change = ruth.post(f"/api/plans/today/tasks/{a['id']}/extend", json={"minutes": 15}).json()
    starts = {blk["task"]["title"]: blk["start"] for blk in change["plan"]["blocks"] if blk["kind"] == "task"}
    assert starts == {"First": 540, "Second": 540 + 45 + 5}
    assert "15 minutes" in change["reshuffle"]["message"]
    undone = ruth.post(f"/api/reshuffles/{change['reshuffle']['id']}/undo").json()
    starts = {blk["task"]["title"]: blk["start"] for blk in undone["blocks"] if blk["kind"] == "task"}
    assert starts["Second"] == 540 + 30 + 5


def test_move_to_tomorrow_and_later(ruth):
    day = today(ruth)
    a = make(ruth, "A", minutes=30)
    b = make(ruth, "B", minutes=30)
    ruth.put("/api/plans/today", json={"start": 540, "finish": 1020, "taskIds": [a["id"], b["id"]]})
    plan = ruth.post(f"/api/plans/today/tasks/{a['id']}/move", json={"to": "later"}).json()["plan"]
    assert [x["task"]["title"] for x in plan["blocks"] if x["kind"] == "task"] == ["B", "A"]
    change = ruth.post(f"/api/plans/today/tasks/{a['id']}/move", json={"to": "tomorrow"}).json()
    assert ruth.get(f"/api/tasks/{a['id']}").json()["day"] == add_days(day, 1)
    ruth.post(f"/api/reshuffles/{change['reshuffle']['id']}/undo")
    assert ruth.get(f"/api/tasks/{a['id']}").json()["day"] == day


def test_breaks_and_order(ruth):
    a = make(ruth, "A", minutes=30)
    b = make(ruth, "B", minutes=30)
    ruth.put("/api/plans/today", json={"start": 540, "finish": 1020, "taskIds": [a["id"], b["id"]]})
    plan = ruth.post(
        "/api/plans/today/breaks", json={"minutes": 15, "label": "Walk"}, params={"after": f"t-{a['id']}"}
    ).json()
    kinds = [(x["kind"], x.get("label")) for x in plan["blocks"] if x["kind"] != "gap"]
    assert kinds == [("task", None), ("break", "Walk"), ("task", None)]
    brk = next(x["key"] for x in plan["blocks"] if x["kind"] == "break")
    plan = ruth.post("/api/plans/today/order", json={"keys": [f"t-{b['id']}", brk, f"t-{a['id']}"]}).json()
    assert [x["task"]["title"] for x in plan["blocks"] if x["kind"] == "task"] == ["B", "A"]
    plan = ruth.delete(f"/api/plans/today/breaks/{brk}").json()
    assert not [x for x in plan["blocks"] if x["kind"] == "break"]


def test_calendar_week(ruth):
    day = today(ruth)
    make(ruth, "Timed tomorrow", day=add_days(day, 1), startMinute=600, minutes=30)
    make(ruth, "All day tomorrow", day=add_days(day, 1))
    make(ruth, "Not scheduled")
    cal = ruth.get("/api/calendar", params={"start": day, "days": 7}).json()
    assert len(cal["days"]) == 7
    tomorrow = cal["days"][1]
    assert [b["task"]["title"] for b in tomorrow["blocks"]] == ["Timed tomorrow"]
    assert [t["title"] for t in tomorrow["allDay"]] == ["All day tomorrow"]
    assert [t["title"] for t in cal["unscheduled"]] == ["Not scheduled"]


def test_anytime_tasks_listed_after_timeline(ruth):
    a = make(ruth, "Reply", minutes=30)
    dentist = make(ruth, "Book dentist", when="anytime", minutes=10)
    plan = ruth.put("/api/plans/today", json={"start": 540, "finish": 1020, "taskIds": [a["id"], dentist["id"]]}).json()
    assert [b["task"]["title"] for b in plan["blocks"] if b["kind"] == "task"] == ["Reply"]
    assert [t["title"] for t in plan["anytime"]] == ["Book dentist"]
    assert plan["workload"]["workMinutes"] == 40


def test_open_work_starts_from_now():
    items = [Item("done", "task", 30, "done", begun=True), Item("a", "task", 30, "a"), Item("b", "task", 30, "b")]
    layout = lay_out(items, 540, 1020, buffer=5, now=14 * 60 + 5)
    starts = {b.key: b.start for b in layout.blocks if b.kind == "task"}
    assert starts == {"done": 540, "a": 14 * 60 + 5, "b": 14 * 60 + 40}
    # Before the day starts, nothing changes.
    early = lay_out(items, 540, 1020, buffer=5, now=8 * 60)
    assert {b.key: b.start for b in early.blocks if b.kind == "task"}["a"] == 540 + 35


def test_today_plan_follows_the_clock_and_lists_anytime(ruth, clock_at):
    clock_at("2026-10-22T08:00")
    a = ruth.post("/api/tasks", json={"title": "Write notes", "day": "2026-10-22", "minutes": 30}).json()
    ruth.post("/api/tasks", json={"title": "Water the plants", "when": "anytime"})
    plan = ruth.get("/api/plans/today").json()
    assert [b["start"] for b in plan["blocks"] if b["kind"] == "task"] == [540]
    assert [t["title"] for t in plan["anytime"]] == ["Water the plants"]
    clock_at("2026-10-22T15:02")
    plan = ruth.get("/api/plans/today").json()
    assert [b["start"] for b in plan["blocks"] if b["kind"] == "task"] == [15 * 60 + 5]
    ruth.patch(f"/api/tasks/{a['id']}", json={"status": "done"})
    plan = ruth.get("/api/plans/today").json()
    # Ticked off without a timer: it shows as ending when it was ticked off.
    assert [(b["start"], b["end"]) for b in plan["blocks"] if b["kind"] == "task"] == [(15 * 60 + 2 - 30, 15 * 60 + 2)]
    # Another day's plan doesn't list today's Anytime tasks.
    assert ruth.get("/api/plans/2026-10-23").json()["anytime"] == []


def test_calendar_follows_the_clock_and_a_long_task_says_why(ruth, clock_at):
    clock_at("2026-10-22T15:02")
    ruth.post("/api/tasks", json={"title": "Write notes", "day": "2026-10-22", "minutes": 30})
    cal = ruth.get("/api/calendar", params={"start": "2026-10-22", "days": 1}).json()
    assert [b["start"] for b in cal["days"][0]["blocks"] if b["kind"] == "task"] == [15 * 60 + 5]
    # Ten hours never fits in a working day: the message says that, not "no free time".
    long = ruth.post("/api/tasks", json={"title": "Move house", "minutes": 600}).json()
    res = ruth.post(f"/api/calendar/place/{long['id']}")
    assert res.status_code == 400 and res.json()["error"]["code"] == "too_long"
    assert "longer than your working day" in res.json()["error"]["message"]


def test_today_shows_the_day_as_it_went(ruth, clock_at):
    clock_at("2026-10-22T09:30")
    a = make(ruth, "Write notes", minutes=30)
    b = make(ruth, "Check the report", minutes=20)
    c = make(ruth, "Email Sam", minutes=15)
    ruth.put(
        "/api/plans/today", json={"taskIds": [a["id"], b["id"], c["id"]], "start": 600, "finish": 1020, "buffer": 5}
    )
    watch = {"X-Boost-Watcher": "focus:tab-one"}
    # "Write notes" started late and runs over: the next tasks wait for it.
    clock_at("2026-10-22T10:20")
    ruth.post("/api/focus/start", json={"taskId": a["id"]}, headers=watch)
    clock_at("2026-10-22T10:52")
    plan = ruth.get("/api/plans/today").json()
    blocks = [(b["task"]["title"], b["start"], b["end"]) for b in plan["blocks"] if b["kind"] == "task"]
    assert blocks == [("Write notes", 620, 655), ("Check the report", 655, 675), ("Email Sam", 680, 695)]
    # Finished: it stays where it happened; what's left flows from now.
    clock_at("2026-10-22T11:10")
    ruth.post("/api/focus/finish", json={"outcome": "done"})
    plan = ruth.get("/api/plans/today").json()
    blocks = [(b["task"]["title"], b["start"], b["end"]) for b in plan["blocks"] if b["kind"] == "task"]
    assert blocks[0] == ("Write notes", 620, 670)
    took = [(b["start"], b["end"]) for b in plan["blocks"] if b["key"] == "took-now"]
    assert took == [(670, 675)]
    assert blocks[1][1] >= 675


def test_undo_puts_back_only_that_task(ruth, clock_at):
    clock_at("2026-10-22T08:00")
    a = make(ruth, "Write notes", minutes=30)
    b = make(ruth, "Check the report", minutes=20)
    plan = ruth.put("/api/plans/today", json={"taskIds": [a["id"], b["id"]], "start": 600, "finish": 1020}).json()
    change = ruth.post(f"/api/plans/today/tasks/{a['id']}/move", json={"to": "later"}).json()
    order = [blk["task"]["title"] for blk in change["plan"]["blocks"] if blk["kind"] == "task"]
    assert order == ["Check the report", "Write notes"]
    # Something else changes after the move: a break is added. Undo keeps it.
    ruth.post("/api/plans/today/breaks", json={"minutes": 10, "label": "Walk"})
    undone = ruth.post(f"/api/reshuffles/{change['reshuffle']['id']}/undo").json()
    assert [blk["task"]["title"] for blk in undone["blocks"] if blk["kind"] == "task"] == [
        "Write notes",
        "Check the report",
    ]
    assert any(blk["kind"] == "break" and blk["label"] == "Walk" for blk in undone["blocks"])
    assert plan["blocks"][0]["start"] == undone["blocks"][0]["start"]


def test_events_are_read_by_day(ruth, clock_at, store):
    clock_at("2026-10-22T08:00")
    store.set(
        "users/ruth/events/old",
        {"provider": "google", "title": "Old", "start": "2026-08-01T14:00:00Z", "end": "2026-08-01T15:00:00Z"},
    )
    store.set(
        "users/ruth/events/trip",
        {"provider": "google", "title": "Trip", "allDay": True, "start": "2026-10-20", "end": "2026-10-24"},
    )
    store.set(
        "users/ruth/events/late",
        {"provider": "google", "title": "Late call", "start": "2026-10-23T02:30:00Z", "end": "2026-10-23T03:00:00Z"},
    )
    plan = ruth.get("/api/plans/today").json()
    assert [e["title"] for e in plan["allDayEvents"]] == ["Trip"]
    # 10:30 PM in Toronto is already the next day in UTC.
    assert [b["event"]["title"] for b in plan["blocks"] if b["kind"] == "event"] == ["Late call"]
