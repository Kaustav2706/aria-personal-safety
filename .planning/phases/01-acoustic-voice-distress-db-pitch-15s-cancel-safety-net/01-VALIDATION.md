---
phase: 01
slug: acoustic-voice-distress-db-pitch-15s-cancel-safety-net
status: ready
nyquist_compliant: true
wave_0_complete: true
created: 2026-12-05
---

# Phase 01 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **AI Engine Framework** | Python `unittest` (`ai-engine/test_tone_calibration.py`, pure `numpy` + `pydantic` CI profile) |
| **Backend Framework** | Node custom runner (`backend/src/scripts/verify_fix.js` via `npm test`) |
| **Frontend Check** | TypeScript `tsc --noEmit` + Vite `npm run build` + Node assertion test on `audioGate.ts` |
| **Quick run command** | `cd ai-engine && python -m unittest test_tone_calibration.py` |
| **Full suite command** | `cd ai-engine && python -m unittest test_tone_calibration.py && cd ../backend && NODE_ENV=development npm test && cd ../frontend && npx tsc --noEmit && npm run build` |
| **Estimated runtime** | ~25 seconds |

---

## Sampling Rate

- **After every task commit:** Run the targeted layer test (`unittest` for AI, `NODE_ENV=development npm test` for Backend, `tsc --noEmit && npm run build` for Frontend)
- **After every plan wave:** Run full AI + Backend + Frontend suite
- **Before `/gsd-verify-work`:** Full suite + manual mobile/browser smoke checklist must be green
- **Max feedback latency:** 30 seconds

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 01-01-01 | 01 | 1 | SAFE-01 | T-01-01 | Atomic DB claim (`pending_dispatch` -> `dispatching`) prevents cancel/disconnect race; `cancel_reason` sanitized | unit/integration | `cd backend && NODE_ENV=development npm test` | ✅ `verify_fix.js` | ⬜ pending |
| 01-01-02 | 01 | 1 | SAFE-01 | T-01-02 | Only owner user disconnects accelerate own pending alert; rapid reconnect (<2.5s) does not fire prematurely | unit/integration | `cd backend && NODE_ENV=development npm test` | ✅ `verify_fix.js` | ⬜ pending |
| 01-01-03 | 01 | 1 | SAFE-01 | — | Silent haptic countdown UI compiles cleanly with `Disarm False Alarm`, `Send SOS Immediately`, and reason tags | build/types | `cd frontend && npx tsc --noEmit && npm run build` | ✅ `PendingSOSView.tsx` | ⬜ pending |
| 01-02-01 | 01 | 2 | VOICE-01, VOICE-02 | T-01-03 | Calibrated `dB`, `HNR`, `F0` (`+60–150 Hz` stress positive, low strained pitch positive), broadband noise/impulse capped | unit | `cd ai-engine && python -m unittest test_tone_calibration.py` | ✅ `test_tone_calibration.py` | ⬜ pending |
| 01-02-02 | 01 | 2 | VOICE-03 | T-01-04 | `S7` Indian transit sentences stay `< 50` (`distress=False`) unless corroborated by acoustic/motion distress | unit | `cd ai-engine && python -m unittest test_tone_calibration.py` | ✅ `test_tone_calibration.py` | ⬜ pending |
| 01-02-03 | 01 | 2 | VOICE-01, VOICE-02 | — | Backend passes `dbLevel`/`f0Hz`/`hnrDb`/`pitchBand`/`triggerCue`; `MonitoringView` renders diagnostics row | build/integration | `cd backend && NODE_ENV=development npm test && cd ../frontend && npx tsc --noEmit && npm run build` | ✅ `verify_fix.js` | ⬜ pending |
| 01-03-01 | 01 | 3 | VOICE-04 | T-01-05 | Local WebAudio pre-gate drops silence/idle frames, tracks `2.5s` digital-zero lockout, and preserves EBML header invariant | unit + build | `cd frontend && npx tsc --noEmit && npm run build` | ❌ W0 (`utils/audioGate.ts`) | ⬜ pending |
| 01-03-02 | 01 | 3 | VOICE-04 | — | `MonitoringView` shows `"Voice Guard paused — Mic in use by Call/App. Use Manual SOS if you are unsafe."` & `WakeLock` | build/types | `cd frontend && npx tsc --noEmit && npm run build` | ✅ `MonitoringView.tsx` | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

Existing test infrastructure (`ai-engine/test_tone_calibration.py`, `backend/src/scripts/verify_fix.js`, `frontend` `tsc` + Vite) covers Phase 1; Plan `01-03` creates `frontend/src/utils/audioGate.ts` alongside pure Node test assertions (`frontend/src/utils/audioGate.test.mjs` or `node --experimental-strip-types`).

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Silent haptic vibration (`navigator.vibrate`) & zero audio emission on countdown | SAFE-01 | Hardware haptic actuator + zero speaker output requires physical phone/browser check | Trigger auto-incident in mobile browser with volume up; verify phone vibrates with zero audible beep/siren and SVG ring counts down from `15s`. |
| OS cellular/WhatsApp call mic-lockout handover (`mute`/`ended`/digital-zero) | VOICE-04 | OS `AudioFlinger` exclusive hardware arbitration cannot be emulated in Node | Start `Start Voice Guard` on Android Chrome, receive or dial a cellular/WhatsApp call, verify amber banner `"Voice Guard paused — Mic in use by Call/App. Use Manual SOS if you are unsafe."` renders and idle HTTP uploads stop. |
| Handbag attenuation & `muffle_ratio` cue + calm local gating (zero idle HTTP calls) | VOICE-01, VOICE-04 | Physical fabric acoustics & DevTools Network inspection | Place phone in quiet room with DevTools Network open -> verify `0` `POST /api/monitoring/chunk` requests; speak inside zipped bag -> verify `Voice Guard` uploads gated WebM cleanly (`audioStatus: "OK"`). |

---

## Validation Sign-Off

- [x] All tasks have `<automated>` verify or Wave 0 dependencies
- [x] Sampling continuity: no 3 consecutive tasks without automated verify
- [x] Wave 0 covers all MISSING references
- [x] No watch-mode flags
- [x] Feedback latency < 30s
- [x] `nyquist_compliant: true` set in frontmatter

**Approval:** approved 2026-12-05
