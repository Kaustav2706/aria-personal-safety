# Roadmap: ARIA Personal Safety Platform (University Pilot)

## Overview

Over the next 2–3 months, this 5-phase Vertical MVP roadmap evolves ARIA's stabilized core into a ~100-user university pilot platform. Phases 1–3 build and harden the full 3-signal distress pipeline—calibrated decibel and high/low-pitch voice detection with a 15-second cancel safety net, browser gyroscope + accelerometer motion fusion, and bounded contextual learning—while Phases 4–5 deliver the student safety-net workflows (check-in timer, live contact links, help acknowledgements) and campus security operations (dispatcher admin, chronological incident timeline, pilot observability).

## Phases

**Phase Numbering:**
- Integer phases (1, 2, 3, 4, 5): Planned milestone work
- Decimal phases (2.1, 2.2): Urgent insertions (marked with INSERTED)

- [ ] **Phase 1: Acoustic Voice Distress (dB + Pitch) & 15s Cancel Safety Net** - Upgrade `ai-engine` to analyze decibel dynamics plus high/low vocal pitch alongside transcript cues, and add the 15s cancel countdown overlay before auto-alerts dispatch.
- [ ] **Phase 2: Browser Gyro/Accelerometer Motion & 3-Signal Fusion** - Capture mobile browser gyroscope + accelerometer telemetry with iOS permissions, filter normal movement jitter, and fuse Motion + Voice + Context scoring.
- [ ] **Phase 3: Adaptive Contextual Learning & Feedback Loop** - Learn per-user ambient/motion baselines and post-alert false-alarm vs real-emergency feedback with unbreakable hard safety floors.
- [ ] **Phase 4: Walk-Home Check-In, Live Contact Link & Acknowledgements** - Ship the walking-home check-in timer, private expiring live-location contact link, and real-time "Help is coming" acknowledgement + escalation loop.
- [ ] **Phase 5: Police Admin, Incident Timeline & University Pilot Readiness** - Add campus/police account admin, unified chronological incident timeline, CI E2E + schema sync hardening, and 100-user pilot readiness checks.

## Phase Details

### Phase 1: Acoustic Voice Distress (dB + Pitch) & 15s Cancel Safety Net
**Goal**: Deliver calibrated decibel + high/low pitch voice analysis in `ai-engine` and an interactive 15-second cancel window (`+1`) on automatic alerts so false positives can be stopped before notifying contacts or dispatchers.
**Mode:** mvp
**UI hint:** yes
**Depends on**: Nothing (first phase)
**Requirements**: [VOICE-01, VOICE-02, VOICE-03, SAFE-01]
**Success Criteria** (what must be TRUE):
  1. AI Engine extracts relative decibel (`dB`) dynamics, high-pitch (scream/shriek), and low-pitch (strained/muffled speech) features alongside Whisper transcription.
  2. High-pitch screams or strained vocal distress with linguistic/context cues score into alert tiers, while blunt non-vocal loud thuds (door slams/horns) remain capped below SOS dispatch.
  3. When continuous monitoring creates a `pending_dispatch` incident, the user sees a 15-second haptic/visual countdown modal in `frontend/` and can cancel with one tap before any SMS, call, or dispatcher push fires.
  4. Backend logs and cleans up cancelled pending triggers without firing external alerts.
**Plans**: TBD

### Phase 2: Browser Gyro/Accelerometer Motion & 3-Signal Fusion
**Goal**: Wire real-time mobile browser accelerometer and gyroscope streams (`DeviceMotion` / `DeviceOrientation`) through to 3-signal backend/AI fusion scoring while rejecting everyday walking and transit noise.
**Mode:** mvp
**UI hint:** yes
**Depends on**: Phase 1
**Requirements**: [MOT-01, MOT-02, MOT-03, FUSE-01]
**Success Criteria** (what must be TRUE):
  1. Student testers on Android Chrome and iOS Safari can enable gyroscope + accelerometer monitoring cleanly (with guided iOS permission trigger and graceful fallback on sensorless desktops).
  2. Everyday pocket movement, normal walking, and vehicle transit stay below motion distress thresholds.
  3. Sudden impact/shake/struggle motion telemetry is sent with monitoring chunks and fused cleanly with dB/pitch voice + context scores so multi-signal distress catches muffled emergencies while single-signal motion alone never triggers false SOS.
**Plans**: TBD

### Phase 3: Adaptive Contextual Learning & Feedback Loop
**Goal**: Personalize ARIA's sensitivity per student across campus sound/motion environments using rolling baselines and post-trigger user feedback, guarded by hard safety bounds so real emergencies are never suppressed.
**Mode:** mvp
**UI hint:** yes
**Depends on**: Phase 2
**Requirements**: [CTX-01, CTX-02, CTX-03]
**Success Criteria** (what must be TRUE):
  1. Per-user baseline profiles persist and update rolling ambient dB, vocal pitch, and routine motion noise floors across monitoring sessions.
  2. After cancelling an alert or closing a monitoring event, the user can mark it "False alarm" or "Real emergency" to refine their personal contextual profile.
  3. Hard safety invariants verify in tests that repeated "False alarm" feedback cannot push thresholds high enough to suppress confirmed two-signal emergencies or manual SOS.
**Plans**: TBD

### Phase 4: Walk-Home Check-In, Live Contact Link & Acknowledgements
**Goal**: Deliver everyday university campus safety workflows—scheduled check-in timer (`+2`), auto-expiring live-location link for contacts (`+3`), and two-way "Help is coming" acknowledgement + fallback escalation (`+4`).
**Mode:** mvp
**UI hint:** yes
**Depends on**: Phase 1
**Requirements**: [CHK-01, SHARE-01, ACK-01, ACK-02]
**Success Criteria** (what must be TRUE):
  1. User can configure a walking-home check-in timer, extend it or tap "I'm safe", and automatically fire an SOS/contact alert with last coordinates if the timer expires unanswered.
  2. Emergency contacts receive a private live-location link that renders moving GPS coordinates in any mobile browser during an active incident and invalidates immediately upon resolution.
  3. When a dispatcher opens/acknowledges a case or a contact taps "I'm on my way", the student sees a live "Help is coming" confirmation banner.
  4. Unacknowledged active SOS incidents automatically escalate to remaining contacts and repeat dispatcher alerts after the configured timeout.
**Plans**: TBD

### Phase 5: Police Admin, Incident Timeline & University Pilot Readiness
**Goal**: Complete campus security portal tooling (`+10` dispatcher admin, `+11` incident timeline) and harden CI, DB schema parity, and observability for a 100-student university test.
**Mode:** mvp
**UI hint:** yes
**Depends on**: Phase 3, Phase 4
**Requirements**: [DISP-01, DISP-02, OPS-01, OPS-02]
**Success Criteria** (what must be TRUE):
  1. Admin-level dispatcher can create invite/provision, disable, and reset campus/police accounts inside `police-dashboard/` with immutable audit logging.
  2. Clicking an incident opens a unified chronological timeline combining trigger event, AI chunk voice/motion/context scores, Twilio/FCM delivery statuses, GPS trail, and dispatcher actions.
  3. `schema.sql` matches runtime migrations in `db.js`, and GitHub Actions CI passes `verify_fix.js`, `test_tone_calibration.py`, live service E2E suites, and frontend/dashboard builds.
  4. Pilot deployment runbook covers production R2/S3, Twilio, Firebase, `/health` keep-alive monitoring, Sentry error reporting, and verified ~100-user concurrency readiness.
**Plans**: TBD

## Progress

**Execution Order:**
Phases execute in numeric order: 1 → 2 → 3 → 4 → 5

| Phase | Plans Complete | Status | Completed |
|-------|----------------|--------|-----------|
| 1. Acoustic Voice Distress (dB + Pitch) & 15s Cancel Safety Net | 0/TBD | Not started | - |
| 2. Browser Gyro/Accelerometer Motion & 3-Signal Fusion | 0/TBD | Not started | - |
| 3. Adaptive Contextual Learning & Feedback Loop | 0/TBD | Not started | - |
| 4. Walk-Home Check-In, Live Contact Link & Acknowledgements | 0/TBD | Not started | - |
| 5. Police Admin, Incident Timeline & University Pilot Readiness | 0/TBD | Not started | - |
