# Assumptions, decisions and limits

## Engineering decisions

| Topic | Decision | Why |
|---|---|---|
| Roles | One `Officer` account type. `createsuperuser` is disabled, there is no Django admin, and there are no hidden dashboards | As specified. Separation of duties comes from rules, not ranks: the reviewer must not be the requester, the verifier must not be the reporter, and closing an issue requires a different officer from the one who resolved it |
| Login | Mobile OTP only, with server-side sessions (12 h) and CSRF | No passwords to manage or leak. Sessions can be revoked: deactivating an officer deletes their sessions |
| OTP storage | HMAC-SHA256(SECRET_KEY, mobile:code). Conditional atomic increment of the attempt count, single-use flag, invalidation on resend | A database leak does not reveal codes, and parallel guessing cannot exceed the limit |
| Unknown numbers | `otp/request` answers "not registered" (404) | Friendlier for officers. The cost is that registration of a number can be probed, slowed by per-IP and per-number rate limits plus Nginx `limit_req`. If you prefer silence, change `request_otp` to return a generic success |
| Double booking | Row locks on the drone and batteries in a fixed order, a re-check, and reservation rows covered by a PostgreSQL **exclusion constraint** (`int8range(resource,resource) && period`, live rows only) | The application check gives clear messages; the constraint guarantees correctness even under races. The `int8range` form avoids needing the `btree_gist` extension |
| Buffers | Reservation period = [start − handover, end + return]. Defaults 15/15 min, editable in Settings | Equipment has to be prepared and returned |
| Pending requests | Do not block each other; they are shown as "pending overlaps". The first approval wins and later ones get a 409 with details | Matches a shared queue where reviewers decide independently |
| Completion | `returned` → `completed` only when a flight record is linked | As specified: no completion without an actual flight record |
| Unserviceable return | Creates a grounding issue automatically | Stops the next booking from using a damaged drone |
| EFC | BMS cycle count if recorded; else Σ measured discharge ÷ rated capacity, labelled with how many flights had data; else "Insufficient data" | Never derived from the charging-session count |
| SOH | Only from a capacity test (measured ÷ reference capacity) or a BMS reading. The cycle-life percentage is labelled an *estimate* and never called SOH | No fabricated health data |
| Corrections | PATCH needs `change_reason`, increments `revision`, records a field diff in the audit log, and resets flight verification | Accountability |
| Deletion | Assets and records are never deleted through the API; assets are retired | Keeps the history intact |
| Live updates | SSE (async Django view polling the database every 3 s) instead of WebSockets | No Redis/Channels needed. Works through Nginx with buffering off. Small fleets mean a negligible polling cost |
| Background jobs | `fleet_jobs` management command (worker container). Also triggered opportunistically by page loads and throttled with a cache lock | No Celery/Redis. Reminders still fire if the worker is down while someone is using the portal |
| Rate-limit store | Django database cache table | Works across multiple Uvicorn workers without Redis |
| Timezone | Stored in UTC; displayed in `APP_TIMEZONE` (default Asia/Kolkata), also in exports | |
| Demo data | `seed_demo` runs only on a database whose name contains "demo" and that has no officers. Battery specifications are labelled "DEMO VALUES" | Demo data never mixes with operational data. No hard-coded statistics: all dashboard numbers are queries |
| Uploads | Stored outside the web root and served only to signed-in officers with `nosniff` and a restrictive CSP. Extension allow-list, size limit, magic-byte check for PDF/PNG/JPEG, SHA-256 recorded | |

## Assumptions about the organisation

- **Mobile numbers.** All officers have Indian mobile numbers by default (`DEFAULT_COUNTRY_CODE=+91`). Numbers are stored in E.164 format.
- **SMS gateway.** The organisation provides an HTTP gateway with a DLT-registered sender and template. The OTP text must match the registered template.
- **Flight times.** Flights are reported after they happen: end times more than a few minutes in the future are rejected. A single flight is at most 24 h.
- **Battery specifications.** These come from manufacturer datasheets entered by officers. The portal does not ship real manufacturer values.

## Limits and known gaps

- **Web push on iOS.** Needs iOS 16.4+ and the portal installed on the Home Screen. Push delivery depends on the browser vendor's push service, so the server needs outbound HTTPS.
- **Push not tested end to end.** Real push delivery was not tested in this environment. The service worker could not be registered inside the embedded preview browser used for testing (a limit of that browser: a normal fetch of `/sw.js` succeeded). Test it on a real phone (see the DEPLOY checklist).
- **Local AI.** It is optional and slow on CPU. Answers are limited to the facts the portal selects by keyword, so questions outside those topics fall back to a general summary. It is read-only by design. Check the licence of the model you pull: IBM Granite 3.x is published under Apache 2.0, but confirm on the model card.
- **No offline writes.** When offline the portal says so; drafts are kept in the browser's local storage, but nothing is queued for sending later. This is deliberate, to avoid conflicting submissions.
- **Single organisation.** There are no tenants or units with separate data. Everyone sees everything, as specified for one shared fleet.

## What was verified, and how

| Area | Verified | Method |
|---|---|---|
| Backend API, all main endpoints | Yes | HTTP smoke test against Uvicorn and PostgreSQL 16 with demo data |
| Business rules (40 tests) | Yes | `pytest` on PostgreSQL. The concurrency test was run 10× in a row, passing each time |
| Frontend build | Yes | `tsc -b` (strict) and `vite build`, with no errors |
| UI flows | Yes | In the in-app browser at 1024 px and 375 px:<br>• OTP login (dev mode)<br>• dashboard<br>• the full 7-step booking wizard, which submitted a real request<br>• reviewer approval from the booking page<br>• reports tabs, audit history, notifications, settings, assets, updates and charging pages |
| Backup / restore | Yes, local mode | Backup of the demo database, restore into an empty database, row counts matched |
| Docker Compose, Dockerfile, Nginx | **No** | Docker was not available on the build machine. The files follow standard images and settings but must be checked on staging |
| Real SMS gateway | **No** | Only the console backend was used. The HTTP backend code path is not exercised against a real provider |
| Web push delivery | **No** | See above |
| Ollama answers | **No** | Tested with AI disabled (fallback to records). The Ollama request code was not run against a live model |
