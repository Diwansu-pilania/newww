# Drone Fleet Portal

A web portal for officers who operate a shared fleet of drones, batteries and chargers. Officers register equipment, report flights and charging, book equipment through a shared review queue, and produce reports. Everything is based on recorded data.

**There is one account type: Officer.** No admin, approver or senior role exists. Any active officer can do everything except:

- approve their own booking request (configurable, off by default);
- verify their own flight report;
- change the status of their own account.

## What it does

| Tab | Purpose |
|---|---|
| **Dashboard** | Today's fleet status, bookings, pending reviews, alerts (overdue returns, grounding issues, inspections due), recent activity |
| **Assets** | Drones, battery types (manufacturer specifications), individual batteries, chargers, drone ↔ battery-type compatibility, full asset profiles and history |
| **Drone Updates** | Flight reports with several crew roles and batteries (per-battery voltage/SOC), issues with grounding, inspections, maintenance, verification and corrections with reasons |
| **Battery Charging** | Charging sessions (in progress or completed, with duration calculated automatically), capacity tests (measured SOH), BMS cycle readings, battery inspections |
| **Bookings & Requests** | 7-step booking wizard, shared request queue, reviewer assignment, approval with conflict re-check, calendar and availability, checkout → return → flight link → completed |
| **Reports & History** | Fleet summary, drone and battery analytics, 8 exportable reports (CSV/PDF), the full audit history, and an optional read-only local AI assistant |

Also available outside the tabs: global search, quick actions, notification bell, live connection status, officer directory, profile and settings. On phones, a bottom bar gives Home, Bookings, Assets, Reports and More.

## Design guarantees

- **No invented data.** Charging-session count, equivalent full cycles (EFC) and measured state of health (SOH) are separate values:
  - EFC comes from a BMS cycle reading, or from measured discharge (consumed mAh or SOC drop ÷ rated capacity). Otherwise it shows "Insufficient data".
  - SOH is shown only after a capacity test or BMS reading. Otherwise it shows "Not measured".
  - When no record exists, the portal says "No recent report recorded". It never says "No issues".
- **No double booking.**
  - Approval locks the drone and batteries, then re-checks availability including the handover and return buffers.
  - A PostgreSQL exclusion constraint on live reservations is the final guard.
  - A threaded test proves only one of two simultaneous approvals succeeds.
- **Accountability.**
  - Every change is written to an append-only audit log.
  - Corrections to flight or charging records require a reason and keep a field-level diff.
  - Assets are never deleted; they are retired instead.
- **Demo data is kept separate.**
  - `seed_demo` refuses to run unless the database name contains `demo` and the database has no officers.
  - The operational database starts empty, and the first officer is created through initial setup.

## Quick start

| Goal | See |
|---|---|
| Production (Docker Compose + Nginx HTTPS) | [docs/DEPLOY.md](docs/DEPLOY.md) |
| Local install / development | [docs/INSTALL.md](docs/INSTALL.md) |
| Backup and restore | [docs/BACKUP.md](docs/BACKUP.md) |
| Using the portal | [docs/USER_GUIDE.md](docs/USER_GUIDE.md) |
| REST API | [docs/API.md](docs/API.md) |
| Assumptions, limits and what was / was not tested | [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md) |

## Stack

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS 4 (shadcn-style components), React Router, TanStack Query, Recharts, Lucide icons. Installable PWA with web push.
- **Backend:** Django 5.2, Django REST Framework, PostgreSQL 16, served by Uvicorn (ASGI, used for server-sent events). PDFs are generated with ReportLab and web push uses pywebpush.
- **Optional:** Ollama running a local model (default `granite3.3:2b`) for read-only questions over portal records.

## Repository layout

```
backend/            Django project (config/, apps/accounts|assets|operations|bookings|reports|core|ai, tests/)
frontend/           React app (src/pages, src/components, src/lib, public/sw.js, manifest)
Dockerfile          Production image (frontend build + Django/Uvicorn)
deploy/             entrypoint, nginx config
scripts/            backup.sh, restore.sh, make-selfsigned-cert.sh, dev-start.sh
docs/               Documentation
docker-compose.yml  Production stack (db, backend, worker, nginx, optional ollama)
.env.example        All configuration options
```

## Tests

```
cd backend
python -m pytest            # 40 tests, needs PostgreSQL (see docs/INSTALL.md)
```

The tests cover:
- OTP rules: hashing, expiry, single use, cooldown and attempt limits.
- CSRF protection, and inactive-officer lockout.
- Unique asset IDs.
- Flights with multiple crew and batteries, and duration calculation.
- Charging sessions vs EFC.
- The shared queue, reviewer-only decisions and the no-self-approval rule.
- Buffer conflicts and shared-battery conflicts.
- Restricted and grounded equipment.
- Release of reservations on cancellation.
- Completion only after a flight is linked.
- Exports and CSV formula-injection protection.
- Concurrent approvals, and the database exclusion constraint.
