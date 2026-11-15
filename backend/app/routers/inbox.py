"""Shop side of notifications from the Anylo team, and the public crash-report drop."""

from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Body

from app.deps import DB, CurrentActor
from app.services import notifications

router = APIRouter(prefix="/v1", tags=["inbox"])


@router.get("/notifications")
def inbox(actor: CurrentActor, db: DB) -> Any:
    return notifications.inbox(db, actor)


@router.post("/notifications/read-all")
def read_all(actor: CurrentActor, db: DB) -> Any:
    return notifications.mark_read(db, actor, None)


@router.post("/notifications/{notification_id}/read")
def read(notification_id: UUID, actor: CurrentActor, db: DB) -> Any:
    return notifications.mark_read(db, actor, notification_id)


@router.post("/crash-reports", status_code=202)
def crash_report(payload: Annotated[dict[str, Any], Body()]) -> dict[str, str]:
    notifications.ingest_crash(payload)
    return {"status": "accepted"}  # always 202, so a buggy app never retries in a loop
