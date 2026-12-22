"""The chat helper. Open to visitors who are not signed in: it reads no account data."""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

from ..ratelimit import hit
from ..services import chat

router = APIRouter(tags=["Chat"])


class Turn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    role: Literal["user", "assistant"]
    text: str = Field(max_length=4000)


class Question(BaseModel):
    model_config = ConfigDict(extra="forbid")
    message: str = Field(min_length=1, max_length=1000)
    lang: Literal["en", "hi", "kn"] = "en"
    history: list[Turn] = Field(default_factory=list, max_length=12)


@router.post("/chat")
def ask(body: Question, request: Request):
    """Answers as lines of JSON (application/x-ndjson), so that the website can show the words while the model writes them."""
    hit(f"chat:{request.client.host if request.client else 'unknown'}", 10)
    return StreamingResponse(chat.answer(body.message.strip(), body.lang, [t.model_dump() for t in body.history]), media_type="application/x-ndjson",
                             headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})


@router.get("/chat/status")
async def ai_status():
    return await chat.status()
