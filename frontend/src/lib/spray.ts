/** "Is spraying worth it?" Plain arithmetic on the farmer's own numbers, in acres and quintals as used in Indian mandis. */
export type SprayInput = { acres: number; yieldPerAcre: number; pricePerQuintal: number; costPerAcre: number; sprays: number; lossPercent: number; effectPercent: number };
export type SprayResult = { harvest: { full: number; sprayed: number; unsprayed: number }; value: number; loss: number; saved: number; cost: number; net: number; worth: boolean; breakEvenLoss: number | null; returnPerRupee: number | null };

export function sprayMath(i: SprayInput): SprayResult | null {
  if (!(i.acres > 0 && i.yieldPerAcre > 0 && i.pricePerQuintal > 0)) return null;
  const clamp = (n: number) => Math.min(100, Math.max(0, n || 0)) / 100;
  const value = i.acres * i.yieldPerAcre * i.pricePerQuintal;
  const loss = value * clamp(i.lossPercent);
  const saved = loss * clamp(i.effectPercent);
  const cost = i.acres * Math.max(0, i.costPerAcre || 0) * Math.max(0, i.sprays || 0);
  const perPoint = value * clamp(i.effectPercent) / 100; // rupees saved for each percent of harvest the disease would take
  const q = i.acres * i.yieldPerAcre; // quintals
  const harvest = { full: q, sprayed: q * (1 - clamp(i.lossPercent) * (1 - clamp(i.effectPercent))), unsprayed: q * (1 - clamp(i.lossPercent)) };
  return { harvest, value, loss, saved, cost, net: saved - cost, worth: saved > cost, breakEvenLoss: perPoint > 0 ? cost / perPoint : null, returnPerRupee: cost > 0 ? saved / cost : null };
}

/** Plan returned by GET /scans/{id}/plan. */
export type Verdict = { label: string; crop: string; name: string; healthy: boolean; confidence: number; confirmed: boolean; level: "high" | "good" | "possible"; runner_up: { label: string; name: string; confidence: number } | null };
export type Suitability = { suitability: "high" | "moderate" | "low" | "unavailable"; reason?: string; favourable_days?: number; total_days?: number; days?: { day: string; favourable: boolean }[]; speed?: "fast" | "medium" | "slow" | null };
export type SprayWindow = { day: string; start: string; end: string; hours: number; max_wind_kmh: number; max_temp_c: number };
export type MandiPrice = { market: string; district: string; state: string; modal_price: number; min_price: number | null; max_price: number | null };
export type ScanPlan = {
  verdict: Verdict | null; severity: { percent: number | null; stage: "early" | "moderate" | "severe" | null }; location: "scan" | "farm" | null;
  weather: { temperature: number; humidity: number; wind_speed: number; rain_next_3_days_mm: number } | null; weather_error?: string;
  spread: Suitability | null; recent: Suitability | null;
  spray: { windows: SprayWindow[]; next_rain: { time: string; rain_mm: number } | null; rules: { max_wind_kmh: number; max_temp_c: number; dry_hours_after: number } } | null;
  urgency: { level: "act_now" | "this_week" | "watch" | "none"; check_again_days: number };
  market: { available: true; commodity: string; scope: "state" | "india"; state: string | null; arrival_date: string; median_modal: number; low_modal: number; high_modal: number; markets: number; nearby: MandiPrice[]; source: string } | { available: false; reason: string; commodity?: string };
  farm: { name: string; area_ha: number | null; state: string | null; district: string | null; usual_yield_q_per_acre: number | null } | null; crop: string | null;
  calculator: { starting_loss_percent: number; starting_effectiveness_percent: number };
};
