"""Farm economics. Plain formulas on farmer-entered values; nothing here is a prediction."""
from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field

FORMULAS = {
    "expected_yield_kg": "expected yield per hectare x area",
    "revenue": "yield x selling price",
    "production_cost": "seed + fertilizer + labour + irrigation + treatment + other",
    "profit": "revenue - production cost",
    "break_even_price": "production cost / yield",
    "break_even_yield_kg": "production cost / selling price",
    "cost_per_kg": "production cost / yield",
    "loss_untreated_kg": "yield x assumed yield loss without treatment",
    "loss_treated_kg": "yield x assumed loss x (1 - assumed treatment effectiveness)",
    "treatment_net_benefit": "(loss avoided x price) - treatment cost",
}


class PlanInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    area_ha: float = Field(gt=0, le=10000)
    yield_kg_per_ha: float = Field(ge=0, le=500000)
    price_per_kg: float = Field(ge=0, le=100000)
    seed: float = Field(0, ge=0, le=1e10)
    fertilizer: float = Field(0, ge=0, le=1e10)
    labour: float = Field(0, ge=0, le=1e10)
    irrigation: float = Field(0, ge=0, le=1e10)
    treatment: float = Field(0, ge=0, le=1e10)
    other: float = Field(0, ge=0, le=1e10)
    assumed_loss_percent: float = Field(0, ge=0, le=100, description="Yield loss if the disease is left untreated. The farmer's or adviser's assumption.")
    assumed_effectiveness_percent: float = Field(0, ge=0, le=100, description="Share of that loss which treatment prevents. Also an assumption.")


def _div(a: float, b: float) -> float | None:
    return round(a / b, 2) if b > 0 else None


def _scenario(kg: float, price: float, cost: float) -> dict:
    return dict(yield_kg=round(kg, 1), revenue=round(kg * price, 2), production_cost=round(cost, 2), profit=round(kg * price - cost, 2), cost_per_kg=_div(cost, kg), break_even_price=_div(cost, kg))


def calculate(p: PlanInput) -> dict:
    kg = p.area_ha * p.yield_kg_per_ha
    base = p.seed + p.fertilizer + p.labour + p.irrigation + p.other
    loss, eff = p.assumed_loss_percent / 100, p.assumed_effectiveness_percent / 100
    treated_kg, untreated_kg = kg * (1 - loss * (1 - eff)), kg * (1 - loss)
    avoided = treated_kg - untreated_kg
    scen = {"no_disease": _scenario(kg, p.price_per_kg, base + p.treatment), "disease_treated": _scenario(treated_kg, p.price_per_kg, base + p.treatment), "disease_untreated": _scenario(untreated_kg, p.price_per_kg, base)}
    return dict(expected=scen["no_disease"], scenarios=scen, break_even_yield_kg=_div(base + p.treatment, p.price_per_kg),
                treatment=dict(cost=round(p.treatment, 2), loss_avoided_kg=round(avoided, 1), value_of_loss_avoided=round(avoided * p.price_per_kg, 2), net_benefit=round(avoided * p.price_per_kg - p.treatment, 2),
                               break_even_effectiveness_percent=round(100 * p.treatment / (kg * loss * p.price_per_kg), 1) if kg * loss * p.price_per_kg > 0 else None),
                costs={k: getattr(p, k) for k in ("seed", "fertilizer", "labour", "irrigation", "treatment", "other")}, formulas=FORMULAS,
                note="Yield loss and treatment effectiveness are your assumptions. They are not derived from leaf damage in photos.")
