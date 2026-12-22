# Troubleshooting

## Website

| Message or problem | Cause and solution |
|---|---|
| "The server cannot be reached" | The API is not running, or `NEXT_PUBLIC_API_URL` is wrong, or `ALLOWED_ORIGINS` does not contain the exact website address |
| A farmer forgot their password | On the server: `cd backend` and `python -m app.reset_password their@email`. Tell them the new password |
| Everybody was signed out | `APP_SECRET` changed. Sessions are signed with it |
| Location or camera does not work on a phone | Browsers allow it only over HTTPS or on `localhost` |
| The map stays empty | The browser needs WebGL, and `tiles.openfreemap.org` (map) and `server.arcgisonline.com` (satellite) must not be blocked |

## API

| Message or problem | Cause and solution |
|---|---|
| "No trained model is installed" | Put the model files into `models/` (see `models/README.md`) and restart. `GET /api/v1/models` names missing files |
| A model is "invalid" with a note about a smoke run | These are small test files, not real models. Install the real model files |
| 401 although you are signed in | The password was changed on another device, or `APP_SECRET` changed. Sign in again |
| 503 "not configured" | The message names the missing value in `backend/.env` |
| Scans stay at "Waiting to start" | No worker runs. Set `RUN_WORKER=true`, or start `python -m app.worker` |
| Cannot connect to the database | Check `DATABASE_URL` and that PostgreSQL runs. Special characters in the password must be URL-encoded |
| "permission denied to create role" when the API starts | The first start needs a database user that may create roles, such as `postgres` |
| No mandi prices | The market may not have reported today. Try without a district. Spelling must match AGMARKNET |
| 429 "Too many requests" | Wait a minute, or raise `RATE_LIMIT_PER_MINUTE` |

## Windows

- `ModuleNotFoundError` after installing packages: the virtual environment is not active. Run `.venv\Scripts\activate` first.
- PowerShell refuses to run `activate`: run `Set-ExecutionPolicy -Scope Process RemoteSigned` in that window.
- The computer becomes very slow: Docker, the models and the website together need about 6 GB of free memory. Run the smoke tests one notebook at a time.
