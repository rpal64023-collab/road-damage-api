from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import require_admin
from app.models import Detection, Report, User
from app.schemas import StatsOut

router = APIRouter(prefix="/stats", tags=["Stats"])


@router.get("", response_model=StatsOut)
def get_stats(db: Session = Depends(get_db), _: User = Depends(require_admin)):
    by_class = dict(
        db.execute(select(Detection.damage_class, func.count()).group_by(Detection.damage_class)).all()
    )
    by_status = dict(db.execute(select(Report.status, func.count()).group_by(Report.status)).all())
    return StatsOut(
        total_reports=db.scalar(select(func.count()).select_from(Report)) or 0,
        total_detections=db.scalar(select(func.count()).select_from(Detection)) or 0,
        by_damage_class=by_class,
        by_status=by_status,
    )
