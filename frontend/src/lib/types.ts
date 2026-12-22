import type { Feature, FeatureCollection, LineString, Polygon } from "geojson";

export type Cycle = { id: string; crop: string; variety: string | null; planting_date: string; expected_harvest_date: string | null; growth_stage: string | null; plant_spacing_cm: number | string | null; row_spacing_cm: number | string | null; status: "active" | "harvested" | "abandoned" };
export type Farm = { id: string; name: string; village: string | null; district: string | null; state: string | null; notes: string | null; area_m2: number; boundary: Polygon; boundary_id: string; lon: number; lat: number; active_cycle: Cycle | null };
export type AadhaarStatus = { verified: boolean; last4: string | null; name: string | null; verified_at: string | null };
export type Profile = { id: string; full_name: string | null; phone: string | null; preferred_language: "en" | "hi" | "kn"; aadhaar?: AadhaarStatus };
/** A verified Aadhaar number. Name and address come only for numbers in the demo list. The token lets sign-up link it for 30 minutes. */
export type AadhaarCard = { last4: string; name: string | null; gender: string | null; date_of_birth: string | null; district: string | null; state: string | null; aadhaar_token: string };

export type ModelState = { state: "not_configured" | "invalid" | "available" | "loaded"; message?: string | null; version?: string; architecture?: string; trained_at?: string | null; classes?: string[]; evaluation?: Record<string, unknown> | null };
export type Models = Record<"classification" | "detection" | "segmentation" | "fusion", ModelState>;
export type Supported = { configured: boolean; crops: { crop: string; classes: { label: string; name: string; healthy: boolean; tasks: string[] }[] }[] };

export type Region = { id: number; box: [number, number, number, number]; label: string; detector_label: string; name: string; crop: string; healthy: boolean; status: "agreed" | "resolved" | "single_model" | "uncertain"; reason: string; reliability: number | null; candidates: string[]; detector_confidence: number; classifier_confidence: number | null; classifier_label: string | null; classifier_top_k: { label: string; confidence: number }[] | null; visible_affected_percent?: number | null };
export type ScanReport = {
  status: "completed" | "rejected"; rejection_reason?: string; warnings: string[]; models: Record<string, string>; unavailable: Record<string, string>;
  quality: { width: number; height: number; sharpness: number; brightness: number; warnings: string[]; usable: boolean };
  regions: Region[]; uncertain_regions: number; healthy_regions: number; fusion_validated?: boolean; timings_ms?: Record<string, number>;
  diseases: { label: string; name: string; crop: string; region_count: number; region_ids: number[]; best_detection_confidence: number | null; reliability: number | null; agreement: string }[];
  possible?: { label: string; name: string; crop: string }[];
  image_classification: { label: string; name: string; crop: string; healthy: boolean; confidence: number; uncertain: boolean; out_of_distribution: boolean; top_k: { label: string; confidence: number }[] } | null;
  segmentation: { severity_percent: number | null; lesion_pixels: number; plant_pixels: number; tissue_method: string; per_disease: { label: string; name: string; severity_percent: number | null }[]; disagrees_with_healthy: boolean } | null;
};
export type ScanImage = { id: string; position: number; status: string; error: string | null; width: number; height: number; frame_time_s: number | null; original_url: string; annotated_url: string | null; mask_url: string | null; report: ScanReport | null };
export type Knowledge = { id: string; crop: string; disease_name: string; scientific_name: string | null; pathogen_type: string | null; symptoms: string[]; transmission: string; environment: string; cultural: string[]; organic: string[]; prevention: string[]; weather_rule: { text: string; source_url: string } | null; sources: { publisher: string; title: string; url: string; check: string }[]; chemical: { text: string; reference_url: string; note?: SprayNote; sprays?: Spray[] }; region: string; reviewed_on: string; translations?: Partial<Record<"hi" | "kn", KnowledgeText>> };
/** Hindi or Kannada text of an entry, written once from the checked English text. */
export type SprayNote = "approved" | "leaf_spot" | "none" | "virus" | "vector" | "antibiotic" | "chilli" | "cucurbit";
/** One use approved by the Central Insecticides Board: the product per hectare or per tree, or its strength in the spray. */
export type Spray = { product: string; basis: "ha" | "tree" | "conc"; amount: string; water_l: string | null; per_litre: string; unit: "g" | "ml"; wait_days: string | null };
export type KnowledgeText = { disease_name: string; symptoms?: string[]; transmission?: string; environment?: string; cultural?: string[]; organic?: string[]; prevention?: string[]; weather?: string; chemical: string; region: string; note: string };
export type Scan = { id: string; farm_id: string | null; farm_name: string | null; status: "queued" | "processing" | "completed" | "failed"; error: string | null; captured_at: string; lat: number | null; lon: number | null; stated_crop: string | null; media_kind: string; model_versions: Record<string, string>; images: ScanImage[]; knowledge: Record<string, Knowledge>; knowledge_missing: string[] };
export type ScanRow = { id: string; farm_name: string | null; status: string; captured_at: string; thumbnail_url: string | null; diseases: string[]; image_count?: number; max_severity?: number | null };

export type IndexName = "ndvi" | "ndre" | "ndmi" | "savi" | "evi";
export type IndexStats = { mean: number; median: number; p10: number; p90: number; std: number; valid_pixels: number };
export type Observation = { id: string; provider: string; scene_id: string; acquired_at: string; scene_cloud_cover: number; valid_fraction: number; status: "ok" | "partly_cloudy" | "cloud_covered" | "no_data"; corners: [number, number][]; edge_pixels: boolean; stats: Partial<Record<IndexName, IndexStats>>; images: Partial<Record<IndexName | "true_color", string>> };
export type Satellite = { observations: Observation[]; indices: Record<IndexName, { formula: string; resolution_m: number; range: [number, number] }>; ramp: number[][]; attribution: string; provider: string };
export type Reason = { code: string; value?: number; farm_median?: number };
export type SamplePoint = { id: string; visit_order: number; kind: "priority" | "comparison" | "representative"; lon: number; lat: number; reasons: Reason[]; completed_at: string | null; notes: string | null; scan_count: number };
export type SamplePlan = { points: SamplePoint[]; route: LineString | null; length_m: number | null; satellite_used: boolean; observation_date?: string | null; created_at?: string };

export type WeatherDay = { day: string; kind: string; temp_min: number; temp_max: number; temp_mean: number; humidity_mean: number; humid_hours: number; rainfall_mm: number; wind_speed_max: number | null; wind_direction: number | null };
export type Weather = { today: string; days: WeatherDay[]; current: { time: string; temperature: number; humidity: number; rainfall_mm: number; wind_speed: number; wind_direction: number } };
export type Assessment = { suitability: "low" | "moderate" | "high" | "unavailable"; reason?: string; favourable_days?: number; total_days?: number; rule?: { text: string; source_url: string }; forecast_confidence?: string; days?: { day: string; favourable: boolean }[] };
export type Risk = { available: false; reason: string; crop?: string } | {
  available: true; crop: string; assessed_on: string; thresholds: { high: number; moderate: number }; ml_forecast: { have: Record<string, number>; needed: Record<string, number> };
  diseases: { label: string; name: string; transmission: string; horizons: Record<"3" | "7" | "14", Assessment>; context: { previous_detections: number; last_detected: string | null; treatments: { date: string; description: string }[]; growth_stage: string | null }; sources: { publisher: string; title: string; url: string }[] }[] };
export type GroundScan = { id: string; captured_at: string; lon: number; lat: number; diseases: string[]; healthy: number; uncertain: number };
export type RiskMap = { observations: GroundScan[]; boundary: Polygon; surface: { available: boolean; reason?: string; observations?: number; required?: number; positive?: number; required_positive?: number; rmse?: number; baseline_rmse?: number; reach_m?: number; cells?: FeatureCollection<Polygon, { value: number | null; uncertainty: number }> } };

export type PlanInput = { area_ha: number; yield_kg_per_ha: number; price_per_kg: number; seed: number; fertilizer: number; labour: number; irrigation: number; treatment: number; other: number; assumed_loss_percent: number; assumed_effectiveness_percent: number };
export type Scenario = { yield_kg: number; revenue: number; production_cost: number; profit: number; cost_per_kg: number | null; break_even_price: number | null };
export type PlanResult = { expected: Scenario; scenarios: Record<"no_disease" | "disease_treated" | "disease_untreated", Scenario>; break_even_yield_kg: number | null; treatment: { cost: number; loss_avoided_kg: number; value_of_loss_avoided: number; net_benefit: number; break_even_effectiveness_percent: number | null }; formulas: Record<string, string> };
export type Finance = { expenses: { id: string; category: string; amount: string | number; spent_on: string; notes: string | null }[]; treatments: { id: string; description: string; applied_on: string; cost: string | number }[]; yields: { id: string; crop: string; harvested_on: string; quantity_kg: string | number; price_per_kg: string | number | null }[]; latest_plan: { inputs: PlanInput; result: PlanResult; created_at: string } | null; by_category: Record<string, number>; by_year: { year: number; revenue: number; expenses: number; profit: number }[]; yield_prediction: { available: boolean; reason: string } };
export type Price = { commodity: string; variety: string; state: string; district: string; market: string; arrival_date: string; min_price: number | null; max_price: number | null; modal_price: number };
export type Note = { id: string; kind: string; params: Record<string, unknown>; link: string | null; read_at: string | null; created_at: string };
export type Dashboard = {
  farms: { id: string; name: string; village: string | null; district: string | null; area_m2: number; lon: number; lat: number; crop: string | null; variety: string | null; planting_date: string | null; expected_harvest_date: string | null; growth_stage: string | null; last_scan_at: string | null; last_scan_diseases: string[] | null; scan_count: number }[];
  recent_scans: (ScanRow & { farm_id: string | null })[];
  stats: { scans_total: number; scans_month: number; scans_30d: number; healthy_30d: number; diseased_30d: number; top_diseases: { label: string; scans: number }[] };
  finance: { expenses: number; revenue: number; has_records: boolean }; alerts: Note[]; models: Record<string, string> };
export type RouteFeature = Feature<LineString>;

/** Answer of /explore/satellite: one point, the checked dates and the values of one clear image. */
export type PointReport = {
  lat: number; lon: number; image_size_m: number; around_m: number; attribution: string;
  dates: { id: string; acquired_at: string; clear: boolean }[];
  indices: Record<IndexName, { range: [number, number]; resolution_m: number; formula: string }>;
  observation: {
    id: string; acquired_at: string; ground: "vegetation" | "bare_or_built" | "water" | "snow" | null; corners: [number, number][];
    values: Partial<Record<IndexName, { value: number; around: number }>>; images: Partial<Record<IndexName | "true_color", string>>;
  } | null;
};

/** Sentinel-2 view of the My Farm page. */
export type SatStats = { mean: number; median: number; p10: number; p90: number; std: number; valid_pixels: number };
export type SatLayer = "true_colour" | "ndvi" | "ndmi";
export type SatObs = {
  id: string; date: string; acquired_at: string; platform: string | null; status: "ok" | "partly_cloudy" | "cloud_covered" | "no_data";
  clear: number | null; scene_cloud: number | null; ndvi: SatStats | null; ndmi: SatStats | null;
  weak: { share: number; lat?: number; lon?: number } | null; images: Partial<Record<SatLayer, string>>;
  /** the four [lon, lat] corners of the pictures, clockwise from top-left */
  corners: [number, number][] | null;
};
export type SatProjection = { date: string; ndvi: number; low: number; high: number };
export type SatView = {
  farm_id: string; observations: SatObs[];
  job: { id: string; status: "queued" | "running" | "succeeded" | "failed"; error: string | null; created_at: string; finished_at: string | null } | null;
  trend: { per_week: number; direction: "up" | "down" | "steady"; points_used: number; since: string; projection: SatProjection[] } | null;
  next_passes: { date: string; platform: string }[];
  source: { name: string; pixel_m: number; ndvi_range: [number, number]; ndmi_range: [number, number]; change_range: number };
};
export type SatCompare = { a: SatObs; b: SatObs; days_apart: number; image: string; corners: [number, number][] | null; pixels: number; mean?: number; improved?: number; declined?: number; same?: number;
  declined_at?: { lat: number; lon: number }; improved_at?: { lat: number; lon: number } };
