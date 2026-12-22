/** Best mandi to sell: what the farmer takes home at each mandi after transport, commission and loading. Plain arithmetic on the farmer's own rates. */

export type Mandi = {
  market: string; district: string; state: string; arrival_date: string; days_old: number;
  modal_price: number; min_price: number | null; max_price: number | null; varieties: string[];
  lat: number | null; lon: number | null; located: "town" | "district" | null; road_km: number | null;
};
export type BestMandi =
  | { available: false; reason: string; commodity?: string; message?: string }
  | { available: true; crop: string; commodity: string; home_state: string; states: string[]; states_failed: number; origin: boolean; newest: string | null;
      unit: string; markets: Mandi[]; median_modal: number; low_modal: number; high_modal: number; road_factor: number; max_km: number; source: string; places: string };

export type Costs = { qty: number; rentPerKm: number; loadQ: number; commissionPct: number; loadingPerQ: number; returnTrip: boolean; maxKm: number };
export const DEFAULT_COSTS: Costs = { qty: 10, rentPerKm: 20, loadQ: 15, commissionPct: 4, loadingPerQ: 15, returnTrip: true, maxKm: 250 };

export type Net = { km: number; trips: number; gross: number; transport: number; commission: number; loading: number; takeHome: number; perQ: number };

/** Money for selling `qty` quintals at one mandi `km` road km away. Null without a distance or a quantity. */
export function netAt(price: number, km: number | null, c: Costs): Net | null {
  if (km == null || !(c.qty > 0) || !(price > 0)) return null;
  const trips = Math.ceil(c.qty / Math.max(c.loadQ, 0.1));
  const gross = price * c.qty;
  const transport = trips * km * (c.returnTrip ? 2 : 1) * Math.max(c.rentPerKm, 0);
  const commission = (gross * Math.max(c.commissionPct, 0)) / 100;
  const loading = Math.max(c.loadingPerQ, 0) * c.qty;
  const takeHome = gross - transport - commission - loading;
  return { km, trips, gross, transport, commission, loading, takeHome, perQ: takeHome / c.qty };
}

export type Ranked = Mandi & { key: string; net: Net | null };
export const mandiKey = (m: Pick<Mandi, "market" | "district" | "state">) => `${m.state}|${m.district}|${m.market}`;

/** Mandis with a known distance within reach, best take-home first; mandis without a distance after them. */
export function rankMandis(markets: Mandi[], c: Costs, km: Record<string, number> = {}): { ranked: Ranked[]; unknown: Ranked[] } {
  const all = markets.map((m) => {
    const key = mandiKey(m), d = km[key] ?? m.road_km;
    return { ...m, key, road_km: d, net: netAt(m.modal_price, d, c) };
  });
  const ranked = all.filter((m) => m.net && m.net.km <= c.maxKm).sort((a, b) => b.net!.takeHome - a.net!.takeHome);
  return { ranked, unknown: all.filter((m) => m.road_km == null) };
}

/** How much higher a farther mandi's price must be to beat a nearer one: the extra transport per quintal. */
export const extraPerQuintal = (near: Net, far: Net, c: Costs) => (far.transport - near.transport) / Math.max(c.qty, 0.1);
