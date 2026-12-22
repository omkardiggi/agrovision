/** Small facts shown on the dashboard, farm, risk and profit pages. All are worked out from data the farmer already gave. */
import type { Polygon } from "geojson";
import type { WeatherDay } from "./types";

export const STAGES = ["seedling", "vegetative", "flowering", "fruiting", "maturity"] as const;
const DAY = 86_400_000;
const at = (d: string) => new Date(d.length === 10 ? d + "T12:00:00" : d).getTime();

/** Days since planting and, when a harvest date was given, how far the season is. */
export function season(planted: string | null | undefined, harvest: string | null | undefined, today = new Date()) {
  if (!planted) return null;
  const now = today.getTime(), start = at(planted);
  const days = Math.max(0, Math.floor((now - start) / DAY));
  if (!harvest) return { days, total: null, left: null, pct: null };
  const total = Math.max(1, Math.round((at(harvest) - start) / DAY));
  const left = Math.ceil((at(harvest) - now) / DAY);
  return { days, total, left, pct: Math.min(100, Math.max(0, (days / total) * 100)) };
}

/** Karnataka land records count in acres and guntas: 1 acre = 40 guntas. */
export const guntas = (m2: number) => m2 / 101.17141056;

/** Length of the farm boundary in metres, on a sphere. */
export function perimeter(b: Polygon | null | undefined): number {
  const r = b?.coordinates?.[0];
  if (!r || r.length < 2) return 0;
  const R = 6371008.8, rad = Math.PI / 180;
  let s = 0;
  for (let i = 1; i < r.length; i++) {
    const [x1, y1] = r[i - 1], [x2, y2] = r[i];
    const a = Math.sin(((y2 - y1) * rad) / 2) ** 2 + Math.cos(y1 * rad) * Math.cos(y2 * rad) * Math.sin(((x2 - x1) * rad) / 2) ** 2;
    s += 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
  }
  return s;
}

/** Plants that fit at the given spacing: field area / (plant spacing x row spacing). */
export function plants(m2: number, plantCm: number | string | null, rowCm: number | string | null): number | null {
  const p = Number(plantCm), r = Number(rowCm);
  return p > 0 && r > 0 ? Math.round(m2 / ((p / 100) * (r / 100))) : null;
}

/** A day is fine for spraying when almost no rain is forecast and the wind stays light. */
export const sprayDay = (d: WeatherDay) => d.rainfall_mm < 1 && (d.wind_speed_max == null || d.wind_speed_max <= 15);

/** Totals for the coming days of the forecast. */
export function outlook(days: WeatherDay[], today: string, n = 7) {
  const a = days.filter((d) => d.day >= today).slice(0, n);
  if (!a.length) return null;
  return {
    days: a.length,
    rain: a.reduce((s, d) => s + d.rainfall_mm, 0),
    rainyDays: a.filter((d) => d.rainfall_mm >= 1).length,
    wetHours: a.reduce((s, d) => s + d.humid_hours, 0),
    tMin: Math.min(...a.map((d) => d.temp_min)),
    tMax: Math.max(...a.map((d) => d.temp_max)),
    windMax: Math.max(0, ...a.map((d) => d.wind_speed_max ?? 0)),
    sprayDays: a.filter(sprayDay).length,
  };
}
