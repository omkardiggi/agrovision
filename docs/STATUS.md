# Status checklist

Last checked: 21 December 2026. Update this file when something changes.

**In short:** the website, the API and the disease models (version 1.1.0, with the corrected PlantDoc class names) work together in tests. The models check **leaves only**: fruit, stems and insect pests are not recognised. On real field photos the classifier names about 3 in 4 leaves correctly, and less often for a few tomato and potato diseases (see below). Field validation on farmers' own photos is still to do.

| Mark | Meaning |
|---|---|
| Tested | Ran in an automated test or was checked by hand |
| Built, not tested live | The code exists, but needs a key, an account or a model that was not available |
| To do | Not done |

## Phases

| Phase | State | Evidence |
|---|---|---|
| 1. Inspect folders and datasets | Tested | [Dataset audit](dataset_audit/DATASET_AUDIT.md): 2,569 PlantDoc, 5,141 PlantSeg and 20,638 PlantVillage images |
| 2. Architecture, taxonomy, audit | Tested | [ARCHITECTURE.md](ARCHITECTURE.md), `taxonomy/canonical_taxonomy.json` |
| 3. Notebooks | Summaries shared | `notebooks/` holds a short summary of each step: dataset audit, the three models, evaluation and fusion |
| 4. Sign-in, database, backend | Tested | Built-in email and password sign-in (no Supabase since 21 December 2026), PostGIS on one computer |
| 5. Landing page and app pages | Tested | Browser tests on desktop, layout check at phone width (375 px) |
| 6. Weather and GPS | Tested live | Forecast for a field near Mandya |
| 6a. Satellite view (My Farm) | Tested live | Sentinel-2 for a 1.2 ha field near Mandya, 22 Dec 2026: 90 dates read in 111 s, 18 clear; NDVI 0.55 on 21 Dec; trend, next passes and the change map checked. The trend ahead is a straight-line estimate, not a forecast model |
| 6b. Aadhaar at sign-up | Demo only | Checked against backend/demo_data/demo_aadhaar.csv (made-up farmers, numbers fail the Verhoeff check). Not connected to UIDAI: any well-formed number verifies after a short check |
| 7. Recommendations, finance | Tested | Mandi prices tested live with a data.gov.in key on 21 December 2026 |
| 7b. Scan summary and spray planner | Tested | `GET /scans/{id}/plan`: one best guess with a coloured match bar (no "uncertain" label), severity stage, spread speed from the 7-day forecast, spraying times from the hourly forecast, today's AGMARKNET price for the crop and an "is spraying worth it?" calculator. Unit and API tests, and live prices checked on 21 December 2026. The severity bands, match levels and calculator starting values are display conventions, not measured |
| 7c. Best mandi to sell | Tested | `/sell`: today's AGMARKNET prices at mandis in the farm's and neighbouring states, estimated road distance from the Open-Meteo place search, and money taken home after transport, commission and loading at the farmer's own rates. Unit, API and browser tests; live results from Kolar and Hubballi checked on 22 December 2026. Road distances are estimates (straight line x 1.3) |
| 8. Disease models | Tested | Version 1.1.0, installed on 21 December 2026. See [Disease models](#disease-models) |
| 9. Integration and field validation | Partly | Photos were scanned through the website with the 1.1.0 models. Not validated on farmers' own photos |
| 10. Deployment documentation | Written | [DEPLOYMENT.md](DEPLOYMENT.md). Both Docker images build and run on one computer. Not yet deployed to a public server |

## Tests

| Area from the specification | Where | State |
|---|---|---|
| Sign-in, registration, password change, slowing down password guessing | `frontend/e2e/app.spec.ts`, `backend/tests/test_api.py` | Tested |
| Farmers cannot see each other's data | both | Tested |
| Image upload, invalid images, missing models | both | Tested |
| Model loading and inference | `frontend/e2e/app.spec.ts` with test models | Tested. Shows that the code runs, not that the results are right |
| Several diseases in one photo, affected area, video | `backend/tests/test_api.py`, `test_core.py` | Tested with fixtures |
| Scan summary, spray times, mandi prices, harvest calculator | `backend/tests/`, `frontend/tests/lib.test.ts`, `frontend/e2e/app.spec.ts` | Tested, live prices and with fixtures |
| Farm boundary | `backend/tests/` | Tested |
| Weather and disease rules | `frontend/e2e/app.spec.ts`, `backend/tests/test_services.py` | Tested, live and with fixtures |
| Finance | `backend/tests/test_services.py` | Tested against results worked out by hand |
| Outside services that are down, missing keys | `backend/tests/test_api.py` | Tested: the farmer sees a reason and never invented data |
| Phone layout | `frontend/e2e/app.spec.ts` | No sideways scrolling on any page. Not tried on a real phone |

Last results (21 December 2026, with the 1.1.0 models): 95 backend tests, 11 website unit tests and 16 browser tests passed, including a leaf scan through the website.

## Disease models

| Model | Installed | Result on test photos | State |
|---|---|---|---|
| Detector | 1.1.0 | mAP50 0.58, mAP50-95 0.44. Precision 0.61 and recall 0.56 at the chosen threshold | Usable. Weak on tomato bacterial spot, early blight and leaf mold (AP50 below 0.07), potato early blight (0.21) and tomato mosaic (0.22). `potato__healthy` had no test boxes |
| Classifier | 1.1.0 | 94.5% right overall: 98.1% on lab photos, 75.5% on field photos (593 leaves) | Usable. On field photos it finds only 32% of tomato bacterial spot, 33% of potato early blight and 42% of tomato mosaic leaves. Uncertain answers are labelled as such |
| Segmentation | 1.1.0 | Disease mIoU 0.49, lesion IoU 0.68, lesion Dice 0.81 | Usable. Built on PlantSeg |
| Fusion rules | 1.1.0 | Gives an answer for 74% of leaves and is right on 88.8% of those. The rest are marked uncertain | Usable |

These figures come from each model's `evaluation.json` (20 December 2026).

The exported classifier (`model.onnx`, used on a processor) gave the same answer as `model.pt` on all 458 leaves of the PlantDoc test photos, and its confidence differed by less than 0.00001. The larger difference in `evaluation.json` was measured on random noise, not on photos.

The models check leaves only. A photo of fruit, a stem or an insect pest gives "no leaf of a supported crop was found".

PlantDoc's `data.yaml` gives 12 of its 30 classes the wrong name (bell pepper healthy and bacterial spot, potato healthy, early and late blight, grape healthy and black rot, tomato healthy, bacterial spot, late blight, mosaic and yellow leaf curl). The label numbers follow the alphabetical order of the names. The reader corrects this. Version 1.0.0 had the wrong names. Do not quote its figures.

Slicing of large photos is off by default since 20 December 2026. On 30 large test photos it lowered the share of correct boxes from 90% to 35% and took over ten times as long.

A scan of one 1600 x 1200 photo took 17.7 seconds through the website on this laptop with other programs running (it was 30 to 45 seconds before). Since 21 December 2026 the affected-area model works on photos scaled to 640 pixels without tile overlap (`SEGMENTATION_WORK_SIDE`, `SEGMENTATION_TILE_OVERLAP`) instead of the original 1024 pixels with 25% overlap. On 24 PlantSeg test photos this took 5.3 instead of 15.1 seconds; lesion IoU went from 0.742 to 0.722 and the error in the affected share from 3.2 to 3.5 percentage points.

## Built, not tested live

| Part | What is missing |
|---|---|
| Mandi prices | data.gov.in key |
| Photos and video from a phone camera | A real phone, HTTPS and the disease models |

[DEPLOYMENT.md](DEPLOYMENT.md) explains where to get each key.

## To do

- [x] Install the corrected models (version 1.1.0)
- [x] Read each `evaluation.json`, mainly the results on field photos
- [ ] Try the scans on farmers' own leaf photos before relying on them, mainly for the weak classes listed above
- [ ] Have a native speaker review the Hindi and Kannada texts, including the disease advice in `knowledge/diseases.hi.json` and `knowledge/diseases.kn.json`. They are machine-assisted
- [ ] Have an agriculture officer review `knowledge/diseases.json`
- [ ] Settle the licences listed in the [README](../README.md#licences-to-check-before-commercial-use) before commercial use
- [ ] Deploy with HTTPS and go through the checks in [DEPLOYMENT.md](DEPLOYMENT.md#6-checks-after-deployment)

## Deliberately not offered

| Feature | Reason |
|---|---|
| Automatic yield prediction | Needs several seasons of yield, weather and soil data from many farms |
| Machine-learned outbreak forecast | No labelled outbreak history exists. Published weather rules are used instead |
| Several diseases per leaf from the classifier | The datasets have no checked labels for this |
| Explanations rewritten by an AI model | Not wanted. The checked text from `knowledge/diseases.json` is shown as it is |
| Password reset by email, Google sign-in | Not wanted: no outside services. The person running the site resets passwords with `python -m app.reset_password` |
