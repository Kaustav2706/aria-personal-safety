# Directory Structure

*Last updated: 2026-12-03*

## Monorepo Root (`aria-personal-safety/`)

- `.github/workflows/ci.yml` — GitHub Actions CI pipeline (backend tests, AI engine unittest, frontend & dashboard Vite builds)
- `docker-compose.yml` — Multi-container stack (`postgres`, `backend`, `ai-engine`)
- `railway.json` — Railway deployment settings (`NODE_ENV=production npm run start:backend:prod`)
- `package.json` — Root workspace convenience scripts (`start:frontend`, `build:frontend`, `start:backend`, `start:backend:prod`, `test`)
- `.env.example` — Production/local environment variable reference

## Backend (`backend/src/`)

- `app.js` — Express + Socket.IO entrypoint, CORS, query-stripped request logging, background purger/dispatcher bootstrap
- `config/` — `env.js`, `db.js`, `schema.sql`, `redis.js`, `firebase.js`, `alertConfig.js`
- `controllers/` — `auth.controller.js`, `user.controller.js`, `incident.controller.js`, `monitoring.controller.js`, `alert.controller.js`, `police.controller.js`, `report.controller.js`
- `middleware/` — `authMiddleware.js`, `policeAuth.js`, `rateLimiter.js`, `asyncHandler.js`, `errorHandler.js`
- `models/` — `User.model.js`, `Incident.model.js`, `AuthSession.model.js`, `MonitoringSession.model.js`, `AuditLog.model.js`
- `routes/` — `auth.routes.js`, `user.routes.js`, `incident.routes.js`, `monitoring.routes.js`, `alert.routes.js`, `police.routes.js`, `report.routes.js`, `evidence.routes.js`
- `services/` — `aiService.js`, `audioEvidenceService.js`, `deletedIncidentPurger.js`, `firebaseService.js`, `pendingIncidentDispatcher.js`, `reportService.js`, `storageService.js`, `twilioService.js`, `twilioVoiceService.js`
- `sockets/` — `liveTracking.js`
- `utils/` — `locationUtils.js`, `phoneUtils.js`
- `scripts/` — `verify_fix.js`, `comprehensive_test.js`, `verify_e2e.js`, `verify_police_e2e.js`, `test_tone_monitoring_e2e.js`, `seed.js`, `seedPoliceAccount.js`, `normalize_contacts.js`

## AI Engine (`ai-engine/`)

- `main.py` — FastAPI `/analyze` & `/health` endpoints + `evaluate_incident_analysis` multi-signal gate
- `whisper_detector.py` — Offline/pre-baked `faster-whisper` transcription with quiet-RMS bypass
- `transcript_analyzer.py` — Boundary-aware English + Hindi (Devanagari & Romanized) distress keyword analysis
- `tone_classifier.py` — PyAV audio decoding + per-session adaptive baseline RMS classification
- `context_scorer.py` — Weighted risk score calibration (confidence, threat, isolation, night-time, escalation)
- `test_tone_calibration.py` — Unittest suite covering calibration, noise caps, quiet skip, and word-boundary detection

## User Web App (`frontend/src/`)

- `App.tsx` — Root state machine, SOS trigger + offline queue wiring, active-SOS live GPS watcher, socket listeners
- `services/` — `api.ts`, `auth.ts`, `contacts.ts`, `offlineQueue.ts`, `socket.ts`
- `components/` — `MonitoringView.tsx`, `ActiveSOSView.tsx`, `PendingSOSView.tsx`, `SOSFailureView.tsx`, `SafeRideView.tsx`, `DashboardView.tsx`, `ContactsView.tsx`, `ProfileView.tsx`, `HistoryView.tsx`, `IncidentDetailsView.tsx`, `LoginView.tsx`, `SignupView.tsx`, `ErrorBoundary.tsx`, plus onboarding views

## Police Dashboard (`police-dashboard/src/`)

- `App.jsx`, `api.js` — Protected dispatcher routes, refresh interceptor, and socket factory
- `pages/` — `Login.jsx`, `Dashboard.jsx`, `LiveMap.jsx`, `IncidentLog.jsx`, `ReportView.jsx`
- `components/EvidenceAudioPlayer.jsx` — Lazy signed URL fetch & expiry auto-refresh player
- `services/geocode.js` — Reverse geocoding helper

## Mobile (`mobile/`)

- `app/` (`dashboard.jsx`, `profile.jsx`, `onboarding.jsx`, `index.jsx`, `_layout.jsx`), `components/`, `services/` (`audioDetection.js`, `locationService.js`, `motionDetection.js`, `socketService.js`)

