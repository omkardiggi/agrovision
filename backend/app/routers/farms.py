"""Profile, farms, boundaries, crop cycles and treatments."""
from __future__ import annotations

import json
from datetime import date
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Query
from pydantic import BaseModel, ConfigDict, Field, model_validator
from shapely.geometry import shape
from shapely.validation import explain_validity

from ..auth import Conn, User
from ..db import one, rows, run, service_conn
from ..errors import AppError, not_found
from ..services import aadhaar, weather

router = APIRouter(tags=["Farms"])
Text = Annotated[str, Field(min_length=1, max_length=120)]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Boundary(Strict):
    type: Literal["Polygon"]
    coordinates: list[list[tuple[float, float]]] = Field(min_length=1, max_length=5)

    @model_validator(mode="after")
    def _valid(self):
        if sum(map(len, self.coordinates)) > 2000:
            raise ValueError("The boundary has too many points")
        if any(len(r) < 4 or r[0] != r[-1] for r in self.coordinates):
            raise ValueError("The boundary needs at least three corners and must be closed")
        if any(not (-180 <= x <= 180 and -85 <= y <= 85) for r in self.coordinates for x, y in r):
            raise ValueError("Coordinates must be longitude and latitude in degrees")
        g = shape(self.model_dump())
        if not g.is_valid:
            raise ValueError(f"The boundary crosses itself ({explain_validity(g)})")
        return self


class FarmIn(Strict):
    name: Text
    village: Text | None = None
    district: Text | None = None
    state: Text | None = None
    notes: str | None = Field(None, max_length=2000)


class FarmCreate(FarmIn):
    boundary: Boundary


class CycleIn(Strict):
    crop: str = Field(min_length=1, max_length=60)
    variety: Text | None = None
    planting_date: date
    expected_harvest_date: date | None = None
    growth_stage: Literal["seedling", "vegetative", "flowering", "fruiting", "maturity"] | None = None
    plant_spacing_cm: float | None = Field(None, gt=0, le=5000)
    row_spacing_cm: float | None = Field(None, gt=0, le=5000)
    status: Literal["active", "harvested", "abandoned"] = "active"


class ProfileIn(Strict):
    full_name: str | None = Field(None, max_length=120)
    phone: str | None = Field(None, pattern=r"^\+?[0-9 ()-]{6,20}$")
    preferred_language: Literal["en", "hi", "kn"] = "en"


class TreatmentIn(Strict):
    crop_cycle_id: UUID | None = None
    label: str | None = Field(None, max_length=80)
    description: str = Field(min_length=1, max_length=500)
    applied_on: date
    cost: float = Field(0, ge=0, le=1e10)


FARM = """select f.*, b.id as boundary_id, b.area_m2, st_asgeojson(b.geom, 7)::jsonb as boundary, st_x(st_centroid(b.geom)) as lon, st_y(st_centroid(b.geom)) as lat,
                 (select to_jsonb(c) from crop_cycles c where c.farm_id = f.id and c.status = 'active' order by c.planting_date desc limit 1) as active_cycle
          from farms f join farm_boundaries b on b.farm_id = f.id and b.is_current"""


def get_farm(c, farm_id) -> dict:
    """404 for another user's farm as well, because row-level security hides it."""
    f = one(c, FARM + " where f.id = :i", i=str(farm_id))
    if not f:
        raise not_found("Farm")
    return f


def _save_boundary(c, farm_id, b: Boundary) -> None:
    run(c, "update farm_boundaries set is_current = false where farm_id = :f and is_current", f=str(farm_id))
    area = one(c, "select st_area(st_setsrid(st_geomfromgeojson(:g), 4326)::geography) as a", g=json.dumps(b.model_dump()))["a"]
    if not 100 <= area <= 5e7:
        raise AppError(422, "boundary_area", "A farm must be between 100 square metres and 5,000 hectares", {"area_m2": area})
    run(c, "insert into farm_boundaries (farm_id, geom) values (:f, st_setsrid(st_geomfromgeojson(:g), 4326))", f=str(farm_id), g=json.dumps(b.model_dump()))


@router.get("/me")
def me(c: Conn, user: User):
    p = one(c, "select id, full_name, phone, preferred_language, created_at from profiles where id = :u", u=user)
    if not p:
        raise not_found("Profile")
    with service_conn() as sc:
        p["aadhaar"] = aadhaar.status(sc, user)
    return p


@router.put("/me")
def update_me(body: ProfileIn, c: Conn, user: User):
    run(c, "update profiles set full_name = :full_name, phone = :phone, preferred_language = :preferred_language where id = :u", u=user, **body.model_dump())
    return me(c, user)


@router.get("/geocode")
def geocode(user: User, q: Annotated[str, Query(min_length=2, max_length=100)], lang: str = "en"):
    """Place search. Only the typed text is sent to the geocoding service."""
    return weather.geocode(q, lang)


@router.get("/farms")
def list_farms(c: Conn):
    return rows(c, FARM + " order by f.created_at")


@router.post("/farms", status_code=201)
def create_farm(body: FarmCreate, c: Conn, user: User):
    fid = one(c, "insert into farms (owner_id, name, village, district, state, notes) values (:u, :name, :village, :district, :state, :notes) returning id", u=user, **body.model_dump(exclude={"boundary"}))["id"]
    _save_boundary(c, fid, body.boundary)
    return get_farm(c, fid)


@router.get("/farms/{farm_id}")
def read_farm(farm_id: UUID, c: Conn):
    return get_farm(c, farm_id)


@router.put("/farms/{farm_id}")
def update_farm(farm_id: UUID, body: FarmIn, c: Conn):
    get_farm(c, farm_id)
    run(c, "update farms set name = :name, village = :village, district = :district, state = :state, notes = :notes where id = :i", i=str(farm_id), **body.model_dump())
    return get_farm(c, farm_id)


@router.put("/farms/{farm_id}/boundary")
def update_boundary(farm_id: UUID, body: Boundary, c: Conn):
    """Older boundaries are kept so that earlier results stay linked to the shape they were computed for."""
    get_farm(c, farm_id)
    _save_boundary(c, farm_id, body)
    return get_farm(c, farm_id)


@router.delete("/farms/{farm_id}", status_code=204)
def delete_farm(farm_id: UUID, c: Conn):
    get_farm(c, farm_id)
    run(c, "delete from farms where id = :i", i=str(farm_id))


@router.get("/farms/{farm_id}/cycles")
def list_cycles(farm_id: UUID, c: Conn):
    get_farm(c, farm_id)
    return rows(c, "select * from crop_cycles where farm_id = :f order by planting_date desc", f=str(farm_id))


@router.post("/farms/{farm_id}/cycles", status_code=201)
def create_cycle(farm_id: UUID, body: CycleIn, c: Conn):
    get_farm(c, farm_id)
    return one(c, """insert into crop_cycles (farm_id, crop, variety, planting_date, expected_harvest_date, growth_stage, plant_spacing_cm, row_spacing_cm, status)
                     values (:f, :crop, :variety, :planting_date, :expected_harvest_date, :growth_stage, :plant_spacing_cm, :row_spacing_cm, :status) returning *""", f=str(farm_id), **body.model_dump())


@router.put("/farms/{farm_id}/cycles/{cycle_id}")
def update_cycle(farm_id: UUID, cycle_id: UUID, body: CycleIn, c: Conn):
    r = one(c, """update crop_cycles set crop = :crop, variety = :variety, planting_date = :planting_date, expected_harvest_date = :expected_harvest_date, growth_stage = :growth_stage,
                  plant_spacing_cm = :plant_spacing_cm, row_spacing_cm = :row_spacing_cm, status = :status where id = :i and farm_id = :f returning *""", i=str(cycle_id), f=str(farm_id), **body.model_dump())
    if not r:
        raise not_found("Crop")
    return r


@router.delete("/farms/{farm_id}/cycles/{cycle_id}", status_code=204)
def delete_cycle(farm_id: UUID, cycle_id: UUID, c: Conn):
    if not run(c, "delete from crop_cycles where id = :i and farm_id = :f", i=str(cycle_id), f=str(farm_id)):
        raise not_found("Crop")


@router.get("/farms/{farm_id}/treatments")
def list_treatments(farm_id: UUID, c: Conn):
    get_farm(c, farm_id)
    return rows(c, "select * from treatments where farm_id = :f order by applied_on desc", f=str(farm_id))


@router.post("/farms/{farm_id}/treatments", status_code=201)
def create_treatment(farm_id: UUID, body: TreatmentIn, c: Conn):
    get_farm(c, farm_id)
    d = body.model_dump()
    d["crop_cycle_id"] = str(d["crop_cycle_id"]) if d["crop_cycle_id"] else None
    return one(c, "insert into treatments (farm_id, crop_cycle_id, label, description, applied_on, cost) values (:f, cast(:crop_cycle_id as uuid), :label, :description, :applied_on, :cost) returning *", f=str(farm_id), **d)


@router.delete("/farms/{farm_id}/treatments/{tid}", status_code=204)
def delete_treatment(farm_id: UUID, tid: UUID, c: Conn):
    if not run(c, "delete from treatments where id = :i and farm_id = :f", i=str(tid), f=str(farm_id)):
        raise not_found("Treatment")
