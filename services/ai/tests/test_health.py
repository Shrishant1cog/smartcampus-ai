"""Tests for the AI service scaffold."""

from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import app


def test_health_reports_ok() -> None:
    with TestClient(app) as client:
        response = client.get("/health")

    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "ok"
    assert payload["service"] == "ai-service"
    assert payload["version"] == "0.1.0"
    assert isinstance(payload["uptime_seconds"], int)


def test_unknown_route_returns_404() -> None:
    with TestClient(app) as client:
        response = client.get("/does-not-exist")

    assert response.status_code == 404
