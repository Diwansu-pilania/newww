# REST API

**Base URL:** `/api`. All bodies are JSON unless noted.

## Conventions

**Authentication**
- Django session cookie, set by `POST /auth/otp/verify`.
- Every unsafe method (POST, PATCH, DELETE) needs an `X-CSRFToken` header with the value of the `csrftoken` cookie. `GET /auth/state` sets that cookie.
- Every endpoint except `auth/*` and `health` requires an active officer.

**Errors**
- Errors have the form `{"detail": "Human readable message", "errors": {"field": ["..."]}}`.
- `409 Conflict` adds `"conflicts": [{"resource", "type", "booking", "booking_id", "window"}]`.

**Lists**
- Router list endpoints are paginated: `?page=`, `?page_size=` (max 500). The response is `{count, next, previous, results}`.

**Times**
- Times are ISO-8601 with a timezone offset. The display timezone comes from `GET /auth/state` (`timezone`).

## Auth and officers

| Method & path | Body / query | Notes |
|---|---|---|
| GET `auth/state` | | `{setup_required, authenticated, officer, timezone}` |
| POST `auth/setup` | `full_name, mobile, designation?, department?` | Only while no officer exists. Sends an OTP |
| POST `auth/otp/request` | `mobile` | 404 if not registered/active, 429 cooldown or rate limit, 503 SMS unavailable. `dev_otp` appears only in dev mode |
| POST `auth/otp/verify` | `mobile, code` | Starts the session and activates pending officers |
| POST `auth/logout` | | |
| GET/PATCH `me` | `full_name, designation, department, notification_prefs{push_muted{category: bool}}` | |
| GET/POST `officers` | `?q=&status=` / `full_name, mobile, designation?, department?, officer_id?` | POST registers (invites) an officer |
| GET/PATCH `officers/{id}` | | Includes `recent_activity` |
| POST `officers/{id}/status` | `status: active\|inactive, reason` | Not allowed on your own account |

## Assets (router)

Endpoints:
- `drone-categories`
- `drones`
- `battery-profiles`
- `batteries`
- `chargers`

Standard `GET` (list, retrieve), `POST` and `PATCH` are supported. Deletion is not supported: set a status of `retired` instead.

| Extra | |
|---|---|
| POST `drones/{id}/status`, `batteries/{id}/status` | `status, reason`. Charger status is set with PATCH `chargers/{id}` or a maintenance record |
| GET `drones/{id}/profile` | Condition summary, usage, bookings, history |
| GET `batteries/{id}/profile` | Metrics (sessions, EFC, SOH, cycle-life estimate), history |
| POST `batteries/{id}/custodian` | `officer, note` (handover of custody) |
| GET `chargers/{id}/history` | |

List filters:
- `drones`: `?category=&status=&state=&q=&include_retired=1`
- `batteries`: `?profile=&status=&state=&compatible_with=<drone id>&q=&include_retired=1&lite=1`
- `chargers`: `?profile=&q=`

`state` filters on the live state, for example `booked`, `in_use` or `available`.

## Operations (router)

| Path | Notes |
|---|---|
| `flights` | POST: `drone, start_at, end_at, crew[{officer, role}], batteries[{battery, initial_voltage, final_voltage, initial_soc, final_soc, consumed_mah}], outcome, remarks, location, issue{...}, booking?`. PATCH requires `change_reason`. POST `flights/{id}/verify`. GET `flights/suggestions` |
| `issues` | POST `issues/{id}/update_status` with `status, note` |
| `inspections`, `maintenance` | Exactly one of `drone`, `battery` or `charger`; optional `set_asset_status` |
| `charging` | POST creates a session (omit `end_at` for one in progress). POST `charging/{id}/complete`. PATCH requires `change_reason`. GET `charging/prefill?battery=` |
| `health-measurements` | Capacity tests: measured SOH |
| `cycle-readings` | BMS cycle counts |

## Bookings

| Method & path | Notes |
|---|---|
| GET `bookings?scope=queue\|needs_reviewer\|review\|mine\|active\|all&status=&drone=&battery=&officer=&date=&q=` | Plain list |
| POST `bookings` | `drone, batteries[], start_at, end_at, purpose_category, purpose_remarks?, responsible_officer?, personnel[{officer, role}], location?, flight_plan_ref?, reviewer?`. Returns `{booking, warnings}` |
| GET `bookings/{id}` | Full detail, including `can{assign, decide, cancel, checkout, start, return, link_flight}` and `decide_blocked_reason` |
| POST `bookings/{id}/assign` | `reviewer, note?` |
| POST `bookings/{id}/approve` | `note?`. 409 with `conflicts` if the equipment was reserved meanwhile |
| POST `bookings/{id}/reject` | `reason` (required) |
| POST `bookings/{id}/cancel` | `reason`. Requester or responsible officer only |
| POST `bookings/{id}/checkout` | `note?` |
| POST `bookings/{id}/start` | |
| POST `bookings/{id}/return` | `condition, observations?, returned_at?, flight?` |
| POST `bookings/{id}/link_flight` | `flight` |
| GET `bookings/available-drones?start_at=&end_at=` | Each drone with `available`, `unavailable_reasons`, `pending_requests` |
| GET `bookings/available-batteries?drone=&start_at=&end_at=` | Compatible batteries with metrics and reasons |
| GET `bookings/calendar?start=YYYY-MM-DD&days=1..31&category=&status=` | Resource timeline |
| GET `bookings/meta` | Buffers, purposes |

## Reports

| Path | Notes |
|---|---|
| GET `reports/fleet?period=daily\|weekly\|monthly\|quarterly\|yearly&date=` or `?from=&to=` | Summary and per-day series |
| GET `reports/table/{name}` | `{title, columns, rows}`. Names: `flights, drone_usage, battery_charging, battery_health, officer_activity, booking_utilisation, maintenance_inspection, unresolved_issues` |
| GET `reports/export/{name}?format=csv\|pdf&...` | File download. Audited |
| GET `reports/overview`, `reports/drones/{id}`, `reports/batteries/{id}` | Analytics |

## Other

| Path | Notes |
|---|---|
| GET `dashboard` | |
| GET `notifications?unread=1&category=&limit=` | |
| POST `notifications/mark-read` | `ids: [..] \| "all"` |
| GET `events/stream` | Server-sent events: `notification`, `unread` (count), `change` (data version), plus keep-alive comments |
| GET `push/key` | |
| POST `push/subscribe`, `push/unsubscribe`, `push/test` | Web push |
| GET/POST `attachments?entity_type=&entity_id=` | POST is multipart: `file, entity_type, entity_id, description?`. Allowed extensions: pdf, png, jpg, jpeg, webp, txt, csv, xlsx, docx, log, bin, json. PDF/PNG/JPEG content is checked against the extension. Maximum `UPLOAD_MAX_BYTES`. Files are stored outside the web root with a SHA-256 |
| GET `attachments/{id}/download` | |
| GET `audit?entity_type=&entity_id=&actor=&action=&q=&limit=&offset=` | |
| GET/PATCH `settings` | PATCH takes `{key: value, change_reason}` |
| GET `search?q=` | |
| GET `ai/status` | |
| POST `ai/ask` | `question`. Returns `{answer, facts, source, note}` |
| GET `health` | `{"status": "ok", "database": "ok"}`, or 503 if the database is unreachable. No authentication |
