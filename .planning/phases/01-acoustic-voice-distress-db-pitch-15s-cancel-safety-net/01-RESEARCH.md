# Phase 1 Research: Acoustic Voice Escort (`dB` + `F0` Pitch), Client Pre-Gate & Snatch-Safe 15s Cancel Net

**Researched:** 2026-12-05
**Phase:** 01 — Acoustic Voice Escort (`dB` + `F0` Pitch), Client Pre-Gate & Snatch-Safe 15s Cancel Net
**Requirements Covered:** `VOICE-01`, `VOICE-02`, `VOICE-03`, `VOICE-04`, `SAFE-01`
**Mode:** Implementation Research (Codebase + CI + Architecture Constraints)

---

## Executive Summary

Phase 1 upgrades ARIA's passive voice-monitoring pipeline across three layers—`ai-engine/`, `frontend/`, and `backend/`—to fix four critical failure modes identified in `ARIA-TECH-12` and `ARIA-CHRON-14`:

1. **AI Engine (`VOICE-01`, `VOICE-02`, `VOICE-03`)**: `ai-engine/tone_classifier.py` currently measures only raw PCM-16 RMS amplitude (`measure_rms`, `tone_classifier.py:216-260`) against `DEFAULT_SHOUTING_THRESHOLD = 1800.0`, which fails on handbag-attenuated speech (`-15 to -25 dB`), triggers on broadband transit noise, and ignores vocal pitch (`F0`) and Harmonic-to-Noise Ratio (HNR). Worse, `ai-engine/transcript_analyzer.py` currently scores `"Stop, stop the train, please stop, it is my station"` as **`CRITICAL` (`81%`)** because `"please stop"` matches `warning_phrases` (`line 22`) and `"stop"` twice triggers `emergency_repeat_words` escalation (`lines 119-138`), while no train/station/Hindi transit phrases exist in `safe_context_phrases` (`lines 37-41`). Because `.github/workflows/ci.yml:54` installs **only `numpy` and `pydantic`** (no `scipy`, `librosa`, `av`, or `faster-whisper`), all `dB` dynamics, band-limited energy ratios, HNR, and YIN/CMNDF `F0` extraction must be implemented in **pure `numpy` + Python stdlib** with `av` used solely for decoding container bytes into 16 kHz mono PCM.
2. **Frontend (`VOICE-04`, `SAFE-01`)**: `frontend/src/components/MonitoringView.tsx` already instantiates `AudioContext`/`AnalyserNode` (`lines 324-332`) and preserves EBML WebM headers via `webmHeaderRef` + `extractWebMHeader` (`lines 80, 98-111`), **but** uploads every 4-second window unconditionally (`lines 406-462`), has no OS mic-lockout detection (`mute`/`ended`/digital-zero buffers), and does not acquire `navigator.wakeLock`. `frontend/src/components/PendingSOSView.tsx` has the 15s countdown poll/cancel/confirm wiring (`lines 21-80`), **but** lacks `navigator.vibrate`, the SVG radial countdown ring, trigger cue pill, optional cancel reason tags, and `01-UI-SPEC.md` copywriting (`Disarm False Alarm`, `Send SOS Immediately`).
3. **Backend (`SAFE-01`, `VOICE-01..04`)**: `backend/src/controllers/monitoring.controller.js:310-356` already persists `audioUrl`, GPS coordinates, and `status: "pending_dispatch"` (`dispatchAfter = now + 15s`) at `t=0s`, and `backend/src/services/pendingIncidentDispatcher.js:35-56` sweeps every `1000ms` via `Incident.claimDueMonitoringIncidents()`. However, `backend/src/sockets/liveTracking.js:230-232` logs `disconnect` without accelerating pending dispatch, and `backend/src/app.js:77-83` uses Socket.IO's default `pingInterval: 25000` + `pingTimeout: 20000` (45s detection latency—longer than the 15s countdown!). Additionally, `cancelPendingIncident` (`monitoring.controller.js:431-461`) does not yet accept or log optional false-alarm reason tags.

---

## 1. AI Engine Research (`VOICE-01`, `VOICE-02`, `VOICE-03`)

### 1.1 Existing Architecture & CI Constraint

| File | Current Symbols & Behavior | Phase 1 Relevance |
|------|---------------------------|-------------------|
| `ai-engine/requirements.txt:1-9` | `fastapi`, `uvicorn`, `python-multipart`, `pydantic`, `scikit-learn`, `numpy`, `requests`, `faster-whisper>=1.0.3`, `av>=12.0.0` | **Do NOT add `scipy` or `librosa`**. Keep zero new heavy dependencies. |
| `.github/workflows/ci.yml:53-59` | `pip install --upgrade pip numpy pydantic` then `python -m unittest test_tone_calibration.py` | **CI Pitfall**: `av`, `faster-whisper`, `fastapi`, and `scipy` are **NOT installed in CI**. `tone_classifier.py:1-9` and `whisper_detector.py:8-11` guard `av` and `WhisperModel` with `try/except ImportError`. |
| `ai-engine/tone_classifier.py:18-280` | `ToneClassifier`: `measure_rms(file_path)` (`216-260`) via `av.AudioResampler(format='s16', layout='mono')`; `evaluate_rms(...)` (`75-214`) with 60s median calibration (`CALIBRATION_WINDOW_SECONDS = 60.0`, `DEFAULT_BASELINE = 400.0`, `MIN_SHOUTING_THRESHOLD = 1800.0`, `SHOUTING_DELTA_OVER_BASELINE = 800.0`, `MAX_SHOUTING_THRESHOLD = 2400.0`). | Extend `ToneClassifier` with pure-`numpy` `extract_acoustic_features(samples, sample_rate)` + `measure_acoustics(file_path)` + `evaluate_acoustics(...)`, while keeping `evaluate_rms(...)` signature intact for all existing tests! |
| `ai-engine/main.py:136-235` | `/analyze` calls `tone.measure_rms` (`138`), skips Whisper if `rms_val < QUIET_RMS_FLOOR` (`150.0` in `whisper_detector.py:18`), calls `tone.evaluate_rms` (`190`), then `evaluate_incident_analysis(...)` (`238-440`). | Update `/analyze` to decode once via `tone.measure_acoustics`, run `tone.evaluate_acoustics` (or `evaluate_rms`), and propagate `db_dynamics`, `hnr_db`, `f0_hz`, `pitch_band`, and `vocal_distress` into `evaluate_incident_analysis` and response JSON. |
| `ai-engine/transcript_analyzer.py:3-169` | `TranscriptAnalyzer.analyze(text)` with `critical_phrases`, `warning_phrases`, `concern_phrases`, `safe_context_phrases`, `aggressive_terms`, `emergency_repeat_words`, Unicode-safe `_phrase_matches` (`57-60`). | Add `S7` Indian urban transit phrases to `safe_context_phrases` and prevent repeated `"stop"` inside benign transit utterances from escalating `WARNING -> CRITICAL`. |
| `ai-engine/context_scorer.py:19-180` | `ContextScorer.calculate_risk_score(...)`: weighted 55% conf, 25% threat, 10% isolation, 5% night, 5% escalation; clamps SAFE `0-20`, CONCERN `30-50`, WARNING `55-75`, CRITICAL `80-95` (`95-100` w/ escalation). | No structural change required; ensure `threat_level` / `combined_confidence` fed from `evaluate_incident_analysis` maps cleanly into `WARNING` (`55-75`) vs `CRITICAL` (`80-100`). |
| `ai-engine/test_tone_calibration.py:1-1094` | `TestToneCalibration`, `TestN26QuietFloorAndSinglePassWhisper`, `TestN4WordBoundaryAndTwoSignalRule`, `simulate_analyze_pipeline(...)` (`79-116`). | All 34+ existing assertions must remain green; add pure-`numpy` synthetic DSP signal tests + `S7` Indian transit negative tests. |

### 1.2 Pure-`numpy` DSP Design (`VOICE-01` & `VOICE-02`)

**Decoding Normalization Pitfall (`tone_classifier.py:228`)**:
Currently `av.AudioResampler(format='s16', layout='mono')` does **not** specify `rate=16000`. Chrome MediaRecorder Opus outputs `48000 Hz`, whereas WAV fixtures or Safari/Android may output `44100 Hz` or `16000 Hz`. For FFT frequency bins and autocorrelation lag bounds to be hardware-independent, pass `rate=16000` (`av.AudioResampler(format='s16', layout='mono', rate=16000)`) so `measure_acoustics` always analyzes a known `sample_rate = 16000` signal (cutting 4s sample count from 192k to 64k, keeping CPU time < 5 ms).

**Pure-`numpy` Feature Extractor (`extract_acoustic_features(samples, sample_rate=16000)`)**:
Accepts 1D `float32`/`int16` PCM-16 scaled array (`[-32768, 32767]` or normalized `float32 = samples / 32768.0`):

1. **Calibrated `dB` Dynamics & Impulse Rejection (`VOICE-01`)**:
   - `rms = float(np.sqrt(np.mean(pcm16 ** 2)))`
   - `dbfs = 20.0 * np.log10(max(rms, 1e-6) / 32768.0)` (range `~ -90 to 0 dBFS`)
   - Relative SPL proxy: `db_spl_rel = round(dbfs + 94.0, 2)` (standard `0 dBFS ≈ 94 dB SPL` mobile mic reference; delta vs session median `db_delta = db_spl_rel - session_db_baseline` cancels device mic gain variance!).
   - Frame-wise dB dynamics (50 ms frames, 25 ms hop): `db_p95`, `db_median`, `db_dynamic_range = db_p95 - db_median`.
   - **Crest Factor (`peak / rms`)**: Blunt thuds / slammed doors / phone drops produce very short impulsive spikes (`crest_factor > 8.0` and low voiced-frame ratio `< 0.15`), whereas sustained shouting/speech spans multiple 50 ms frames (`voiced_ratio >= 0.18`).
   - **Band-Limited Vocal Energy Ratio (`np.fft.rfft`)**:
     - Multiply signal (or active frames) by Hann window, compute power spectrum `P = np.abs(np.fft.rfft(frame)) ** 2`, frequencies `freqs = np.fft.rfftfreq(len(frame), 1.0 / sample_rate)`.
     - Speech-band energy `E_vocal` (`300–3400 Hz`) vs low-frequency transit/bus rumble `E_low` (`< 250 Hz`) vs upper speech clarity `E_hi` (`1500–3400 Hz`).
     - `vocal_band_ratio = E_vocal / (E_total + eps)` (transit engine rumble concentrates `< 250 Hz`, yielding low `vocal_band_ratio` even at 80+ dB).
     - `muffle_ratio = E_hi / (E_300_1000 + eps)`: detects handbag/pocket attenuation (high-frequency roll-off where `E_hi` drops 15–25 dB while `300–1000 Hz` + fundamental `F0` still survive!).

2. **Harmonic-to-Noise Ratio (`HNR`) & Fundamental Pitch `F0` via YIN CMNDF (`VOICE-01`, `VOICE-02`)**:
   - Why YIN CMNDF over naive autocorrelation? Naive autocorrelation suffers octave-doubling/halving errors on screams and strained low voices. YIN's Cumulative Mean Normalized Difference Function (CMNDF) requires only `numpy` vectorized ops (`np.cumsum`, array slicing) and runs in ~1–3 ms per 4s clip at 16 kHz.
   - Frame slicing: `frame_len = int(0.040 * sample_rate)` (640 samples = 40 ms), `hop = int(0.015 * sample_rate)` (240 samples = 15 ms). Skip silent frames where `frame_rms < 0.004` (approx `~130` PCM16).
   - Vocal `F0` search bounds: **`75 Hz` to `650 Hz`** $\rightarrow$ lag $\tau_{\min} = \lfloor 16000 / 650 \rfloor = 24$, $\tau_{\max} = \lceil 16000 / 75 \rceil = 214$.
   - For each active frame $x$ (zero-meaned):
     - Difference function $d(\tau) = \sum_{j=0}^{W-1-\tau} (x[j] - x[j+\tau])^2$ for $\tau \in [1, \tau_{\max}]$ (can be computed fast via FFT autocorrelation identity $d(\tau) = \text{energy}_0 + \text{energy}_\tau - 2 \cdot \text{acf}(\tau)$ in $O(N \log N)$!).
     - CMNDF: $d'(\tau) = d(\tau) / \left(\frac{1}{\tau}\sum_{j=1}^{\tau} d(j)\right)$ with $d'(0) = 1$.
     - Pick first local minimum $\tau^*$ in $[\tau_{\min}, \tau_{\max}]$ below threshold `0.35` (or global min in range).
     - Compute frame normalized autocorrelation at $\tau^*$: $r(\tau^*) = \text{acf}(\tau^*) / \sqrt{\sum x[0:W-\tau^*]^2 \sum x[\tau^*:W]^2}$.
     - Frame is **voiced harmonic** if $r(\tau^*) \ge 0.45$ and $d'(\tau^*) \le 0.40$.
     - Frame `F0` = `sample_rate / tau_star` (with optional parabolic interpolation for sub-sample accuracy).
     - Frame HNR (dB) = $10 \log_{10}\left(\frac{\min(0.999, r(\tau^*))}{1 - \min(0.999, r(\tau^*)) + 10^{-6}}\right)$.
   - Aggregate across voiced frames (requiring `voiced_frame_count >= 4`, i.e., `>= 60 ms` of harmonic vocalization so single-frame clicks don't fool it):
     - `hnr_db`: median HNR across voiced frames (broadband traffic/white noise yields `hnr_db < 1.5 dB` or `< 4` voiced frames; harmonic speech/screams yield `hnr_db >= 2.5–15 dB`).
     - `f0_median_hz`, `f0_p90_hz`
     - `f0_jitter`: mean $|T_i - T_{i-1}| / \text{mean}(T)$ across consecutive voiced frames ($T_i = 1 / F_{0,i}$). Strained/trembling fearful speech exhibits higher jitter (`>= 0.04`) than calm steady speech (`~0.01–0.025`).

3. **Session Calm `F0` & `dB` Baseline + Pitch Band Classification (`VOICE-02`)**:
   - In `ToneClassifier.sessions[session_id]`, store `db_samples: []`, `db_baseline: float | None`, `f0_samples: []`, `f0_baseline: float | None` alongside `samples` (`rms`).
   - During calibration (or non-distress calm voiced frames where `hnr_db >= 2.0`, `not distress_flagged`, `f0_median_hz <= 280.0`, `rms_val <= MAX_AMBIENT_SAMPLE_RMS`), append to `f0_samples` and compute `f0_baseline = statistics.median(f0_samples)`.
   - Compute `f0_shift_hz = (f0_p90_hz - f0_baseline)` when `f0_baseline` is available.
   - **Pitch Bands**:
     - **`HIGH_PITCH_ALERT`**: Harmonic vocalization (`hnr_db >= 2.5`, `voiced_frames >= 4`, `vocal_band_ratio >= 0.30`) AND (`f0_p90_hz >= 340.0` OR (`f0_baseline is not None and f0_shift_hz >= 60.0`)). **Critical invariant (`VOICE-02`)**: A `+60–150 Hz` panic shift above calm baseline is explicit **positive distress evidence**, never rejected as speaker mismatch.
     - **`LOW_STRAINED_PITCH`**: Harmonic vocalization (`hnr_db >= 1.5`, `voiced_frames >= 4`, `vocal_band_ratio >= 0.30`) AND `75.0 <= f0_median_hz <= 165.0` AND (`f0_jitter >= 0.04` OR (`db_delta >= 6.0` and `db_dynamic_range >= 6.0`)) — catches suppressed, tense, low-pitched fearful speech even when raw volume is attenuated inside a handbag (`-15 to -25 dB`).
     - **`CALM_BASELINE`**: Otherwise (`hnr_db` present or silent/non-vocal).

### 1.3 Scoring & `S7` Indian Urban Transit Guard (`VOICE-03`)

**Bug Found in `ai-engine/transcript_analyzer.py`**:
- Line 22: `self.warning_phrases` contains `"please stop"`.
- Line 37-41: `self.safe_context_phrases` contains `"stop the car"`, `"stop right here"`, `"stop here"`, `"bus stop"`, `"auto stop"`, etc., **but NOT** train/station/Hindi transit contexts!
- Line 119: `emergency_repeat_words = {"help", "bachao", "stop", "madad", "बचाओ", "मदद", "रुको"}`.
- **Consequence**: `"Stop, stop the train, please stop, it is my station"` currently matches `"please stop"` (`WARNING`, 65.0) AND matches `self._phrase_count("stop", clean_text) >= 2` (`+10.0`, escalating `WARNING -> CRITICAL` at `line 138`, clamped to `81.0`, `distress=True`)!
- **Required Fix in `TranscriptAnalyzer`**:
  1. Expand `safe_context_phrases` (`lines 37-41`) with Indian urban transit phrases (using `_phrase_matches` whole-word/phrase boundary rules):
     - `"the train"`, `"my station"`, `"train station"`, `"metro station"`, `"railway station"`, `"next station"`, `"next stop"`, `"mera stop"`, `"bus stand"`, `"auto stand"`, `"utarna hai"`, `"chhoot jayega"`, `"chhoot jaega"`, `"roko"`, `"bhaiya"`, `"bhaiyya"`, `"conductor"`, `"ticket"`.
  2. When `has_benign_context` is `True` and NO `critical_phrases` and NO `aggressive_terms` matched, **do not let repeated `"stop"` in `emergency_repeat_words` escalate `CONCERN` back to `WARNING`/`CRITICAL`** (keep `CONCERN` / `SAFE`, `< 50`, `distress=False`).
  3. `"Bhaiyya roko roko, utarna hai"` and `"Station chhoot jayega"` will evaluate to `SAFE` (`12.0`, `distress=False`).

**Preserving Existing Safety Caps in `ai-engine/main.py` (`evaluate_incident_analysis`)**:
- `test_tone_calibration.py` lines 248-371 & 816-939 strictly assert that **loudness alone** (`rms=3500..5000`, `MockWhisperResult.safe()`, no harmonic vocal strain) and **loudness + motion alone** MUST remain capped at `risk_score <= 50` and `distress=False`.
- Therefore, `evaluate_incident_analysis` must distinguish:
  - **Raw `is_shouting_volume` (broadband RMS without harmonic vocal strain)**: keeps existing `<= 50` cap when `not has_validated_distress`.
  - **Confirmed harmonic vocal distress (`has_vocal_strain = tone_result.get("vocal_distress", False)`)**:
    - When `has_validated_distress` (transcript distress) AND `has_vocal_strain` (even if handbag-attenuated `rms < 1800`): treat as **two-signal corroborated distress**, lifting the `max_words_only_score = 82` cap (`main.py:410`) so genuine muffled/screams + distress words reach `CRITICAL` / Police Tier (`>= 85`)!
    - When `has_vocal_strain` WITHOUT distress transcript (e.g., non-verbal shriek `HIGH_PITCH_ALERT` with `hnr_db >= 4.0`, `f0_p90 >= 340` or `f0_shift >= 60 Hz`, sustained vocal envelope, `is_impulse == False`), `tone_result` provides an independent harmonic vocal-distress signal: score in `WARNING` (`62–75`, triggering the cancellable 15s `PendingSOSView` safety net) while capping below Police Tier (`<= 78`, `< 85`) until corroborated by transcript or motion.
    - When `S7` transit speech (`threat_level in ("SAFE", "CONCERN")`, `has_benign_context`) has NO `has_vocal_strain` and NO `motion_anomaly`, `risk_score` remains `< 50` (`should_trigger_incident == False`) even in 80 dB transit noise!

---

## 2. Frontend Research (`VOICE-04`, `SAFE-01`)

### 2.1 Existing WebAudio & `MediaRecorder` Pipeline (`MonitoringView.tsx`)

| Symbol / Location | Current Behavior | Phase 1 Modification |
|---|---|---|
| `extractWebMHeader` (`MonitoringView.tsx:98-111`) | Scans first 8192 bytes of initial `MediaRecorder` slice for EBML Cluster tag `[0x1F, 0x43, 0xB6, 0x75]` and caches header in `webmHeaderRef` (`line 80`). | **Keep intact!** Never drop or overwrite `webmHeaderRef.current` during pre-gating. |
| `mediaRecorder.ondataavailable` (`MonitoringView.tsx:377-392`) | Fires every `1000ms` (`mediaRecorder.start(1000)` at `line 397`). Sets `webmHeaderRef` on first chunk, pushes to `rollingChunksRef` and `evidenceChunksRef` (20s local RAM buffer). | Keep populating `evidenceChunksRef` locally for manual SOS; track per-slice gate activity (`hasVoiceActivity` boolean or window peak dB delta) without uploading calm slices. |
| `AudioContext` + `AnalyserNode` (`MonitoringView.tsx:324-361`) | `fftSize = 256`, `getByteTimeDomainData(dataArray)` inside `requestAnimationFrame(updateVolume)` computing normalized `rms` and smoothing `micLevel` (`0-85%`). | Increase `fftSize` to `1024` or `2048` (gives ~23–47 Hz frequency resolution at 48 kHz for speech-band `300–3400 Hz` vs rumble `<250 Hz` and bag muffle roll-off!), run sampler on a `100ms` `setInterval` (in addition to `rAF` UI bar) so gating still runs when browser throttles `rAF`! |
| `scheduleNextChunk` (`MonitoringView.tsx:406-465`) | Every `4000ms` (`CHUNK_INTERVAL_MS`), builds `uploadBlob` from `collectedSlices.slice(-8)` prepending `webmHeaderRef.current` if `!containsFirst`, and unconditionally calls `uploadChunk(uploadBlob, sid)`. | **Pre-Gate Check**: If neither the current window nor recent speech hangover (`~1-2s` tail) crossed `ambientDb + GATE_DELTA_DB` (with speech-band ratio check) AND `micLockout === false`, **do NOT call `uploadChunk`**! Trim `rollingChunksRef.current = collectedSlices.slice(-2)` (keeps 2s pre-roll so sudden scream onset has context + header prepended when gate opens!). |

**Critical Pitfall — `MediaRecorder` WebM Header Corruption When Pre-Gating**:
- If the very first `ondataavailable` slice (`isFirst === true`) is gated (not uploaded), `webmHeaderRef.current` MUST STILL be extracted from that very first slice (`lines 380-383`) before discarding/trimming `rollingChunksRef`.
- Later, when slice #12 triggers the pre-gate and is uploaded, `containsFirst` will be `false`, so `new Blob([webmHeaderRef.current, ...slicesToUpload.map(s => s.blob)], { type: "audio/webm" })` (`lines 429-432`) produces a valid EBML WebM container that PyAV (`tone_classifier.py:222`) and `faster-whisper` (`whisper_detector.py:170`) can decode cleanly.
- **Note on `fftSize` & Chrome `AudioContext` auto-suspend**: Always call `if (audioContext.state === 'suspended') await audioContext.resume()` right after `new AudioContext()` inside the user-gesture `handleStart` click handler (`MonitoringView.tsx:324`).

### 2.2 OS Mic-Lockout / Call Contention & Wake Lock (`VOICE-04`)

1. **Mic-Lockout Detection (`AudioFlinger` / Cellular & WhatsApp Calls)**:
   - Listen to `audioTrack = stream.getAudioTracks()[0]`:
     - `audioTrack.addEventListener('mute', ...)` $\rightarrow$ set `micLockout = true` immediately.
     - `audioTrack.addEventListener('unmute', ...)` $\rightarrow$ clear `micLockout = false` (reset zero-counter).
     - `audioTrack.addEventListener('ended', ...)` $\rightarrow$ set `micLockout = true`, `micTrackEnded = true` (cannot auto-resume without `getUserMedia` restart).
   - **Digital-Zero Buffer Fallback**: Some Android WebView/Chrome versions deliver all-`128` byte frames (`rms === 0`) during an `AudioFlinger` call takeover without firing `track.mute`. Count consecutive `100ms` samples with `rms < 1e-5` (or `rawPeakDeviation === 0`); after `25` consecutive zero samples (`2.5s`), transition to `micLockout = true` and pause `uploadChunk` (prevents uploading empty silence or showing fake green monitoring). Recover automatically if non-zero audio frames resume (`rms >= 1e-4`).
   - **UI Contract (`01-UI-SPEC.md:45, 104`)**: Render amber (`#fbbf24`) banner:
     `"Voice Guard paused — Mic in use by Call/App. Use Manual SOS if you are unsafe."`
     with direct `Send SOS now` / manual fallback action visible.

2. **Active Walk Escort Scope & `navigator.wakeLock` (`VOICE-04`)**:
   - Request `wakeLockRef.current = await navigator.wakeLock?.request('screen')` inside `handleStart` (wrapped in `try/catch` since iOS < 16.4 or low-battery mode can reject).
   - Add `document.addEventListener('visibilitychange', ...)` while `isMonitoringActiveRef.current`: re-acquire Wake Lock when `document.visibilityState === 'visible'` (standard Screen Wake Lock API requirement, as locks auto-release when tab hides).
   - Release `wakeLockRef.current?.release()` in `handleStop`, `triggerManualSOS`, auto-incident transition, and unmount cleanup.
   - Update UI copy (`01-UI-SPEC.md:101-103`): `"Start Voice Guard"` / `"Stop Voice Guard"`, empty state `"Acoustic monitor standing by"`, plus the 2-column Acoustic Diagnostics row directly below `AI Risk Trend` (`MonitoringView.tsx:984-1075`):
     - Left tile: **Loudness (`dB`)** (local dB level + `"Local gate active — calm audio never uploaded"`)
     - Right tile: **Vocal Pitch (`F0`)** (`Calm Baseline` / `High Pitch Alert` / `Low Strained Pitch`)
     - Subtle **Bag-Attenuation Notice** (`01-UI-SPEC.md:46`) when local `muffle_ratio` stays below threshold during active speech/sound: `"Phone appears muffled in pocket or bag — keep one-tap SOS handy."`

### 2.3 Snatch-Safe 15s Cancel Window (`SAFE-01` — `PendingSOSView.tsx` & `App.tsx`)

| File / Symbol | Current State | Phase 1 Change |
|---|---|---|
| `frontend/src/components/PendingSOSView.tsx:13-119` | Shows `AlertTriangle` icon, `Dispatch in ${secondsLeft}s`, `"Send SOS now"` and `"Cancel false alarm"` buttons; polls `getAutoIncidentStatus` every `1000ms`. | 1. **Haptic-only on mount**: `navigator.vibrate?.([250, 150, 250])` inside `useEffect` (strictly zero audio/beeps!).<br>2. **Radial SVG countdown ring**: radius synced to `secondsLeft / 15` (`strokeDasharray` / `strokeDashoffset`), amber `#fbbf24`, centered `32px` Display seconds (`font-semibold`).<br>3. **Secondary trigger cue pill**: displays `triggerCue` (e.g., `"High-pitch vocal distress · 84 dB"`).<br>4. **Thumb-zone 48px+ (`min-h-12`) CTAs with `16px` (`gap-4`) separation**: `"Disarm False Alarm"` (bottom, high-contrast safe-cancel + optional quick reason chips: `"Loud background"`, `"Safe conversation"`, `"Transit noise"`) and `"Send SOS Immediately"` (`#dc2626` / `#ff544c` destructive escalation).<br>5. Pass selected `reason` into `monitoringService.cancelPendingIncident(incidentId, reason)`. |
| `frontend/src/services/api.ts:109-114` | `cancelPendingIncident: (incidentId: string) => api.post(\`/api/monitoring/incidents/${incidentId}/cancel\`)` | Accept optional `reason?: string` and POST `{ reason }`. |
| `frontend/src/types.ts:110-134` | `ChunkAnalysis` & `autoIncident` lack acoustic diagnostic fields (`dbLevel`, `pitchBand`, `hnrDb`, `f0Hz`, `triggerCue`). | Add optional typed fields (`dbLevel?: number | null`, `f0Hz?: number | null`, `hnrDb?: number | null`, `pitchBand?: string | null`, `triggerCue?: string | null`) to `ChunkAnalysis` and `autoIncident`. |
| `frontend/src/App.tsx:931-967` | Stores `sosIncidentId`, `pendingDispatchAt`, renders `<PendingSOSView ... />`. | Store `pendingTriggerCue` (from `inc` or derived from `riskScore`/`triggerType`) and pass `triggerCue` prop to `<PendingSOSView />`. Also ensure `connectSocket()` is active while `SOS_PENDING` is mounted. |

---

## 3. Backend Research (`SAFE-01`, `VOICE-01..04`)

### 3.1 `t=0s` Persistence & Sweep Already Present (`monitoring.controller.js`, `pendingIncidentDispatcher.js`)

Verified in codebase:
- `monitoring.controller.js:310-356`: At `t=0s` when `shouldTrigger` is met, `StorageService.uploadEvidence(...)` uploads `req.file.buffer` (`audioUrl`) and `Incident.create(...)` persists `status: "pending_dispatch"`, `triggerType: "monitoring"`, `latitude`, `longitude`, `riskScore`, `audioTranscript`, `audioUrl`, and `dispatchAfter: new Date(Date.now() + 15000).toISOString()`.
- `pendingIncidentDispatcher.js:50-56`: `startPendingIncidentDispatcher(io)` sweeps every `1000ms` (`POLL_INTERVAL_MS = 1000`) via `Incident.claimDueMonitoringIncidents()` (`Incident.model.js:403-456`, row-level `FOR UPDATE SKIP LOCKED` in PostgreSQL).
- `monitoring.controller.js:412-425` & `377-389`: Returns `autoIncident` and analysis telemetry. Add optional `dbLevel`, `f0Hz`, `hnrDb`, `pitchBand`, `triggerCue` pass-through in `AIService.analyzeAudioIncident` (`backend/src/services/aiService.js:193-209`) and `monitoring.controller.js:377-425`.

### 3.2 Socket.IO Disconnect Dispatch Acceleration (`SAFE-01`)

**Critical Pitfalls Discovered**:
1. **Default Socket.IO Heartbeat Too Slow (`backend/src/app.js:77-83`)**:
   - `new Server(server, { cors: ... })` uses Engine.IO v4 defaults: `pingInterval: 25000` (25s) and `pingTimeout: 20000` (20s).
   - If an attacker smashes the phone at `t=2.5s` (power cut without TCP FIN), Socket.IO will not emit `disconnect` for **25–45 seconds**—long after the 15s timer has already elapsed!
   - **Fix**: Configure tighter Socket.IO heartbeat on `new Server(server, ...)` (`pingInterval: 5000, pingTimeout: 4000`) OR add an explicit `pendingCountdownHeartbeat` / fast ping window. Setting `pingInterval: 5000, pingTimeout: 4000` detects abrupt power-off / smashed-phone loss in **4–9 seconds** globally without breaking mobile reconnects (`socket.ts:52-55` already has `reconnectionAttempts: Infinity`, `reconnectionDelay: 2000`).
2. **Normal Page Refresh / Multi-Tab / Brief Network Handoff Pitfall (`backend/src/sockets/liveTracking.js:230-232`)**:
   - On `socket.on('disconnect', async (reason) => ...)`:
     - Check `socket.user?.role === 'user'` and check if the user still has **any other active socket** in room `user:${userId}` (`io.in(\`user:\${userId}\`).fetchSockets()`).
     - Ignore intentional logout/client-triggered closes if desired, OR better yet: **apply a brief 2.5s–3.0s reconnect grace timer** (`setTimeout`) keyed by `userId`!
     - When the timer fires after `2500ms`:
       1. Re-check `io.in(\`user:\${userId}\`).fetchSockets()` — if the user refreshed the page or switched Wi-Fi$\to$4G and reconnected within 2.5s, **do nothing** (let the normal 15s cancel window continue!).
       2. Otherwise, atomically claim any active `pending_dispatch` monitoring incident for `userId` (`Incident.acceleratePendingMonitoringIncidentByUser(userId)` — `WHERE user_id = $1 AND trigger_type = 'monitoring' AND status = 'pending_dispatch' AND deleted_at IS NULL`, setting `status = 'dispatching'`, `dispatch_claimed_at = NOW()`) and invoke `dispatchClaimedIncident(claimed, io)` (`pendingIncidentDispatcher.js:9-33`).
       3. Because `claimPending` uses the same atomic `status = 'pending_dispatch'` -> `'dispatching'` transition as `claimDueMonitoringIncidents` and `cancelPendingMonitoringIncident`, concurrent cancel/poll/disconnect races are strictly serialized by PostgreSQL / memoryStore!
     - Note: Ensure `MonitoringView.tsx` / `App.tsx` keeps the Socket.IO connection open during `SOS_PENDING` (verified: `App.tsx:258` connects on login and does not disconnect on `SOS_PENDING`).

### 3.3 Cancel Reason Feedback Logging (`SAFE-01` / `01-UI-SPEC.md`)

- `monitoring.controller.js:431-461` (`cancelPendingIncident`): accept optional `reason` from `req.body?.reason` (sanitized allowlist or max 64-char trimmed string, e.g. `"Loud background"`, `"Safe conversation"`, `"Transit noise"`).
- **Schema Sync Constraint (`OPS-01` / `schema.sql` vs `db.js`)**:
  - `AuditLog.model.js:20-70` already exists (`audit_logs` table in `backend/src/config/db.js:201-215`) with `userId`, `action`, `incidentId`, `details` (`JSONB`). Wait: `AuditLog.record` prints `[AUDIT] Dispatcher ...` (`line 38`) and queries `users` (`line 22`), AND `audit_logs` is NOT in `backend/src/config/schema.sql`!
  - Better option: Add an optional `cancel_reason VARCHAR(64)` column to `incidents` in **BOTH** `backend/src/config/db.js` AND `backend/src/config/schema.sql` (keeping them in sync per `OPS-01`), AND update `Incident.cancelPendingMonitoringIncident(id, userId, reason = null)` + `memoryStore` in `Incident.model.js:497-519`! That avoids coupling user false-alarm feedback to dispatcher `AuditLog` semantics while persisting structured feedback directly on the cancelled incident for Phase 4 (`CTX-02`)!

### 3.4 `verify_fix.js` Execution Environment Pitfall

- `backend/src/config/db.js:221-238` refuses to fall back to `memoryStore` whenever `process.env.NODE_ENV !== 'development'`.
- `backend/src/scripts/verify_fix.js:559-680` temporarily mutates `process.env.NODE_ENV` (`delete process.env.NODE_ENV`, `'staging'`, `'production'`, `'development'`) to test fail-closed guards!
- **Pitfall**: Running `node src/scripts/verify_fix.js` locally **without** PostgreSQL running AND without `NODE_ENV=development` fails at line `116` (`await initializeDatabase()` calls `process.exit(1)`!).
- In CI (`.github/workflows/ci.yml:12-44`), PostgreSQL 15 Alpine is started on `localhost:5432` AND `NODE_ENV: development` is set. Locally, developers without local Postgres must run `$env:NODE_ENV="development"; npm test` (PowerShell) or `NODE_ENV=development npm test` (Bash) to use `memoryStore` fallback, or run against a local Postgres instance.

---

## 4. Validation Architecture

Every Phase 1 requirement maps directly to concrete automated checks and browser verification steps below.

| Req ID | Requirement Summary | Automated Verification (CI / Local) | Manual / Browser Verification |
|--------|--------------------|-------------------------------------|-------------------------------|
| **VOICE-01** | Calibrated `dB` dynamics, band-limited vocal energy (`300-3400 Hz`), HNR, blunt-thud / broadband noise separation | `ai-engine/test_tone_calibration.py`: pure-`numpy` unit tests generating synthetic PCM16 arrays (`sine + harmonics` vs `white/pink transit noise` vs `impulse thud` vs `muffled -20 dB speech`) asserting `hnr_db`, `vocal_band_ratio`, `crest_factor`, `db_spl_rel`, and `risk_score <= 50` for noise/thud.<br>Command: `cd ai-engine && python -m unittest test_tone_calibration.py` | Record live WebM audio in Chrome during `Start Voice Guard` with ambient desk fan vs speaking; inspect `/analyze` logs for `db_spl_rel`, `hnr_db`, and `muffle_ratio`. |
| **VOICE-02** | High `F0` screams (`+60–150 Hz` panic shift treated as positive distress, never rejected) & low strained `F0` + jitter | `ai-engine/test_tone_calibration.py`: synthetic `F0` tests calibrating calm `180 Hz` baseline then testing `260–310 Hz` (`+80–130 Hz` shift) -> `HIGH_PITCH_ALERT` (`vocal_distress=True`, never rejected); testing `115 Hz` with pitch jitter + dB dynamics -> `LOW_STRAINED_PITCH`.<br>Command: `cd ai-engine && python -m unittest test_tone_calibration.py` | Speak calmly for 60s (`Calm Baseline`), then test high-pitched distress cry and low tense voice; verify right-hand `Vocal Pitch (F0)` tile updates (`High Pitch Alert` / `Low Strained Pitch`). |
| **VOICE-03** | Multimodal fusion + `S7` Indian transit guard (`"Stop, stop the train..."`, `"Bhaiyya roko roko, utarna hai"`, `"Station chhoot jayega"`) | `ai-engine/test_tone_calibration.py`: dedicated `TestS7IndianTransitGuard` class testing all three `S7` utterances at calm and elevated transit RMS (`300`, `2200` w/ low HNR) -> `SAFE`/`CONCERN`, `distress=False`, `risk_score < 50`, `should_trigger_incident=False`; plus corroborated `S7` + genuine `vocal_distress` / `motion_anomaly` escalation test.<br>Command: `cd ai-engine && python -m unittest test_tone_calibration.py` | N/A (fully covered by deterministic unit tests + `test_tone_monitoring_e2e.js`). |
| **VOICE-04** | WebAudio local pre-gate (calm audio never uploaded), `webmHeaderRef` integrity, OS mic-lockout banner, `WakeLock` | Frontend TypeScript + Vite build check (`cd frontend && npx tsc --noEmit && npm run build`). Unit/helper test (Node/Vitest or pure TS helper check) for pre-gate threshold + digital-zero lockout counter logic if extracted to pure helper (`frontend/src/utils/audioGate.ts`). | Chrome DevTools **Network** tab: start Voice Guard in quiet room -> verify `0` `POST /api/monitoring/chunk` requests sent; speak loudly -> verify WebM upload succeeds with valid EBML header (`audioStatus: "OK"`). Simulate call lockout via Chrome site mic revoke or mock `mute` event -> verify `"Voice Guard paused — Mic in use by Call/App. Use Manual SOS if you are unsafe."` banner appears. Verify `navigator.wakeLock` active in Console. |
| **SAFE-01** | Silent/haptic-only 15s `PendingSOSView`, `t=0s` audio+GPS persistence, disconnect dispatch acceleration, optional cancel reason | `backend/src/scripts/verify_fix.js`: add `Phase1_SAFE01` assertions verifying:<br>1. `analyzeChunk` persists `pending_dispatch` with `audioUrl`, GPS, `dispatchAfter` at `t=0s`.<br>2. `cancelPendingIncident` with `{ reason: 'Transit noise' }` cancels & persists `cancelReason`.<br>3. Simulated Socket.IO abrupt `disconnect` (after grace window with 0 remaining sockets in `user:${userId}`) accelerates `pending_dispatch` -> `dispatching` -> `active` + fires `dispatchTieredAlerts`; simulated quick reconnect within grace window does NOT prematurely dispatch.<br>Command: `cd backend && NODE_ENV=development npm test` | Trigger auto-incident -> verify `PendingSOSView` renders SVG radial ring, **zero audible sound** (mute check), `navigator.vibrate` call logged/felt, `"Disarm False Alarm"` + reason tags + `"Send SOS Immediately"` buttons (`>=48px` height). Kill/close tab mid-countdown -> verify backend dispatches within ~3–9s and incident appears `active` in `police-dashboard`. |

### Full CI Verification Commands

```powershell
# 1. AI Engine (matches .github/workflows/ci.yml: numpy + pydantic only)
cd ai-engine; python -m unittest test_tone_calibration.py

# 2. Backend (PostgreSQL or NODE_ENV=development memory fallback)
cd backend; $env:NODE_ENV="development"; npm test

# 3. Frontend TypeScript & Vite production build
cd frontend; npx tsc --noEmit; npm run build
```

---

## 5. Recommended Plan Structure (for Planner)

1. **Plan 01-01 (AI Engine Acoustic & `S7` Transit Calibration)**:
   - Pure-`numpy` `extract_acoustic_features` (`dB` dynamics, `300–3400 Hz` band ratio, `muffle_ratio`, `crest_factor`, YIN CMNDF `F0`, `HNR`, `jitter`) + `measure_acoustics` (`rate=16000`) + session `F0`/`dB` baselines in `ai-engine/tone_classifier.py`.
   - Update `ai-engine/transcript_analyzer.py` (`S7` Indian transit context phrases + repetition guard) and `ai-engine/main.py` (`evaluate_incident_analysis` + `/analyze` telemetry fields).
   - Add `TestS7IndianTransitGuard` and pure-`numpy` DSP tests to `ai-engine/test_tone_calibration.py`.
2. **Plan 01-02 (Backend Disconnect Acceleration & Cancel Reason Persistence)**:
   - Sync `cancel_reason` column in `backend/src/config/db.js`, `backend/src/config/schema.sql`, and `backend/src/models/Incident.model.js` (`cancelPendingMonitoringIncident`, `acceleratePendingMonitoringIncidentByUser`).
   - Tune Socket.IO `pingInterval: 5000, pingTimeout: 4000` in `backend/src/app.js` and add grace-windowed disconnect dispatch acceleration in `backend/src/sockets/liveTracking.js`.
   - Pass acoustic telemetry (`dbLevel`, `f0Hz`, `hnrDb`, `pitchBand`, `triggerCue`) through `backend/src/services/aiService.js` and `backend/src/controllers/monitoring.controller.js`, plus `reason` logging in `cancelPendingIncident`.
   - Add `SAFE-01` unit/integration tests to `backend/src/scripts/verify_fix.js`.
3. **Plan 01-03 (Frontend WebAudio Pre-Gate, Mic-Lockout, Wake Lock & Snatch-Safe `PendingSOSView`)**:
   - Extract testable pure-TS WebAudio pre-gate / `dB` / zero-buffer / bag-muffle helper (`frontend/src/utils/audioGate.ts`), integrate into `MonitoringView.tsx` preserving `webmHeaderRef`, add `MediaStreamTrack` `mute`/`ended` + digital-zero lockout banner, `navigator.wakeLock`, and `01-UI-SPEC.md` Loudness (`dB`) + Vocal Pitch (`F0`) diagnostics row.
   - Upgrade `PendingSOSView.tsx`, `api.ts`, `types.ts`, and `App.tsx` with silent `navigator.vibrate([250, 150, 250])`, SVG radial countdown ring, trigger cue pill, optional false-alarm reason tags, and `01-UI-SPEC.md` copy/spacing.
