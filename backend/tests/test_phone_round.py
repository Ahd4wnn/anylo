# ruff: noqa: F811  (pytest fixtures `c` and `clean` are imported from test_sales and injected by name)
"""Dec 2026 phone feedback: purchase cost with no-cost opening stock, supplier payments named in the cash
screens, the UPI & bank figure, and switching parts of Anylo off per shop."""

import os

import pytest
from fastapi.testclient import TestClient

from tests.test_purchases import key, supplier, variant
from tests.test_sales import bill, c, clean, item, regular, signup, staff  # noqa: F401

pytestmark = pytest.mark.skipif(
    not os.environ.get("DATABASE_URL", "").endswith("_test"), reason="needs anylo_test database"
)


def test_no_cost_opening_stock_does_not_halve_the_cost_and_cash_names_the_supplier(
    c: TestClient,
) -> None:
    h = signup(c)
    regular(c, h)
    v = item(c, h, "Rice", "150.00", "5.00", stock="95", cost_price="0")
    sup = supplier(c, h)
    r = c.post(
        "/v1/purchases",
        headers=h,
        json={
            "supplier_id": sup,
            "supplier_invoice_no": "AT-1",
            "lines": [{"variant_id": v, "qty": "100", "unit_cost": "100.00"}],
            "post": True,
            "paid": [
                {"method": "cash", "amount": "5000.00"},
                {"method": "upi", "amount": "2000.00"},
            ],
            "idempotency_key": key(),
        },
    )
    assert r.status_code == 201, r.text
    assert (
        variant(c, h, v)["cost_price"] == "100.00"
    )  # was 51.28 (100 @ ₹100 averaged with 95 @ ₹0)
    today = c.get("/v1/cash/today", headers=h).json()
    assert "Supplier payments" in {x["label"] for x in today["breakdown"]}
    book = c.get("/v1/cash/book", headers=h).json()["entries"]
    assert {e["label"] for e in book} == {"Paid Agro Traders · bill AT-1"}
    d = c.get("/v1/dashboard", headers=h).json()
    assert d["bank_net"] == "-2000.00" and d["payables"] == "3500.00"  # 10500 - 7000 paid


def test_switching_parts_of_anylo_off(c: TestClient) -> None:
    h = signup(c)
    v = item(c, h, "Tomato", "40.00", "0.00", stock="5")
    bad = c.patch("/v1/shop", headers=h, json={"settings": {"features_off": ["stock", "magic"]}})
    assert bad.status_code == 422
    r = c.patch(
        "/v1/shop",
        headers=h,
        json={"settings": {"features_off": ["stock", "purchases", "credit", "gst"]}},
    )
    assert r.status_code == 200, r.text
    me = c.get("/v1/auth/me", headers=h).json()
    assert me["features_off"] == ["credit", "gst", "purchases", "stock"]
    assert not {
        "stock.manage",
        "purchase.manage",
        "purchase.view",
        "payment.collect",
        "report.gst",
    } & set(me["permissions"])
    off = c.get("/v1/purchases", headers=h)
    assert off.status_code == 403 and off.json()["code"] == "feature.off"
    assert (
        c.get("/v1/reports/gst/gstr3b", headers=h, params={"period": "2026-11"}).json()["code"]
        == "feature.off"
    )
    # Stock: existing items stop tracking, new ones never start.
    p = c.get("/v1/products", headers=h).json()["items"][0]
    assert p["track_stock"] is False and variant(c, h, v)["stock_qty"] == "5"
    new = c.post(
        "/v1/products",
        headers=h,
        json={"name": "Onion", "variants": [{"sale_price": "30", "opening_stock": "9"}]},
    ).json()
    assert new["track_stock"] is False
    # Credit: a bill must be paid in full.
    due = c.post(
        "/v1/invoices",
        headers=h,
        json={
            "lines": [{"variant_id": v, "qty": "1"}],
            "payments": [],
            "customer": {"phone": "9876500001", "name": "Asha"},
            "idempotency_key": key(),
        },
    )
    assert due.json()["code"] == "invoice.credit_off"
    bill(c, h, [{"variant_id": v, "qty": "1"}], payments=[{"method": "cash", "amount": "40.00"}])
    # Staff see the same trimmed app.
    assert (
        "stock.manage"
        not in c.get("/v1/auth/me", headers=staff(c, h, "manager")).json()["permissions"]
    )
    # Turning stock back on can bring tracking back for every item.
    c.patch(
        "/v1/shop",
        headers=h,
        json={"settings": {"features_off": [], "restore_stock_tracking": True}},
    )
    assert c.get("/v1/products", headers=h).json()["items"][0]["track_stock"] is True
    assert "restore_stock_tracking" not in c.get("/v1/shop", headers=h).json()["settings"]
    assert c.get("/v1/purchases", headers=h).status_code == 200
