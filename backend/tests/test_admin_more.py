# ruff: noqa: F811  (pytest fixtures `c` and `clean` are imported from test_sales and injected by name)
"""Admin panel, PlantBill parity: free/lifetime access, assisted onboarding, owners, notifications,
crash reports, Dofida's own ledger and the customer directory."""

import os
from datetime import date

import pytest
from fastapi.testclient import TestClient

from tests.test_admin import platform_user, shop_id
from tests.test_sales import c, clean, signup  # noqa: F401

pytestmark = pytest.mark.skipif(
    not os.environ.get("DATABASE_URL", "").endswith("_test"), reason="needs anylo_test database"
)


def test_lifetime_and_monthly_free_access(c: TestClient) -> None:
    owner = signup(c)
    sid = shop_id(c, owner)
    a = platform_user(c)
    assert (
        c.post(
            f"/v1/admin/shops/{sid}/access",
            headers=platform_user(c, "support"),
            json={"reason": "friend"},
        ).status_code
        == 403
    )  # giving Anylo away is admin-only
    c.post(f"/v1/admin/shops/{sid}/access", headers=a, json={"reason": "early supporter"})
    sub = c.get("/v1/auth/me", headers=owner).json()["subscription"]
    assert (sub["status"], sub["comped_until"], sub["read_only"]) == ("comped", None, False)
    c.post(
        f"/v1/admin/shops/{sid}/access", headers=a, json={"months": 6, "reason": "festival offer"}
    )
    assert c.get("/v1/auth/me", headers=owner).json()["subscription"]["comped_until"] is not None
    c.post(f"/v1/admin/shops/{sid}/access/revoke", headers=a, json={"reason": "offer over"})
    assert c.get("/v1/auth/me", headers=owner).json()["subscription"]["status"] == "trialing"


def test_assisted_onboarding_edit_owners_and_delete(c: TestClient) -> None:
    a = platform_user(c)
    r = c.post(
        "/v1/admin/shops",
        headers=a,
        json={
            "shop_name": "Ravi Veg",
            "owner_name": "Ravi K",
            "phone": "9876500099",
            "email": "ravi@veg.in",
            "business_type": "produce",
            "state_code": "32",
            "reason": "called in",
        },
    )
    assert r.status_code == 201, r.text
    made = r.json()
    login = c.post(
        "/v1/auth/login",
        json={
            "login": "ravi@veg.in",
            "password": made["temporary_password"],
            "platform": "android",
        },
    ).json()
    h = {"Authorization": f"Bearer {login['access_token']}"}
    assert c.get("/v1/auth/me", headers=h).json()["user"]["must_change_password"] is True

    sid = made["shop_id"]
    d = c.patch(
        f"/v1/admin/shops/{sid}",
        headers=a,
        json={"name": "Ravi Vegetables", "city": "Kochi", "reason": "typo"},
    ).json()
    assert (d["name"], d["city"]) == ("Ravi Vegetables", "Kochi")

    partner = c.post(
        "/v1/admin/owners",
        headers=a,
        json={"full_name": "Meena", "email": "meena@veg.in", "reason": "partner"},
    ).json()
    d = c.post(
        f"/v1/admin/shops/{sid}/owners",
        headers=a,
        json={"login": "meena@veg.in", "reason": "partner"},
    ).json()
    assert {p["email"] for p in d["people"] if p["role"] == "owner"} == {
        "ravi@veg.in",
        "meena@veg.in",
    }
    c.delete(f"/v1/admin/shops/{sid}/owners/{partner['id']}", headers=a, params={"reason": "left"})
    ravi = next(p["id"] for p in d["people"] if p["email"] == "ravi@veg.in")
    last = c.delete(f"/v1/admin/shops/{sid}/owners/{ravi}", headers=a, params={"reason": "oops"})
    assert last.status_code == 409 and last.json()["code"] == "admin.last_owner"

    assert (
        c.delete(
            f"/v1/admin/shops/{sid}",
            headers=platform_user(c, "support"),
            params={"reason": "x" * 5},
        ).status_code
        == 403
    )
    assert (
        c.delete(
            f"/v1/admin/shops/{sid}", headers=a, params={"reason": "duplicate shop"}
        ).status_code
        == 204
    )
    assert c.get("/v1/admin/shops", headers=a, params={"q": "Ravi"}).json()["total"] == 0
    assert c.get("/v1/products", headers=h).json()["code"] == "shop.inactive"


def test_notifications_reach_the_right_shops(c: TestClient) -> None:
    one, two = signup(c, 1), signup(c, 2)
    a = platform_user(c)
    c.post(
        "/v1/admin/notifications",
        headers=a,
        json={"title": "New: weighing scale support", "body": "Try it"},
    )
    c.post(
        "/v1/admin/notifications",
        headers=a,
        json={"title": "Your trial ends Friday", "shop_ids": [shop_id(c, one)]},
    )
    inbox1 = c.get("/v1/notifications", headers=one).json()
    inbox2 = c.get("/v1/notifications", headers=two).json()
    assert inbox1["unread"] == 2 and [n["title"] for n in inbox2["items"]] == [
        "New: weighing scale support"
    ]
    c.post(f"/v1/notifications/{inbox1['items'][0]['id']}/read", headers=one)
    assert c.get("/v1/notifications", headers=one).json()["unread"] == 1
    c.post("/v1/notifications/read-all", headers=one)
    sent = {n["title"]: n for n in c.get("/v1/admin/notifications", headers=a).json()}
    assert sent["New: weighing scale support"]["read_by_shops"] == 1
    assert sent["Your trial ends Friday"]["shop_count"] == 1
    c.delete(f"/v1/admin/notifications/{sent['New: weighing scale support']['id']}", headers=a)
    assert c.get("/v1/notifications", headers=two).json()["items"] == []
    assert c.post("/v1/admin/notifications", headers=one, json={"title": "spam"}).status_code == 403


def test_crash_reports_are_public_in_admin_only_out(c: TestClient) -> None:
    owner = signup(c)
    boom = {
        "platform": "android",
        "app_version": "0.7.0",
        "device": "Samsung SM-M315F",
        "stack_trace": "java.lang.IllegalStateException: printer gone\n at x.y",
        "shop_id": shop_id(c, owner),
    }
    assert c.post("/v1/crash-reports", json=boom).status_code == 202
    c.post("/v1/crash-reports", json=boom)
    assert (
        c.post("/v1/crash-reports", json={"stack_trace": "x" * 300_000}).status_code == 202
    )  # dropped, not stored
    a = platform_user(c)
    r = c.get("/v1/admin/crash-reports", headers=a).json()
    assert len(r["items"]) == 2 and r["groups"][0]["count"] == 2
    assert r["items"][0]["shop_name"] == "Shop 1"
    assert (
        c.get(f"/v1/admin/crash-reports/{r['items'][0]['id']}", headers=a).json()["device"]
        == "Samsung SM-M315F"
    )
    assert c.get("/v1/admin/crash-reports", headers=owner).status_code == 403


def test_dofida_ledger(c: TestClient) -> None:
    a = platform_user(c)
    today = str(date.today())
    sale = c.post(
        "/v1/admin/ledger/sales",
        headers=a,
        json={
            "title": "Anylo + printer",
            "amount": "5000",
            "cash_amount": "2000",
            "occurred_on": today,
        },
    ).json()
    assert sale["due_amount"] == "3000.00"
    c.post(
        "/v1/admin/ledger/expenses",
        headers=a,
        json={"reason": "VPS", "amount": "800", "occurred_on": today},
    )
    bad = c.post(f"/v1/admin/ledger/sales/{sale['id']}/collect", headers=a, json={"upi": "4000"})
    assert bad.json()["code"] == "ledger.bad_collect"
    c.post(f"/v1/admin/ledger/sales/{sale['id']}/collect", headers=a, json={"upi": "1000"})
    s = c.get("/v1/admin/ledger/summary", headers=a).json()
    assert (
        s["total_sales"],
        s["outstanding_due_all_time"],
        s["total_expenses"],
        s["net_collected"],
    ) == (
        "5000.00",
        "2000.00",
        "800.00",
        "2200.00",
    )
    c.delete(f"/v1/admin/ledger/sale/{sale['id']}", headers=a)
    assert c.get("/v1/admin/ledger/summary", headers=a).json()["total_sales"] == "0"
    assert (
        len(c.get("/v1/admin/ledger/entries", headers=a, params={"trash": True}).json()["sales"])
        == 1
    )
    c.post(f"/v1/admin/ledger/sale/{sale['id']}/restore", headers=a)
    assert c.get("/v1/admin/ledger/summary", headers=a).json()["total_sales"] == "5000.00"
    assert c.get("/v1/admin/ledger/summary", headers=platform_user(c, "support")).status_code == 403


def test_customer_directory_masked_and_export_audited(c: TestClient) -> None:
    owner = signup(c)
    c.post("/v1/customers", headers=owner, json={"phone": "9876512345", "name": "Anita"})
    a = platform_user(c)
    rows = c.get("/v1/admin/customers", headers=a).json()["items"]
    assert rows[0]["name"] == "Anita" and rows[0]["phone"] == "98******45"
    csv = c.get("/v1/admin/customers/export", headers=a, params={"reason": "GST audit request"})
    assert "9876512345" in csv.text
    log = c.get("/v1/admin/audit", headers=a, params={"action": "export"}).json()["items"]
    assert log[0]["after"]["reason"] == "GST audit request"
    assert c.get("/v1/admin/customers", headers=platform_user(c, "support")).status_code == 403
    d = c.get(f"/v1/admin/shops/{shop_id(c, owner)}", headers=a).json()
    assert "sales_30d" not in d["usage"]  # a shop's money stays the shop's business
