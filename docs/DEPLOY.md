# Production deployment (Docker Compose + Nginx HTTPS)

> **Status:** the Compose stack, Dockerfile and Nginx configuration were written to match the tested application. They were **not run** in the development environment, which had no Docker. Run through the checklist at the end on a staging server before going live.

## Services

| Service | Role |
|---|---|
| `db` | PostgreSQL 16; data in the `pgdata` volume |
| `backend` | Django + Uvicorn (3 workers). On start it runs migrations, `createcachetable` and `collectstatic`, then serves the API and the built React app |
| `worker` | `manage.py fleet_jobs --loop`: handover reminders, overdue returns, inspections due, issues that affect bookings |
| `nginx` | TLS termination, HTTP→HTTPS redirect, security headers, an SSE-friendly proxy, OTP rate limit |
| `ollama` | Optional (`--profile ai`), local model for the read-only assistant |

Uploads live in the `uploads` volume. They are served only through the authenticated API, never directly by Nginx.

## Steps

1. Install Docker Engine and the Compose plugin on a Linux server, and point a DNS name at it.
2. Copy the repository and set up the configuration:

   ```sh
   cp .env.example .env
   ```

   Then edit `.env`. At minimum set:
   - `DJANGO_SECRET_KEY`
   - `POSTGRES_PASSWORD`
   - `DJANGO_ALLOWED_HOSTS` and `DJANGO_CSRF_TRUSTED_ORIGINS`
   - the `SMS_*` gateway settings

   Keep `DJANGO_DEBUG=false` and `SECURE_HTTPS=true`.
3. Install certificates as `deploy/certs/fullchain.pem` and `deploy/certs/privkey.pem`. For a closed trial only, you can generate a self-signed certificate with `./scripts/make-selfsigned-cert.sh fleet.example.gov.in`.
4. Build and start:

   ```sh
   docker compose up -d --build
   docker compose logs -f backend
   ```

5. Generate keys for web push (optional but recommended). Put both keys into `.env`, then restart with `docker compose up -d`:

   ```sh
   docker compose run --rm backend python manage.py generate_vapid
   ```

6. Open `https://<your-host>` and complete **Initial setup**. This creates the first officer, who must verify by OTP over the real SMS gateway.

## SMS gateway

`SMS_BACKEND=http` sends one HTTP request per OTP. Configure it with:

- `SMS_HTTP_URL`
- `SMS_HTTP_METHOD`
- `SMS_HTTP_AUTH_HEADER` (one `Name: value` header)
- `SMS_HTTP_BODY_TEMPLATE`, a JSON template with `{mobile}`, `{message}` and `{sender}` placeholders

Any non-2xx response is treated as a delivery failure. The officer sees "could not send", and the code is invalidated.

For Indian deployments:
- Commercial SMS must use a DLT-registered sender ID and template.
- `SMS_MESSAGE_TEMPLATE` must match the registered template exactly.
- Some providers need extra fields such as a template ID. Add them to `SMS_HTTP_BODY_TEMPLATE`.

If your gateway needs a different protocol (SMPP, SOAP), add a backend class in `backend/apps/accounts/otp.py`. Each backend implements `send(mobile, message)`.

The `console` backend refuses to send when `DJANGO_DEBUG=false`. OTPs are never displayed in production.

## Local AI

1. Start the AI profile and pull the model:

   ```sh
   docker compose --profile ai up -d
   docker compose exec ollama ollama pull granite3.3:2b
   ```

2. Set `AI_ENABLED=true` and `OLLAMA_URL=http://ollama:11434` in `.env`, then run `docker compose up -d`.

The assistant only receives records that the portal selects for the question, and it cannot change data. A 2B model needs about 2–3 GB RAM. CPU-only inference is slow but works.

Check the model licence for your use. IBM Granite 3.x models are published under Apache 2.0; confirm on the model card at the time of deployment.

## Operations

- **Backups:** `./scripts/backup.sh` (see [BACKUP.md](BACKUP.md)). Schedule it with cron and copy `backups/` off the server.
- **Updates:**

  ```sh
  git pull && docker compose up -d --build
  ```

  Migrations run automatically on backend start.
- **Logs:** `docker compose logs backend worker nginx`
- **Health:** `GET /api/health` returns DB status. The container `HEALTHCHECK` uses it.

## Go-live checklist (not yet executed)

- [ ] `docker compose up -d --build` completes, and every container is `healthy` or `running`.
- [ ] `https://host/` loads with a valid certificate, and `http://` redirects to it.
- [ ] Initial setup works, and an OTP arrives on a real phone.
- [ ] The live indicator shows "Live" (SSE goes through Nginx without buffering).
- [ ] Push: enable on a phone in Settings → Send test.
- [ ] Upload and download an attachment.
- [ ] CSV and PDF exports download.
- [ ] `./scripts/backup.sh` and `./scripts/restore.sh` work on the staging copy.
- [ ] The worker log shows `fleet_jobs` running every minute.
