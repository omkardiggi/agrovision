# Deployment

Three parts run: the website (Next.js), the API with its worker (FastAPI), and a PostgreSQL database with PostGIS. No outside account is needed for sign-in: farmers register with an email and a password, and the API keeps the accounts in the database.

## 1. Database

Any PostgreSQL 15 or newer with the PostGIS extension: the `db` service of `docker-compose.yml`, a managed database from your hosting provider, or one installed on the server. The API creates and updates its tables itself when it starts (files in `database/migrations/`). To do this by hand: `cd backend && python -m app.migrate`.

The database user needs the right to create roles the first time (the owner of a new database, `postgres`, has it).

## 2. Settings of the API (`backend/.env`)

`backend/.env.example` explains every value. Required: `DATABASE_URL`, `APP_SECRET`, `ALLOWED_ORIGINS`.

| Value | Where to get it |
|---|---|
| `DATABASE_URL` | Your database, for example `postgresql://postgres:password@localhost:5432/agrovision`. With Docker Compose it is set for you |
| `APP_SECRET` | `python -c "import secrets; print(secrets.token_urlsafe(48))"`. It signs the sign-in sessions: changing it signs everybody out |
| `DATA_GOV_IN_API_KEY` | Free account at data.gov.in > My Account > Generate API key |
| `WEATHER_API_KEY` | open-meteo.com, for commercial use |

Uploaded photos are stored in `storage/` (or the folder in `STORAGE_DIR`). Keep that folder on a disk that survives restarts, and run the API on one machine, or give every machine the same shared folder.

**Accounts.** Sign-in is by email and password. Passwords are stored only as salted scrypt hashes. Sessions last 30 days; changing the password signs out every other device. Repeated wrong passwords are slowed down (10 tries a minute per address). Email addresses are not confirmed, and there is no reset by email. When a farmer forgets their password, set a new one on the server and tell it to them:

```bash
cd backend
python -m app.reset_password farmer@example.com
```

## 3. With Docker on one server

Create a file `.env` next to `docker-compose.yml` with the database password and the address the website uses for the API:

```bash
DB_PASSWORD=a-long-random-password
NEXT_PUBLIC_API_URL=https://api.your-domain
```

Then:

```bash
docker compose up --build -d
docker compose ps
```

This starts `db`, `api`, `worker` and `web`. The database lives in the Docker volume `database`, the photos in `uploads`. Put a reverse proxy with HTTPS (Caddy, nginx, Traefik) in front:

- `https://your-domain` to port 3000
- `https://api.your-domain` to port 8000, with a request size limit of at least 150 MB

`NEXT_PUBLIC_API_URL` must be set **before building the website**, because it is built into it. Set and `ALLOWED_ORIGINS=https://your-domain` for the API. Phones only allow camera and location access over HTTPS.

Behind a proxy on another machine or container, start uvicorn with `--forwarded-allow-ips <proxy address>`, so that rate limits see the visitor's address.

**Server size:** plan for 4 CPU cores and 8 GB of memory with all three models on the CPU, then measure with your own models. For an NVIDIA GPU, change the PyTorch index in `backend/Dockerfile` and set `INFERENCE_DEVICE=cuda:0`.

## 4. With separate hosts

- Website: any Next.js host. Root directory `frontend`, with `NEXT_PUBLIC_API_URL` set.
- API and worker: any container host, with `backend/Dockerfile` and the repository root as build context. Run the worker as a second service with the command `python -m app.worker`, or set `RUN_WORKER=true` and run only the API.

The rate limits are counted in the memory of each API process. With several API processes, the real limit is multiplied; add a limit in the proxy.

## 5. Models

Copy the model files to `models/` as described in `models/README.md` and restart API and worker. Check `GET /api/v1/models`: every model should say `available` or `loaded`. Keep the previous folder so you can go back; each scan stores the versions it used.

## 6. Checks after deployment

| Check | Expected |
|---|---|
| `GET /api/v1/health` | `ok`: the process is alive |
| `GET /api/v1/health/ready` | `ready`: the database answers |
| `GET /api/v1/models` | the state of each model |
| Register (you are signed in at once), add a farm, scan a photo, open the scan summary | works from a phone |
| Open a farm address of one account with another account | "not found" |

Logs are JSON lines with a request id. The same id is in the `X-Request-ID` header of each answer.

**Backups:** back up the database (`pg_dump`) and the photo folder (`storage/`, or the `uploads` volume) together.
