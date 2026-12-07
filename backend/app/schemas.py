"""Pydantic v2 request and response schemas for the Picksel FastAPI backend."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

DecisionStatus = Literal["keep", "reject", "undecided"]
CompositionMode = Literal["center", "thirds", "free"]
GroupCategory = Literal["bagus", "blur", "off_center", "poor_quality", "overexposed", "underexposed"]


class ThresholdSettings(BaseModel):
    blur: float = Field(default=0.5, ge=0.05, le=0.95)
    off_center: float = Field(default=0.5, ge=0.05, le=0.95)
    poor_quality: float = Field(default=0.5, ge=0.05, le=0.95)
    overexposed: float = Field(default=0.5, ge=0.05, le=0.95)
    underexposed: float = Field(default=0.5, ge=0.05, le=0.95)


class SessionSettingsPayload(BaseModel):
    thresholds: ThresholdSettings = Field(default_factory=ThresholdSettings)
    compositionMode: CompositionMode = "center"


class DecisionPatchPayload(BaseModel):
    status: DecisionStatus | None = None
    overriddenCategory: GroupCategory | None = None
    clearOverride: bool = False


class BulkDecisionPayload(BaseModel):
    photoIds: list[str] | None = None
    group: Literal["all", "bagus", "blur", "off_center", "poor_quality", "overexposed", "underexposed"] | None = None
    status: DecisionStatus | None = None
    overriddenCategory: GroupCategory | None = None
    ignoreFlags: bool = False
