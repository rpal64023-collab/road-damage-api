import csv
import io
import os
import uuid
from datetime import datetime

import cv2
import numpy as np
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from fastapi.responses import FileResponse, Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.config import ALLOWED_CONTENT_TYPES, MAX_UPLOAD_MB, UPLOAD_DIR
from app.database import get_db
from app.deps import get_current_user, require_admin
from app.ml.detector import draw_detections, get_detector
from app.models import Detection, Report, User
from app.schemas import DamageClass, ReportOut, ReportPage, ReportStatus, StatusUpdate

router = APIRouter(prefix="/reports", tags=["Reports"])


def _get_report_or_404(db: Session, report_id: int, user: User) -> Report:
    report = db.scalar(
        select(Report)
        .options(selectinload(Report.detections), selectinload(Report.owner))
        .where(Report.id == report_id)
    )
    # Non-admins get 404 (not 403) for other people's reports so ids can't be probed.
    if not report or (user.role != "admin" and report.user_id != user.id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Report not found")
    return report


@router.post("", response_model=ReportOut, status_code=status.HTTP_201_CREATED)
async def create_report(
    file: UploadFile = File(..., description="Road photo (JPEG or PNG)"),
    latitude: float | None = Form(None, ge=-90, le=90),
    longitude: float | None = Form(None, ge=-180, le=180),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if file.content_type not in ALLOWED_CONTENT_TYPES:
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "Only JPEG and PNG images are allowed")

    data = await file.read(MAX_UPLOAD_MB * 1024 * 1024 + 1)
    if len(data) > MAX_UPLOAD_MB * 1024 * 1024:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, f"File exceeds {MAX_UPLOAD_MB} MB")

    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "File is not a valid image")

    detections, inference_ms = get_detector().predict(img)

    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    stem = uuid.uuid4().hex  # never trust the client's filename
    image_path = UPLOAD_DIR / f"{stem}.jpg"
    annotated_path = UPLOAD_DIR / f"{stem}_annotated.jpg"
    cv2.imwrite(str(image_path), img)
    cv2.imwrite(str(annotated_path), draw_detections(img, detections))

    report = Report(
        user_id=user.id,
        image_path=str(image_path),
        annotated_path=str(annotated_path),
        latitude=latitude,
        longitude=longitude,
        inference_ms=round(inference_ms, 2),
        detections=[Detection(**vars(d)) for d in detections],
    )
    db.add(report)
    db.commit()
    db.refresh(report)
    return report


@router.get("", response_model=ReportPage)
def list_reports(
    damage_class: DamageClass | None = None,
    status_filter: ReportStatus | None = Query(None, alias="status"),
    date_from: datetime | None = None,
    date_to: datetime | None = None,
    skip: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=100),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    query = select(Report)
    if user.role != "admin":
        query = query.where(Report.user_id == user.id)
    if status_filter:
        query = query.where(Report.status == status_filter)
    if date_from:
        query = query.where(Report.created_at >= date_from)
    if date_to:
        query = query.where(Report.created_at <= date_to)
    if damage_class:
        query = query.where(Report.detections.any(Detection.damage_class == damage_class))

    total = db.scalar(select(func.count()).select_from(query.subquery()))
    items = db.scalars(
        query.options(selectinload(Report.detections), selectinload(Report.owner))
        .order_by(Report.created_at.desc(), Report.id.desc())
        .offset(skip)
        .limit(limit)
    ).all()
    return ReportPage(total=total, skip=skip, limit=limit, items=items)


def _csv_safe(value: str) -> str:
    # stop spreadsheet apps from treating text as a formula
    return "'" + value if value[:1] in ("=", "+", "-", "@") else value


@router.get("/export.csv", response_class=Response)
def export_reports_csv(db: Session = Depends(get_db), _: User = Depends(require_admin)):
    reports = db.scalars(
        select(Report)
        .options(selectinload(Report.detections), selectinload(Report.owner))
        .order_by(Report.created_at.desc())
    ).all()
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["id", "reported_by", "created_at", "latitude", "longitude", "status",
                     "detections", "damage_classes", "max_confidence"])
    for r in reports:
        classes = sorted({d.damage_class for d in r.detections})
        writer.writerow([
            r.id, _csv_safe(r.owner_email or ""), r.created_at.isoformat(), r.latitude, r.longitude,
            r.status, len(r.detections), "; ".join(classes),
            round(max((d.confidence for d in r.detections), default=0), 3),
        ])
    return Response(
        buf.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="road_damage_reports.csv"'},
    )


@router.get("/{report_id}", response_model=ReportOut)
def get_report(report_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return _get_report_or_404(db, report_id, user)


@router.get("/{report_id}/image", response_class=FileResponse)
def get_report_image(
    report_id: int,
    annotated: bool = True,
    thumbnail: bool = False,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    report = _get_report_or_404(db, report_id, user)
    path = report.annotated_path if annotated else report.image_path
    if not os.path.exists(path):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Image file no longer available")
    if thumbnail:
        img = cv2.imread(path)
        if img is not None:
            scale = 360 / max(img.shape[:2])
            if scale < 1:
                img = cv2.resize(img, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
            ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 80])
            if ok:
                return Response(buf.tobytes(), media_type="image/jpeg")
    return FileResponse(path, media_type="image/jpeg")


@router.patch("/{report_id}/status", response_model=ReportOut)
def update_status(
    report_id: int,
    payload: StatusUpdate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    report = _get_report_or_404(db, report_id, admin)
    report.status = payload.status
    db.commit()
    db.refresh(report)
    return report


@router.delete("/{report_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_report(report_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    report = _get_report_or_404(db, report_id, user)
    for path in (report.image_path, report.annotated_path):
        try:
            os.remove(path)
        except FileNotFoundError:
            pass
    db.delete(report)
    db.commit()
