"""Platform admin panel API (A + Su; audit is A only)."""

from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends

from app.deps import DB, CurrentActor, require
from app.schemas.admin import ActiveIn, ExtendTrialIn, ReasonIn
from app.services import admin

router = APIRouter(prefix="/v1/admin", tags=["admin"])
PLATFORM = [Depends(require("platform.shops"))]


@router.get("/overview", dependencies=PLATFORM)
def overview(db: DB) -> Any:
    return admin.overview(db)


@router.get("/shops", dependencies=PLATFORM)
def shops(db: DB, q: str | None = None, status: str | None = None, page: int = 1) -> Any:
    return admin.shops(db, q, status, page)


@router.get("/shops/{shop_id}", dependencies=PLATFORM)
def shop(shop_id: UUID, db: DB) -> Any:
    return admin.shop(db, shop_id)


@router.put("/shops/{shop_id}/active", dependencies=PLATFORM)
def set_shop_active(shop_id: UUID, body: ActiveIn, actor: CurrentActor, db: DB) -> Any:
    return admin.set_shop_active(db, actor, shop_id, body.is_active, body.reason)


@router.post("/shops/{shop_id}/extend-trial", dependencies=PLATFORM)
def extend_trial(shop_id: UUID, body: ExtendTrialIn, actor: CurrentActor, db: DB) -> Any:
    return admin.extend_trial(db, actor, shop_id, body.days, body.reason)


@router.post("/shops/{shop_id}/impersonate", dependencies=PLATFORM)
def impersonate(shop_id: UUID, body: ReasonIn, actor: CurrentActor, db: DB) -> Any:
    return admin.impersonate(db, actor, shop_id, body.reason)


@router.get("/owners", dependencies=PLATFORM)
def owners(db: DB, q: str | None = None, page: int = 1) -> Any:
    return admin.owners(db, q, page)


@router.put("/users/{user_id}/active", dependencies=PLATFORM)
def set_user_active(user_id: UUID, body: ActiveIn, actor: CurrentActor, db: DB) -> Any:
    return admin.set_user_active(db, actor, user_id, body.is_active, body.reason)


@router.post("/users/{user_id}/reset-password", dependencies=PLATFORM)
def reset_password(user_id: UUID, body: ReasonIn, actor: CurrentActor, db: DB) -> Any:
    return admin.reset_password(db, actor, user_id, body.reason)


@router.get("/audit", dependencies=[Depends(require("platform.audit"))])
def audit(
    db: DB,
    shop_id: UUID | None = None,
    actor: str | None = None,
    action: str | None = None,
    page: int = 1,
) -> Any:
    return admin.audit_log(db, shop_id, actor, action, page)
