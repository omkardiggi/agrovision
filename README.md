# AgroVision AI

*Detect Early. Protect Crops. Maximize Yield.*

AgroVision is a plant disease scanner for Indian farmers. A farmer photographs a sick leaf, and the disease models name the disease and measure how much of the leaf is affected. The result page then explains:

- what happened and why
- how fast it can spread in the coming weather
- what to do now, with organic options and prevention
- which sprays are approved for it in India, at what dose, and when to spray
- today's mandi price, and the harvest in quintals and rupees with and without spraying

The website works in English, Hindi and Kannada.

**It never makes results up.** If no disease model is installed, the scan page says so. If a service is missing, the page says what is missing. Measured values, model results and estimates are labelled differently.

## How it works

### 1. The scan

| Step | What happens |
|---|---|
| Quality check | Blurred, dark or very small photos are turned away with the reason |
| Detection (YOLO11m) | Finds each leaf in the photo and gives it a disease name and a score |
| Classification (EfficientNet-B3) | Gives a second, independent opinion on every leaf and on the whole photo |
| Fusion | Compares the two opinions per leaf. When both models agree, that is a strong result. When they differ, the farmer sees both answers, each with its score |
| Segmentation (SegFormer-B2) | Marks the diseased parts of the leaf |
| Severity | Diseased area ÷ visible plant area × 100, shown as early, spreading or severe |

The scores of two different models are never averaged, because they are not comparable. Each model's score is checked against photos it had never seen, to learn how often it is right at that score.

### 2. The advice

All advice comes from a checked library (`knowledge/`), never from an AI model writing freely:

- **Disease notes:** symptoms, spread, causes, crop management, organic options and prevention. Each disease names the extension service pages it was written from.
- **Sprays:** only products on the Central Insecticides Board list of approved uses (as on 30 September 2026). Each one shows the dose per litre of water, the official dose per hectare, and how many days before harvest to stop. Where no product is approved for a disease, the page says so.
- **Disease weather:** each disease has a published weather rule. AgroVision runs it on the past 7 days ("why it happened") and on the next 7 days of forecast ("how fast it can spread").

### 3. Decisions for the farmer

- **Spray planner:** good spraying hours in the next 3 days: daylight, little wind, not too hot, and no rain soon after.
- **Is spraying worth it?** The crop value, the likely loss and the spray cost, worked out from the farmer's own numbers.
- **Where to sell:** today's mandi prices nearby, ranked by the money the farmer takes home after transport and commission, not just by price.
- **Yield and profit:** costs and harvests recorded per field.

### 4. Chat helper and alerts

- **Chat helper** (button in the corner of every page, in 3 languages). A question that names a known disease gets the checked library answer at once. Any other question goes to a small language model (Gemma 3) running on the same server, so farmers' questions never go to an outside AI service.
- **Alerts** in the notification bell, checked every 3 hours for each farm with a growing crop:
  - coming weather that favours a disease of the crop
  - a disease found on the farm that the weather will help spread
  - the same disease found by another farmer within 10 km (only the distance is shown, never who)
  - heavy rain, heat and frost

### 5. Satellite view of the farm (in My Farm)

- **Images:** free Sentinel-2 images of the farm's own boundary for the past year, read from the public archive on AWS (Earth Search catalogue, no account or key). Only the farm's small window of each image is read. Each square is 10 × 10 m.
- **On the map:** each layer is laid over a sharp aerial photo of the farm, at its real place, with a slider to fade it. Layers: true colour, crop vigour (NDVI) and leaf water (NDMI). Clouds and their shadows are masked with the scene classification that comes with each image, so a cloudy date never gives a false reading.
- **Weak patches:** the share of the field clearly below its own median, and the weakest spot, with a button to walk there and scan a leaf.
- **Compare dates:** any two clear dates, plus a change map (red worse, grey same, green better), the share of the field that got better or worse, and which part of the field changed most.
- **Trend and what comes next:** vigour over time with a 3-week straight-line estimate, clearly marked as an estimate; the expected dates of the next satellite passes (every satellite repeats its track every 10 days); and a link to the weather-based disease risk.
- **In plain words:** under every map a short summary, in the farmer's language, says what the colours mean, how healthy the crop is, how it changed since the last clear date, and which part of the field (for example "north-east, top right") to walk to first.

### 6. Aadhaar check at sign-up

The farmer types the 12-digit Aadhaar number and presses Verify; after a short check the account form opens. Numbers in `backend/demo_data/demo_aadhaar.csv` (60 made-up farmers) also fill in the name. One number can link to one account only. The full number is never stored: only a keyed hash and the last 4 digits. Accounts made before this step verify on their next visit. This is a stand-in: a real link to UIDAI needs a licence from UIDAI.

## Architecture

```mermaid
flowchart LR
  B[Browser<br/>Next.js website<br/>EN / HI / KN] -->|session token| A[FastAPI API]
  A -->|as the signed-in farmer,<br/>row-level security| D[(PostgreSQL + PostGIS)]
  A -->|adds scan job| D
  W[Worker] -->|takes next job| D
  W --> M[Disease models<br/>YOLO11 · EfficientNet · SegFormer]
  W --> S[Sentinel-2 archive<br/>Earth Search, AWS]
  A --> K[Checked disease library<br/>+ approved sprays]
  A --> L[Local language model<br/>Ollama · Gemma 3]
  A --> X[Open-Meteo weather<br/>data.gov.in mandi prices]
  A --> F[Private photo storage]
  W --> F
  T[Alert checker] --> D
  T --> X
```

| Part | Role |
|---|---|
| `frontend/` | Next.js website. It talks only to the AgroVision API and holds no secrets |
| `backend/app/` | FastAPI API: sign-in, farms, scans, advice, weather, prices, reports, chat and alerts |
| `backend/agrovision_core/` | Inference code: running the models, fusion and severity |
| Worker | Runs scans and satellite image searches in the background, so the website never waits |
| `backend/demo_data/` | The demo Aadhaar list used at sign-up (made-up people, not connected to UIDAI) |
| PostgreSQL + PostGIS | Accounts, farms, scans, notifications and the job queue. Row-level security means each farmer sees only their own records |
| `knowledge/` | The checked disease library in English, Hindi and Kannada, with approved sprays |
| `taxonomy/` | One list of disease names shared by all datasets and models |
| `notebooks/` | A short summary of each step behind the models: dataset audit, the three models, evaluation on unseen test photos, and the fusion rules |

**Privacy:** sign-in is built in (email and password), with no outside account. Photos and reports are private files, opened only through links that expire. The only outside services are weather, mandi prices and the public satellite archive, and they never see who the farmer is: the archive only receives the box around the field.

More detail: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Workflow

```mermaid
flowchart TD
  P[Farmer takes a photo of a sick leaf] --> Q{Clear photo?}
  Q -- no --> R[Says why and asks for a new photo]
  Q -- yes --> J[Scan job queued]
  J --> DET[Detection finds the leaves]
  DET --> CLS[Classifier gives a second opinion]
  CLS --> FUS{Do the models agree?}
  FUS -- yes --> S1[Strong result]
  FUS -- no --> S2[Both answers shown with scores]
  S1 --> SEG[Segmentation marks diseased parts]
  S2 --> SEG
  SEG --> SEV[Severity: early / spreading / severe]
  SEV --> SUM[Scan summary]
  SUM --> A1[What happened and why]
  SUM --> A2[Spread speed from the weather forecast]
  SUM --> A3[What to do · organic · prevention]
  SUM --> A4[Approved sprays, dose and spraying hours]
  SUM --> A5[Mandi price and whether spraying pays]
  SUM --> AL[Disease is recorded for the farm]
  AL --> N[Alerts to this farmer and to farms within 10 km]
```

## Literature survey

| # | Work | What it did | Gap it leaves | How AgroVision responds |
|---|---|---|---|---|
| 1 | Hughes & Salathé (2015), *An open access repository of images on plant health to enable the development of mobile disease diagnostics*, arXiv:1511.08060 | Released PlantVillage, the first large open set of labelled leaf photos | Single leaves on plain backgrounds, taken under controlled conditions | Used, but always together with field photos |
| 2 | Mohanty, Hughes & Salathé (2016), *Using deep learning for image-based plant disease detection*, Frontiers in Plant Science 7:1419 | A CNN reached 99.35 % accuracy on held-out PlantVillage images (54,306 images, 14 crops, 26 diseases) | The authors note that accuracy falls sharply on photos taken outside the lab, and that more diverse data is needed | Photo quality check, a second model, and a warning when a photo looks unlike the photos the models know |
| 3 | Ferentinos (2018), *Deep learning models for plant disease detection and diagnosis*, Computers and Electronics in Agriculture 145:311–318 | Compared CNN architectures on 87,848 images of 58 plant–disease classes, best 99.53 % | Classification only: it says *which* disease, not *where* on the leaf or *how much* | Adds detection (where) and segmentation (how much) |
| 4 | Barbedo (2018), *Factors influencing the use of deep learning for plant disease recognition*, Biosystems Engineering 172:84–91 | Listed why lab results do not carry over to fields: small datasets, background, light, symptom variety | Points out the problems rather than building a system that handles them | Field photos in the data, quality checks, results shown with their uncertainty |
| 5 | Singh et al. (2020), *PlantDoc: A dataset for visual plant disease detection*, CoDS-COMAD 2020 | 2,598 internet photos of 13 crops and 27 classes with boxes around leaves; up to 31 % better classification than with PlantVillage alone | Small, and the boxes are around whole leaves, not lesions | Used for the leaf detector |
| 6 | Wei et al. (2024), *PlantSeg: A large-scale in-the-wild dataset for plant disease segmentation*, arXiv:2409.04038 | 11,400 field photos with lesion masks, 115 diseases on 34 hosts | A dataset, not a tool a farmer can use | Used for the lesion segmentation that measures severity |
| 7 | Redmon et al. (2016), *You Only Look Once*, CVPR; Jocher & Qiu (2024), *Ultralytics YOLO11* | One-pass, real-time object detection | General purpose, not made for crop diseases | YOLO11m set up to find diseased leaves |
| 8 | Tan & Le (2019), *EfficientNet: Rethinking model scaling for convolutional neural networks*, ICML | High accuracy for few parameters by scaling depth, width and resolution together | — | EfficientNet-B3 as the second, independent classifier |
| 9 | Xie et al. (2021), *SegFormer: Simple and efficient design for semantic segmentation with transformers*, NeurIPS | Light transformer segmentation with strong accuracy | — | SegFormer-B2 for lesion masks |
| 10 | Guo et al. (2017), *On calibration of modern neural networks*, ICML | Showed that a network's confidence score is often not its real chance of being right | Scores from two models cannot be averaged | Each model's score is checked on held-out photos; scores are compared, never averaged |
| 11 | Selvaraju et al. (2017), *Grad-CAM: Visual explanations from deep networks*, ICCV | Heat maps of where a network looked | A heat map is not a lesion outline | Shown only as an explanation, never as the disease area |
| 12 | MacHardy & Gadoury (1989), *A revision of Mills's criteria for predicting apple scab infection periods*, Phytopathology 79:304–310; Dancey, Skelsey & Cooke (2017), *The Hutton Criteria*, AHDB | Published weather rules for when a disease can infect | Separate from photo diagnosis | The same rules are run on the past and forecast weather to explain the cause and predict spread |

**Summary of the gap.** Earlier work reaches very high accuracy in the lab but stops at a disease name. Farmers also need to know how bad it is, whether the weather will spread it, which sprays are legal and at what dose, and whether spraying pays. AgroVision joins field-trained detection, classification and segmentation with published weather rules, the Central Insecticides Board list of approved uses, mandi prices and farm alerts, in English, Hindi and Kannada.

## Datasets on Hugging Face

The three leaf datasets behind the models can be found on Hugging Face:

| Dataset | On Hugging Face | What it holds | Used for |
|---|---|---|---|
| PlantVillage | [mohanty/PlantVillage](https://huggingface.co/datasets/mohanty/PlantVillage) | About 54,000 single-leaf photos on plain backgrounds, 14 crops, 38 classes | Disease classifier, always together with field photos |
| PlantDoc | [agyaatcoder/PlantDoc](https://huggingface.co/datasets/agyaatcoder/PlantDoc) | About 2,600 field photos of 13 crops with boxes around leaves | Leaf detector and the field photos for the classifier |
| PlantSeg | [Voxel51/PlantSeg-Test](https://huggingface.co/datasets/Voxel51/PlantSeg-Test) | Field photos with lesion masks, 115 diseases on 34 crops (test part; the full set is linked from the [PlantSeg paper](https://arxiv.org/abs/2409.04038)) | Lesion segmentation that measures severity |

All three are mapped to one shared list of disease names in `taxonomy/`.

## Licences to check before commercial use

- **Ultralytics YOLO11** is AGPL-3.0. A closed-source product needs their enterprise licence or another detector.
- **SegFormer `nvidia/mit-b2`** base weights come under an NVIDIA licence that restricts commercial use.
- **Datasets:** PlantDoc and PlantSeg state CC BY 4.0, but PlantDoc contains watermarked stock photos, so that label does not settle who owns each picture. Do not republish the pictures. The PlantVillage ZIP contains no licence.
- **Open-Meteo** is free for non-commercial use only.
- **Sentinel-2** images are free and open under the Copernicus data licence; pages that show them say "Contains modified Copernicus Sentinel data".

The photo in the landing-page scanner is a real AgroVision scan of *Late blight on potato leaf 2.jpg* by Howard F. Schwartz, Colorado State University, Bugwood.org ([CC BY 3.0 US](https://creativecommons.org/licenses/by/3.0/us/)).

AgroVision supports decisions. It does not replace advice from an agriculture officer.
