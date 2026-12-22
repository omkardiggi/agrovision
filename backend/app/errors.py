"""Every API error has the same shape: {"error": {"code", "message", "details"}}."""
import logging

from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import DBAPIError, IntegrityError, OperationalError
from starlette.exceptions import HTTPException

log = logging.getLogger("agrovision.errors")


class AppError(Exception):
    def __init__(self, status: int, code: str, message: str, details=None):
        super().__init__(message)
        self.status, self.code, self.message, self.details = status, code, message, details


def not_configured(what: str, how: str) -> AppError:
    return AppError(503, "not_configured", f"{what} is not configured. {how}", {"component": what})


def not_found(what: str) -> AppError:
    return AppError(404, "not_found", f"{what} was not found")


class UpstreamError(AppError):
    def __init__(self, service: str, reason: str):
        super().__init__(502, "upstream_unavailable", f"{service} is not available right now. {reason}", {"service": service})


def body(code, message, details=None):
    return {"error": {"code": code, "message": message, "details": jsonable_encoder(details)}}


def install(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def _app(_: Request, e: AppError):
        return JSONResponse(body(e.code, e.message, e.details), e.status)

    @app.exception_handler(RequestValidationError)
    async def _val(_: Request, e: RequestValidationError):
        return JSONResponse(body("validation_error", "Some fields are not valid", [{"field": ".".join(map(str, x["loc"][1:])), "message": x["msg"]} for x in e.errors()]), 422)

    @app.exception_handler(HTTPException)
    async def _http(_: Request, e: HTTPException):
        return JSONResponse(body("http_error", str(e.detail)), e.status_code, headers=e.headers)

    @app.exception_handler(IntegrityError)
    async def _integrity(_: Request, e: IntegrityError):
        log.warning("integrity error: %s", e.orig)
        return JSONResponse(body("conflict", "The data breaks a rule of the database, for example a value out of range or a link to another farm"), 409)

    @app.exception_handler(OperationalError)
    async def _op(_: Request, e: OperationalError):
        if getattr(e.orig, "sqlstate", "") == "53400":  # raised by private.limit_jobs
            return JSONResponse(body("rate_limited", "Too many tasks are waiting. Please wait until some have finished."), 429)
        log.error("database unavailable: %s", e.orig)
        return JSONResponse(body("database_unavailable", "The database cannot be reached"), 503)

    @app.exception_handler(DBAPIError)
    async def _db(_: Request, e: DBAPIError):
        if getattr(e.orig, "sqlstate", "") == "42501":
            return JSONResponse(body("forbidden", "You do not have access to this record"), 403)
        log.exception("database error", exc_info=e)
        return JSONResponse(body("internal_error", "Something went wrong on the server"), 500)

    @app.exception_handler(Exception)
    async def _any(_: Request, e: Exception):
        log.exception("unhandled error", exc_info=e)
        return JSONResponse(body("internal_error", "Something went wrong on the server"), 500)
