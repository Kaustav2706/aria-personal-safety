# Technology Stack

*Last updated: 2026-12-03*

## Overview

ARIA (Autonomous Response & Incident Assistant) is a polyglot monorepo composed of five deployable/runnable units:
1. `backend/` — Node.js / Express REST + Socket.IO API server
2. `ai-engine/` — Python FastAPI audio transcription & threat scoring microservice
3. `frontend/` — React 19 + TypeScript + Vite + Tailwind CSS v4 user safety PWA/web app
4. `police-dashboard/` — React 18 + Vite dispatcher command portal
5. `mobile/` — React Native / Expo Router mobile application (legacy/parallel client)

## Runtimes & Languages

- **Backend**: Node.js (`type: "module"`, ES Modules; `node:18-alpine` in `backend/Dockerfile`, Node 20 in `.github/workflows/ci.yml`)
- **Frontend & Police Dashboard**: TypeScript ~5.8.2 (`frontend/`), JavaScript JSX (`police-dashboard/`), Vite (`6.2.3` in `frontend/`, `5.2.11` in `police-dashboard/`)
- **AI Engine**: Python (`python:3.9-slim` in `ai-engine/Dockerfile`, Python 3.11 in `.github/workflows/ci.yml`)
- **Mobile**: Expo `~51.0.0`, React Native `0.74.1`, React `18.2.0`

## Core Dependencies by Package

### Backend (`backend/package.json`)
- Web & Realtime: `express` (`^4.19.2`), `socket.io` (`^4.7.5`), `cors` (`^2.8.5`), `multer` (`^1.4.5-lts.1`)
- Data & Cache: `pg` (`^8.12.0`), `ioredis` (`^6.0.0`)
- Security & Auth: `bcryptjs` (`^2.4.3`), `jsonwebtoken` (`^9.0.2`)
- Comms & Documents: `twilio` (`^6.0.2`), `firebase-admin` (`^14.0.0`), `pdfkit` (`^0.15.0`), `axios` (`^1.17.0`), `dotenv` (`^16.4.5`)

### AI Engine (`ai-engine/requirements.txt` & `ai-engine/Dockerfile`)
- API Server: `fastapi>=0.111.0`, `uvicorn>=0.30.1`, `python-multipart>=0.0.9`, `pydantic>=2.7.4`
- Speech & Audio Processing: `faster-whisper>=1.0.3` (pre-baked `base` multilingual model at `/app/models/whisper-base`), `av>=12.0.0` (PyAV + `ffmpeg` system package), `numpy>=1.26.4`, `scikit-learn>=1.5.0`
- HTTP Client: `requests>=2.31.0`

### User Frontend (`frontend/package.json`)
- UI: `react` (`^19.0.1`), `react-dom` (`^19.0.1`), `lucide-react` (`^0.546.0`), `motion` (`^12.23.24`), `@tailwindcss/vite` (`^4.1.14`), `tailwindcss` (`^4.1.14`)
- Maps & Transport: `leaflet` (`^1.9.4`), `react-leaflet` (`^5.0.0`), `axios` (`^1.7.0`), `socket.io-client` (`^4.7.0`)

### Police Dashboard (`police-dashboard/package.json`)
- UI & Routing: `react` (`^18.3.1`), `react-dom` (`^18.3.1`), `react-router-dom` (`^6.23.1`), `lucide-react` (`^0.395.0`)
- Maps & Transport: `leaflet` (`^1.9.4`), `axios` (`^1.7.2`), `socket.io-client` (`^4.7.5`)

## Infrastructure & Configuration

- Container orchestration via `docker-compose.yml` (PostgreSQL 15 Alpine, backend, AI engine)
- Cloud deployment configs: `railway.json` (`NODE_ENV=production npm run start:backend:prod`), `backend/Dockerfile`, `ai-engine/Dockerfile`
- Environment contract documented in `.env.example` (`DATABASE_URL`, `JWT_SECRET`, `EVIDENCE_KEY`, R2/S3 credentials, `AI_ENGINE_SECRET`, Twilio, Firebase, `BACKEND_URL`)

