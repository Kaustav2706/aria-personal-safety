# Roadmap: ARIA Personal Safety Platform (University Pilot)

## Overview

Over the next 2–3 months, this 5-phase Vertical MVP roadmap aligns ARIA for a ~100-user university pilot using lessons from `ARIA-TECH-12` and `ARIA-CHRON-14`. **Phase 1** hardens Active Walk Voice Escort (`dB` dynamics, high/low `F0` pitch + HNR, `S7` transit gates, client WebAudio pre-gate with OS mic-lockout recovery, and silent snatch-safe 15s server dispatch). **Phase 2** promotes zero-mic prevention & campus-proximity response (`"I'm walking home"` check-in, expiring contact live links, and `"Help is coming"` acknowledgement) ahead of secondary sensors so students stay protected inside zipped bags and during calls. **Phases 3–4** add browser gyro/accelerometer motion fusion and bounded contextual learning, and **Phase 5** completes campus security portal operations, honest consent framing, and 100-user pilot readiness.

## Phases

**Phase Numbering:**
- Integer phases (1, 2, 3, 4, 5): Planned milestone work
- Decimal phases (2.1, 2.2): Urgent insertions (marked with INSERTED)

- [ ] **Phase 1: Acoustic Voice Escort (`dB` + `F0` Pitch), Client Pre-Gate & Snatch-Safe 15s Cancel Net** - Deliver `dB`/HNR/high-low `F0` pitch detection, client-side WebAudio gating + call-lockout handover, `S7` transit false-alarm gates, and silent vibration-only 15s countdown with `t=0s` server snapshot & disconnect acceleration.
- [ ] **Phase 2: Zero-Mic Campus Safety Net (Check-In Timer, Live Contact Link & "Help Is Coming")** - Ship the walking-home check-in timer, private expiring live-location tracking link for peers/contacts, and two-way acknowledgement + escalation loop (works inside bags and during phone calls).
- [ ] **Phase 3: Browser Gyro/Accelerometer Motion & 3-Signal Fusion** - Capture mobile browser gyroscope + accelerometer telemetry with iOS permissions, filter walking/transit jitter, keep active during call mic lockouts, and fuse Motion + Voice + Context scoring.
- [ ] **Phase 4: Adaptive Contextual Learning & Feedback Loop** - Learn per-user ambient/pitch/motion baselines and post-alert false-alarm vs real-emergency feedback while preserving hard two-signal and panic pitch-shift (`+60–150 Hz`) safety invariants.
- [ ] **Phase 5: Police Admin, Incident Timeline, Privacy Honesty & Pilot Readiness** - Add campus/police account admin, unified chronological incident timeline, honest "Active Escort / Incident-Only" UX framing, CI E2E + schema sync hardening, and 100-user pilot readiness checks.

## Phase Details

### Phase 1: Acoustic Voice Escort (`dB` + `F0` Pitch), Client Pre-Gate & Snatch-Safe 15s Cancel Net
**Goal**: Upgrade voice analysis to physics-resilient `dB` dynamics + high/low `F0` pitch + HNR with `S7` transit negative checks, filter idle audio locally in the browser with clear phone-call mic-lockout fallback, and protect the 15-second cancel window (`+1`) against `t=3s` snatch-and-smash failures.
**Mode:** mvp
**UI hint:** yes
**Depends on**: Nothing (first phase)
**Requirements**: [VOICE-01, VOICE-02, VOICE-03, VOICE-04, SAFE-01]
**Success Criteria** (what must be TRUE):
  1. AI Engine extracts relative `dB` dynamics, HNR, high-pitch (`+60–150 Hz` terror shift treated as positive distress), and low-pitch strained `F0` cues, while Indian transit phrases (`S7`: `"Stop, stop the train..."`, `"Bhaiyya roko roko"`) stay below alert tiers without acoustic strain corroboration.
  2. Browser monitoring keeps calm ambient audio in local RAM via WebAudio energy gating (zero idle HTTP uploads) and visibly displays `"Voice Guard paused — Call active"` if an OS call/WhatsApp session claims the mic.
  3. Automatic triggers enter a **silent haptic-only** 15-second `PendingSOSView` countdown (no loud siren alerting attackers) backed by an immediate `t=0s` server evidence/GPS snapshot.
  4. Cancelling disarms the server `pending_dispatch` cleanly without notifying contacts; abrupt client socket loss during countdown accelerates server dispatch rather than dropping the alert.
**Plans**: TBD

### Phase 2: Zero-Mic Campus Safety Net (Check-In Timer, Live Contact Link & "Help Is Coming")
**Goal**: Deliver zero-mic daily protection that works inside zipped bags, during calls, and in noisy transit—routing walking-home check-ins (`+2`), expiring live-location links (`+3`), and acknowledgements (`+4`) to nearby campus peers and responders (3–5 min proximity vs 30-min city PCR).
**Mode:** mvp
**UI hint:** yes
**Depends on**: Phase 1
**Requirements**: [CHK-01, SHARE-01, ACK-01, ACK-02]
**Success Criteria** (what must be TRUE):
  1. Student can start, extend, or disarm an `"I'm walking home"` check-in timer from `frontend/` with zero microphone dependency, automatically alerting emergency contacts with last coordinates if missed.
  2. Contacts receive a private read-only tracking URL in SOS/check-in notifications that streams live moving GPS in any mobile browser and immediately expires once the incident resolves.
  3. When a dispatcher opens an incident or a contact taps `"I'm on my way"`, the student sees a real-time `"Help is coming"` confirmation screen.
  4. Unacknowledged active incidents escalate to secondary contacts and re-alert dispatchers after the configured timeout.
**Plans**: TBD

### Phase 3: Browser Gyro/Accelerometer Motion & 3-Signal Fusion
**Goal**: Wire mobile browser gyroscope + accelerometer (`DeviceMotion` / `DeviceOrientation`) telemetry to compensate for muffled handbag audio and phone-call mic lockouts, fusing Motion + Voice + Context while filtering normal walking/transit jitter.
**Mode:** mvp
**UI hint:** yes
**Depends on**: Phase 1, Phase 2
**Requirements**: [MOT-01, MOT-02, MOT-03, FUSE-01]
**Success Criteria** (what must be TRUE):
  1. Android Chrome and iOS Safari testers can enable gyroscope + accelerometer monitoring (guided iOS permission UX + desktop fallback), and motion monitoring continues even if a cellular call pauses Voice Guard.
  2. Walking, pocket jostling, and bus/metro rides stay below motion distress thresholds.
  3. Sudden struggle/shake/impact signatures travel with gated monitoring updates into 3-signal fusion scoring to detect muffled distress without single-sensor false positives.
**Plans**: TBD

### Phase 4: Adaptive Contextual Learning & Feedback Loop
**Goal**: Learn per-student acoustic, vocal pitch, and motion baselines plus post-trigger false-alarm/real-emergency feedback to tune sensitivity across campus environments while upholding unbreakable safety floors.
**Mode:** mvp
**UI hint:** yes
**Depends on**: Phase 3
**Requirements**: [CTX-01, CTX-02, CTX-03]
**Success Criteria** (what must be TRUE):
  1. Per-user baseline profiles persist rolling calm ambient `dB`, baseline `F0` pitch, and routine motion noise levels across sessions.
  2. Users can mark cancelled or resolved events as `"False alarm"` or `"Real emergency"` to adjust future contextual sensitivity weights.
  3. Hard safety invariants verify that repeated false-alarm feedback never suppresses two-signal emergencies, `+60–150 Hz` vocal stress shifts, or manual SOS.
**Plans**: TBD

### Phase 5: Police Admin, Incident Timeline, Privacy Honesty & Pilot Readiness
**Goal**: Complete campus security portal tooling (`+10` dispatcher admin, `+11` chronological timeline), lock honest DPDP-compliant UX copy/consent (zero curfew tracking, manual `tel:112`), align `schema.sql`/CI E2E tests, and verify 100-user pilot readiness.
**Mode:** mvp
**UI hint:** yes
**Depends on**: Phase 2, Phase 4
**Requirements**: [DISP-01, DISP-02, PRIV-01, OPS-01, OPS-02]
**Success Criteria** (what must be TRUE):
  1. Admin dispatchers can provision, disable, and reset campus/police accounts in `police-dashboard/` with immutable audit logging.
  2. Selecting an incident shows one chronological timeline combining trigger event, AI voice/motion/context scores, delivery statuses, GPS trail, and officer actions.
  3. App copy and privacy controls transparently explain Active Walk Escort limits, zero curfew/idle tracking, and manual `tel:112` backup.
  4. `schema.sql` matches `db.js`, CI runs all regression + live E2E + `S7` transit checks + Vite builds, and production ops runbook validates R2/S3, Twilio, Firebase, uptime monitoring, and ~100-user concurrency.
**Plans**: TBD

## Progress

**Execution Order:**
Phases execute in numeric order: 1 → 2 → 3 → 4 → 5

| Phase | Plans Complete | Status | Completed |
|-------|----------------|--------|-----------|
| 1. Acoustic Voice Escort (`dB` + `F0` Pitch), Client Pre-Gate & Snatch-Safe Cancel Net | 0/TBD | Not started | - |
| 2. Zero-Mic Campus Safety Net (Check-In, Live Link & Acknowledgements) | 0/TBD | Not started | - |
| 3. Browser Gyro/Accelerometer Motion & 3-Signal Fusion | 0/TBD | Not started | - |
| 4. Adaptive Contextual Learning & Feedback Loop | 0/TBD | Not started | - |
| 5. Police Admin, Incident Timeline, Privacy Honesty & Pilot Readiness | 0/TBD | Not started | - |
