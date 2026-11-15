"""Platform admin panel API (A + Su; audit is A only)."""

from datetime import date, timedelta
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response

from app.deps import DB, CurrentActor, require
from app.schemas.admin import (
    ActiveIn,
    CollectIn,
    CreateOwnerIn,
    CreateShopIn,
    ExpenseIn,
    ExtendTrialIn,
    GrantAccessIn,
    LinkOwnerIn,
    NotificationIn,
    ReasonIn,
    SaleIn,
    ShopEditIn,
)
from app.services import admin, notifications, platform_ledger

router = APIRouter(prefix="/v1/admin", tags=["admin"])
PLATFORM = [Depends(require("platform.shops"))]
ADMIN_ONLY = [
    Depends(require("platform.config"))
]  # money and destructive changes: admin, not support
CUSTOMERS = [Depends(require("platform.customers"))]
LEDGER = [Depends(require("platform.ledger"))]
From = Annotated[date | None, Query(alias="from")]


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


# --- access, create, edit, delete ---


@router.post("/shops/{shop_id}/access", dependencies=ADMIN_ONLY)
def grant_access(shop_id: UUID, body: GrantAccessIn, actor: CurrentActor, db: DB) -> Any:
    return admin.grant_access(db, actor, shop_id, body.months, body.reason)


@router.post("/shops/{shop_id}/access/revoke", dependencies=ADMIN_ONLY)
def revoke_access(shop_id: UUID, body: ReasonIn, actor: CurrentActor, db: DB) -> Any:
    return admin.revoke_access(db, actor, shop_id, body.reason)


@router.post("/shops", status_code=201, dependencies=PLATFORM)
def create_shop(body: CreateShopIn, actor: CurrentActor, db: DB) -> Any:
    return admin.create_shop(db, actor, body)


@router.patch("/shops/{shop_id}", dependencies=PLATFORM)
def edit_shop(shop_id: UUID, body: ShopEditIn, actor: CurrentActor, db: DB) -> Any:
    changes = body.model_dump(exclude_unset=True, exclude={"reason"})
    return admin.update_shop(db, actor, shop_id, changes, body.reason)


@router.delete("/shops/{shop_id}", status_code=204, dependencies=ADMIN_ONLY)
def delete_shop(
    shop_id: UUID, actor: CurrentActor, db: DB, reason: str = Query(min_length=3)
) -> None:
    admin.delete_shop(db, actor, shop_id, reason)


@router.post("/owners", status_code=201, dependencies=PLATFORM)
def create_owner(body: CreateOwnerIn, actor: CurrentActor, db: DB) -> Any:
    return admin.create_owner(db, actor, body.full_name, str(body.email), body.phone, body.reason)


@router.post("/shops/{shop_id}/owners", dependencies=PLATFORM)
def link_owner(shop_id: UUID, body: LinkOwnerIn, actor: CurrentActor, db: DB) -> Any:
    return admin.link_owner(db, actor, shop_id, body.login, body.reason)


@router.delete("/shops/{shop_id}/owners/{owner_id}", dependencies=PLATFORM)
def unlink_owner(
    shop_id: UUID, owner_id: UUID, actor: CurrentActor, db: DB, reason: str = Query(min_length=3)
) -> Any:
    return admin.unlink_owner(db, actor, shop_id, owner_id, reason)


@router.get("/staff", dependencies=PLATFORM)
def staff(db: DB, q: str | None = None, page: int = 1) -> Any:
    return admin.staff(db, q, page)


@router.get("/customers", dependencies=CUSTOMERS)
def customers(db: DB, q: str | None = None, page: int = 1) -> Any:
    return admin.customers(db, q, page)


@router.get("/customers/export", dependencies=CUSTOMERS)
def export_customers(actor: CurrentActor, db: DB, reason: str = Query(min_length=3)) -> Response:
    body = admin.customers_csv(db, actor, reason)
    name = f"anylo-customers-{date.today()}.csv"
    return Response(
        body, media_type="text/csv", headers={"Content-Disposition": f"attachment; filename={name}"}
    )


# --- notifications & crashes ---


@router.get("/notifications", dependencies=PLATFORM)
def sent_notifications(db: DB) -> Any:
    return notifications.sent(db)


@router.post("/notifications", status_code=201, dependencies=PLATFORM)
def send_notification(body: NotificationIn, actor: CurrentActor, db: DB) -> Any:
    return notifications.send(
        db, actor, body.title, body.body, body.action_url, body.shop_ids, body.expires_in_days
    )


@router.delete("/notifications/{notification_id}", status_code=204, dependencies=PLATFORM)
def revoke_notification(notification_id: UUID, actor: CurrentActor, db: DB) -> None:
    notifications.revoke(db, actor, notification_id)


@router.get("/crash-reports", dependencies=PLATFORM)
def crash_reports(db: DB, page: int = 1) -> Any:
    return notifications.crashes(db, page)


@router.get("/crash-reports/{crash_id}", dependencies=PLATFORM)
def crash_report(crash_id: UUID, db: DB) -> Any:
    return notifications.crash(db, crash_id)


# --- Dofida's own ledger ---


def _range(frm: date | None, to: date | None) -> tuple[date, date]:
    to = to or date.today()
    return frm or to.replace(day=1), to


@router.get("/ledger/summary", dependencies=LEDGER)
def ledger_summary(db: DB, frm: From = None, to: date | None = None) -> Any:
    return platform_ledger.summary(db, *_range(frm, to))


@router.get("/ledger/entries", dependencies=LEDGER)
def ledger_entries(db: DB, frm: From = None, to: date | None = None, trash: bool = False) -> Any:
    a, b = _range(frm, to)
    return platform_ledger.entries(db, a - timedelta(days=3650) if trash else a, b, trash)


@router.get("/ledger/dues", dependencies=LEDGER)
def ledger_dues(db: DB) -> Any:
    return platform_ledger.dues(db)


@router.post("/ledger/sales", status_code=201, dependencies=LEDGER)
def add_sale(body: SaleIn, actor: CurrentActor, db: DB) -> Any:
    return platform_ledger.add_sale(db, actor, body)


@router.post("/ledger/sales/{sale_id}/collect", dependencies=LEDGER)
def collect(sale_id: UUID, body: CollectIn, actor: CurrentActor, db: DB) -> Any:
    return platform_ledger.collect(db, actor, sale_id, body.cash, body.upi)


@router.post("/ledger/expenses", status_code=201, dependencies=LEDGER)
def add_expense(body: ExpenseIn, actor: CurrentActor, db: DB) -> Any:
    return platform_ledger.add_expense(db, actor, body)


@router.delete("/ledger/{kind}/{entry_id}", status_code=204, dependencies=LEDGER)
def delete_entry(
    kind: Literal["sale", "expense"], entry_id: UUID, actor: CurrentActor, db: DB
) -> None:
    platform_ledger.set_deleted(db, actor, kind, entry_id, True)


@router.post("/ledger/{kind}/{entry_id}/restore", status_code=204, dependencies=LEDGER)
def restore_entry(
    kind: Literal["sale", "expense"], entry_id: UUID, actor: CurrentActor, db: DB
) -> None:
    platform_ledger.set_deleted(db, actor, kind, entry_id, False)
