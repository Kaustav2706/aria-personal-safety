# Testing & Verification Infrastructure

*Last updated: 2026-12-03*

## Test & Build Commands

- **Backend Regression Suite (`backend/package.json`)**:
  - `cd backend && PORT=5001 npm test` runs `backend/src/scripts/verify_fix.js` against PostgreSQL (or dev memory fallback).
  - Covers suites: **N1, N2, N8, N10, N11, N12, N13, N14, N15, N17, N18, N20, N21, N22, N23, N25, N26, N28, N29, N30, N31, N32, N33, N34, N37 & #44**.
- **AI Engine Unit Tests (`ai-engine/test_tone_calibration.py`)**:
  - `cd ai-engine && python -m unittest test_tone_calibration.py`
  - Runs **40 unit tests** covering noise calibration windows, outlier rejection, incomplete calibration caps, loud noise + motion + night-time safety caps, single-pass Whisper VAD, quiet-floor transcription bypass, whole-word phrase boundaries (**N4**), Devanagari preservation (**N6**), and the two-signal police-tier rule.
- **Frontend & Police Dashboard Production Builds**:
  - `cd frontend && npm run build` (Vite + TypeScript bundle)
  - `cd police-dashboard && npm run build` (Vite bundle)
- **Live End-to-End Scripts (require running servers)**:
  - `backend/src/scripts/comprehensive_test.js` (`cd backend && npm run test:e2e`)
  - `backend/src/scripts/verify_e2e.js`, `backend/src/scripts/verify_police_e2e.js`, `backend/src/scripts/test_tone_monitoring_e2e.js`
- **Continuous Integration (`.github/workflows/ci.yml`)**:
  - Configures GitHub Actions jobs for `backend-tests` (Postgres 15 service + `npm test`), `ai-engine-tests` (`python -m unittest test_tone_calibration.py`), and `frontend-build` (`frontend` + `police-dashboard` Vite builds) on push and pull requests to `main`.

## Mocking & Isolation Notes

- `backend/src/scripts/verify_fix.js` exercises real PostgreSQL schema migrations, models, controllers, and Express range middleware while mocking external network side effects (`TwilioService.client`, `TwilioVoiceService.client`, `FirebaseService.sendPoliceBroadcast`, and temporary `StorageService` stream lookups).
- `ai-engine/test_tone_calibration.py` provides lightweight `sys.modules["fastapi"]` stubs when FastAPI is absent and mocks `faster-whisper` models cleanly for fast deterministic unit execution.

## Current Verification Snapshot (2026-12-03)

- `backend` `npm test` (`verify_fix.js` with `PORT=5001` against PostgreSQL): **PASSED** (exit `0`).
- `ai-engine` `python -m unittest test_tone_calibration.py`: **PASSED** (40 tests, exit `0`).
- `frontend` `npm run build`: **PASSED** (`1822` modules, exit `0`).
- `police-dashboard` `npm run build`: **PASSED** (`1599` modules, exit `0`).
- Live multi-process HTTP E2E scripts (`comprehensive_test.js`, `verify_police_e2e.js`) and `mobile/` Expo Metro builds were not executed against running servers in the latest verification pass.

