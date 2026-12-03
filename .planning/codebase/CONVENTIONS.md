# Coding Conventions & Patterns

*Last updated: 2026-12-03*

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

