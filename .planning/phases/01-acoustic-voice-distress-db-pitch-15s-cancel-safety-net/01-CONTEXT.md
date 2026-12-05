# Phase 1: Context & Locked Engineering Decisions

**Phase:** 01 — Acoustic Voice Escort (`dB` + `F0` Pitch), Client Pre-Gate & Snatch-Safe 15s Cancel Net
**Updated:** 2026-12-05 (Aligned with `ARIA-TECH-12` and `ARIA-CHRON-14`)

## Decisions

### Acoustic Detection (`VOICE-01`, `VOICE-02`, `VOICE-03`)
- **Analyze `dB` Dynamics + `F0` Fundamental Pitch + HNR**: Do not rely on fixed RMS volume thresholds or high-frequency Whisper consonants alone (which drop 15–25 dB inside leather/cloth handbags over 75–88 dB Indian street noise).
- **Both High Pitch & Low Strained Pitch**: Detect elevated `F0` (screams/shrieks, `+60–150 Hz` panic shift above calm range) AND low tense/strained vocal pitch + pitch instability/jitter alongside Harmonic-to-Noise Ratio (HNR) to separate harmonic human vocal distress from broadband vehicle noise or blunt thuds.
- **No Terror Pitch-Shift Rejection**: Upward `+60–150 Hz` pitch shifts under acute terror must count as supporting vocal-stress evidence—never reject the user's voice due to pitch shift.
- **Benchmark `S7` Transit Guard**: Everyday Indian urban transit utterances (`"Stop, stop the train, please stop, it is my station"`, `"Bhaiyya roko roko, utarna hai"`, `"Station chhoot jayega"`) must be explicitly covered in `test_tone_calibration.py` and remain below SOS alert tiers unless corroborated by acoustic vocal strain or motion struggle.

### Client Pre-Gate & OS Mic Contention (`VOICE-04`)
- **Browser WebAudio Pre-Gate**: Run lightweight local RMS/`dB`-delta voice-activity gating in `MonitoringView.tsx` before sending HTTP audio chunks. Calm ambient sound remains strictly in local RAM and is never transmitted to backend/AI (saving cellular battery, GPU/Whisper load, and satisfying DPDP consent).
- **Explicit Call / Mic-Lockout Handover**: Listen to `MediaStreamTrack` `mute`/`ended` events and consecutive digital-zero audio buffers. When cellular calls or WhatsApp audio take exclusive OS mic access (`AudioFlinger`), visibly surface `"Voice Guard paused — Mic in use by Call/App"` and invite fallback to zero-mic SOS/Check-In/Motion instead of silent failure.
- **Session Scope**: Frame monitoring honestly as **Active Walk Escort** (using `navigator.wakeLock` when supported), never claiming passive 24/7 pocket capture.

### Snatch-Safe Cancel Safety Net (`SAFE-01`)
- **Silent Haptic-Only Countdown**: `PendingSOSView.tsx` must use tactile `navigator.vibrate(...)` + visual ring only — **no loud audible beeps/sirens** during the 15s window, preventing `t=2.5s` attacker snatch-and-smash.
- **Server-Side Dead-Man Guarantee**: Evidence clip (`audioUrl`) and GPS fix are persisted on backend `pending_dispatch` creation at `t=0s`. If the victim's phone disconnects abnormally via Socket.IO while `pending_dispatch` is active (e.g., smashed or powered off), the backend should accelerate dispatch immediately instead of stalling the remaining timer.

## Deferred Ideas (Phase 2+)
- Zero-mic `"I'm walking home"` check-in timer, expiring live contact tracking URL, and `"Help is coming"` ack loop → **Phase 2** (promoted ahead of gyro/motion).
- Mobile browser gyroscope + accelerometer (`DeviceMotion` / `DeviceOrientation`) fusion → **Phase 3**.
- Per-user rolling baselines + feedback learning → **Phase 4**.
