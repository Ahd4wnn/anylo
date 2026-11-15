from datetime import date
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, EmailStr, Field, field_validator

from app.schemas.auth import PHONE, BusinessType
from app.schemas.money import Money
from app.services.gst.india import STATES

# Every admin change says why; it goes into the audit log.
Reason = Field(min_length=3, max_length=300)


class ReasonIn(BaseModel):
    reason: str = Reason


class ActiveIn(BaseModel):
    is_active: bool
    reason: str = Reason


class ExtendTrialIn(BaseModel):
    days: int = Field(ge=1, le=365)
    reason: str = Reason


class GrantAccessIn(BaseModel):
    months: int | None = Field(default=None, ge=1, le=120)  # None = lifetime
    reason: str = Reason


class CreateShopIn(BaseModel):
    shop_name: str = Field(min_length=2, max_length=80)
    owner_name: str = Field(min_length=2, max_length=80)
    phone: str = Field(pattern=PHONE)
    email: EmailStr
    business_type: BusinessType = "general"
    state_code: str
    reason: str = Reason

    @field_validator("state_code")
    @classmethod
    def _state(cls, v: str) -> str:
        if v not in STATES:
            raise ValueError("unknown state")
        return v


class ShopEditIn(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=80)
    business_type: BusinessType | None = None
    phone: str | None = Field(default=None, pattern=PHONE)
    email: EmailStr | None = None
    address_line1: str | None = Field(default=None, max_length=120)
    address_line2: str | None = Field(default=None, max_length=120)
    city: str | None = Field(default=None, max_length=60)
    pincode: str | None = Field(default=None, pattern=r"^[1-9][0-9]{5}$")
    reason: str = Reason


class CreateOwnerIn(BaseModel):
    full_name: str = Field(min_length=2, max_length=80)
    email: EmailStr
    phone: str | None = Field(default=None, pattern=PHONE)
    reason: str = Reason


class LinkOwnerIn(BaseModel):
    login: str = Field(min_length=3, max_length=120)  # owner's email or mobile
    reason: str = Reason


class NotificationIn(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    body: str = Field(default="", max_length=2000)
    action_url: str | None = Field(default=None, max_length=300, pattern=r"^(https://|/)")
    shop_ids: list[UUID] = Field(default_factory=list, max_length=500)  # empty = every shop
    expires_in_days: int | None = Field(default=None, ge=1, le=365)


class SaleIn(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    amount: Money = Field(gt=0)
    cash_amount: Money = Field(default=Decimal("0"), ge=0)
    upi_amount: Money = Field(default=Decimal("0"), ge=0)
    shop_id: UUID | None = None
    customer_name: str | None = Field(default=None, max_length=120)
    customer_phone: str | None = Field(default=None, max_length=20)
    note: str | None = Field(default=None, max_length=300)
    occurred_on: date


class CollectIn(BaseModel):
    cash: Money = Field(default=Decimal("0"), ge=0)
    upi: Money = Field(default=Decimal("0"), ge=0)


class ExpenseIn(BaseModel):
    reason: str = Field(min_length=1, max_length=120)
    amount: Money = Field(gt=0)
    payment_method: Literal["cash", "upi", "bank", "card"] = "cash"
    note: str | None = Field(default=None, max_length=300)
    occurred_on: date
