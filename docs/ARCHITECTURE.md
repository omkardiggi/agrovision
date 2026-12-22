# Architecture

```mermaid
flowchart LR
  B[Browser: Next.js website] -- email and password, then session token --> P[FastAPI]
  P -- as the signed-in farmer, RLS applies --> D[(PostgreSQL + PostGIS)]
  P -- adds a job --> D
  W[Worker] -- takes the next job --> D
  W --> M[Disease models]
  W --> S[Sentinel-2 archive]
  P --> O[Open-Meteo, data.gov.in]
  P --> F[Private file storage]
  W --> F
```

The website talks to one service only: the AgroVision API, which also handles sign-in. It holds no secrets. The key for mandi prices stays on the API server.

## Where things are

| Task | Code |
|---|---|
| Inference, fusion, severity | `backend/agrovision_core/` |
| Satellite view of a farm | `backend/app/services/satellite.py`, `backend/app/routers/satellite.py` |
| Aadhaar check at sign-up | `backend/app/services/aadhaar.py`, `backend/demo_data/` |
| API routes | `backend/app/routers/` |
| Scan summary and spray planner, weather, risk, prices, finance, reports | `backend/app/services/` |
| Background jobs | `backend/app/jobs.py`, `backend/app/tasks.py`, `backend/app/worker.py` |
| Pages | `frontend/src/app/` |
| Translations | `frontend/src/lib/i18n/` |

## Who can see what

1. The farmer signs in with email and password at `/api/v1/auth/login`. The API compares the password with its scrypt hash in `auth.users` and returns a session token signed with a key derived from `APP_SECRET`. The website keeps it in a cookie for 30 days.
2. On every request the API checks the token's signature, audience and expiry, and that the account exists and its password has not changed since the token was issued.
3. For each request the API switches the database connection to the role `authenticated` with the farmer's id. PostgreSQL row-level security then returns only that farmer's rows, even if a query in the code forgets a filter.
4. The worker runs without this restriction, because it has no user. It checks the owner of each job itself.
5. Photos and reports are never public files. The API hands out signed links that expire.

A record that belongs to someone else is answered with "not found", so its existence is not revealed.

## What happens to a scanned photo

| Step | Result |
|---|---|
| 1. Quality check | Blurred, dark or very small photos are rejected with a reason |
| 2. Detection (YOLO11m) | Boxes around leaves, with a class and a confidence |
| 3. Classification (EfficientNet-B3) | A second opinion on every box and on the whole photo. Photos unlike the ones the models know are flagged |
| 4. Fusion | One status per leaf: `agreed`, `resolved`, `single_model` or `uncertain` |
| 5. Segmentation (SegFormer-B2) | A mask of the affected parts |
| 6. Severity | Affected plant pixels ÷ visible plant pixels × 100 |

**Fusion never averages confidences.** The scores of two different models are not comparable. Notebook 06 estimates from held-out photos how often each model is right at a given score. Agreement and contradiction each have their own cut-off, and each must reach 85 % accuracy on its own, with a margin for chance. If the data gives no safe cut-off, that case is always reported as uncertain. Without any rule file, every contradiction is uncertain.

**Plant pixels** come from a colour rule combined with the lesion mask and the detected boxes, not from a trained model. Soil with the colour of dry leaves can therefore shift the severity value.

Grad-CAM shows where the classifier looked. It is a separate view and is never used as a disease mask.

## Best mandi to sell

`GET /markets/best?crop=&farm_id=` (`backend/app/services/mandis.py`) and the page `/sell` answer "where should I sell?":

- **Prices**: AGMARKNET reports of the last 6 days for the farm's state and the states around it (Karnataka: Tamil Nadu, Andhra Pradesh, Telangana, Maharashtra, Kerala, Goa). One row per mandi from its newest report; prices more than 5 times away from the middle price are dropped as entry errors.
- **Distances**: each mandi town is found in the Open-Meteo place search (GeoNames data) and kept in `private.place_coords`, so a place is looked up once. A town is trusted only when it lies in the district the mandi reports, or within 90 km of that district's centre; otherwise the district centre is used, or the distance is left for the farmer to type. Road km = straight line x 1.3, an estimate the farmer can correct per mandi. The first search around a new place takes about 20-30 seconds, later ones about a second.
- **Take-home money** is worked out in the browser (`frontend/src/lib/mandi.ts`) from the farmer's own rates, saved on the phone: sale value - transport (trips x road km x rent, twice with the empty return) - commission % - loading per quintal. Mandis are ranked by this, not by price.

## Scan summary and spray planner

`GET /scans/{id}/plan` (`backend/app/services/scan_plan.py`) turns a finished scan into one answer for the farmer:

- **Best guess**: a disease both models confirmed, otherwise the disease with the highest single model score. Scores are compared, never averaged. Only a confirmed disease can be shown as a strong match.
- **Severity stage** from the affected leaf area: below 5 % early, below 15 % spreading, above that severe. A display convention, not a yield-loss class.
- **Spread speed** from the disease's published weather rule over the next 7 forecast days (slow, medium, fast), and the same rule over the past 7 days for "why it happened".
- **Spraying times**: daylight hours in the next 3 days with wind up to 15 km/h, below 32 °C and no rain for 4 hours afterwards. General guidance; the product label comes first.
- **Mandi price**: today's AGMARKNET modal prices for the crop in the farm's state, otherwise all of India. Reports more than 5 times away from the middle price are left out as entry errors.
- **Calculator starting values** for harvest loss and spray effect, which the farmer is asked to change. The usual harvest is taken from the farmer's last plan on the Yield & Profit page.

## Disease weather

Each rule is a published one, stored with its source in `knowledge/`. The API counts the forecast days that meet it in the next 3, 7 and 14 days. From half of the days on it shows "high", from a fifth on "moderate". **These two limits are display conventions of this application, not scientific thresholds**, and the result is the suitability of the weather, not the chance of infection.

The map of disease pressure is inverse-distance weighting. It appears only with at least 8 scans, at least 2 of them diseased, and only if it predicts left-out points better than the plain average does. A machine-learned forecast is deliberately not built: there are no labelled outbreak histories to train one.

## Background jobs

Jobs are rows in the `jobs` table, so no extra queue server is needed. Workers claim them with `FOR UPDATE SKIP LOCKED`, and several can run in parallel. A job whose worker died is tried again after 20 minutes and marked as failed after three attempts.

## Known limits

- Rate limits are counted per API process.
- Model names cover only the classes in the three datasets; `GET /api/v1/supported` lists the ones that the installed models really know.
- The Hindi and Kannada texts are machine-assisted and need a review by native speakers.
