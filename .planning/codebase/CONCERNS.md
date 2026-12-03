# Codebase Stability, Technical Debt & Known Concerns

*Last updated: 2026-12-03*

## Stability Verdict Summary

The core web + backend + AI pipeline builds cleanly and passes all unit and integration regression checks (`backend/src/scripts/verify_fix.js`, `ai-engine/test_tone_calibration.py`, `frontend` and `police-dashboard` Vite builds). Review 1 and Review 2 critical security, false-alarm, alert-delivery, and data-lifecycle bugs have been addressed in the current working tree, though **changes are uncommitted** in git and several operational/mobile areas remain unverified or out of automated coverage.

## Operational & Deployment Risks

1. **Uncommitted Fix Sprint Changes**:
   - The working tree in `aria-personal-safety` currently holds the Review 2 bug fixes uncommitted alongside `.github/workflows/ci.yml`. They must be committed and pushed before Render/Railway/CI reflects them.
2. **Database Schema Sync Drift**:
   - Runtime migrations in `backend/src/config/db.js` automatically run `ALTER TABLE` and `CREATE TABLE audit_logs`, whereas `backend/src/config/schema.sql` historically lagged behind on a few incremental statements (`deleted_at`/`purge_after` `ALTER` clauses and `audit_logs` DDL if run standalone without `db.js`). Keeping `schema.sql` aligned with `db.js` prevents manual psql bootstrap drift.
3. **Production Object Storage & Secrets**:
   - Production mode (`NODE_ENV !== 'development'`) intentionally refuses local ephemeral disk storage in `backend/src/services/storageService.js` and warns without `EVIDENCE_KEY` / R2 / S3 env vars (`backend/src/config/env.js`). Deployments require Cloudflare R2 or AWS S3 (`ap-south-1`) credentials and a dedicated `EVIDENCE_KEY` configured in host environment settings.
4. **Hosting Cold Starts (Review 1 #37)**:
   - Free-tier Render sleep/cold starts cannot be solved inside application code alone and require an external uptime ping / always-on tier configuration.

## Functional & Testing Gaps

1. **Simulated Safe Ride Movement (`frontend/src/components/SafeRideView.tsx`)**:
   - Safe Ride fetches a real road route, but vehicle movement along the route remains simulated rather than driven by continuous live `watchPosition` deviation checks (listed under Review 2 feature caveats & backlog item `+5`).
2. **Mobile Expo App (`mobile/`)**:
   - `mobile/services/audioDetection.js`, `mobile/app/dashboard.jsx`, `mobile/app/profile.jsx`, and `mobile/app/onboarding.jsx` were updated for E.164 phone validation, local timestamps, and deterministic risk scoring, **but no Expo/Metro runtime or Android/iOS build check is configured or executed in CI**.
   - `mobile/services/socketService.js` uses `auth: (cb)` callback but lacks automated token-refresh handling on `connect_error` (unlike web/dashboard).
   - `mobile/app/onboarding.jsx` and `mobile/app/profile.jsx` hardcode `BACKEND_URL = 'http://localhost:5000'`.
3. **Full-Stack Live Server E2E & Frontend Unit Tests**:
   - `backend/src/scripts/comprehensive_test.js` and `verify_police_e2e.js` are not yet wired into GitHub Actions (which runs `verify_fix.js`, `ai-engine` unittests, and Vite builds).
   - `frontend/` and `police-dashboard/` currently rely on Vite/TypeScript build verification and lack isolated Vitest/Playwright component or browser E2E suites.
4. **Audio Seeking Memory Footprint (`backend/src/routes/evidence.routes.js` & `storageService.js`)**:
   - HTTP byte-range (`206` / `416`) requests are correctly handled, but `StorageService.verifyAndRetrieveEvidence` currently reads/decrypts the entire clip into a `Buffer` before slicing. Acceptable for short 20s distress clips, but would not scale to long multi-hour recordings without chunked encryption/streaming.

