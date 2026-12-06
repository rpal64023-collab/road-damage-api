def test_signup_and_login(client):
    r = client.post("/auth/signup", json={"email": "A@Test.com", "password": "password123"})
    assert r.status_code == 201
    assert r.json()["email"] == "a@test.com" and r.json()["role"] == "user"

    r = client.post("/auth/login", data={"username": "a@test.com", "password": "password123"})
    assert r.status_code == 200
    token = r.json()["access_token"]
    me = client.get("/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me.status_code == 200 and me.json()["email"] == "a@test.com"


def test_duplicate_signup_rejected(client):
    body = {"email": "dup@test.com", "password": "password123"}
    assert client.post("/auth/signup", json=body).status_code == 201
    assert client.post("/auth/signup", json=body).status_code == 409


def test_wrong_password_rejected(client):
    client.post("/auth/signup", json={"email": "b@test.com", "password": "password123"})
    r = client.post("/auth/login", data={"username": "b@test.com", "password": "wrongpass"})
    assert r.status_code == 401


def test_weak_password_rejected(client):
    r = client.post("/auth/signup", json={"email": "c@test.com", "password": "short"})
    assert r.status_code == 422


def test_cannot_self_assign_admin(client):
    r = client.post("/auth/signup", json={"email": "d@test.com", "password": "password123", "role": "admin"})
    assert r.status_code == 201 and r.json()["role"] == "user"


def test_protected_route_needs_token(client):
    assert client.get("/reports").status_code == 401
    assert client.get("/reports", headers={"Authorization": "Bearer garbage"}).status_code == 401
