"""The helper in the corner of the website.

A question that names a disease of the knowledge base is answered with that source-checked entry, in the reader's language.
Every other question goes to a language model that runs on this server through Ollama (no outside service). Its answers
are marked in the website as AI text that can be wrong, and it is told never to name pesticides or doses.
"""
from __future__ import annotations

import asyncio
import json
import re
import threading
from collections.abc import AsyncIterator

import httpx

from ..config import get_settings
from . import knowledge

LANG_NAMES = {"en": "English", "hi": "Hindi (Devanagari script)", "kn": "Kannada (Kannada script)"}
LANG_RULES = {
    "kn": ["Use only Kannada words in Kannada script, never Telugu script or English words."],
}

# Names farmers type for the crops of the knowledge base, besides the English ones and knowledge.ALIASES.
CROP_WORDS = {
    "apple": ["सेब", "ಸೇಬು", "ಸೇಬಿನ"],
    "bell_pepper": ["bell pepper", "capsicum", "शिमला मिर्च", "ಶಿಮ್ಲಾ ಮೆಣಸಿನಕಾಯಿ", "ದೊಣ್ಣೆ ಮೆಣಸಿನಕಾಯಿ", "ದೊಣ್ಣೆ ಮೆಣಸು"],
    "corn": ["maize", "makka", "मक्का", "ಮೆಕ್ಕೆಜೋಳ", "ಮೆಕ್ಕೆ ಜೋಳ"],
    "grape": ["grapes", "अंगूर", "ದ್ರಾಕ್ಷಿ"],
    "potato": ["aloo", "आलू", "ಆಲೂಗಡ್ಡೆ"],
    "squash": ["pumpkin", "कद्दू", "ಕುಂಬಳ"],
    "tomato": ["tamatar", "टमाटर", "ಟೊಮೆಟೊ", "ಟೊಮ್ಯಾಟೊ", "ಟೊಮೇಟೊ"],
}
_PUNCT = re.compile(r"[\s.,!?;:()\"'“”‘’\-–—/।|]+")

# One answer at a time: on a computer without a graphics card the model uses every processor core.
_busy = asyncio.Semaphore(1)


def _norm(s: str) -> str:
    return " " + _PUNCT.sub(" ", s.lower()).strip() + " "


def _found(name: str, text: str) -> bool:
    """English names must stand as whole words. Hindi and Kannada attach endings to words, so any occurrence counts."""
    n = _norm(name).strip()
    if not n:
        return False
    return f" {n} " in text if n.isascii() else n in text


def _names(e: dict) -> list[str]:
    """The disease name in every language, with the parts in and outside brackets as separate names."""
    out = [e["disease_name"], e["id"].split("__", 1)[1].replace("_", " ")]
    for t in (e.get("translations") or {}).values():
        out += [p for p in re.split(r"[()]", t.get("disease_name", "")) if p.strip()]
    return [n for n in out if len(_norm(n).strip()) >= 3]


def _crop_names(crop: str) -> list[str]:
    return [crop.replace("_", " ")] + [a.replace("_", " ") for a, c in knowledge.ALIASES.items() if c == crop] + CROP_WORDS.get(crop, [])


def crops_in(message: str) -> list[str]:
    text = _norm(message)
    return sorted({e["crop"] for e in knowledge.all_entries() if any(_found(n, text) for n in _crop_names(e["crop"]))})


def find_diseases(message: str, limit: int = 2) -> list[dict]:
    """Knowledge entries whose disease the message names. A named crop decides between diseases of the same name."""
    text = _norm(message)
    named = [e for e in knowledge.all_entries() if any(_found(n, text) for n in _names(e))]
    crops = set(crops_in(message))
    if crops and any(e["crop"] in crops for e in named):
        named = [e for e in named if e["crop"] in crops]
    return named[:limit]


# The same opening text for every question, so that Ollama can reuse its work on it (prompt caching) and start answering sooner.
BASE_PROMPT = (
    "You are the farm helper of AgroVision, a website for farmers in India. Answer in at most 3 short, simple sentences. "
    "Never name a pesticide product or dose; for spraying questions say to follow the label and ask the local Krishi Vigyan Kendra. If unsure, say so; never invent facts or prices. "
    "Only for a sick plant, suggest a close photo of a sick leaf in 'AI Crop Scan'. Other pages: Disease & Risk, Yield & Profit, Sell (mandi prices), My Farm. "
    "Help only with farming and this website."
)


def system_prompt(lang: str) -> str:
    # Small models drift into Telugu script or other languages when writing Kannada (tested with gemma3:4b on 22 Dec 2026).
    return " ".join([BASE_PROMPT, f"Always reply in {LANG_NAMES[lang]}.", *LANG_RULES.get(lang, [])])


def crop_notes(crops: list[str]) -> str:
    """The library's diseases of the crops in the conversation, added to the question so that the opening text stays the same."""
    out = []
    for crop in crops:
        es = knowledge.for_crop(crop)
        if es:
            out.append(f"Checked disease information in this website for {crop.replace('_', ' ')}: " + "; ".join(f"{e['disease_name']} ({e['symptoms'][0]})" for e in es if e.get("symptoms")))
    return "\n".join(out)


def _body(model: str, messages: list[dict], max_tokens: int) -> dict:
    # keep_alive -1: the model stays in memory, so no question waits 15 to 20 seconds for it to load again
    return {"model": model, "messages": messages, "stream": True, "keep_alive": -1, "options": {"temperature": 0.3, "num_predict": max_tokens, "num_ctx": 2048}}


def warm_up() -> None:
    """Loads the model and reads the opening text once when the API starts, so that the first farmer does not wait for it."""
    s = get_settings()
    if not s.chat_model:
        return

    def run():
        try:
            body = {**_body(s.chat_model, [{"role": "system", "content": system_prompt("en")}, {"role": "user", "content": "Hello"}], 1), "stream": False}
            httpx.post(f"{s.chat_ai_url.rstrip('/')}/api/chat", json=body, timeout=180)
        except httpx.HTTPError:
            pass  # the chat window says when the model is not running
    threading.Thread(target=run, daemon=True, name="agrovision-chat-warmup").start()


def _line(**d) -> bytes:
    return (json.dumps(d, ensure_ascii=False) + "\n").encode()


async def answer(message: str, lang: str, history: list[dict]) -> AsyncIterator[bytes]:
    """Lines of JSON: {"type": "knowledge", "entries": [...]}, or {"type": "token", "text": ...} pieces, then {"type": "done"}.
    {"type": "error", "code": ...} ends the answer when the model is not available."""
    entries = find_diseases(message)
    if entries:
        yield _line(type="knowledge", entries=entries)
        yield _line(type="done")
        return
    s = get_settings()
    if not s.chat_model:
        yield _line(type="error", code="ai_off")
        return
    notes = crop_notes(crops_in(" ".join([m["text"] for m in history if m["role"] == "user"] + [message])))
    messages = [{"role": "system", "content": system_prompt(lang)}] + [{"role": m["role"], "content": m["text"]} for m in history[-6:]]
    messages.append({"role": "user", "content": f"{message}\n\n({notes})" if notes else message})
    body = _body(s.chat_model, messages, s.chat_max_tokens)
    async with _busy:
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(s.chat_timeout_seconds, connect=3)) as c, c.stream("POST", f"{s.chat_ai_url.rstrip('/')}/api/chat", json=body) as r:
                if r.status_code == 404:
                    yield _line(type="error", code="ai_missing")
                    return
                r.raise_for_status()
                async for raw in r.aiter_lines():
                    if not raw.strip():
                        continue
                    d = json.loads(raw)
                    if text := (d.get("message") or {}).get("content"):
                        yield _line(type="token", text=text)
                    if d.get("done"):
                        break
        except (httpx.ConnectError, httpx.ConnectTimeout):
            yield _line(type="error", code="ai_offline")
            return
        except httpx.HTTPError:
            yield _line(type="error", code="ai_failed")
            return
    yield _line(type="done")


async def status() -> dict:
    """Whether the model answers, for the note in the chat window."""
    s = get_settings()
    if not s.chat_model:
        return {"ai": "off", "model": None}
    try:
        async with httpx.AsyncClient(timeout=3) as c:
            r = await c.get(f"{s.chat_ai_url.rstrip('/')}/api/tags")
            r.raise_for_status()
            names = {m["name"] for m in r.json().get("models", [])}
    except (httpx.HTTPError, ValueError):
        return {"ai": "offline", "model": s.chat_model}
    want = s.chat_model if ":" in s.chat_model else s.chat_model + ":latest"
    return {"ai": "ready" if want in names else "missing", "model": s.chat_model}
