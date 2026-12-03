# ARIA Personal Safety Platform

## What This Is

ARIA (Autonomous Response & Incident Assistant) is a personal safety platform consisting of a mobile-friendly web PWA (`frontend/`), a police/campus-security dispatch portal (`police-dashboard/`), a Node.js/Express + Socket.IO backend (`backend/`), and a Python FastAPI AI analysis microservice (`ai-engine/`). It is being prepared for a 2–3 month university pilot for ~100 student testers using phone browsers, combining real-time 3-signal distress detection (motion sensors + voice/acoustic analysis + contextual learning) with a human-safe alert and dispatch pipeline.

## Core Value

Detect genuine emergencies accurately while preventing false alarms from crying wolf — when a student is in real danger, contacts and campus/police dispatchers receive fast, trustworthy alerts with live location and evidence.

## Requirements

### Validated

- ✓ JWT + single-use rotating refresh token auth (`auth_sessions`), strict `role: 'user'` public registration, and police RBAC — existing
- ✓ Continuous monitoring chunk upload (`MediaRecorder`), rate limiting (`3s`), cooldown incident reuse with tier escalation, and 15s pending-dispatch window — existing
- ✓ AI Whisper transcription (English + Devanagari Hindi), boundary-aware distress phrase matching, and hard two-signal / unsafe-combination caps — existing
- ✓ Tiered emergency dispatch (SMS, TwiML XML-safe voice calls, room-scoped Socket.IO `dispatchers` / `user:${id}` broadcasts, FCM) with idempotent offline SOS retry (`clientEventId` + IndexedDB) — existing
- ✓ Live GPS tracking with accuracy snap recovery, PDF dossier generation with per-contact delivery status, R2/S3 encrypted evidence storage + byte-range streaming, soft-delete purge, and account/data deletion (`#44`) — existing

### Active

- [ ] Motion distress detection via mobile browser gyroscope + accelerometer (`DeviceMotion` / `DeviceOrientation`), calibrated against pocket/walking/vehicle noise and iOS permission flow
- [ ] Acoustic voice distress detection analyzing calibrated decibels (dB dynamics) AND high-pitch (scream/shriek) + low-pitch (strained/muffled/tense voice) spectral/F0 features alongside transcript cues
- [ ] Contextual learning engine adapting to user acoustic/motion baselines, routine campus hours/locations, and post-alert false-alarm/real-emergency feedback while preserving hard safety caps against false negatives
- [ ] Multi-signal fusion scoring combining motion + dB/pitch voice + transcript + context with both low false-positive and low false-negative rates
- [ ] 15-second visual/haptic cancel window (`+1`) before automatic triggers fire external SMS/voice/police alerts
- [ ] "I'm walking home" check-in timer (`+2`) that alerts contacts if the user does not confirm safety on time
- [ ] Private read-only live-location tracking link for emergency contacts (`+3`) that auto-expires on incident resolution
- [ ] "Help is coming" dispatcher/contact acknowledgement back to the user (`+4`) with escalation if unacknowledged
- [ ] Campus/police dispatcher admin screen (`+10`) for provisioning/disabling/resetting officer accounts with audit trail
- [ ] Chronological incident timeline on the dispatcher dashboard (`+11`) unifying triggers, AI scores, delivery logs, GPS trail, and officer actions
- [ ] University pilot deployment & observability setup (production R2/S3, Twilio, Firebase, external `/health` keep-alive, error monitoring, and schema/CI alignment)

### Out of Scope

- Expo native `mobile/` feature development (`N35`, `#48`) — standardizing on Web PWA (`frontend/`) + `police-dashboard/` first for the ~100-user university pilot; native APK/Capacitor wrapper (`+6`) deferred until after web pilot validation
- Full commercial/public multi-tenant billing or public police self-signup — university testing only (~100 students, no sales/monetization)
- Automated external cloud hosting purchases without user credentials — user configures render/railway/Twilio/R2/Sentry accounts externally

## Context

- Existing brownfield codebase mapped in `.planning/codebase/` (`STACK.md`, `ARCHITECTURE.md`, `CONCERNS.md`).
- Review 1 & Review 2 bug fixes (`N1–N37`, `#44`, `#49`) and GitHub Actions CI are already complete and verified (`verify_fix.js`, `test_tone_calibration.py`, `comprehensive_test.js`, `verify_police_e2e.js`, and Vite builds).
- Motion sensor weighting was previously removed (`Review 1 #33`) and audio analysis currently relies primarily on RMS threshold + Whisper keywords (`tone_classifier.py`, `main.py`). Re-introducing true gyro/accel motion + frequency/pitch + contextual learning is the central engineering priority for the next 2–3 months of pilot readiness.
- Primary test users will run `frontend/` in mobile phone browsers (Android Chrome & iOS Safari) on a university campus with ~100 testers.

## Constraints

- **Timeline**: Target 2–3 months to reach full pilot testing readiness for ~100 university users — Favor pragmatic web-native APIs and measurable signal evaluation over heavy ML infrastructure.
- **Platform**: Web (`frontend/`) + Dispatch Portal (`police-dashboard/`) — Mobile sensors must use browser `DeviceMotion`/`DeviceOrientation` APIs (with iOS permission UX and desktop graceful degradation).
- **Safety Invariant**: Two-signal rules and hard safety caps must prevent adaptive/contextual learning from suppressing genuine emergencies (no runaway threshold drift causing false negatives).
- **Security**: Keep dispatcher provisioning strictly admin/CLI-only (`N1`), room-scoped Socket.IO broadcasts (`N2`), and dedicated `EVIDENCE_KEY` / R2/S3 evidence storage in production (`N25`).

## Key Decisions

| Decision | Rationale | Outcome |
|----------|-----------|---------|
| Web PWA + Police Dashboard first; defer `mobile/` | Fastest path to 100-student university test without App Store/Play Store friction; can wrap web as APK later | — Pending |
| 3-signal fusion: Gyro/Accel + dB/High-Low Pitch + Contextual Learning | Volume-only RMS causes false alarms; ignoring motion/pitch misses non-verbal or muffled distress | — Pending |
| Adaptive per-user baseline & feedback learning with hard safety caps | Reduces per-user false positives & negatives across campus noise environments without suppressing true SOS | — Pending |
| Include pilot safety-net & dispatch UX (`+1`, `+2`, `+3`, `+4`, `+10`, `+11`) | Essential safety net (15s cancel) and university security workflow alongside improved detection | — Pending |

## Evolution

This document evolves at phase transitions and milestone boundaries.

**After each phase transition** (via `/gsd-transition`):
1. Requirements invalidated? → Move to Out of Scope with reason
2. Requirements validated? → Move to Validated with phase reference
3. New requirements emerged? → Add to Active
4. Decisions to log? → Add to Key Decisions
5. "What This Is" still accurate? → Update if drifted

**After each milestone** (via `/gsd-complete-milestone`):
1. Full review of all sections
2. Core Value check — still the right priority?
3. Audit Out of Scope — reasons still valid?
4. Update Context with current state

---
*Last updated: 2026-12-04 after initialization*
