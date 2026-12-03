# System Architecture

*Last updated: 2026-12-03*

## High-Level Topology

```
[User Web App (frontend/)] ──HTTP + Socket.IO──▶ [Backend API (backend/src/app.js)] ──HTTP──▶ [AI Engine (ai-engine/main.py)]
[Police Dashboard (police-dashboard/)] ─────────▶         │
[Expo Mobile App (mobile/)] ─────────────────────▶        ├──▶ PostgreSQL (db.js) + Redis (redis.js)
                                                          ├──▶ R2 / S3 Evidence Storage (storageService.js)
                                                          └──▶ Twilio SMS/Voice + Firebase FCM
```

## Authentication & Authorization Boundaries

- **User Auth (`backend/src/controllers/auth.controller.js`, `backend/src/middleware/authMiddleware.js`)**:
  - Issues 1-hour JWT access tokens + 30-day single-use rotating refresh tokens backed by `auth_sessions` (`AuthSession.model.js`).
  - Public `/api/auth/register` unconditionally enforces `role: 'user'` and rejects `role: 'police'` (`403`).
- **Police Dispatcher Auth (`backend/src/middleware/policeAuth.js`)**:
  - Verifies JWT, enforces `decoded.role === 'police'`, and verifies active session state in `auth_sessions`.
  - Refresh handler looks up `User.findById(session.userId)` to preserve `role: 'police'` on renewed tokens; `police-dashboard/src/api.js` coalesces concurrent 401/403 refresh requests via `inFlightRefreshPromise`.
- **Socket.IO Handshake & Rooms (`backend/src/sockets/liveTracking.js`)**:
  - Authenticates JWT + active `AuthSession` during handshake.
  - Joins each user to `user:${socket.user.id}` automatically, restricts `dispatchers` room to verified `role === 'police'` sockets, and restricts `joinIncidentRoom` to the incident owner or dispatchers.
  - Broadcasts are room-scoped via `announceIncidentCreated` and `announceIncidentResolved` (never global `io.emit`).

## Emergency & Monitoring Data Flows

1. **Continuous Monitoring (`frontend/src/components/MonitoringView.tsx` -> `backend/src/controllers/monitoring.controller.js`)**:
   - Captures audio strictly via `MediaRecorder` and posts WebM chunks + device local ISO timestamp to `/api/monitoring/chunk` (no external browser Web Speech API).
   - AI Engine evaluates RMS amplitude (`tone_classifier.py`), skips quiet clips, runs multilingual Whisper + boundary-aware `TranscriptAnalyzer`, applies two-signal caps (`main.py`), and scores via `ContextScorer`.
   - Scores `>= 60` (or confirmed distress `>= 60`) create a `pending_dispatch` incident with a 15-second grace window (`dispatch_after`), tracked in Redis cooldown (`incident:cooldown:${userId}`). Subsequent higher-risk chunks escalate the existing incident and newly crossed tiers via `dispatchTieredAlerts` (`backend/src/config/alertConfig.js`).
   - Background worker `pendingIncidentDispatcher.js` claims due pending incidents (`claimDueMonitoringIncidents`) and dispatches tiered alerts.
2. **Manual SOS & Offline Retry (`frontend/src/App.tsx` -> `offlineQueue.ts` -> `incident.controller.js`)**:
   - Manual SOS (`POST /api/incidents/create` and `POST /api/alerts/sos`) runs deterministically with `MANUAL_SOS_RISK_SCORE` (default `90`).
   - Failed dispatches persist `clientEventId`, original `clientCreatedAtIso`, `clientHour`, and IndexedDB `audioBlob` in `offlineQueue.ts`, allowing idempotent server deduplication via `Incident.findByClientEventId`.
3. **Live GPS Tracking (`frontend/src/App.tsx` -> `locationUtils.js` -> `police-dashboard/src/pages/LiveMap.jsx`)**:
   - Shared `validateAndRecordLocationUpdate` handles both HTTP `/api/location/update` and Socket `locationUpdate`, supporting coarse-to-GPS accuracy snap recovery and consecutive-fix lock recovery.
4. **Data Lifecycle & Deletion (`deletedIncidentPurger.js`, `user.controller.js`)**:
   - Incident deletion soft-deletes rows (`deleted_at`, `purge_after`) and purges audio + rows hourly; `DELETE /api/user/account` revokes sessions, purges user incidents/audio, and deletes the user record.

