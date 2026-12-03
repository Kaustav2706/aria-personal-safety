---
phase: 01
slug: acoustic-voice-distress-db-pitch-15s-cancel-safety-net
status: approved
shadcn_initialized: false
preset: none
created: 2026-12-04
reviewed_at: 2026-12-04T01:26:00+05:30
---

# Phase 01 — UI Design Contract

> Visual and interaction contract for Phase 1 (`Acoustic Voice Distress (dB + Pitch) & 15s Cancel Safety Net`). Built directly on ARIA's existing Tailwind v4 `@theme` design system in `frontend/src/index.css`.

---

## Design System

| Property | Value |
|----------|-------|
| Tool | none (Manual Tailwind v4 `@theme` CSS variables in `frontend/src/index.css`) |
| Preset | not applicable |
| Component library | Custom React 19 functional components + glassmorphic utility classes (`.glass-card`, `.glass-card-elevated`) |
| Icon library | `lucide-react` (`AlertTriangle`, `ShieldAlert`, `ShieldCheck`, `Activity`, `Mic`, `Volume2`, `XCircle`, `Loader2`) |
| Font | `"Inter", ui-sans-serif, system-ui, -apple-system, sans-serif` |

---

## Visual Hierarchy & Screen Contracts

### 1. 15-Second Auto-Trigger Cancel Window (`PendingSOSView.tsx`)
- **Primary Visual Focal Point**: Centered circular radial SVG progress ring (radius synced to `secondsLeft / 15`) displaying the remaining countdown seconds (`32px` Display) inside the main glassmorphic alert card (`max-w-md`), immediately drawing the eye under stress.
- **Secondary Cue Summary Pill**: Compact status pill directly beneath the ring displaying why the auto-trigger fired (e.g., `"High-pitch vocal distress · 84 dB"` or `"Strained speech + distress phrase · 76 dB"`), keeping technical internals hidden while giving context.
- **Haptic & Multimodal Feedback**: Trigger `navigator.vibrate([250, 150, 250])` on mount (guarded cleanly when unsupported on desktop browsers) so the user feels the alert even if the phone is in hand or pocket.
- **Thumb-Zone Action Stack** (sticky/bottom-reachable within `max-w-md` mobile viewport):
  1. **`Disarm False Alarm`** (large `48px+` height high-contrast primary safe-cancel button at bottom of card with optional quick feedback reason tag: `"Loud background"`, `"Safe conversation"`, `"Accidental"`).
  2. **`Send SOS Immediately`** (explicit escalation button styled with Destructive `#dc2626` / `#ff544c`, separated by `16px` gap so frantic taps on cancel do not accidentally trigger immediate dispatch).
- **Accessibility**: All icon buttons/controls include explicit text labels or `aria-label` attributes; live countdown and status errors use `role="status"` / `aria-live="polite"`.

### 2. Acoustic Voice Diagnostics (`MonitoringView.tsx`)
- **Primary Visual Focal Point**: Existing `AI Risk Trend` chart card (`col-span-2`), anchored as the top telemetry focal point during active monitoring.
- **Acoustic Diagnostics Row**: Directly below `AI Risk Trend`, a 2-column compact row inside the telemetry grid:
  - **Left tile — Loudness (`dB`)**: Displays calibrated relative level (e.g., `62 dB · Normal` vs `84 dB · Elevated`) with subtle segmented bar fill.
  - **Right tile — Vocal Pitch Band**: Displays pitch state badge (`Calm Baseline`, `High Pitch Alert`, or `Low Strained Pitch`) with matching accessible text + icon indicator.

---

## Spacing Scale

Declared values (multiples of 4 only):

| Token | Value | Usage |
|-------|-------|-------|
| xs | 4px | Icon gaps, micro badge padding |
| sm | 8px | Telemetry pill spacing, button icon-label gap |
| md | 16px | Default card gaps, stacked button separation, container gutters |
| lg | 24px | Card internal padding (`p-6`), modal section spacing |
| xl | 32px | Major hero spacing around countdown ring |
| 2xl | 48px | Touch target height for `Disarm False Alarm` and `Send SOS Immediately` CTAs |
| 3xl | 64px | Top/bottom page-level viewport clearance |

Exceptions: none (all interactive mobile buttons meet at least 48px height using `2xl`).

---

## Typography

| Role | Size | Weight | Line Height |
|------|------|--------|-------------|
| Label | 12px | 600 | 1.35 |
| Body | 16px | 400 | 1.5 |
| Heading | 20px | 600 | 1.2 |
| Display | 32px | 600 | 1.1 |

*(Strict 4-size / 2-weight constraint: 12px, 16px, 20px, 32px at weights 400 and 600.)*

---

## Color

| Role | Value | Usage |
|------|-------|-------|
| Dominant (60%) | `#1e0f0e` (`--color-background`) | Page canvas, full-screen pending alert backdrop |
| Secondary (30%) | `#2c1b1a` (`--color-surface-container` / `.glass-card`) & `#372624` | Telemetry cards, pending countdown card, cancel button surface |
| Accent (10%) | `#fbbf24` (Amber Countdown) & `#72d4ef` (`--color-tertiary`) | Countdown progress ring, trigger cue pill, active safe pitch badge |
| Destructive | `#dc2626` / `#ff544c` (`--color-primary-container`) | Destructive / critical actions only |

- Primary readable text: `#fadcd8` (`--color-on-surface`) and `#e4beb9` (`--color-on-surface-variant`).
- **Accent reserved for**: (1) `PendingSOSView` 15s radial countdown ring and timer badge (`#fbbf24`), (2) active `Pitch / dB` monitoring status indicator (`#72d4ef`), and (3) `Send SOS Immediately` + active CRITICAL alert badge (`#dc2626` / `#ff544c` destructive only).

---

## Copywriting Contract

| Element | Copy |
|---------|------|
| Primary CTA (Auto-Trigger Modal) | `Disarm False Alarm` |
| Escalation CTA (Auto-Trigger Modal) | `Send SOS Immediately` |
| Monitoring Acoustic Toggle CTA | `Start Voice Guard` / `Stop Voice Guard` |
| Empty state heading (`MonitoringView` diagnostics) | `Acoustic monitor standing by` |
| Empty state body (`MonitoringView` diagnostics) | `Tap Start Voice Guard to analyze decibel dynamics and high/low vocal pitch in real time.` |
| Error state (Timer/Network interruption) | `Connection delayed — server holds the 15-second dispatch timer. Tap Disarm False Alarm again or check mobile signal.` |
| Destructive confirmation (`Send SOS Immediately`) | `Send SOS Immediately: Skip the countdown and notify emergency contacts plus campus/police dispatch right now.` |

---

## Registry Safety

| Registry | Blocks Used | Safety Gate |
|----------|-------------|-------------|
| shadcn official | none (custom Tailwind v4 `@theme` design system) | not required |
| third-party registries | none | not applicable |

---

## Checker Sign-Off

- [x] Dimension 1 Copywriting: PASS
- [x] Dimension 2 Visuals: PASS
- [x] Dimension 3 Color: PASS
- [x] Dimension 4 Typography: PASS
- [x] Dimension 5 Spacing: PASS
- [x] Dimension 6 Registry Safety: PASS

**Approval:** approved 2026-12-04
