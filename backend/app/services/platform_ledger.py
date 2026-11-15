"""Dofida's own books (PlantBill's admin ledger, ported): what we sell (Anylo, printers, setup) and what we spend.

Not shop data: admin-only by RLS. A sale always splits as cash + UPI + due = amount; collecting a due moves
money from due into cash/UPI. Deleting is soft, so a mistaken tap can be undone."""

from datetime import date, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy.orm import Session

from app.database import Actor
from app.errors import AppError
from app.services import audit
from app.services.sales import _q

ZERO = Decimal("0")


def add_sale(db: Session, actor: Actor, d: Any) -> dict[str, Any]:
    due = d.amount - d.cash_amount - d.upi_amount
    if due < 0:
        raise AppError("ledger.overpaid", "Cash and UPI add up to more than the amount.", 422)
    if d.occurred_on > date.today():
        raise AppError("ledger.future", "This can't be dated in the future.", 422)
    sid = _q(
        db,
        "INSERT INTO admin_sales (title, amount, cash_amount, upi_amount, due_amount, shop_id, customer_name,"
        " customer_phone, note, occurred_on, created_by) VALUES (:t, :a, :c, :u, :d, :s, :cn, :cp, :n, :o, :by)"
        " RETURNING id",
        t=d.title.strip(),
        a=d.amount,
        c=d.cash_amount,
        u=d.upi_amount,
        d=due,
        s=d.shop_id,
        cn=d.customer_name,
        cp=d.customer_phone,
        n=d.note,
        o=d.occurred_on,
        by=actor.user_id,
    ).scalar_one()
    audit.record(
        db, actor, "admin_sale", sid, "create", None, {"title": d.title, "amount": str(d.amount)}
    )
    return _sale(db, sid)


def _sale(db: Session, sid: UUID) -> dict[str, Any]:
    r = (
        _q(
            db,
            "SELECT a.*, s.name AS shop_name FROM admin_sales a LEFT JOIN shops s ON s.id = a.shop_id WHERE a.id = :i",
            i=sid,
        )
        .mappings()
        .first()
    )
    if not r:
        raise AppError("ledger.not_found", "This entry was not found.", 404)
    return dict(r)


def collect(db: Session, actor: Actor, sid: UUID, cash: Decimal, upi: Decimal) -> dict[str, Any]:
    s = _sale(db, sid)
    if s["deleted_at"]:
        raise AppError("ledger.not_found", "This entry was not found.", 404)
    if cash + upi <= 0 or cash + upi > s["due_amount"]:
        raise AppError(
            "ledger.bad_collect", f"Collect between ₹0.01 and ₹{s['due_amount']:,.2f}.", 422
        )
    _q(
        db,
        "UPDATE admin_sales SET cash_amount = cash_amount + :c, upi_amount = upi_amount + :u,"
        " due_amount = due_amount - :c - :u WHERE id = :i",
        c=cash,
        u=upi,
        i=sid,
    )
    audit.record(
        db, actor, "admin_sale", sid, "collect", None, {"cash": str(cash), "upi": str(upi)}
    )
    return _sale(db, sid)


def add_expense(db: Session, actor: Actor, d: Any) -> dict[str, Any]:
    if d.occurred_on > date.today():
        raise AppError("ledger.future", "This can't be dated in the future.", 422)
    eid = _q(
        db,
        "INSERT INTO admin_expenses (reason, amount, payment_method, note, occurred_on, created_by)"
        " VALUES (:r, :a, :m, :n, :o, :by) RETURNING id",
        r=d.reason.strip(),
        a=d.amount,
        m=d.payment_method,
        n=d.note,
        o=d.occurred_on,
        by=actor.user_id,
    ).scalar_one()
    audit.record(
        db,
        actor,
        "admin_expense",
        eid,
        "create",
        None,
        {"reason": d.reason, "amount": str(d.amount)},
    )
    return dict(_q(db, "SELECT * FROM admin_expenses WHERE id = :i", i=eid).mappings().one())


TABLE = {"sale": "admin_sales", "expense": "admin_expenses"}


def set_deleted(db: Session, actor: Actor, kind: str, eid: UUID, deleted: bool) -> None:
    t = TABLE[kind]
    r = _q(
        db,
        f"UPDATE {t} SET deleted_at = CASE WHEN :d THEN now() END, deleted_by = CASE WHEN :d THEN CAST(:u AS uuid) END"
        f" WHERE id = :i AND (deleted_at IS NULL) = :d RETURNING id",
        d=deleted,
        u=actor.user_id,
        i=eid,
    ).first()
    if not r:
        raise AppError("ledger.not_found", "This entry was not found.", 404)
    audit.record(db, actor, t, eid, "delete" if deleted else "restore", None, None)


def entries(db: Session, start: date, end: date, trash: bool = False) -> dict[str, Any]:
    flag = "IS NOT NULL" if trash else "IS NULL"
    sales = [
        dict(r)
        for r in _q(
            db,
            "SELECT a.*, s.name AS shop_name FROM admin_sales a LEFT JOIN shops s ON s.id = a.shop_id"
            f" WHERE a.deleted_at {flag} AND a.occurred_on BETWEEN :a AND :b ORDER BY a.occurred_on DESC, a.created_at DESC",
            a=start,
            b=end,
        ).mappings()
    ]
    expenses = [
        dict(r)
        for r in _q(
            db,
            f"SELECT * FROM admin_expenses WHERE deleted_at {flag} AND occurred_on BETWEEN :a AND :b"
            " ORDER BY occurred_on DESC, created_at DESC",
            a=start,
            b=end,
        ).mappings()
    ]
    return {"sales": sales, "expenses": expenses}


def dues(db: Session) -> list[dict[str, Any]]:
    """Every sale with money still owed, whatever its date."""
    return [
        dict(r)
        for r in _q(
            db,
            "SELECT a.*, s.name AS shop_name FROM admin_sales a LEFT JOIN shops s ON s.id = a.shop_id"
            " WHERE a.deleted_at IS NULL AND a.due_amount > 0 ORDER BY a.occurred_on",
        ).mappings()
    ]


def summary(db: Session, start: date, end: date) -> dict[str, Any]:
    s = _q(
        db,
        "SELECT coalesce(sum(amount), 0) AS sales, count(*) AS sales_count, coalesce(sum(cash_amount), 0) AS cash,"
        " coalesce(sum(upi_amount), 0) AS upi, coalesce(sum(due_amount), 0) AS due"
        " FROM admin_sales WHERE deleted_at IS NULL AND occurred_on BETWEEN :a AND :b",
        a=start,
        b=end,
    ).one()
    all_due = _q(
        db,
        "SELECT coalesce(sum(due_amount), 0) AS due, count(*) FILTER (WHERE due_amount > 0) AS n"
        " FROM admin_sales WHERE deleted_at IS NULL",
    ).one()
    e = _q(
        db,
        "SELECT coalesce(sum(amount), 0) AS total, count(*) AS n FROM admin_expenses"
        " WHERE deleted_at IS NULL AND occurred_on BETWEEN :a AND :b",
        a=start,
        b=end,
    ).one()
    by_day: dict[date, dict[str, Decimal]] = {}
    for r in _q(
        db,
        "SELECT occurred_on AS d, sum(cash_amount + upi_amount) AS v, 'in' AS k FROM admin_sales"
        " WHERE deleted_at IS NULL AND occurred_on BETWEEN :a AND :b GROUP BY 1"
        " UNION ALL SELECT occurred_on, sum(amount), 'out' FROM admin_expenses"
        " WHERE deleted_at IS NULL AND occurred_on BETWEEN :a AND :b GROUP BY 1",
        a=start,
        b=end,
    ):
        by_day.setdefault(r.d, {"in": ZERO, "out": ZERO})[r.k] = r.v
    days = min((end - start).days, 366)
    return {
        "from": start,
        "to": end,
        "total_sales": s.sales,
        "sales_count": s.sales_count,
        "cash_collected": s.cash,
        "upi_collected": s.upi,
        "outstanding_due": s.due,
        "outstanding_due_all_time": all_due.due,
        "dues_count_all_time": all_due.n,
        "total_expenses": e.total,
        "expenses_count": e.n,
        "net_collected": s.cash + s.upi - e.total,
        "trend": [
            {"day": d, **by_day.get(d, {"in": ZERO, "out": ZERO})}
            for d in (start + timedelta(days=i) for i in range(days + 1))
        ],
    }
