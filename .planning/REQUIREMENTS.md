# Requirements: ARIA Personal Safety Platform (University Pilot v1.5)

**Defined:** 2026-12-04
**Core Value:** Detect genuine emergencies accurately while preventing false alarms from crying wolf — when a student is in real danger, contacts and campus/police dispatchers receive fast, trustworthy alerts with live location and evidence.

## v1 Requirements

Requirements for the ~100-user university pilot (2–3 month readiness milestone). Each maps to one roadmap phase.

### Acoustic Voice & Decibel Distress Detection

- [ ] **VOICE-01**: System extracts calibrated decibel (dB) dynamics and relative loudness envelope from audio chunks rather than fixed RMS cutoffs alone
- [ ] **VOICE-02**: System extracts vocal pitch features covering both high-pitch distress (screams/shrieks) and low-pitch strained/tense speech alongside pitch instability
- [ ] **VOICE-03**: AI threat scoring combines dB dynamics, high/low pitch cues, and Whisper transcript keywords so screaming or tense vocal distress elevates confidence without triggering on flat background thuds

### False-Alarm Safety Net

- [ ] **SAFE-01**: When an automatic trigger crosses alert thresholds, the user receives a 15-second haptic + visual countdown (`+1`) in `frontend/` with one-tap cancellation before external SMS, calls, or dispatch notifications send

### Motion Sensor Detection & 3-Signal Fusion

- [ ] **MOT-01**: Mobile web client captures accelerometer and gyroscope telemetry via `DeviceMotion` / `DeviceOrientation` APIs with guided iOS permission UX and graceful desktop fallback
- [ ] **MOT-02**: Motion feature extractor classifies distress kinematics (sudden impact, struggle/shake bursts, abrupt fall/stop) while filtering routine walking, pocket movement, and transit jitter
- [ ] **MOT-03**: `frontend/` forwards synchronized motion feature summaries alongside audio chunks to `/api/monitoring/chunk`
- [ ] **FUSE-01**: Backend + AI Engine execute 3-signal fusion across Motion (gyro + accel) + Voice (dB + high/low pitch + transcript) + Context with bounded multi-signal rules to reduce both false negatives and false positives

### Contextual Learning & Adaptive Calibration

- [ ] **CTX-01**: System learns per-user rolling acoustic ambient dB, vocal pitch, and motion baselines per session and environment profile
- [ ] **CTX-02**: User can submit quick post-alert feedback ("False alarm" vs "Real emergency") from cancelled alerts or resolved incidents to refine personal sensitivity weights
- [ ] **CTX-03**: Contextual risk scorer incorporates time, location/isolation, campus routine familiarity, and user sensitivity weights while enforcing unbreakable hard safety floors on two-signal SOS and manual SOS

### Walk-Home Check-In, Live Contact Link & Acknowledgements

- [ ] **CHK-01**: User can start, extend, or disarm an "I'm walking home" countdown check-in timer (`+2`) that automatically triggers a missed-check-in alert with last known coordinates upon expiry
- [ ] **SHARE-01**: Emergency contacts receive a private, token-scoped read-only live-location tracking URL (`+3`) in SOS notifications that streams live GPS updates until the incident resolves, then expires
- [ ] **ACK-01**: User sees real-time "Help is coming" status (`+4`) when a police/campus dispatcher opens an incident or a contact taps "I'm on my way" on the live link
- [ ] **ACK-02**: If no contact or dispatcher acknowledges an active SOS within the configured window, the backend escalates to secondary contacts and re-alerts dispatchers

### Campus Dispatch Ops & Pilot Readiness

- [ ] **DISP-01**: Authorized admin dispatcher can invite, disable, and reset campus/police dispatcher accounts from a dedicated admin page in `police-dashboard/` (`+10`) with audit logging
- [ ] **DISP-02**: Dispatcher can view a unified chronological incident timeline (`+11`) combining initial trigger, AI voice/motion/context chunk scores, SMS/voice/FCM delivery logs, GPS history, and officer actions
- [ ] **OPS-01**: Automated CI pipeline executes `verify_fix.js`, `test_tone_calibration.py`, live backend + AI integration E2E tests (`comprehensive_test.js`, `verify_police_e2e.js`), and Vite builds cleanly, with `schema.sql` kept in sync with `db.js`
- [ ] **OPS-02**: University pilot deployment runbook and health/observability hooks (R2/S3, Twilio, Firebase, `/health` uptime ping, Sentry/error hooks, and ~100-user load verification) are validated before student onboarding

## v2 Requirements

Deferred beyond the 2–3 month web/dashboard university pilot. Tracked for post-pilot expansion.

### Enhanced Navigation & Localization

- **NAV-01**: Real Safe Ride GPS route-deviation and delayed-arrival detection replacing simulated movement (`+5`)
- **NAV-02**: Nearest police station, hospital, and 24-hour safe places finder via OpenStreetMap (`+7`)
- **I18N-01**: Profile language preference and full Hindi UI translation (`+8`)

### Native Mobile Packaging

- **MOB-01**: Android APK / Capacitor wrapper around `frontend/` with background/lock-screen hardware button and shake triggers plus offline SMS fallback (`+6`)

## Out of Scope

| Feature | Reason |
|---------|--------|
| Expo React Native `mobile/` app completion (`N35`, `#48`) | Team standardized on Web PWA (`frontend/`) + `police-dashboard/` for the ~100-user university pilot |
| Public/commercial billing and open police self-signup | University testing pilot only (~100 testers, dispatcher provisioning restricted to admin/CLI) |
| Paid cloud provisioning without user credentials | External Render/Railway/Twilio/R2/Firebase accounts are configured by the team |

## Traceability

Which phases cover which requirements. Updated during roadmap creation.

| Requirement | Phase | Status |
|-------------|-------|--------|
| VOICE-01 | Phase 1 | Pending |
| VOICE-02 | Phase 1 | Pending |
| VOICE-03 | Phase 1 | Pending |
| SAFE-01 | Phase 1 | Pending |
| MOT-01 | Phase 2 | Pending |
| MOT-02 | Phase 2 | Pending |
| MOT-03 | Phase 2 | Pending |
| FUSE-01 | Phase 2 | Pending |
| CTX-01 | Phase 3 | Pending |
| CTX-02 | Phase 3 | Pending |
| CTX-03 | Phase 3 | Pending |
| CHK-01 | Phase 4 | Pending |
| SHARE-01 | Phase 4 | Pending |
| ACK-01 | Phase 4 | Pending |
| ACK-02 | Phase 4 | Pending |
| DISP-01 | Phase 5 | Pending |
| DISP-02 | Phase 5 | Pending |
| OPS-01 | Phase 5 | Pending |
| OPS-02 | Phase 5 | Pending |

**Coverage:**
- v1 requirements: 19 total
- Mapped to phases: 19
- Unmapped: 0 ✓

---
*Requirements defined: 2026-12-04*
*Last updated: 2026-12-04 after initial roadmap alignment*
