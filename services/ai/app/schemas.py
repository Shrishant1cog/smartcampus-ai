"""Response schemas for the AI service.

The source of truth for shared API contracts is ``packages/contracts``
(TypeScript). These models mirror that contract until a schema-generation step
is added — see ``docs/adr/0009-service-contracts.md``.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel

HealthStatus = Literal["ok", "degraded"]


class HealthPayload(BaseModel):
    """Liveness payload, matching ``HealthPayload`` in ``packages/contracts``."""

    status: HealthStatus
    service: str
    version: str
    uptime_seconds: int
