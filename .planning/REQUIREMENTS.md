# Requirements: ARIA Personal Safety Platform (University Pilot v1.5)

**Defined:** 2026-12-04 (Aligned 2026-12-05 with `ARIA-TECH-12` & `ARIA-CHRON-14`)
**Core Value:** Provide fast, reliable safety signaling to trusted nearby peers and campus responders during real distress—while never over-promising automated 24/7 pocket rescue, never draining batteries on idle audio streams, and preventing false alarms from crying wolf.

## v1 Requirements

Requirements for the ~100-user university pilot (2–3 month readiness milestone). Each maps to one roadmap phase.

### Acoustic Voice Escort, Pre-Gate & Pitch Detection

- [ ] **VOICE-01**: System extracts calibrated decibel (`dB`) dynamics, harmonic-to-noise ratio (HNR), and band-limited loudness envelope so vocal distress is distinguished from broadband transit noise and blunt thuds
- [ ] **VOICE-02**: System extracts vocal fundamental pitch (`F0`) features covering high-pitch screams/shrieks (`+60–150 Hz` acute stress shift treated as positive distress evidence, never rejected) and low-pitch strained/tense speech
- [ ] **VOICE-03**: AI threat scoring combines `dB` dynamics, high/low pitch/HNR cues, and Whisper transcript keywords while gating Indian transit phrases (`S7`: `"Stop, stop the train..."`, `"Bhaiyya roko roko"`) below alert tiers unless corroborated by acoustic strain
- [ ] **VOICE-04**: `frontend/` runs a local WebAudio energy/voice-activity pre-gate so calm ambient audio stays in browser RAM (never streamed over HTTP) and visibly detects OS mic lockout (`AudioFlinger`/phone calls) with `"Voice Guard paused — Call active"` fallback banner

### Snatch-Safe Countdown Safety Net

- [ ] **SAFE-01**: Automatic triggers enter a **silent/vibration-only** 15-second `PendingSOSView` countdown (`+1`, zero loud sirens that provoke snatching) with one-tap disarm, `t=0s` server-side audio+GPS persistence, and immediate server dispatch escalation if the client disconnects abruptly mid-countdown

### Zero-Mic Campus Prevention Safety Net (Promoted to Phase 2)

- [ ] **CHK-01**: User can start, extend, or disarm an "I'm walking home" countdown check-in timer (`+2`, works in pocket/bag and during phone calls) that automatically alerts trusted peers/campus contacts with last coordinates if missed
- [ ] **SHARE-01**: Emergency contacts receive a private, token-scoped read-only live-location tracking URL (`+3`) in SOS/missed-check-in alerts that streams live GPS and auto-expires immediately on resolution
- [ ] **ACK-01**: User sees real-time "Help is coming" status (`+4`) when a campus/police dispatcher opens an incident or a trusted contact taps "I'm on my way" on the shared tracking page
- [ ] **ACK-02**: Unacknowledged active SOS alerts automatically escalate to secondary contacts and repeat campus/police dispatch notifications after the configured timeout

### Browser Gyro/Accelerometer Motion & 3-Signal Fusion

- [ ] **MOT-01**: Mobile web client captures accelerometer and gyroscope telemetry via `DeviceMotion` / `DeviceOrientation` APIs (Android Chrome + guided iOS permission UX + graceful desktop fallback), continuing seamlessly even when phone calls pause microphone capture
- [ ] **MOT-02**: Motion feature extractor classifies distress kinematics (sudden impact, struggle/shake bursts, abrupt fall/stop) while filtering routine walking, pocket movement, and bus/metro transit jitter
- [ ] **MOT-03**: `frontend/` forwards synchronized motion feature summaries alongside gated audio chunks (and standalone heartbeat updates when mic is call-locked) to `/api/monitoring/chunk`
- [ ] **FUSE-01**: Backend + AI Engine execute 3-signal fusion across Motion (gyro + accel) + Voice (`dB` + high/low `F0` pitch + HNR + transcript) + Context with bounded multi-signal rules to catch muffled handbag distress while blocking single-sensor false alarms

### Adaptive Contextual Learning & Feedback Loop

- [ ] **CTX-01**: System learns per-user rolling acoustic ambient `dB`, calm vocal `F0` pitch, and routine motion baselines per session and campus environment profile
- [ ] **CTX-02**: User can submit quick post-alert feedback ("False alarm" vs "Real emergency") from cancelled alerts or resolved incidents to refine personal sensitivity weights
- [ ] **CTX-03**: Contextual risk scorer incorporates local hour, isolation, routine familiarity, and user feedback while enforcing unbreakable hard safety floors on two-signal SOS, `+60–150 Hz` pitch-shift distress, and manual SOS

### Campus Security Portal, Privacy Honesty & Pilot Readiness

- [ ] **DISP-01**: Authorized admin dispatcher can invite, disable, and reset campus/police dispatcher accounts from a dedicated admin page in `police-dashboard/` (`+10`) with audit logging
- [ ] **DISP-02**: Dispatcher can view a unified chronological incident timeline (`+11`) combining initial trigger, AI voice/motion/context scores, SMS/voice/FCM delivery logs, GPS history, and officer actions
- [ ] **PRIV-01**: App onboarding, consent, and monitoring UI explicitly reflect honest capability boundaries (Active Walk Escort scope, zero curfew/idle tracking, calm audio local-only, and manual `tel:112` without automated Dial 112 calls)
- [ ] **OPS-01**: Automated CI pipeline executes `verify_fix.js`, `test_tone_calibration.py` (including `S7` transit regression checks), live E2E suites (`comprehensive_test.js`, `verify_police_e2e.js`), and Vite builds cleanly, with `schema.sql` kept in sync with `db.js`
- [ ] **OPS-02**: University pilot deployment runbook and health/observability hooks (R2/S3, Twilio, Firebase, `/health` uptime ping, Sentry/error hooks, ~100-user concurrency check) are verified prior to student rollout

## v2 Requirements

Deferred beyond the 2–3 month web/dashboard university pilot. Tracked for post-pilot expansion.

### Community Prevention & Navigation (Inspired by Horizons A & B)

- **COMM-01**: Opt-in Peer "Never Walk Alone" campus companion matching (`Horizon A` — zero mic, verified peer co-walking)
- **NAV-01**: Real Safe Ride GPS route-deviation and delayed-arrival detection replacing simulated movement (`+5`)
- **NAV-02**: Crowdsourced safe campus route heat map (lighting/openness tags, `Horizon B`) & nearest help places (`+7`)
- **I18N-01**: Profile language preference and full Hindi UI translation (`+8`)

### Native Mobile Packaging

- **MOB-01**: Android APK / Capacitor wrapper around `frontend/` with hardware button triggers & offline SMS fallback (`+6`)

## Out of Scope

| Feature | Reason |
|---------|--------|
| Automated Dial 112 / ERSS government API dispatch | No public 112 APIs exist across Indian states; automated false 112 carries BNS Sec 217 risk (`SOSFailureView.tsx` keeps 112 manual tap) |
| 24/7 hidden background pocket audio recording | Blocked by OS `AudioFlinger` call lockouts, Android Doze, handbag attenuation, and DPDP Act 2023 consent requirements |
| Curfew / continuous non-incident student tracking | Rejected by students as "warden spyware"; location & audio persist only on explicit Check-In / Active SOS |
| Expo React Native `mobile/` completion (`N35`, `#48`) | Standardized on Web PWA (`frontend/`) + `police-dashboard/` for the ~100-user university pilot |

## Traceability

| Requirement | Phase | Status |
|-------------|-------|--------|
| VOICE-01 | Phase 1 | Pending |
| VOICE-02 | Phase 1 | Pending |
| VOICE-03 | Phase 1 | Pending |
| VOICE-04 | Phase 1 | Pending |
| SAFE-01 | Phase 1 | Pending |
| CHK-01 | Phase 2 | Pending |
| SHARE-01 | Phase 2 | Pending |
| ACK-01 | Phase 2 | Pending |
| ACK-02 | Phase 2 | Pending |
| MOT-01 | Phase 3 | Pending |
| MOT-02 | Phase 3 | Pending |
| MOT-03 | Phase 3 | Pending |
| FUSE-01 | Phase 3 | Pending |
| CTX-01 | Phase 4 | Pending |
| CTX-02 | Phase 4 | Pending |
| CTX-03 | Phase 4 | Pending |
| DISP-01 | Phase 5 | Pending |
| DISP-02 | Phase 5 | Pending |
| PRIV-01 | Phase 5 | Pending |
| OPS-01 | Phase 5 | Pending |
| OPS-02 | Phase 5 | Pending |

**Coverage:**
- v1 requirements: 21 total
- Mapped to phases: 21
- Unmapped: 0 ✓

---
*Requirements defined: 2026-12-04*
*Last updated: 2026-12-05 after post-mortem alignment (`ARIA-TECH-12` & `ARIA-CHRON-14`)*
