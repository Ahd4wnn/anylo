from decimal import ROUND_HALF_UP, Decimal
from typing import Annotated, Any

from pydantic import BaseModel, BeforeValidator, PlainSerializer

PAISE = Decimal("0.01")
MILLI = Decimal("0.001")


def q2(x: Decimal) -> Decimal:
    return x.quantize(PAISE, rounding=ROUND_HALF_UP)


def q3(x: Decimal) -> Decimal:
    return x.quantize(MILLI, rounding=ROUND_HALF_UP)


def _parse(v: object) -> Decimal:
    if isinstance(v, float):
        raise ValueError("send money as a string, not a float")
    d = Decimal(str(v))
    if not d.is_finite():
        raise ValueError("invalid amount")
    return d


def _money_in(v: object) -> Decimal:
    d = _parse(v)
    if d != q2(d):
        raise ValueError("at most 2 decimal places")
    return d


def _qty_in(v: object) -> Decimal:
    d = _parse(v)
    if d != q3(d):
        raise ValueError("at most 3 decimal places")
    return d


Money = Annotated[
    Decimal, BeforeValidator(_money_in), PlainSerializer(lambda d: f"{q2(d):.2f}", return_type=str)
]
Qty = Annotated[
    Decimal,
    BeforeValidator(_qty_in),
    PlainSerializer(lambda d: f"{q3(d).normalize():f}", return_type=str),
]


def keep_unsent[BaseModelT: BaseModel](data: BaseModelT, before: Any) -> BaseModelT:
    """An edit that only sends some fields (e.g. from the phone) keeps the rest as they were."""
    sent = data.model_dump(exclude_unset=True)
    base = {k: before[k] for k in type(data).model_fields if k in before}
    return type(data).model_validate(base | sent)
