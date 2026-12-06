from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import select

from app import config
from app.database import Base, SessionLocal, engine
from app.models import User
from app.routers import auth, reports, stats
from app.security import hash_password


def seed_admin():
    if not (config.ADMIN_EMAIL and config.ADMIN_PASSWORD):
        return
    with SessionLocal() as db:
        if not db.scalar(select(User).where(User.email == config.ADMIN_EMAIL.lower())):
            db.add(User(email=config.ADMIN_EMAIL.lower(),
                        hashed_password=hash_password(config.ADMIN_PASSWORD), role="admin"))
            db.commit()


@asynccontextmanager
async def lifespan(app: FastAPI):
    Base.metadata.create_all(bind=engine)
    seed_admin()
    yield


app = FastAPI(
    title="Road Damage Reporting API",
    description=(
        "Upload a road photo and a YOLO26n model (ONNX) detects Longitudinal, Transverse, "
        "Alligator cracks and Potholes. Reports are stored with location and repair status."
    ),
    version="1.0.0",
    lifespan=lifespan,
)

app.mount("/static", StaticFiles(directory=config.BASE_DIR / "app" / "static"), name="static")

app.include_router(auth.router)
app.include_router(reports.router)
app.include_router(stats.router)


@app.get("/", include_in_schema=False)
def index():
    return FileResponse(config.BASE_DIR / "app" / "static" / "index.html")


@app.get("/health", tags=["Health"])
def health():
    return {"status": "ok"}
