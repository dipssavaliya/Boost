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
