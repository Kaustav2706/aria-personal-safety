# External Integrations & Storage

*Last updated: 2026-12-03*

## Databases & Caching

- **PostgreSQL (`backend/src/config/db.js`, `backend/src/config/schema.sql`)**:
  - Primary relational persistence for `users`, `emergency_contacts`, `incidents` (including `deleted_at`, `purge_after`, `notification_logs` JSONB, `dispatch_after`, `client_event_id`), `location_history`, `reports`, `monitoring_sessions`, `auth_sessions`, and `audit_logs`.
  - Development-only in-memory JSON fallback (`backend/memory_db.json`) is allowed only when `NODE_ENV === 'development'`.
- **Redis (`backend/src/config/redis.js`)**:
  - Used for distributed login/API rate limiting (`backend/src/middleware/rateLimiter.js`) and 5-minute active-incident cooldown deduplication (`backend/src/controllers/monitoring.controller.js`). Falls back to in-memory counters in local dev when `REDIS_URL` is omitted.

## Communications & Push Notifications

- **Twilio SMS (`backend/src/services/twilioService.js`)**:
  - Dispatches SOS SMS alerts (`sendSOSAlert`) and first-GPS-fix follow-up SMS (`sendLocationFollowUp`).
  - Handles `(null, null)` / unavailable locations explicitly without sending `0,0` map links; masks phone numbers in logs (`maskPhoneNumber`).
- **Twilio Voice (`backend/src/services/twilioVoiceService.js`)**:
  - Places automated emergency voice calls (`makeEmergencyCall`) using `twilio.twiml.VoiceResponse` for safe XML escaping.
- **Firebase Cloud Messaging (`backend/src/config/firebase.js`, `backend/src/services/firebaseService.js`)**:
  - Sends critical police-tier push broadcasts to topic `police_emergency_channel`. Runs in warning/no-op fallback when `FIREBASE_PROJECT_ID` / credentials are unset.

## Object Storage & Audio Evidence

- **Cloudflare R2 / AWS S3 (`backend/src/services/storageService.js`)**:
  - S3-compatible upload/retrieval/deletion with 30-day bucket lifecycle rules (`ensureBucketLifecycleRule`) and `ap-south-1` default AWS S3 region.
  - Ephemeral local disk vault is restricted strictly to `NODE_ENV === 'development'`, encrypted at rest using dedicated `EVIDENCE_KEY` (`AES-256-GCM`) independent of `JWT_SECRET`.
  - Playback URLs use short-lived signed tokens verified by `GET /api/evidence/stream` (`backend/src/routes/evidence.routes.js`), with byte-range (`206` / `416`) support.

## AI Audio Analysis Service

- **FastAPI AI Engine (`ai-engine/main.py` <-> `backend/src/services/aiService.js`)**:
  - Protected via `X-Internal-Secret` header (`AI_ENGINE_SECRET`) and explicit `ALLOWED_ORIGINS` CORS.
  - Bounded `AIRequestQueue` (`backend/src/services/aiService.js`) caps concurrency/queue length and supersedes stale pending monitoring chunks per user while prioritizing high-priority SOS calls.
  - Whisper runs locally (`faster-whisper` `base` multilingual model, auto-detecting language when `language` is `null`), bypassing quiet clips below `QUIET_RMS_FLOOR`.

## Mapping & Geocoding

- **OpenStreetMap / OSRM / Nominatim / Leaflet**:
  - `frontend/src/components/SafeRideView.tsx` and `police-dashboard/src/pages/LiveMap.jsx` render Leaflet maps; `police-dashboard/src/services/geocode.js` performs reverse geocoding.

