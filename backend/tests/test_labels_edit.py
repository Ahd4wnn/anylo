# ruff: noqa: F811  (pytest fixtures `c` and `clean` are imported from test_sales and injected by name)
"""Barcodes made for items that have none, labels that always carry a barcode, and expense edits."""

import os
from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient

from app.services.catalogue import ean13_check
from tests.test_sales import c, clean, item, signup  # noqa: F401

pytestmark = pytest.mark.skipif(
    not os.environ.get("DATABASE_URL", "").endswith("_test"), reason="needs anylo_test database"
)


def test_assign_barcodes_and_labels(c: TestClient) -> None:
    h = signup(c)
    a = item(c, h, "Frock", "300.00", "5.00")
    b = item(c, h, "Kerchief", "40.00", "5.00", barcode="8901234567890")
    got = {
        v["id"]: v["barcode"]
        for v in c.post(
            "/v1/products/barcodes/assign", headers=h, json={"variant_ids": [a, b]}
        ).json()
    }
    made = got[a]
    assert made.startswith("2") and len(made) == 13 and made[-1] == ean13_check(made[:12])
    assert got[b] == "8901234567890"  # an existing barcode is kept
    again = c.post("/v1/products/barcodes/assign", headers=h, json={"variant_ids": [a]}).json()
    assert again[0]["barcode"] == made  # not changed twice
    c2 = item(c, h, "Top", "150.00", "5.00")
    pdf = c.post(
        "/v1/products/labels",
        headers=h,
        json={"items": [{"variant_id": c2, "copies": 3}], "layout": "roll_50x25"},
    )
    assert pdf.status_code == 200 and pdf.content[:4] == b"%PDF"
    top = next(p for p in c.get("/v1/products", headers=h).json()["items"] if p["name"] == "Top")
    assert top["variants"][0]["barcode"].startswith("2")  # printing labels gave it a barcode


def test_expense_edit_cannot_move_into_the_future(c: TestClient) -> None:
    h = signup(c)
    e = c.post("/v1/expenses", headers=h, json={"category_name": "Rent", "amount": "100"}).json()
    r = c.put(
        f"/v1/expenses/{e['id']}",
        headers=h,
        json={
            "category_name": "Rent",
            "amount": "120",
            "occurred_on": str(date.today() + timedelta(days=3)),
        },
    )
    assert r.status_code == 422 and r.json()["code"] == "expense.future"


def test_phone_edit_keeps_fields_it_did_not_send(c: TestClient) -> None:
    h = signup(c)
    cust = c.post(
        "/v1/customers",
        headers=h,
        json={"phone": "9876512345", "name": "Asha", "email": "asha@x.in", "notes": "VIP"},
    ).json()
    c.put(f"/v1/customers/{cust['id']}", headers=h, json={"name": "Asha K", "credit_limit": "500"})
    got = c.get(f"/v1/customers/{cust['id']}", headers=h).json()
    assert (got["name"], got["email"], got["notes"], got["credit_limit"]) == (
        "Asha K",
        "asha@x.in",
        "VIP",
        "500.00",
    )
