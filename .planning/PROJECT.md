# ARIA Personal Safety Platform

## What This Is

ARIA (Autonomous Response & Incident Assistant) is a personal safety platform consisting of a mobile-friendly web PWA (`frontend/`), a campus-security/police dispatch portal (`police-dashboard/`), a Node.js/Express + Socket.IO backend (`backend/`), and a Python FastAPI AI analysis microservice (`ai-engine/`). It is being prepared for a 2–3 month university pilot for ~100 student testers using phone browsers, anchored around **zero-mic prevention & fast campus-proximity response** (Walk-Home Check-In Timer, expiring live-location links for trusted peers/campus responders, 1-tap SOS with offline retry) augmented by an **opt-in Active Walk Escort** mode combining client-gated voice distress (`dB` + high/low `F0` pitch), browser gyroscope/accelerometer motion fusion, and bounded contextual learning.

## Core Value

Provide fast, reliable safety signaling to trusted nearby peers and campus responders during real distress—while never over-promising automated 24/7 pocket rescue, never draining batteries on idle audio streams, and preventing false alarms from crying wolf.

## Requirements

### Validated

- ✓ JWT + single-use rotating refresh token auth (`auth_sessions`), strict `role: 'user'` public registration, and police RBAC — existing
- ✓ Continuous monitoring chunk upload (`MediaRecorder`), rate limiting (`3s`), cooldown incident reuse with tier escalation, and server-side 15s `pending_dispatch` window — existing
- ✓ AI Whisper transcription (English + Devanagari Hindi), boundary-aware distress phrase matching, and hard two-signal / unsafe-combination caps — existing
- ✓ Tiered emergency dispatch (SMS, TwiML XML-safe voice calls, room-scoped Socket.IO `dispatchers` / `user:${id}` broadcasts, FCM) with idempotent offline SOS retry (`clientEventId` + IndexedDB) and manual-only `tel:112` backup — existing
- ✓ Live GPS tracking with accuracy snap recovery, PDF dossier generation with per-contact delivery status, R2/S3 encrypted evidence storage + byte-range streaming, soft-delete purge, and account/data deletion (`#44`) — existing

### Active

- [ ] Acoustic voice distress detection analyzing calibrated decibels (`dB` dynamics), harmonic-to-noise ratio, and high/low vocal fundamental pitch (`F0` ~150–500 Hz + `+60–150 Hz` panic shift) so vocal distress survives fabric attenuation better than consonants alone
- [ ] Client-side WebAudio energy/voice-activity pre-gate (idle ambient sound stays in local browser RAM and never uploads) + explicit OS mic-lockout detection during phone/WhatsApp calls with automatic fallback UI
- [ ] Indian urban transit false-positive gate (`S7`: `"Stop, stop the train..."`, `"Bhaiyya roko roko"`) requiring acoustic vocal strain/motion corroboration before triggering alert tiers
- [ ] Silent/haptic-only 15-second cancel window (`+1`, zero loud attacker-alerting sirens) backed by `t=0s` server evidence snapshot and immediate escalation on abrupt socket disconnect
- [ ] Zero-mic Campus Prevention Safety Net (promoted to Phase 2): "I'm walking home" check-in timer (`+2`), private expiring live-location link for contacts (`+3`), and "Help is coming" acknowledgement + escalation (`+4`)
- [ ] Motion distress detection via mobile browser gyroscope + accelerometer (`DeviceMotion` / `DeviceOrientation`), compensating for handbag audio attenuation and phone-call mic lockouts, calibrated against walking/pocket/transit noise
- [ ] Bounded contextual learning engine adapting per-user rolling ambient/pitch/motion baselines and false-alarm feedback without allowing speaker-pitch shifts (`+80–150 Hz`) or drift to suppress true emergencies
- [ ] Campus/police dispatcher admin screen (`+10`) and chronological incident timeline (`+11`) with strict incident-only privacy (no curfew/idle tracking — zero "warden spyware")
- [ ] University pilot deployment, schema/CI parity, and transparent customer promise/consent copy (explicitly scoped against passive 24/7 pocket guarantees and automated 112 calls)

### Out of Scope

- Automated Dial 112 / ERSS government API dispatch — no public 112 APIs exist across Indian states and automated triggers carry BNS Section 217 liability; 112 remains strictly an explicit manual `tel:112` button (`SOSFailureView.tsx`)
- Always-on silent 24/7 pocket/background audio surveillance — blocked by mobile OS `AudioFlinger` telephony exclusivity, Android Doze, handbag 15–25 dB attenuation, and DPDP Act 2023 Section 8 consent rules
- Curfew or idle movement monitoring ("warden spyware") — telemetry flows strictly on explicit user opt-in (Check-In / Active Walk Escort / SOS) and expires upon incident resolution
- Expo native `mobile/` feature development (`N35`, `#48`) — standardized on Web PWA (`frontend/`) + `police-dashboard/` for the ~100-user university pilot; native APK/Capacitor wrapper (`+6`) deferred to v2
- Commercial multi-tenant monetization or public dispatcher signup

## Context

- Existing brownfield codebase mapped in `.planning/codebase/` (`STACK.md`, `ARCHITECTURE.md`, `CONCERNS.md`).
- Internal post-mortem dossiers (`ARIA-TECH-12` & `ARIA-CHRON-14`) proved five fatal real-world failure modes of passive on-device edge acoustic sentinels: (1) OS mic lockout during phone calls (`AudioFlinger`) + battery/DPDP risks of continuous streaming, (2) 15–25 dB handbag acoustic low-pass loss vs 75–88 dB Indian street noise, (3) `t=3s` phone snatch-and-smash during local audible countdowns, (4) Benchmark `S7` transit false alarms + `+80–150 Hz` panic pitch-shift biometric paradox, and (5) The Dispatch Fallacy (172 ms software latency vs 20–45 min city Police PCR arrival) plus B2U campus rejection as "warden spyware".
- Positioning ARIA for a **~100-student university campus pilot** lets us solve The Dispatch Fallacy directly through **zero-mic Check-In + live peer/campus-guard proximity alerts (3–5 min response)** and re-scoping AI voice/motion as an **opt-in Active Walk Escort** rather than promising passive 24/7 rescue.

## Constraints

- **Timeline**: 2–3 months to ~100-user university pilot readiness.
- **Physics & OS Honesty**: Never depend solely on phone-call-vulnerable or muffled-in-bag Whisper ASR; surface mic lockout visibly and pair with zero-mic Check-In + motion telemetry.
- **Privacy & Legal (DPDP Act 2023 & BNS Sec 217)**: Calm audio stays in browser RAM (local WebAudio gate discards silence/speech unless triggered), no automated 112 dialing, and full incident/account deletion (`#44`).
- **Countdown Stealth**: `PendingSOSView` uses silent/haptic cues only (no loud external alarm during countdown) while the backend snapshots `t=0s` evidence and accelerates dispatch on abnormal client drop.
- **Safety Invariant**: Hard two-signal rules and panic pitch-shift positivity (`+60–150 Hz` raises stress rather than failing verification) prevent false negatives.

## Key Decisions

| Decision | Rationale | Outcome |
|----------|-----------|---------|
| Promote Zero-Mic Prevention (`CHK-01`, `SHARE-01`, `ACK-*`) ahead of Motion/Context (Phase 2) | Works inside zipped handbags and during cellular/WhatsApp calls; targets 3–5 min campus/peer proximity response instead of 30-min PCR | — Pending |
| Client-side WebAudio pre-gate + Mic-lockout UI handover in Phase 1 | Eliminates idle HTTP streaming battery/GPU waste, satisfies DPDP consent, and stops silent failure when calls grab `AudioFlinger` | — Pending |
| Silent vibration-only 15s countdown + `t=0s` server snapshot + disconnect escalation | Solves `t=3s` snatch-and-smash trap identified in `ARIA-TECH-12` Failure Mode 3 | — Pending |
| Analyze `F0` pitch (`150–500 Hz`), HNR & `+60–150 Hz` panic rise; gate `S7` transit phrases | Low/mid vocal pitch passes bag cloth better than consonants; eliminates Day 3 pitch-shift paradox and transit `98/100` false alarms | — Pending |
| Incident-only campus telemetry + manual `tel:112` + honest UX promises | Prevents "warden spyware" student backlash, BNS Sec 217 liability, and false-sense-of-security moral hazard | — Pending |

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
*Last updated: 2026-12-05 after post-mortem alignment (`ARIA-TECH-12` & `ARIA-CHRON-14`)*
