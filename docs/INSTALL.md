# Local installation (development / evaluation)

For production, use [DEPLOY.md](DEPLOY.md).

## Requirements

- Python 3.12 or 3.13
- Node.js 20+ (22 LTS recommended)
- PostgreSQL 14–17
  - The database user needs `CREATEDB` if you run the tests.
  - No extensions are required. Exclusion constraints use built-in range types, not `btree_gist`.

## 1. Database

```sql
CREATE ROLE droneportal LOGIN PASSWORD 'change-me' CREATEDB;
CREATE DATABASE droneportal OWNER droneportal;           -- operational data
CREATE DATABASE droneportal_demo OWNER droneportal;      -- optional, demo data only
```

## 2. Configuration

```sh
cp .env.example .env
```

For development, edit `.env` to set:

```
DJANGO_DEBUG=true
DJANGO_SECRET_KEY=any-long-random-string
DJANGO_ALLOWED_HOSTS=localhost,127.0.0.1
POSTGRES_HOST=localhost
POSTGRES_PORT=5432
POSTGRES_PASSWORD=change-me
SECURE_HTTPS=false
SMS_BACKEND=console        # prints the SMS to the server console
OTP_DEV_MODE=true          # also shows the code on the login screen (DEBUG + console only)
```

## 3. Backend

```sh
python -m venv .venv
. .venv/bin/activate                    # Windows: .venv\Scripts\activate
pip install -r backend/requirements-dev.txt
cd backend
python manage.py migrate
python manage.py createcachetable       # used for rate limiting and job locks
```

## 4. Frontend

```sh
cd frontend
npm ci
npm run build        # outputs frontend/dist, which Django serves
```

For hot reload during UI work, run `npm run dev` (port 5173). It proxies `/api` to `127.0.0.1:8000`.

## 5. Run

```sh
cd backend
uvicorn config.asgi:application --host 127.0.0.1 --port 8000
python manage.py fleet_jobs --loop      # in another terminal: reminders, overdue and inspection-due checks
```

You can also run `scripts/dev-start.sh`, which builds the frontend, migrates, and starts both processes.

1. Open http://127.0.0.1:8000.
2. The first visit shows **Initial setup**: enter the first officer's name and mobile number.
3. Verify with the OTP. In dev mode the OTP is shown on screen; otherwise it is printed in the server console.
4. That officer can then register other officers from **Officer directory**.

The portal must be served by Uvicorn (ASGI). Live updates use server-sent events, which need an async server.

## Demo data (separate database)

```sh
cd backend
POSTGRES_DB=droneportal_demo python manage.py migrate
POSTGRES_DB=droneportal_demo python manage.py createcachetable
POSTGRES_DB=droneportal_demo python manage.py seed_demo
POSTGRES_DB=droneportal_demo uvicorn config.asgi:application --port 8000
```

The demo contains:
- 6 officers, mobiles `+91 98000 00001` … `06`;
- 6 drones, 16 batteries and 3 chargers;
- 30 days of flights and charging, plus issues, inspections and bookings.

Battery profile values are labelled **DEMO VALUES**. They are not real manufacturer data.

`seed_demo` refuses to run unless the database name contains `demo` and the database has no officers.

## Tests

```sh
cd backend
python -m pytest
```

pytest-django creates a temporary `test_<POSTGRES_DB>` database on the configured server. The concurrency tests open real parallel connections.

## Local AI (optional)

1. Install [Ollama](https://ollama.com).
2. Run `ollama pull granite3.3:2b`.
3. Set the following in `.env`:

   ```
   AI_ENABLED=true
   OLLAMA_URL=http://127.0.0.1:11434
   ```

If AI is off or Ollama is unreachable, the assistant shows the matching records instead of an answer.
