"""Source-checked disease information. A disease without an entry is reported as missing, never filled in by a model."""
from __future__ import annotations

import json
from functools import lru_cache

from sqlalchemy import Connection

from ..config import get_settings
from ..db import run

# Common names farmers use for crops in the taxonomy.
ALIASES = {"maize": "corn", "sweet_corn": "corn", "capsicum": "bell_pepper", "pepper": "bell_pepper", "sweet_pepper": "bell_pepper", "soyabean": "soybean", "paddy": "rice", "aubergine": "eggplant", "brinjal": "eggplant", "orange": "citrus", "lemon": "citrus", "grapes": "grape"}


def crop_key(name: str) -> str:
    k = "_".join(name.lower().replace("-", " ").split())
    return ALIASES.get(k, k)


LANGUAGES = ("hi", "kn")
TEXT_FIELDS = ("disease_name", "transmission", "environment")
LIST_FIELDS = ("symptoms", "cultural", "organic", "prevention")


def translation_problems(english: dict[str, dict], lang: str, t: dict) -> list[str]:
    """A translation must cover the same points as the English entry, so that nothing is left out or added."""
    out = []
    for i, tr in t.get("entries", {}).items():
        e = english.get(i)
        if not e:
            out.append(f"{lang}: {i} has no English entry")
            continue
        for f in set(tr) - set(TEXT_FIELDS + LIST_FIELDS + ("weather",)):
            out.append(f"{lang}: {i}.{f} is not a translatable field")
        for f in LIST_FIELDS:
            if f in tr and len(tr[f]) != len(e.get(f) or []):
                out.append(f"{lang}: {i}.{f} has {len(tr[f])} points, English has {len(e.get(f) or [])}")
        for f in TEXT_FIELDS + LIST_FIELDS:
            if e.get(f) and f not in tr:
                out.append(f"{lang}: {i}.{f} is missing")
        if "weather" in tr and not (e.get("weather_rule") or {}).get("text"):
            out.append(f"{lang}: {i}.weather has no English text")
    return out


def _translations(english: dict[str, dict]) -> dict[str, dict]:
    """The Hindi and Kannada files next to the English one. English stays the reviewed text; a missing file is no error."""
    base, out = get_settings().knowledge_path, {}
    for lang in LANGUAGES:
        p = base.with_name(f"{base.stem}.{lang}{base.suffix}")
        if p.exists():
            t = json.loads(p.read_text(encoding="utf-8"))
            if problems := translation_problems(english, lang, t):
                raise ValueError("; ".join(problems[:5]))
            out[lang] = t
    return out


@lru_cache
def _load() -> dict[str, dict]:
    d = json.loads(get_settings().knowledge_path.read_text(encoding="utf-8"))
    out = {}
    for e in d["entries"]:
        if not e.get("sources"):
            raise ValueError(f"Knowledge entry {e['id']} has no source")
        out[e["id"]] = e
    for lang, t in _translations(out).items():
        for i, tr in t["entries"].items():
            # the shared sentences (pesticide note, region) come from the file's "common" part
            out[i].setdefault("translations", {})[lang] = {**tr, "chemical": t["common"]["chemical"], "region": t["common"]["region"], "note": t["note"]}
    return out


def entry(label: str) -> dict | None:
    return _load().get(label)


def for_crop(crop: str) -> list[dict]:
    k = crop_key(crop)
    return [e for e in _load().values() if e["crop"] == k]


def all_entries() -> list[dict]:
    return list(_load().values())


def sync(c: Connection) -> int:
    """Mirrors the reviewed file into the database, so that reports and SQL users see the same text."""
    for e in _load().values():
        run(c, """insert into disease_knowledge (id, crop, disease_name, scientific_name, pathogen_type, content, sources, region, reviewed_on)
                  values (:id, :crop, :disease_name, :scientific_name, :pathogen_type, cast(:content as jsonb), cast(:sources as jsonb), :region, :reviewed_on)
                  on conflict (id) do update set crop = excluded.crop, disease_name = excluded.disease_name, scientific_name = excluded.scientific_name, pathogen_type = excluded.pathogen_type,
                    content = excluded.content, sources = excluded.sources, region = excluded.region, reviewed_on = excluded.reviewed_on""",
            content=json.dumps(e), sources=json.dumps(e["sources"]), **{k: e.get(k) for k in ("id", "crop", "disease_name", "scientific_name", "pathogen_type", "region", "reviewed_on")})
    return len(_load())
