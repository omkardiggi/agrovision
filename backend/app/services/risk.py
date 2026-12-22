"""Weather suitability for diseases, from published rules stored with their source in the knowledge base.

Suitability says that the weather favours a disease. It is not the probability that a crop is or will be infected.
"""
from __future__ import annotations

import numpy as np

HORIZONS = (3, 7, 14)
HIGH, MODERATE = 0.5, 0.2   # share of favourable days. A display convention of this application, not an epidemiological threshold.


def _hutton(days: list[dict], r: dict) -> list[bool]:
    """Both days of any two-day run that meets the criteria."""
    ok = [d["temp_min"] >= r["min_temp"] and d["humid_hours"] >= r["min_humid_hours"] for d in days]
    return [a and (i > 0 and ok[i - 1] or i + 1 < len(ok) and ok[i + 1]) for i, a in enumerate(ok)]


def _conditions(days, r):
    """Every condition present in the rule must hold on the same day."""
    return [r["temp_low"] <= d["temp_mean"] <= r["temp_high"] and d["humid_hours"] >= r.get("min_humid_hours", 0) and d["rainfall_mm"] >= r.get("min_rain_mm", 0)
            and d["humidity_mean"] >= r.get("min_mean_humidity", 0) and d["rainfall_mm"] <= r.get("max_rain_mm", float("inf")) for d in days]


def _wetness_table(days, r):
    """Rows of [upper temperature, hours of wetness needed]. Outside the table the day is not favourable."""
    def need(t):
        return next((h for top, h in r["table"] if t <= top), None) if t >= r.get("temp_low", 1) else None
    return [(h := need(d["temp_mean"])) is not None and d["humid_hours"] >= h for d in days]


RULES = {"two_day_period": _hutton, "conditions": _conditions, "wetness_table": _wetness_table}


def assess(rule: dict | None, days: list[dict], horizon: int) -> dict:
    """`days`: forecast days from today on. Unavailable when no sourced rule or too little weather data exists."""
    if not rule:
        return dict(suitability="unavailable", reason="no_weather_rule")
    d = days[:horizon]
    if len(d) < horizon:
        return dict(suitability="unavailable", reason="forecast_too_short", days_available=len(d))
    fav = RULES[rule["type"]](d, rule)
    share = sum(fav) / len(fav)
    return dict(suitability="high" if share >= HIGH else "moderate" if share >= MODERATE else "low", favourable_days=sum(fav), total_days=len(fav), days=[dict(day=x["day"], favourable=bool(f)) for x, f in zip(d, fav)],
                rule=rule, forecast_confidence="lower" if horizon > 7 else "normal")


def context(label: str, history: list[dict], treatments: list[dict], cycle: dict | None) -> dict:
    """Farm facts shown next to the weather result. They are never folded into a made-up probability."""
    seen = [h for h in history if h["label"] == label]
    return dict(previous_detections=len(seen), last_detected=str(max(h["captured_at"] for h in seen))[:10] if seen else None, treatments=[dict(date=str(t["applied_on"]), description=t["description"]) for t in treatments if t["label"] == label][:3],
                growth_stage=cycle and cycle.get("growth_stage"), plant_spacing_cm=cycle and cycle.get("plant_spacing_cm") and float(cycle["plant_spacing_cm"]))


# ------------------------------------------------------------------ spatial estimate
def utm_epsg(lon: float, lat: float) -> int:
    """The UTM zone of a point, so that distances on the risk map are in metres."""
    return (32600 if lat >= 0 else 32700) + min(60, int((lon + 180) // 6) + 1)


MIN_POINTS = 8
MIN_POSITIVE = 2


def idw_surface(xy: np.ndarray, v: np.ndarray, farm, cells: int = 40, power: float = 2.0) -> dict:
    """Inverse-distance-weighted share of diseased observations, with leave-one-out validation.

    Nothing is estimated beyond 1.5 x the median spacing between neighbouring observations; those cells stay "unobserved".
    """
    from shapely.geometry import Point
    from shapely.prepared import prep
    n = len(v)
    if n < MIN_POINTS or (v > 0).sum() < MIN_POSITIVE or (v > 0).all():
        return dict(available=False, reason="not_enough_observations", observations=n, positive=int((v > 0).sum()), required=MIN_POINTS, required_positive=MIN_POSITIVE)
    D = np.sqrt(((xy[:, None] - xy[None]) ** 2).sum(-1))
    np.fill_diagonal(D, np.inf)
    if len(np.unique(np.round(xy), axis=0)) < MIN_POINTS:
        return dict(available=False, reason="observations_too_close_together", observations=n, required=MIN_POINTS)
    reach = 1.5 * float(np.median(D.min(1)[D.min(1) > 1]))

    def est(d, vals):
        w = 1 / np.maximum(d, 1.0) ** power
        return float((w * vals).sum() / w.sum())
    loo = np.array([est(np.delete(D[i], i), np.delete(v, i)) for i in range(n)])
    rmse = float(np.sqrt(((loo - v) ** 2).mean()))
    base = float(np.sqrt(((np.array([np.delete(v, i).mean() for i in range(n)]) - v) ** 2).mean()))
    if rmse >= base:
        return dict(available=False, reason="no_spatial_pattern", observations=n, rmse=round(rmse, 3), baseline_rmse=round(base, 3))
    x0, y0, x1, y1 = farm.bounds
    step = max((x1 - x0) / cells, (y1 - y0) / cells, 5.0)
    inside, out = prep(farm), []
    for y in np.arange(y0 + step / 2, y1, step):
        for x in np.arange(x0 + step / 2, x1, step):
            if not inside.contains(Point(x, y)):
                continue
            d = np.hypot(xy[:, 0] - x, xy[:, 1] - y)
            near = float(d.min())
            out.append(dict(x=float(x), y=float(y), value=None if near > reach else round(est(d, v), 3), uncertainty=round(min(near / reach, 1.0), 2)))
    return dict(available=True, cell_size_m=step, cells=out, observations=n, rmse=round(rmse, 3), baseline_rmse=round(base, 3), reach_m=round(reach, 1))


def ml_forecast_status(labelled_days: int, seasons: int) -> dict:
    """Machine-learned forecasting needs real labelled outbreak histories. Until then this reports what is missing."""
    return dict(available=False, reason="insufficient_labelled_history", have=dict(labelled_observation_days=labelled_days, seasons=seasons), needed=dict(labelled_observation_days=300, seasons=3))
