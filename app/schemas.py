from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field

DamageClass = Literal["Longitudinal", "Transverse", "Alligator", "Pothole"]
ReportStatus = Literal["pending", "in_repair", "fixed"]


class UserCreate(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=72)


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    email: EmailStr
    role: str


class PasswordChange(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8, max_length=72)


class Token(BaseModel):
    access_token: str
    token_type: str = "bearer"


class DetectionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    damage_class: str
    confidence: float
    x1: float
    y1: float
    x2: float
    y2: float


class ReportOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    user_id: int
    owner_email: str | None = None
    latitude: float | None
    longitude: float | None
    status: str
    inference_ms: float
    created_at: datetime
    detections: list[DetectionOut]


class ReportPage(BaseModel):
    total: int
    skip: int
    limit: int
    items: list[ReportOut]


class StatusUpdate(BaseModel):
    status: ReportStatus


class StatsOut(BaseModel):
    total_reports: int
    total_detections: int
    by_damage_class: dict[str, int]
    by_status: dict[str, int]
