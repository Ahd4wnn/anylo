from pydantic import BaseModel, Field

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
