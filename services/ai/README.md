# SmartCampus AI — AI understanding service (`services/ai`)

Python **FastAPI** service that performs the AI responsibilities listed in
[`AGENTS.md`](../../AGENTS.md) §6:

- extraction
- classification
- subject detection
- event understanding

The API (`apps/api`) calls this service over HTTP. The service never touches the
database directly — the API owns persistence, permissions, storage, and event
expiry.

## Status

Phase 1B scaffold only. The service validates its configuration and exposes
`GET /health`. **No AI provider is called yet**; the analysis endpoints land with
the ingestion pipeline (Phase 4).

## Toolchain

This service is **not** an npm workspace — it is managed by pip (or uv).

| Requirement | Version                     |
| ----------- | --------------------------- |
| Python      | >= 3.12 (3.13.15 installed) |
| FastAPI     | >= 0.115                    |

## Setup

```bash
cd services/ai

python -m venv .venv
.venv/Scripts/activate        # Windows
# source .venv/bin/activate   # macOS / Linux

pip install -e ".[dev]"
```

## Commands

```bash
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
ruff check . && ruff format --check .   # lint
mypy app                                 # type check
pytest -q                                # tests
```

The same commands are exposed through the root scripts:

```bash
npm run dev:ai
npm run lint:ai
npm run typecheck:ai
npm run test:ai
```

Those root scripts call `python` from `PATH`, so activate the virtual environment
first.

## Configuration

Read from the environment (or a local `.env`), validated at startup by
`app/config.py`. See the root [`.env.example`](../../.env.example) for the full
list. `AI_API_KEY` is never logged — `describe_settings()` masks it.

## Contracts

The shared contract source of truth is `packages/contracts` (TypeScript). This
service mirrors the health payload in `app/schemas.py` until a schema-generation
step is introduced — see
[`docs/adr/0009-service-contracts.md`](../../docs/adr/0009-service-contracts.md).
