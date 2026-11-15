"""In-app notifications from the Anylo team to shops, and crash reports from the apps (M7 admin)."""

import json
from typing import Any
from uuid import UUID

from sqlalchemy.orm import Session

from app.database import Actor, privileged_session
from app.errors import AppError
from app.services import audit
from app.services.sales import _q

PAGE = 50
MAX_CRASH_BYTES = 256 * 1024
MAX_TEXT = 20_000


# --- admin side ---


def send(
    db: Session,
    actor: Actor,
    title: str,
    body: str,
    action_url: str | None,
    shop_ids: list[UUID] | None,
    expires_in_days: int | None,
) -> dict[str, Any]:
    """shop_ids None or empty sends to every shop."""
    target = "shops" if shop_ids else "all"
    if shop_ids:
        found = {
            r.id
            for r in _q(
                db, "SELECT id FROM shops WHERE id = ANY(:i) AND deleted_at IS NULL", i=shop_ids
            )
        }
        if len(found) != len(set(shop_ids)):
            raise AppError("admin.shop_not_found", "One of the chosen shops was not found.", 404)
    nid = _q(
        db,
        "INSERT INTO notifications (title, body, action_url, target, created_by, expires_at)"
        " VALUES (:t, :b, :u, :tg, :c, CASE WHEN CAST(:d AS int) IS NULL THEN NULL"
        "   ELSE now() + make_interval(days => CAST(:d AS int)) END) RETURNING id",
        t=title.strip(),
        b=body.strip(),
        u=action_url,
        tg=target,
        c=actor.user_id,
        d=expires_in_days,
    ).scalar_one()
    for sid in set(shop_ids or []):
        _q(
            db,
            "INSERT INTO notification_targets (notification_id, shop_id) VALUES (:n, :s)",
            n=nid,
            s=sid,
        )
    audit.record(
        db,
        actor,
        "notification",
        nid,
        "send",
        None,
        {"title": title, "shops": len(shop_ids or []) or "all"},
    )
    return _admin_list(db, "n.id = :n", n=nid)[0]


def _admin_list(db: Session, cond: str = "true", **p: Any) -> list[dict[str, Any]]:
    return [
        dict(r)
        for r in _q(
            db,
            "SELECT n.id, n.title, n.body, n.action_url, n.target, n.created_at, n.expires_at, u.email AS sent_by,"
            " (SELECT count(*) FROM notification_targets t WHERE t.notification_id = n.id) AS shop_count,"
            " (SELECT count(DISTINCT r.shop_id) FROM notification_reads r WHERE r.notification_id = n.id) AS read_by_shops,"
            " (SELECT count(*) FROM shops s WHERE s.deleted_at IS NULL) AS all_shops"
            f" FROM notifications n LEFT JOIN users u ON u.id = n.created_by WHERE {cond}"
            " ORDER BY n.created_at DESC LIMIT 200",
            **p,
        ).mappings()
    ]


def sent(db: Session) -> list[dict[str, Any]]:
    return _admin_list(db)


def revoke(db: Session, actor: Actor, nid: UUID) -> None:
    r = _q(db, "DELETE FROM notifications WHERE id = :i RETURNING title", i=nid).first()
    if not r:
        raise AppError("admin.notification_not_found", "This notification was not found.", 404)
    audit.record(db, actor, "notification", nid, "revoke", {"title": r.title}, None)


# --- shop side ---


def inbox(db: Session, actor: Actor) -> dict[str, Any]:
    """What the Anylo team sent to this shop (RLS keeps out other shops' messages)."""
    items = [
        dict(r)
        for r in _q(
            db,
            "SELECT n.id, n.title, n.body, n.action_url, n.created_at,"
            " EXISTS (SELECT 1 FROM notification_reads r WHERE r.notification_id = n.id AND r.user_id = :u) AS read"
            " FROM notifications n WHERE (n.expires_at IS NULL OR n.expires_at > now())"
            " AND (n.target = 'all' OR EXISTS (SELECT 1 FROM notification_targets t"
            "   WHERE t.notification_id = n.id AND t.shop_id = :s))"
            " ORDER BY n.created_at DESC LIMIT 50",
            u=actor.user_id,
            s=actor.shop_id,
        ).mappings()
    ]
    return {"items": items, "unread": sum(1 for i in items if not i["read"])}


def mark_read(db: Session, actor: Actor, nid: UUID | None) -> dict[str, Any]:
    """One notification, or all of them when nid is None."""
    if actor.impersonating:
        return inbox(
            db, actor
        )  # the admin looking around must not mark the owner's messages as read
    ids = [nid] if nid else [i["id"] for i in inbox(db, actor)["items"] if not i["read"]]
    for i in ids:
        _q(
            db,
            "INSERT INTO notification_reads (notification_id, user_id, shop_id) SELECT id, :u, :s FROM notifications"
            " WHERE id = :n ON CONFLICT DO NOTHING",
            n=i,
            u=actor.user_id,
            s=actor.shop_id,
        )
    return inbox(db, actor)


# --- crash reports ---


def _clip(v: Any) -> str | None:
    if v is None:
        return None
    return (v if isinstance(v, str) else json.dumps(v, default=str))[:MAX_TEXT]


def ingest_crash(payload: dict[str, Any]) -> None:
    """Public on purpose: a crash can happen before login, and a lost report is worse than a junk one."""
    try:
        if len(json.dumps(payload, default=str).encode()) > MAX_CRASH_BYTES:
            return
    except (TypeError, ValueError):
        return
    shop = payload.get("shop_id")
    try:
        shop_id = UUID(str(shop)) if shop else None
    except ValueError:
        shop_id = None
    # privileged: crash reports arrive without a login; this path only ever inserts one row.
    with privileged_session() as db:
        if shop_id and not _q(db, "SELECT 1 FROM shops WHERE id = :i", i=shop_id).first():
            shop_id = None
        _q(
            db,
            "INSERT INTO crash_reports (platform, app_version, os_version, device, installation_id, shop_id, message,"
            " stack_trace, report) VALUES (:pl, :av, :ov, :dv, :ins, :s, :m, :st, CAST(:r AS jsonb))",
            pl=_clip(payload.get("platform")) or "android",
            av=_clip(payload.get("app_version")),
            ov=_clip(payload.get("os_version")),
            dv=_clip(payload.get("device")),
            ins=_clip(payload.get("installation_id")),
            s=shop_id,
            m=_clip(payload.get("message")),
            st=_clip(payload.get("stack_trace")),
            r=json.dumps(payload, default=str),
        )


def crashes(db: Session, page: int) -> dict[str, Any]:
    """Newest first, with the same crash grouped by its first stack line so repeats stand out."""
    groups = [
        dict(r)
        for r in _q(
            db,
            "SELECT split_part(coalesce(stack_trace, message, ''), E'\\n', 1) AS signature, count(*) AS count,"
            " max(created_at) AS last_seen, count(DISTINCT installation_id) AS devices,"
            " array_agg(DISTINCT app_version) FILTER (WHERE app_version IS NOT NULL) AS versions"
            " FROM crash_reports WHERE created_at >= now() - interval '30 days'"
            " GROUP BY 1 ORDER BY count(*) DESC LIMIT 20",
        ).mappings()
    ]
    items = [
        dict(r)
        for r in _q(
            db,
            "SELECT c.id, c.platform, c.app_version, c.os_version, c.device, c.message, c.created_at, c.shop_id,"
            " s.name AS shop_name, left(c.stack_trace, 300) AS stack_head"
            " FROM crash_reports c LEFT JOIN shops s ON s.id = c.shop_id"
            " ORDER BY c.created_at DESC LIMIT :lim OFFSET :off",
            lim=PAGE,
            off=max(page - 1, 0) * PAGE,
        ).mappings()
    ]
    return {"groups": groups, "items": items, "page": page, "page_size": PAGE}


def crash(db: Session, cid: UUID) -> dict[str, Any]:
    r = (
        _q(
            db,
            "SELECT c.*, s.name AS shop_name FROM crash_reports c LEFT JOIN shops s ON s.id = c.shop_id WHERE c.id = :i",
            i=cid,
        )
        .mappings()
        .first()
    )
    if not r:
        raise AppError("admin.crash_not_found", "This crash report was not found.", 404)
    return dict(r)
