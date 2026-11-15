"""Platform admin (docs/19-roadmap.md M7 Admin, phase A): overview, shops, owners, safe fixes, view-as-shop, audit.

Runs as role admin/support under RLS (the platform predicate), never through privileged_session()."""

import csv
import io
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy.orm import Session

from app.database import Actor
from app.errors import AppError
from app.security import create_impersonation_token, hash_password
from app.services import audit
from app.services.auth import create_shop_owner, temp_password
from app.services.sales import _q

PAGE = 50
SUPPORT_MAX_TRIAL_DAYS = 30
SHOP_ROLES = ("owner", "manager", "salesperson", "accountant")


def _paging(page: int) -> dict[str, Any]:
    return {"lim": PAGE, "off": max(page - 1, 0) * PAGE}


def _log(
    db: Session,
    actor: Actor,
    shop_id: UUID | None,
    entity: str,
    eid: object,
    action: str,
    before: dict[str, Any] | None,
    after: dict[str, Any] | None,
) -> None:
    # Admin actions are filed under the shop they touch, so the shop's own audit shows them too.
    audit.record(db, Actor(actor.user_id, actor.role, shop_id), entity, eid, action, before, after)


def overview(db: Session) -> dict[str, Any]:
    c = _q(
        db,
        """
        SELECT
          count(*) FILTER (WHERE s.deleted_at IS NULL) AS shops,
          count(*) FILTER (WHERE s.deleted_at IS NULL AND NOT s.is_active) AS switched_off,
          count(*) FILTER (WHERE s.deleted_at IS NULL AND sub.status = 'trialing') AS trialing,
          count(*) FILTER (WHERE s.deleted_at IS NULL AND sub.status IN ('active','past_due','grace')) AS paying,
          count(*) FILTER (WHERE s.deleted_at IS NULL AND sub.status IN ('expired','cancelled')) AS expired,
          count(*) FILTER (WHERE s.deleted_at IS NULL AND sub.status = 'comped') AS comped,
          count(*) FILTER (WHERE s.created_at >= now() - interval '7 days') AS signups_7d,
          count(*) FILTER (WHERE s.created_at >= now() - interval '30 days') AS signups_30d,
          coalesce(sum(p.price) FILTER (WHERE sub.status IN ('active','past_due','grace') AND p.interval = 'month'), 0)
            + coalesce(sum(round(p.price / 12, 2)) FILTER (WHERE sub.status IN ('active','past_due','grace') AND p.interval = 'year'), 0) AS mrr
        FROM shops s LEFT JOIN subscriptions sub ON sub.shop_id = s.id LEFT JOIN plans p ON p.id = sub.plan_id""",
    ).one()
    bills = _q(
        db,
        "SELECT count(*) FILTER (WHERE issued_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata') AS today,"
        " count(*) FILTER (WHERE issued_at >= now() - interval '30 days') AS last_30d"
        " FROM invoices WHERE status = 'issued'",
    ).one()
    # Trials that ended: converted = now paying. ponytail: no status history yet, so this is "ever ended trial", not per month.
    conv = _q(
        db,
        "SELECT count(*) FILTER (WHERE status IN ('active','past_due','grace')) AS won, count(*) AS ended"
        " FROM subscriptions WHERE trial_ends_at < now()",
    ).one()
    people = _q(
        db,
        "SELECT count(*) FILTER (WHERE role IN ('manager','salesperson','accountant')) AS staff,"
        " count(*) FILTER (WHERE role = 'owner') AS owners FROM users WHERE is_active",
    ).one()
    health = _q(
        db,
        "SELECT count(*) FILTER (WHERE EXISTS (SELECT 1 FROM invoices i WHERE i.shop_id = s.id"
        "   AND i.issued_at >= now() - interval '7 days')) AS active_7d,"
        " count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM shop_owners so WHERE so.shop_id = s.id)) AS no_owner"
        " FROM shops s WHERE s.deleted_at IS NULL",
    ).one()
    trend = _q(
        db,
        "SELECT d::date AS day,"
        " (SELECT count(*) FROM invoices i WHERE i.status = 'issued' AND (i.issued_at AT TIME ZONE 'Asia/Kolkata')::date = d::date) AS bills,"
        " (SELECT count(*) FROM shops s WHERE (s.created_at AT TIME ZONE 'Asia/Kolkata')::date = d::date) AS new_shops"
        " FROM generate_series((now() AT TIME ZONE 'Asia/Kolkata')::date - 29, (now() AT TIME ZONE 'Asia/Kolkata')::date, interval '1 day') d"
        " ORDER BY 1",
    ).mappings()
    return dict(c._mapping) | {
        "staff": people.staff,
        "owners": people.owners,
        "active_7d": health.active_7d,
        "no_owner": health.no_owner,
        "trend": [dict(r) for r in trend],
        "bills_today": bills.today,
        "bills_30d": bills.last_30d,
        "trial_conversion_pct": round(100 * conv.won / conv.ended, 1) if conv.ended else None,
        "attention": attention(db),
    }


def attention(db: Session) -> list[dict[str, Any]]:
    """Shops someone should look at today, most urgent first."""
    rows = _q(
        db,
        """
        WITH last AS (SELECT shop_id, max(issued_at) AS last_bill, count(*) AS bills FROM invoices GROUP BY shop_id)
        SELECT s.id, s.name, sub.status, sub.trial_ends_at, l.last_bill, coalesce(l.bills, 0) AS bills,
          CASE
            WHEN sub.status IN ('past_due','grace') THEN 'payment_failed'
            WHEN sub.status = 'trialing' AND sub.trial_ends_at < now() + interval '3 days' AND coalesce(l.bills, 0) = 0 THEN 'trial_ending_no_bills'
            WHEN sub.status = 'trialing' AND sub.trial_ends_at < now() + interval '3 days' THEN 'trial_ending'
            WHEN s.created_at < now() - interval '3 days' AND coalesce(l.bills, 0) = 0 THEN 'never_billed'
            WHEN l.last_bill < now() - interval '14 days' THEN 'gone_quiet'
          END AS reason
        FROM shops s JOIN subscriptions sub ON sub.shop_id = s.id LEFT JOIN last l ON l.shop_id = s.id
        WHERE s.deleted_at IS NULL AND s.is_active AND sub.status NOT IN ('expired','cancelled')""",
    ).mappings()
    order = [
        "payment_failed",
        "trial_ending_no_bills",
        "trial_ending",
        "never_billed",
        "gone_quiet",
    ]
    found = [dict(r) for r in rows if r["reason"]]
    return sorted(found, key=lambda r: (order.index(r["reason"]), r["trial_ends_at"]))[:25]


SHOP_LIST = """
  SELECT s.id, s.name, s.business_type, s.city, st.name AS state, s.is_active, s.created_at,
    t.gst_scheme, t.gstin, sub.status AS subscription, sub.trial_ends_at, sub.comped_until,
    o.id AS owner_id, o.full_name AS owner_name, o.phone AS owner_phone, o.email AS owner_email, o.last_login_at,
    (SELECT max(issued_at) FROM invoices i WHERE i.shop_id = s.id) AS last_bill_at,
    (SELECT count(*) FROM invoices i WHERE i.shop_id = s.id AND i.issued_at >= now() - interval '30 days') AS bills_30d,
    (SELECT count(*) FROM users u WHERE u.shop_id = s.id AND u.is_active) AS staff
  FROM shops s
  JOIN gst_states st ON st.code = s.state_code
  LEFT JOIN shop_tax_profiles t ON t.shop_id = s.id
  LEFT JOIN subscriptions sub ON sub.shop_id = s.id
  LEFT JOIN LATERAL (SELECT u.* FROM shop_owners so JOIN users u ON u.id = so.owner_id
                     WHERE so.shop_id = s.id ORDER BY so.created_at LIMIT 1) o ON true"""

STATUS_FILTER = {
    "trialing": "sub.status = 'trialing'",
    "paying": "sub.status IN ('active','past_due','grace')",
    "expired": "sub.status IN ('expired','cancelled')",
    "switched_off": "NOT s.is_active",
    "free": "sub.status = 'comped'",
}


def shops(db: Session, q: str | None, status: str | None, page: int) -> dict[str, Any]:
    where, p = ["s.deleted_at IS NULL"], _paging(page)
    if status:
        if status not in STATUS_FILTER:
            raise AppError("admin.bad_filter", "Unknown filter.", 422)
        where.append(STATUS_FILTER[status])
    if q and q.strip():
        term = q.strip()
        p["q"], p["like"] = term, f"%{term}%"
        # One box finds a shop by its name, phone, GSTIN or city, or by its owner's name, phone or email.
        where.append(
            "(s.name ILIKE :like OR s.phone ILIKE :like OR s.city ILIKE :like OR t.gstin ILIKE :like"
            " OR EXISTS (SELECT 1 FROM shop_owners so JOIN users u ON u.id = so.owner_id WHERE so.shop_id = s.id"
            "   AND (u.full_name ILIKE :like OR u.phone ILIKE :like OR u.email ILIKE :like)))"
        )
    cond = " AND ".join(where)
    total = _q(
        db,
        f"SELECT count(*) FROM shops s LEFT JOIN shop_tax_profiles t ON t.shop_id = s.id"
        f" LEFT JOIN subscriptions sub ON sub.shop_id = s.id WHERE {cond}",
        **p,
    ).scalar()
    items = [
        dict(r)
        for r in _q(
            db, f"{SHOP_LIST} WHERE {cond} ORDER BY s.created_at DESC LIMIT :lim OFFSET :off", **p
        ).mappings()
    ]
    return {"items": items, "total": total, "page": page, "page_size": PAGE}


def shop(db: Session, sid: UUID) -> dict[str, Any]:
    row = _q(db, f"{SHOP_LIST} WHERE s.id = :i AND s.deleted_at IS NULL", i=sid).mappings().first()
    if not row:
        raise AppError("admin.shop_not_found", "This shop was not found.", 404)
    profile = (
        _q(
            db,
            "SELECT phone, email, address_line1, address_line2, pincode, onboarding_completed_at FROM shops WHERE id = :i",
            i=sid,
        )
        .mappings()
        .one()
    )
    people = [
        dict(r)
        for r in _q(
            db,
            "SELECT u.id, u.full_name, u.email, u.phone, u.role, u.is_active, u.last_login_at, u.created_at FROM users u"
            " WHERE u.shop_id = :i OR u.id IN (SELECT owner_id FROM shop_owners WHERE shop_id = :i)"
            " ORDER BY array_position(ARRAY['owner','manager','accountant','salesperson'], u.role), u.full_name",
            i=sid,
        ).mappings()
    ]
    sub = (
        _q(
            db,
            "SELECT sub.status, sub.trial_ends_at, sub.current_period_end, sub.grace_ends_at, sub.comped_until,"
            " sub.razorpay_subscription_id, p.name AS plan, p.price FROM subscriptions sub JOIN plans p ON p.id = sub.plan_id"
            " WHERE sub.shop_id = :i",
            i=sid,
        )
        .mappings()
        .first()
    )
    days = {
        str(r.day): r.bills
        for r in _q(
            db,
            "SELECT (issued_at AT TIME ZONE 'Asia/Kolkata')::date AS day, count(*) AS bills FROM invoices"
            " WHERE shop_id = :i AND issued_at >= now() - interval '30 days' GROUP BY 1",
            i=sid,
        )
    }
    today = datetime.now(UTC).date()
    usage = (
        _q(
            db,
            "SELECT (SELECT count(*) FROM products WHERE shop_id = :i AND deleted_at IS NULL) AS items,"
            " (SELECT count(*) FROM customers WHERE shop_id = :i) AS customers,"
            " (SELECT count(*) FROM invoices WHERE shop_id = :i AND status = 'issued') AS bills_total",
            i=sid,
        )
        .mappings()
        .one()
    )
    devices = [
        dict(r)
        for r in _q(
            db,
            "SELECT DISTINCT ON (a.platform, a.device_label) a.platform, a.device_label, a.last_used_at FROM auth_sessions a"
            " JOIN users u ON u.id = a.user_id WHERE (u.shop_id = :i OR u.id IN (SELECT owner_id FROM shop_owners WHERE shop_id = :i))"
            " ORDER BY a.platform, a.device_label, a.last_used_at DESC",
            i=sid,
        ).mappings()
    ]
    return dict(row) | {
        "profile": dict(profile),
        "people": people,
        "subscription_detail": dict(sub) if sub else None,
        "bills_by_day": [
            {"day": str(d), "bills": days.get(str(d), 0)}
            for d in (today - timedelta(days=n) for n in range(29, -1, -1))
        ],
        "usage": dict(usage),
        "devices": devices,
        "audit": audit_log(db, shop_id=sid, page=1)["items"][:20],
    }


def set_shop_active(
    db: Session, actor: Actor, sid: UUID, active: bool, reason: str
) -> dict[str, Any]:
    r = _q(
        db,
        "UPDATE shops SET is_active = :a WHERE id = :i AND deleted_at IS NULL RETURNING name",
        a=active,
        i=sid,
    ).first()
    if not r:
        raise AppError("admin.shop_not_found", "This shop was not found.", 404)
    _log(
        db,
        actor,
        sid,
        "shop",
        sid,
        "switch_on" if active else "switch_off",
        None,
        {"reason": reason},
    )
    return shop(db, sid)


def extend_trial(db: Session, actor: Actor, sid: UUID, days: int, reason: str) -> dict[str, Any]:
    if actor.role == "support" and days > SUPPORT_MAX_TRIAL_DAYS:
        raise AppError(
            "admin.support_limit",
            f"Support can extend a trial by up to {SUPPORT_MAX_TRIAL_DAYS} days.",
            403,
        )
    before = _q(
        db, "SELECT status, trial_ends_at FROM subscriptions WHERE shop_id = :i", i=sid
    ).first()
    if not before:
        raise AppError("admin.shop_not_found", "This shop was not found.", 404)
    if before.status not in ("trialing", "expired"):
        raise AppError(
            "admin.not_trial", "Only a trial (or an expired trial) can be extended.", 409
        )
    # From today if the trial already ran out, otherwise from its current end.
    _q(
        db,
        "UPDATE subscriptions SET status = 'trialing', trial_ends_at = greatest(trial_ends_at, now()) + make_interval(days => :d)"
        " WHERE shop_id = :i",
        d=days,
        i=sid,
    )
    _log(
        db,
        actor,
        sid,
        "subscription",
        sid,
        "extend_trial",
        {"status": before.status, "trial_ends_at": before.trial_ends_at},
        {"days": days, "reason": reason},
    )
    return shop(db, sid)


def owners(db: Session, q: str | None, page: int) -> dict[str, Any]:
    where, p = ["u.role = 'owner'"], _paging(page)
    if q and q.strip():
        p["like"] = f"%{q.strip()}%"
        where.append("(u.full_name ILIKE :like OR u.email ILIKE :like OR u.phone ILIKE :like)")
    cond = " AND ".join(where)
    total = _q(db, f"SELECT count(*) FROM users u WHERE {cond}", **p).scalar()
    items = [
        dict(r)
        for r in _q(
            db,
            "SELECT u.id, u.full_name, u.email, u.phone, u.is_active, u.last_login_at, u.created_at,"
            " coalesce(json_agg(json_build_object('id', s.id, 'name', s.name)) FILTER (WHERE s.id IS NOT NULL), '[]') AS shops"
            " FROM users u LEFT JOIN shop_owners so ON so.owner_id = u.id LEFT JOIN shops s ON s.id = so.shop_id AND s.deleted_at IS NULL"
            f" WHERE {cond} GROUP BY u.id ORDER BY u.created_at DESC LIMIT :lim OFFSET :off",
            **p,
        ).mappings()
    ]
    return {"items": items, "total": total, "page": page, "page_size": PAGE}


def _shop_user(db: Session, uid: UUID) -> Any:
    u = _q(
        db,
        "SELECT id, role, shop_id, full_name, email, (SELECT shop_id FROM shop_owners WHERE owner_id = :i LIMIT 1) AS owned"
        " FROM users WHERE id = :i",
        i=uid,
    ).first()
    # Platform accounts are managed from the server, never from this panel.
    if not u or u.role not in SHOP_ROLES:
        raise AppError("admin.user_not_found", "This login was not found.", 404)
    return u


def set_user_active(
    db: Session, actor: Actor, uid: UUID, active: bool, reason: str
) -> dict[str, Any]:
    u = _shop_user(db, uid)
    # Bumping the token version logs the person out everywhere straight away.
    _q(
        db,
        "UPDATE users SET is_active = :a, token_version = token_version + CASE WHEN :a THEN 0 ELSE 1 END WHERE id = :i",
        a=active,
        i=uid,
    )
    _log(
        db,
        actor,
        u.shop_id or u.owned,
        "user",
        uid,
        "login_on" if active else "login_off",
        None,
        {"reason": reason},
    )
    return {"id": uid, "is_active": active}


def reset_password(db: Session, actor: Actor, uid: UUID, reason: str) -> dict[str, Any]:
    """A one-time password the person must change at next login. Shown once, to read out on the phone."""
    u = _shop_user(db, uid)
    pw = temp_password()
    _q(
        db,
        "UPDATE users SET password_hash = :h, must_change_password = true, token_version = token_version + 1,"
        " failed_logins = 0, locked_until = NULL WHERE id = :i",
        h=hash_password(pw),
        i=uid,
    )
    _log(db, actor, u.shop_id or u.owned, "user", uid, "reset_password", None, {"reason": reason})
    return {"id": uid, "temporary_password": pw}


def impersonate(db: Session, actor: Actor, sid: UUID, reason: str) -> dict[str, Any]:
    name = _q(db, "SELECT name FROM shops WHERE id = :i AND deleted_at IS NULL", i=sid).scalar()
    if not name:
        raise AppError("admin.shop_not_found", "This shop was not found.", 404)
    assert actor.user_id is not None
    ver = _q(db, "SELECT token_version FROM users WHERE id = :i", i=actor.user_id).scalar_one()
    _log(db, actor, sid, "shop", sid, "view_as", None, {"reason": reason})
    return {
        "access_token": create_impersonation_token(user_id=actor.user_id, version=ver, shop_id=sid),
        "shop_id": sid,
        "shop_name": name,
        "minutes": 30,
    }


def audit_log(
    db: Session,
    shop_id: UUID | None = None,
    actor_q: str | None = None,
    action: str | None = None,
    page: int = 1,
) -> dict[str, Any]:
    where, p = ["true"], _paging(page)
    if shop_id:
        where.append("a.shop_id = :s")
        p["s"] = shop_id
    if actor_q and actor_q.strip():
        where.append("a.actor_email ILIKE :aq")
        p["aq"] = f"%{actor_q.strip()}%"
    if action and action.strip():
        where.append("a.action = :ac")
        p["ac"] = action.strip()
    cond = " AND ".join(where)
    items = [
        dict(r)
        for r in _q(
            db,
            "SELECT a.id, a.at, a.shop_id, s.name AS shop_name, a.actor_email, a.actor_role, a.entity, a.entity_id,"
            " a.action, a.before, a.after FROM audit_log a LEFT JOIN shops s ON s.id = a.shop_id"
            f" WHERE {cond} ORDER BY a.at DESC, a.id DESC LIMIT :lim OFFSET :off",
            **p,
        ).mappings()
    ]
    return {"items": items, "page": page, "page_size": PAGE}


# --- free access (lifetime or N months) ---


def grant_access(
    db: Session, actor: Actor, sid: UUID, months: int | None, reason: str
) -> dict[str, Any]:
    """Free use of Anylo: for N months, or for life (months=None)."""
    before = _q(
        db, "SELECT status, comped_until FROM subscriptions WHERE shop_id = :i", i=sid
    ).first()
    if not before:
        raise AppError("admin.shop_not_found", "This shop was not found.", 404)
    _q(
        db,
        "UPDATE subscriptions SET status = 'comped', comped_until = CASE WHEN CAST(:m AS int) IS NULL THEN NULL"
        " ELSE greatest(coalesce(comped_until, now()), now()) + make_interval(months => CAST(:m AS int)) END"
        " WHERE shop_id = :i",
        m=months,
        i=sid,
    )
    _log(
        db,
        actor,
        sid,
        "subscription",
        sid,
        "grant_access",
        {"status": before.status, "comped_until": before.comped_until},
        {"months": months or "lifetime", "reason": reason},
    )
    return shop(db, sid)


def revoke_access(db: Session, actor: Actor, sid: UUID, reason: str) -> dict[str, Any]:
    r = _q(
        db,
        "UPDATE subscriptions SET status = CASE WHEN trial_ends_at > now() THEN 'trialing' ELSE 'expired' END,"
        " comped_until = NULL WHERE shop_id = :i AND status = 'comped' RETURNING status",
        i=sid,
    ).first()
    if not r:
        raise AppError("admin.not_comped", "This shop doesn't have free access.", 409)
    _log(
        db,
        actor,
        sid,
        "subscription",
        sid,
        "revoke_access",
        None,
        {"now": r.status, "reason": reason},
    )
    return shop(db, sid)


# --- create / edit / delete shops ---


def create_shop(db: Session, actor: Actor, data: Any) -> dict[str, Any]:
    """Assisted onboarding: the admin sets the shop up and reads out a one-time password."""
    pw = temp_password()
    user = create_shop_owner(
        db,
        shop_name=data.shop_name,
        owner_name=data.owner_name,
        phone=data.phone,
        email=str(data.email),
        business_type=data.business_type,
        state_code=data.state_code,
        password=pw,
        must_change=True,
    )
    sid = _q(db, "SELECT shop_id FROM shop_owners WHERE owner_id = :o", o=user.id).scalar_one()
    _log(
        db, actor, sid, "shop", sid, "create", None, {"name": data.shop_name, "reason": data.reason}
    )
    return {"shop_id": sid, "login": str(data.email), "phone": data.phone, "temporary_password": pw}


SHOP_FIELDS = (
    "name",
    "business_type",
    "phone",
    "email",
    "address_line1",
    "address_line2",
    "city",
    "pincode",
)


def update_shop(
    db: Session, actor: Actor, sid: UUID, changes: dict[str, Any], reason: str
) -> dict[str, Any]:
    changes = {k: v for k, v in changes.items() if k in SHOP_FIELDS}
    before = (
        _q(
            db,
            f"SELECT {', '.join(SHOP_FIELDS)} FROM shops WHERE id = :i AND deleted_at IS NULL",
            i=sid,
        )
        .mappings()
        .first()
    )
    if not before:
        raise AppError("admin.shop_not_found", "This shop was not found.", 404)
    if changes:
        sets = ", ".join(f"{k} = :{k}" for k in changes)
        _q(db, f"UPDATE shops SET {sets} WHERE id = :i", i=sid, **changes)
    _log(
        db,
        actor,
        sid,
        "shop",
        sid,
        "edit",
        {k: before[k] for k in changes},
        {**changes, "reason": reason},
    )
    return shop(db, sid)


def delete_shop(db: Session, actor: Actor, sid: UUID, reason: str) -> None:
    """Soft delete: hidden everywhere and switched off; rows stay for the legal retention period."""
    r = _q(
        db,
        "UPDATE shops SET deleted_at = now(), is_active = false WHERE id = :i AND deleted_at IS NULL RETURNING name",
        i=sid,
    ).first()
    if not r:
        raise AppError("admin.shop_not_found", "This shop was not found.", 404)
    _log(db, actor, sid, "shop", sid, "delete", {"name": r.name}, {"reason": reason})


# --- owners on a shop ---


def create_owner(
    db: Session, actor: Actor, full_name: str, email: str, phone: str | None, reason: str
) -> dict[str, Any]:
    taken = _q(
        db,
        "SELECT 1 FROM users WHERE email = :e OR (CAST(:p AS text) IS NOT NULL AND phone = :p)",
        e=email,
        p=phone,
    ).first()
    if taken:
        raise AppError(
            "auth.account_exists", "An account with this email or mobile already exists.", 409
        )
    pw = temp_password()
    uid = _q(
        db,
        "INSERT INTO users (email, phone, full_name, password_hash, role, must_change_password)"
        " VALUES (:e, :p, :n, :h, 'owner', true) RETURNING id",
        e=email,
        p=phone,
        n=full_name.strip(),
        h=hash_password(pw),
    ).scalar_one()
    _log(db, actor, None, "user", uid, "create_owner", None, {"email": email, "reason": reason})
    return {"id": uid, "login": email, "temporary_password": pw}


def link_owner(db: Session, actor: Actor, sid: UUID, login: str, reason: str) -> dict[str, Any]:
    v = login.strip().lower()
    field = "phone" if v.isdigit() else "email"
    u = _q(db, f"SELECT id, role FROM users WHERE {field} = :v", v=v).first()
    if not u or u.role != "owner":
        raise AppError(
            "admin.owner_not_found",
            "No owner login with that email or mobile. Create the owner first.",
            404,
        )
    _q(
        db,
        "INSERT INTO shop_owners (shop_id, owner_id) VALUES (:s, :o) ON CONFLICT DO NOTHING",
        s=sid,
        o=u.id,
    )
    _log(db, actor, sid, "shop", sid, "add_owner", None, {"owner": login, "reason": reason})
    return shop(db, sid)


def unlink_owner(
    db: Session, actor: Actor, sid: UUID, owner_id: UUID, reason: str
) -> dict[str, Any]:
    n = _q(db, "SELECT count(*) FROM shop_owners WHERE shop_id = :s", s=sid).scalar_one()
    if n <= 1:
        raise AppError(
            "admin.last_owner", "A shop needs at least one owner. Add another owner first.", 409
        )
    gone = _q(
        db,
        "DELETE FROM shop_owners WHERE shop_id = :s AND owner_id = :o RETURNING owner_id",
        s=sid,
        o=owner_id,
    ).first()
    if not gone:
        raise AppError("admin.owner_not_found", "That owner isn't on this shop.", 404)
    _log(
        db, actor, sid, "shop", sid, "remove_owner", {"owner_id": str(owner_id)}, {"reason": reason}
    )
    return shop(db, sid)


# --- directories ---


def staff(db: Session, q: str | None, page: int) -> dict[str, Any]:
    where, p = ["u.role IN ('manager','salesperson','accountant')"], _paging(page)
    if q and q.strip():
        p["like"] = f"%{q.strip()}%"
        where.append(
            "(u.full_name ILIKE :like OR u.email ILIKE :like OR u.phone ILIKE :like OR s.name ILIKE :like)"
        )
    cond = " AND ".join(where)
    total = _q(
        db, f"SELECT count(*) FROM users u LEFT JOIN shops s ON s.id = u.shop_id WHERE {cond}", **p
    ).scalar()
    items = [
        dict(r)
        for r in _q(
            db,
            "SELECT u.id, u.full_name, u.email, u.phone, u.role, u.is_active, u.last_login_at, u.created_at,"
            " s.id AS shop_id, s.name AS shop_name,"
            " (SELECT count(*) FROM invoices i WHERE i.created_by = u.id) AS bills,"
            " (SELECT max(issued_at) FROM invoices i WHERE i.created_by = u.id) AS last_bill_at"
            f" FROM users u LEFT JOIN shops s ON s.id = u.shop_id WHERE {cond}"
            " ORDER BY u.created_at DESC LIMIT :lim OFFSET :off",
            **p,
        ).mappings()
    ]
    return {"items": items, "total": total, "page": page, "page_size": PAGE}


def _mask(phone: str | None) -> str | None:
    return f"{phone[:2]}******{phone[-2:]}" if phone and len(phone) >= 6 else phone


def customers(db: Session, q: str | None, page: int) -> dict[str, Any]:
    """Every shop's customers (PII, admin only). Phones are masked here; the full list is an audited export."""
    where, p = ["true"], _paging(page)
    if q and q.strip():
        p["like"] = f"%{q.strip()}%"
        where.append(
            "(c.name ILIKE :like OR c.phone ILIKE :like OR c.gstin ILIKE :like OR s.name ILIKE :like)"
        )
    cond = " AND ".join(where)
    total = _q(
        db, f"SELECT count(*) FROM customers c JOIN shops s ON s.id = c.shop_id WHERE {cond}", **p
    ).scalar()
    rows = [
        dict(r)
        for r in _q(
            db,
            "SELECT c.id, c.name, c.phone, c.gstin, c.created_at, s.id AS shop_id, s.name AS shop_name,"
            " (SELECT count(*) FROM invoices i WHERE i.customer_id = c.id AND i.status = 'issued') AS bills"
            f" FROM customers c JOIN shops s ON s.id = c.shop_id WHERE {cond}"
            " ORDER BY c.created_at DESC LIMIT :lim OFFSET :off",
            **p,
        ).mappings()
    ]
    for r in rows:
        r["phone"] = _mask(r["phone"])
    return {"items": rows, "total": total, "page": page, "page_size": PAGE}


def customers_csv(db: Session, actor: Actor, reason: str) -> str:
    out = io.StringIO()
    w = csv.writer(out)
    w.writerow(["shop", "name", "phone", "gstin", "bills", "added_on"])
    for r in _q(
        db,
        "SELECT s.name AS shop, c.name, c.phone, c.gstin, c.created_at,"
        " (SELECT count(*) FROM invoices i WHERE i.customer_id = c.id AND i.status = 'issued') AS bills"
        " FROM customers c JOIN shops s ON s.id = c.shop_id ORDER BY s.name, c.name",
    ):
        w.writerow([r.shop, r.name, r.phone, r.gstin or "", r.bills, r.created_at.date()])
    _log(db, actor, None, "customers", "all", "export", None, {"reason": reason})
    return out.getvalue()
