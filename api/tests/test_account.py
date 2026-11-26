def test_health(client):
    body = client.get("/api/health").json()
    assert body["ok"] is True
    assert body["ai"] == "rules"


def test_needs_sign_in(client):
    res = client.get("/api/me")
    assert res.status_code == 401
    assert res.json()["error"]["message"] == "Please sign in again."


def test_profile_created_on_first_visit(ruth):
    body = ruth.get("/api/me").json()
    assert body["name"] == "Ruth"
    assert body["role"] == "student"
    assert body["welcomeDone"] is False
    assert body["tourDone"] is False
    assert body["preferences"]["textSize"] == 100


def test_change_profile(ruth):
    res = ruth.patch("/api/me", json={"name": " Ruth A ", "timeZone": "America/Vancouver"})
    assert res.status_code == 200
    assert res.json()["name"] == "Ruth A"
    assert res.json()["timeZone"] == "America/Vancouver"


def test_bad_time_zone_is_explained(ruth):
    res = ruth.patch("/api/me", json={"timeZone": "Mars/Base"})
    assert res.status_code == 422
    assert "time zone" in str(res.json()["error"]["fields"]).lower()


def test_preferences_round_trip(ruth):
    prefs = {
        "theme": "dark",
        "textSize": 130,
        "highContrast": True,
        "reduceMotion": True,
        "font": "opendyslexic",
        "relaxedSpacing": True,
        "accent": "purple",
        "appIcon": "sunrise",
        "fewerThings": True,
        "language": "fr",
        "captureKey": "ctrl+alt+space",
    }
    assert ruth.put("/api/me/preferences", json=prefs).status_code == 200
    assert ruth.get("/api/me").json()["preferences"] == prefs


def test_ocean_app_icons(ruth):
    for icon in ("ocean", "oceanSoft"):
        assert ruth.put("/api/me/preferences", json={"appIcon": icon}).status_code == 200
        assert ruth.get("/api/me").json()["preferences"]["appIcon"] == icon
    assert ruth.put("/api/me/preferences", json={"appIcon": "teal"}).status_code == 422


def test_text_size_limits(ruth):
    res = ruth.put("/api/me/preferences", json={"textSize": 300})
    assert res.status_code == 422


def test_welcome_done(ruth):
    assert ruth.post("/api/me/welcome-done").json()["welcomeDone"] is True


def test_tour_done(ruth):
    assert ruth.post("/api/me/tour-done").json()["tourDone"] is True
    assert ruth.get("/api/me").json()["tourDone"] is True


def test_export_and_delete(ruth, store):
    ruth.get("/api/me")
    store.set("users/ruth/tasks/t1", {"title": "Reply to client"})
    data = ruth.get("/api/me/export").json()
    assert data["profile"]["name"] == "Ruth"
    assert data["tasks"][0]["title"] == "Reply to client"
    assert ruth.delete("/api/me").status_code == 204
    assert store.get("users/ruth") is None
    assert store.query("users/ruth/tasks") == []


def test_settings_sections(ruth):
    sounds = ruth.put(
        "/api/me/sounds",
        json={"notification": "two-notes", "taskDone": "none", "timerEnd": "gentle-bell", "volume": 25},
    ).json()["sounds"]
    assert sounds["notification"] == "two-notes" and sounds["volume"] == 25

    body = ruth.get("/api/me").json()["bodyReminders"]
    assert body["water"] == {"on": True, "every": 60} and body["eat"]["times"] == ["12:00", "15:30"]
    body["bathroom"]["on"] = True
    body["eat"]["times"] = ["15:30", "12:30", "nonsense"]
    saved = ruth.put("/api/me/body-reminders", json=body).json()["bodyReminders"]
    assert saved["bathroom"]["on"] is True and saved["eat"]["times"] == ["12:30", "15:30"]

    notes = ruth.get("/api/me").json()["notifications"]
    assert notes["quietFrom"] == "18:00" and notes["checkin"] is False
    notes["email"] = True
    assert ruth.put("/api/me/notifications", json=notes).json()["notifications"]["email"] is True

    privacy = ruth.put("/api/me/privacy", json={"checkinsDays": 30, "transcriptsDays": 7, "capturesDays": 30})
    assert privacy.json()["privacy"]["transcriptsDays"] == 7
    assert ruth.put("/api/me/privacy", json={"checkinsDays": 12}).status_code == 422


def test_today_cards_can_be_hidden(ruth):
    cards = ruth.patch("/api/me/today-cards", json={"water": False}).json()["todayCards"]
    assert cards == {"water": False, "checkin": True, "captures": True, "notices": True}


def test_devices_and_sign_out_others(ruth, store):
    from boost.auth import SignedOutHere, check_device

    laptop = ruth.post("/api/me/devices", json={"label": "Chrome on Windows"}).json()
    phone = ruth.post("/api/me/devices", json={"label": "Ruth's iPhone"}).json()
    listed = ruth.get("/api/me/devices", headers={"X-Boost-Device": laptop["id"]}).json()
    assert {d["label"] for d in listed} == {"Chrome on Windows", "Ruth's iPhone"}
    assert next(d for d in listed if d["id"] == laptop["id"])["current"] is True

    left = ruth.post("/api/me/devices/sign-out-others", headers={"X-Boost-Device": laptop["id"]}).json()
    assert [d["label"] for d in left] == ["Chrome on Windows"]
    check_device(store, "ruth", laptop["id"])
    try:
        check_device(store, "ruth", phone["id"])
        raise AssertionError("the phone should be signed out")
    except SignedOutHere:
        pass


def test_password_changed_is_recorded(ruth):
    assert ruth.post("/api/me/password-changed").json()["passwordChangedAt"]


def test_mentor_role_needs_sapphire_code(ruth, monkeypatch):
    from boost.config import get_settings

    res = ruth.patch("/api/me", json={"role": "mentor", "mentorCode": "anything"})
    assert res.status_code == 400 and res.json()["error"]["code"] == "mentor_not_set_up"

    monkeypatch.setattr(get_settings(), "mentor_codes", "SAPPHIRE-2026, OTHER-CODE")
    res = ruth.patch("/api/me", json={"role": "mentor"})
    assert res.json()["error"]["code"] == "mentor_code_needed"
    res = ruth.patch("/api/me", json={"role": "mentor", "mentorCode": "SAPPHIRE-2025"})
    assert res.json()["error"]["code"] == "bad_mentor_code"
    assert ruth.get("/api/me").json()["role"] == "student"

    body = ruth.patch("/api/me", json={"role": "mentor", "mentorCode": " sapphire-2026 "}).json()
    assert body["role"] == "mentor" and body["mentorVerified"] == "code"
    # Already a mentor: changing the name doesn't ask again, and going back to intern never does.
    assert ruth.patch("/api/me", json={"name": "Ruth A", "role": "mentor"}).status_code == 200
    assert ruth.patch("/api/me", json={"role": "student"}).json()["role"] == "student"


def test_storage_address_is_not_used_for_sign_in(client, monkeypatch):
    from boost.config import get_settings

    settings = get_settings()
    monkeypatch.setattr(settings, "firebase_project_id", "boost-test-1a2b3")
    monkeypatch.setattr(settings, "firebase_web_api_key", "web-key")
    monkeypatch.setattr(settings, "firebase_auth_domain", "boost-test-1a2b3.firebasestorage.app")
    assert '"authDomain": "boost-test-1a2b3.firebaseapp.com"' in client.get("/api/web-config.js").text
    monkeypatch.setattr(settings, "firebase_auth_domain", "login.example.org")
    assert '"authDomain": "login.example.org"' in client.get("/api/web-config.js").text
