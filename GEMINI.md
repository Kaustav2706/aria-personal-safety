<!-- GSD:project-start source:PROJECT.md -->
## Project

**ARIA Personal Safety Platform**

ARIA (Autonomous Response & Incident Assistant) is a personal safety platform consisting of a mobile-friendly web PWA (`frontend/`), a police/campus-security dispatch portal (`police-dashboard/`), a Node.js/Express + Socket.IO backend (`backend/`), and a Python FastAPI AI analysis microservice (`ai-engine/`). It is being prepared for a 2–3 month university pilot for ~100 student testers using phone browsers, combining real-time 3-signal distress detection (motion sensors + voice/acoustic analysis + contextual learning) with a human-safe alert and dispatch pipeline.

**Core Value:** Detect genuine emergencies accurately while preventing false alarms from crying wolf — when a student is in real danger, contacts and campus/police dispatchers receive fast, trustworthy alerts with live location and evidence.

### Constraints

- **Timeline**: Target 2–3 months to reach full pilot testing readiness for ~100 university users — Favor pragmatic web-native APIs and measurable signal evaluation over heavy ML infrastructure.
- **Platform**: Web (`frontend/`) + Dispatch Portal (`police-dashboard/`) — Mobile sensors must use browser `DeviceMotion`/`DeviceOrientation` APIs (with iOS permission UX and desktop graceful degradation).
- **Safety Invariant**: Two-signal rules and hard safety caps must prevent adaptive/contextual learning from suppressing genuine emergencies (no runaway threshold drift causing false negatives).
- **Security**: Keep dispatcher provisioning strictly admin/CLI-only (`N1`), room-scoped Socket.IO broadcasts (`N2`), and dedicated `EVIDENCE_KEY` / R2/S3 evidence storage in production (`N25`).
<!-- GSD:project-end -->

<!-- GSD:stack-start source:codebase/STACK.md -->
## Technology Stack

## Overview
## Runtimes & Languages
- **Backend**: Node.js (`type: "module"`, ES Modules; `node:18-alpine` in `backend/Dockerfile`, Node 20 in `.github/workflows/ci.yml`)
- **Frontend & Police Dashboard**: TypeScript ~5.8.2 (`frontend/`), JavaScript JSX (`police-dashboard/`), Vite (`6.2.3` in `frontend/`, `5.2.11` in `police-dashboard/`)
- **AI Engine**: Python (`python:3.9-slim` in `ai-engine/Dockerfile`, Python 3.11 in `.github/workflows/ci.yml`)
- **Mobile**: Expo `~51.0.0`, React Native `0.74.1`, React `18.2.0`
## Core Dependencies by Package
### Backend (`backend/package.json`)
- Web & Realtime: `express` (`^4.19.2`), `socket.io` (`^4.7.5`), `cors` (`^2.8.5`), `multer` (`^1.4.5-lts.1`)
- Data & Cache: `pg` (`^8.12.0`), `ioredis` (`^6.0.0`)
- Security & Auth: `bcryptjs` (`^2.4.3`), `jsonwebtoken` (`^9.0.2`)
- Comms & Documents: `twilio` (`^6.0.2`), `firebase-admin` (`^14.0.0`), `pdfkit` (`^0.15.0`), `axios` (`^1.17.0`), `dotenv` (`^16.4.5`)
### AI Engine (`ai-engine/requirements.txt` & `ai-engine/Dockerfile`)
- API Server: `fastapi>=0.111.0`, `uvicorn>=0.30.1`, `python-multipart>=0.0.9`, `pydantic>=2.7.4`
- Speech & Audio Processing: `faster-whisper>=1.0.3` (pre-baked `base` multilingual model at `/app/models/whisper-base`), `av>=12.0.0` (PyAV + `ffmpeg` system package), `numpy>=1.26.4`, `scikit-learn>=1.5.0`
- HTTP Client: `requests>=2.31.0`
### User Frontend (`frontend/package.json`)
- UI: `react` (`^19.0.1`), `react-dom` (`^19.0.1`), `lucide-react` (`^0.546.0`), `motion` (`^12.23.24`), `@tailwindcss/vite` (`^4.1.14`), `tailwindcss` (`^4.1.14`)
- Maps & Transport: `leaflet` (`^1.9.4`), `react-leaflet` (`^5.0.0`), `axios` (`^1.7.0`), `socket.io-client` (`^4.7.0`)
### Police Dashboard (`police-dashboard/package.json`)
- UI & Routing: `react` (`^18.3.1`), `react-dom` (`^18.3.1`), `react-router-dom` (`^6.23.1`), `lucide-react` (`^0.395.0`)
- Maps & Transport: `leaflet` (`^1.9.4`), `axios` (`^1.7.2`), `socket.io-client` (`^4.7.5`)
## Infrastructure & Configuration
- Container orchestration via `docker-compose.yml` (PostgreSQL 15 Alpine, backend, AI engine)
- Cloud deployment configs: `railway.json` (`NODE_ENV=production npm run start:backend:prod`), `backend/Dockerfile`, `ai-engine/Dockerfile`
- Environment contract documented in `.env.example` (`DATABASE_URL`, `JWT_SECRET`, `EVIDENCE_KEY`, R2/S3 credentials, `AI_ENGINE_SECRET`, Twilio, Firebase, `BACKEND_URL`)
<!-- GSD:stack-end -->

<!-- GSD:conventions-start source:CONVENTIONS.md -->
## Conventions

## Module Systems & Styles
- **Backend**: ES Modules (`import ... from '...js'`) with explicit `.js` file extensions everywhere (`backend/package.json` sets `"type": "module"`). Async route handlers wrap logic with `asyncHandler` (`backend/src/middleware/asyncHandler.js`) and delegate errors to `errorHandler` (`backend/src/middleware/errorHandler.js`).
- **Dual Persistence Pattern**: Data models (`User.model.js`, `Incident.model.js`, `AuthSession.model.js`, `MonitoringSession.model.js`, `AuditLog.model.js`) branch on `dbMode === 'memory'` vs PostgreSQL `pool.query(...)`. Production refuses to boot into memory fallback (`process.env.NODE_ENV !== 'development'` check in `backend/src/config/db.js`).
- **Fail-Closed Production Defaults**: Critical environment checks (`backend/src/config/env.js`, `backend/src/services/storageService.js`, `backend/src/controllers/report.controller.js`, `backend/src/middleware/rateLimiter.js`) enforce production safeguards whenever `NODE_ENV !== 'development'`, and controllers require `JWT_SECRET` / `AI_ENGINE_SECRET` / `DISPATCHER_PASSWORD` without insecure runtime fallbacks.
- **Phone Normalization**: All backend and web frontend phone inputs normalize to E.164 (`normalizePhoneNumber` in `backend/src/utils/phoneUtils.js`, `normalizeAndValidatePhone` in `frontend/src/services/contacts.ts`) accepting valid 10-digit Indian mobiles (`[6-9]\d{9}`) or international numbers (`^\+[1-9]\d{7,14}$`). Numbers are masked in logs (`maskPhoneNumber`).
- **Room-Scoped Realtime Events**: Socket broadcasts use `announceIncidentCreated`, `announceIncidentResolved`, and `validateAndRecordLocationUpdate` (`backend/src/sockets/liveTracking.js`, `backend/src/utils/locationUtils.js`) to isolate victim data to `dispatchers`, `incidentId`, and `user:${userId}` rooms.
## Error Handling & Frontend State
- **Auth Renewal Coalescing**: Both `frontend/src/services/api.ts` and `police-dashboard/src/api.js` refresh short-lived JWTs on `401` and `403` responses (necessary because `policeAuth.js` returns `403` on expired JWTs) using a shared in-flight promise so single-use refresh token rotation cannot race.
- **Socket Reconnect Auth**: Web and mobile socket clients (`frontend/src/services/socket.ts`, `police-dashboard/src/api.js`, `mobile/services/socketService.js`) provide `auth: (cb) => cb({ token: getToken() })` callbacks so reconnects always pick up renewed access tokens.
- **Honest Failure Handling**: Failed SOS submissions transition users to `SOSFailureView.tsx` (offering direct 112 dialing and persistent `offlineQueue.ts` retries) rather than faking active dispatch screens.
## Python AI Engine Conventions
- **Pre-Check Before Heavy Inference**: `ai-engine/main.py` measures RMS volume on a threadpool (`tone.measure_rms`) before running `whisper.transcribe_audio`, skipping silent audio below `QUIET_RMS_FLOOR` (`150.0` default).
- **Unicode-Safe Boundary Matching**: `ai-engine/transcript_analyzer.py` and `ai-engine/context_scorer.py` preserve Devanagari combining marks (`\u0900-\u097f`) and evaluate whole-word / whole-phrase boundaries rather than substring inclusion.
- **Two-Signal Escalation Gate**: `evaluate_incident_analysis` in `ai-engine/main.py` separates acoustic shouting (`tone_result["is_shouting"]`) from keyword-boosted confidence and caps unvalidated or single-signal words-only scores strictly below critical tiers.
<!-- GSD:conventions-end -->

<!-- GSD:architecture-start source:ARCHITECTURE.md -->
## Architecture

## High-Level Topology
```
```
## Authentication & Authorization Boundaries
- **User Auth (`backend/src/controllers/auth.controller.js`, `backend/src/middleware/authMiddleware.js`)**:
- **Police Dispatcher Auth (`backend/src/middleware/policeAuth.js`)**:
- **Socket.IO Handshake & Rooms (`backend/src/sockets/liveTracking.js`)**:
## Emergency & Monitoring Data Flows
<!-- GSD:architecture-end -->

<!-- GSD:skills-start source:skills/ -->
## Project Skills

No project skills found. Add skills to any of: `.claude/skills/`, `.agents/skills/`, `.cursor/skills/`, `.github/skills/`, or `.codex/skills/` with a `SKILL.md` index file.
<!-- GSD:skills-end -->

<!-- GSD:workflow-start source:GSD defaults -->
## GSD Workflow Enforcement

Before using Edit, Write, or other file-changing tools, start work through a GSD command so planning artifacts and execution context stay in sync.

Use these entry points:
- `/gsd-quick` for small fixes, doc updates, and ad-hoc tasks
- `/gsd-debug` for investigation and bug fixing
- `/gsd-execute-phase` for planned phase work

Do not make direct repo edits outside a GSD workflow unless the user explicitly asks to bypass it.
<!-- GSD:workflow-end -->



<!-- GSD:profile-start -->
## Developer Profile

> Profile not yet configured. Run `/gsd-profile-user` to generate your developer profile.
> This section is managed by `generate-claude-profile` -- do not edit manually.
<!-- GSD:profile-end -->
