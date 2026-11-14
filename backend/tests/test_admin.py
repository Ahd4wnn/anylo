# ruff: noqa: F811  (pytest fixtures `c` and `clean` are imported from test_sales and injected by name)
"""M7 admin panel, phase A: who can reach it, overview, search, switching shops and logins off,
trial extension limits, read-only view-as-shop, password reset and the audit trail."""

import os

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.database import privileged_session
from app.security import hash_password
from tests.test_sales import bill, c, clean, item, signup, staff  # noqa: F401

pytestmark = pytest.mark.skipif(
    not os.environ.get("DATABASE_URL", "").endswith("_test"), reason="needs anylo_test database"
)


def platform_user(c: TestClient, role: str = "admin") -> dict[str, str]:
    email = f"{role}@anylo.in"
    with privileged_session() as db:  # privileged: tests create the platform account directly
        db.execute(
            text(
                "INSERT INTO users (email, full_name, password_hash, role) VALUES (:e, :n, :h, :r)"
                " ON CONFLICT (email) DO NOTHING"
            ),
            {"e": email, "n": role.title(), "h": hash_password("platform-pass-1"), "r": role},
        )
    t = c.post(
        "/v1/auth/login",
        json={"login": email, "password": "platform-pass-1", "platform": "android"},
    )
    assert t.status_code == 200, t.text
    return {"Authorization": f"Bearer {t.json()['access_token']}"}


def shop_id(c: TestClient, h: dict[str, str]) -> str:
    return str(c.get("/v1/auth/me", headers=h).json()["active_shop_id"])


def test_only_platform_roles_reach_admin(c: TestClient) -> None:
    owner = signup(c)
    for h in (owner, staff(c, owner), staff(c, owner, "accountant")):
        assert c.get("/v1/admin/overview", headers=h).status_code == 403
    support = platform_user(c, "support")
    assert c.get("/v1/admin/overview", headers=support).status_code == 200
    assert c.get("/v1/admin/audit", headers=support).status_code == 403  # audit is admin-only


def test_overview_search_and_detail(c: TestClient) -> None:
    owner = signup(c, 1)
    signup(c, 2)
    v = item(c, owner, "Soap", "40.00", "18.00", stock="5")
    bill(
        c, owner, [{"variant_id": v, "qty": "1"}], payments=[{"method": "cash", "amount": "40.00"}]
    )
    a = platform_user(c)
    o = c.get("/v1/admin/overview", headers=a).json()
    assert (o["shops"], o["trialing"], o["bills_today"], o["signups_7d"]) == (2, 2, 1, 2)
    found = c.get("/v1/admin/shops", headers=a, params={"q": "9876543201"}).json()
    assert found["total"] == 1 and found["items"][0]["name"] == "Shop 1"
    assert found["items"][0]["bills_30d"] == 1
    assert c.get("/v1/admin/shops", headers=a, params={"q": "o2@shop.in"}).json()["total"] == 1
    d = c.get(f"/v1/admin/shops/{found['items'][0]['id']}", headers=a).json()
    assert d["usage"]["bills_total"] == 1 and len(d["bills_by_day"]) == 30
    assert d["people"][0]["role"] == "owner"
    owners = c.get("/v1/admin/owners", headers=a, params={"q": "o1@"}).json()
    assert owners["total"] == 1 and owners["items"][0]["shops"][0]["name"] == "Shop 1"


def test_switch_off_blocks_the_shop_until_switched_on(c: TestClient) -> None:
    owner = signup(c)
    sid = shop_id(c, owner)
    a = platform_user(c)
    r = c.put(
        f"/v1/admin/shops/{sid}/active",
        headers=a,
        json={"is_active": False, "reason": "chargeback"},
    )
    assert r.status_code == 200 and r.json()["is_active"] is False
    blocked = c.get("/v1/products", headers=owner)
    assert blocked.status_code == 403 and blocked.json()["code"] == "shop.inactive"
    assert c.get("/v1/auth/me", headers=owner).json()["shop_active"] is False  # app can explain why
    assert (
        c.put(
            f"/v1/admin/shops/{sid}/active", headers=a, json={"is_active": False, "reason": ""}
        ).status_code
        == 422
    )  # a reason is required
    c.put(
        f"/v1/admin/shops/{sid}/active", headers=a, json={"is_active": True, "reason": "resolved"}
    )
    assert c.get("/v1/products", headers=owner).status_code == 200


def test_extend_trial_and_support_limit(c: TestClient) -> None:
    owner = signup(c)
    sid = shop_id(c, owner)
    before = c.get("/v1/auth/me", headers=owner).json()["subscription"]["days_left"]
    support = platform_user(c, "support")
    r = c.post(
        f"/v1/admin/shops/{sid}/extend-trial",
        headers=support,
        json={"days": 31, "reason": "festival"},
    )
    assert r.status_code == 403 and r.json()["code"] == "admin.support_limit"
    c.post(
        f"/v1/admin/shops/{sid}/extend-trial",
        headers=support,
        json={"days": 10, "reason": "festival"},
    )
    assert c.get("/v1/auth/me", headers=owner).json()["subscription"]["days_left"] == before + 10
    a = platform_user(c)
    log = c.get("/v1/admin/audit", headers=a, params={"shop_id": sid}).json()["items"]
    assert log[0]["action"] == "extend_trial" and log[0]["after"]["reason"] == "festival"
    assert log[0]["actor_email"] == "support@anylo.in"


def test_view_as_shop_is_read_only(c: TestClient) -> None:
    owner = signup(c)
    sid = shop_id(c, owner)
    item(c, owner, "Soap", "40.00", "18.00")
    a = platform_user(c)
    tok = c.post(
        f"/v1/admin/shops/{sid}/impersonate", headers=a, json={"reason": "printer issue"}
    ).json()
    h = {"Authorization": f"Bearer {tok['access_token']}"}
    me = c.get("/v1/auth/me", headers=h).json()
    assert (
        me["impersonating"] and me["active_shop_id"] == sid and "report.view" in me["permissions"]
    )
    assert c.get("/v1/products", headers=h).json()["items"][0]["name"] == "Soap"
    w = c.post("/v1/expenses", headers=h, json={"category_name": "Rent", "amount": "1"})
    assert w.status_code == 403 and w.json()["code"] == "impersonation.read_only"
    # An owner can't mint one for themselves by reusing the claim
    assert (
        c.post(
            f"/v1/admin/shops/{sid}/impersonate", headers=owner, json={"reason": "x" * 5}
        ).status_code
        == 403
    )


def test_reset_password_and_switch_off_login(c: TestClient) -> None:
    owner = signup(c)
    a = platform_user(c)
    me = c.get("/v1/auth/me", headers=owner).json()
    uid = me["user"]["id"]
    r = c.post(
        f"/v1/admin/users/{uid}/reset-password", headers=a, json={"reason": "called support"}
    ).json()
    assert c.get("/v1/products", headers=owner).status_code == 401  # old sessions end at once
    login = c.post(
        "/v1/auth/login",
        json={"login": "o1@shop.in", "password": r["temporary_password"], "platform": "android"},
    )
    assert login.status_code == 200
    h = {"Authorization": f"Bearer {login.json()['access_token']}"}
    assert c.get("/v1/auth/me", headers=h).json()["user"]["must_change_password"] is True
    c.put(
        f"/v1/admin/users/{uid}/active",
        headers=a,
        json={"is_active": False, "reason": "left the business"},
    )
    assert c.get("/v1/auth/me", headers=h).status_code == 401
    # Platform accounts can't be touched from the panel
    admin_id = c.get("/v1/auth/me", headers=a).json()["user"]["id"]
    assert (
        c.post(
            f"/v1/admin/users/{admin_id}/reset-password", headers=a, json={"reason": "nope"}
        ).status_code
        == 404
    )
