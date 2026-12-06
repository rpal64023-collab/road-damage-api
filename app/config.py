import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent

# Database: SQLite by default (zero setup). For MySQL/PostgreSQL set DATABASE_URL, e.g.
#   mysql+pymysql://user:pass@host:3306/dbname
#   postgresql+psycopg2://user:pass@host:5432/dbname
DATABASE_URL = os.getenv("DATABASE_URL", f"sqlite:///{BASE_DIR / 'road_damage.db'}")

SECRET_KEY = os.getenv("SECRET_KEY", "change-me-in-production")
ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_MINUTES = int(os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES", "60"))

UPLOAD_DIR = Path(os.getenv("UPLOAD_DIR", BASE_DIR / "uploads"))
MAX_UPLOAD_MB = int(os.getenv("MAX_UPLOAD_MB", "8"))
ALLOWED_CONTENT_TYPES = {"image/jpeg", "image/png"}

MODEL_PATH = Path(os.getenv("MODEL_PATH", BASE_DIR / "app/ml/weights/road_damage_yolo26n_800.onnx"))
CONF_THRESHOLD = float(os.getenv("CONF_THRESHOLD", "0.25"))
IOU_THRESHOLD = float(os.getenv("IOU_THRESHOLD", "0.5"))

# An admin account is created at startup if both are set.
ADMIN_EMAIL = os.getenv("ADMIN_EMAIL", "")
ADMIN_PASSWORD = os.getenv("ADMIN_PASSWORD", "")
