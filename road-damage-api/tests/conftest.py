import os
import tempfile
from pathlib import Path

# Must be set before the app is imported.
_tmp = tempfile.mkdtemp()
os.environ["DATABASE_URL"] = f"sqlite:///{_tmp}/test.db"
os.environ["UPLOAD_DIR"] = f"{_tmp}/uploads"
os.environ["SECRET_KEY"] = "test-secret"

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.database import Base, SessionLocal, engine
from app.main import app
from app.models import User
from app.security import hash_password

SAMPLE = Path(__file__).resolve().parent.parent / "sample_images" / "road_alligator.jpg"


@pytest.fixture()
def client():
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    with TestClient(app) as c:
        yield c


def _login(client, email, password):
    r = client.post("/auth/login", data={"username": email, "password": password})
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


@pytest.fixture()
def user_headers(client):
    client.post("/auth/signup", json={"email": "user@test.com", "password": "password123"})
    return _login(client, "user@test.com", "password123")


@pytest.fixture()
def other_headers(client):
    client.post("/auth/signup", json={"email": "other@test.com", "password": "password123"})
    return _login(client, "other@test.com", "password123")


@pytest.fixture()
def admin_headers(client):
    with SessionLocal() as db:
        if not db.scalar(select(User).where(User.email == "admin@test.com")):
            db.add(User(email="admin@test.com", hashed_password=hash_password("adminpass123"), role="admin"))
            db.commit()
    return _login(client, "admin@test.com", "adminpass123")


@pytest.fixture()
def sample_image():
    return SAMPLE.read_bytes()
