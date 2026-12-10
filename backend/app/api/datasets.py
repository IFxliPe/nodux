"""Dataset upload, validation and analysis.

The upload is processed in memory and discarded: nothing is stored yet
(persistence is Milestone 8). To change the column mapping or the filters,
the client sends the same file again with the matching form fields.
The export endpoint runs the same analysis and returns it as a CSV report.
"""

import json
import re
from dataclasses import dataclass
from datetime import UTC, date, datetime
from pathlib import PurePath
from typing import Annotated

from fastapi import APIRouter, Depends, Request
from fastapi.responses import Response
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile

from app.core.config import Settings, get_settings
from app.core.errors import AppError
from app.schemas.ask import AskQuery, QueryDraft, QueryResponse
from app.schemas.dashboard import DashboardPack
from app.schemas.datasets import DatasetValidationResponse
from app.schemas.errors import ErrorResponse
from app.schemas.explore import ExploreResponse, ProfileResponse
from app.schemas.metrics import AnalysisFilters, DatasetAnalysisResponse
from app.services.ask_parser import MAX_QUESTION_CHARS, ask_columns, parse_question
from app.services.ask_query import describe_query, execute_query
from app.services.csv_validation import UploadLimits, validate_dataset
from app.services.dashboard_pack import build_pack
from app.services.explore import explore_dataset
from app.services.explore_report import EXPORT_LOCALES, build_explore_csv, explore_report_filename
from app.services.filters import apply_filters, parse_filters
from app.services.metrics import analyze_dataset
from app.services.profiling import build_profile
from app.services.tabular import TableLimits, load_table
from app.services.typing_rules import KINDS, ColumnKind, type_table
from app.services.report import build_summary_csv, report_filename

router = APIRouter(tags=["datasets"])

# Browsers and operating systems label CSV files inconsistently
# (Excel on Windows sends application/vnd.ms-excel), so the extension and the
# content checks in the service are what really decide.
ALLOWED_PART_TYPES = {
    "",
    "text/csv",
    "application/csv",
    "text/plain",
    "application/vnd.ms-excel",
    "application/octet-stream",
}
XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
ALLOWED_XLSX_PART_TYPES = {"", "application/octet-stream", XLSX_MIME}
MAX_OVERRIDES = 200
# Room for the multipart boundaries and the small "mapping" field.
FORM_OVERHEAD_BYTES = 64 * 1024
MAX_FILENAME_LENGTH = 255
MAX_FILTER_CATEGORIES = 200
_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
FORM_FIELDS = ("mapping", "date_from", "date_to", "categories", "sheet", "overrides", "filters", "text", "query", "locale")

_ERRORS = {status: {"model": ErrorResponse} for status in (400, 413, 415, 422)}


def _parse_mapping(value: str) -> dict[str, str | None]:
    try:
        data = json.loads(value)
    except json.JSONDecodeError:
        raise AppError(422, "invalid_mapping", "The mapping is not valid JSON.") from None
    if not isinstance(data, dict) or not all(
        isinstance(k, str) and (v is None or isinstance(v, str)) for k, v in data.items()
    ):
        raise AppError(
            422, "invalid_mapping",
            "The mapping must be an object of field name to column name (or null).",
        )
    return data


def _parse_date(name: str, value: str | None) -> date | None:
    if not value:
        return None
    try:
        if not _DATE_RE.match(value):
            raise ValueError
        return date.fromisoformat(value)
    except ValueError:
        raise AppError(422, "invalid_filter", f"{name} must be a date in YYYY-MM-DD format.") from None


def _parse_categories(value: str | None) -> list[str]:
    if not value:
        return []
    try:
        data = json.loads(value)
    except json.JSONDecodeError:
        raise AppError(422, "invalid_filter", "categories is not valid JSON.") from None
    if not isinstance(data, list) or not all(isinstance(item, str) for item in data):
        raise AppError(422, "invalid_filter", "categories must be a list of category names.")
    if len(data) > MAX_FILTER_CATEGORIES:
        raise AppError(422, "invalid_filter", f"Select at most {MAX_FILTER_CATEGORIES} categories.")
    return sorted({item.strip() for item in data if item.strip()})


@dataclass(frozen=True)
class _Upload:
    raw: bytes
    filename: str
    fields: dict[str, str]


async def _read_upload(request: Request, settings: Settings, extensions: tuple[str, ...] = (".csv",)) -> _Upload:
    """Read the multipart form: one file plus the small text fields.

    The sales endpoints accept .csv only; the generic explorer also .xlsx.
    """
    if not request.headers.get("content-type", "").startswith("multipart/form-data"):
        raise AppError(
            415, "unsupported_media_type",
            "Send the file as multipart/form-data in a field named 'file'.",
        )
    declared = request.headers.get("content-length", "")
    too_large = AppError(
        413, "file_too_large",
        f"The file is larger than the {settings.upload_max_bytes // (1024 * 1024)} MB limit.",
    )
    # Reject early, before reading the body, when the size is declared.
    if declared.isdigit() and int(declared) > settings.upload_max_bytes + FORM_OVERHEAD_BYTES:
        raise too_large

    async with request.form(
        max_files=1, max_fields=len(FORM_FIELDS), max_part_size=FORM_OVERHEAD_BYTES,
    ) as form:
        upload = form.get("file")
        if not isinstance(upload, UploadFile):
            raise AppError(422, "missing_file", "No file was sent. Choose a CSV file to upload.")
        filename = PurePath(upload.filename or "").name[:MAX_FILENAME_LENGTH]
        extension = PurePath(filename.lower()).suffix
        if extension not in extensions:
            if extensions == (".csv",):
                message = "Only .csv files are supported. In Excel, use 'Save as' and choose 'CSV UTF-8'."
            else:
                message = f"Only {' and '.join(extensions)} files are supported."
            raise AppError(415, "unsupported_file_type", message)
        part_type = (upload.content_type or "").split(";")[0].strip().lower()
        allowed = ALLOWED_XLSX_PART_TYPES if extension == ".xlsx" else ALLOWED_PART_TYPES
        if part_type not in allowed:
            raise AppError(415, "unsupported_file_type", f"The file type does not match its {extension} name.")

        raw = await upload.read(settings.upload_max_bytes + 1)
        if len(raw) > settings.upload_max_bytes:
            raise too_large

        fields = {name: value for name in FORM_FIELDS if isinstance(value := form.get(name), str)}
    return _Upload(raw=raw, filename=filename, fields=fields)


def _limits(settings: Settings) -> UploadLimits:
    return UploadLimits(
        max_bytes=settings.upload_max_bytes,
        max_rows=settings.upload_max_rows,
        max_columns=settings.upload_max_columns,
    )


def _table_limits(settings: Settings) -> TableLimits:
    return TableLimits(
        max_bytes=settings.upload_max_bytes,
        max_rows=settings.upload_max_rows,
        max_columns=settings.explore_max_columns,
        max_cells=settings.explore_max_cells,
        max_xlsx_cells=settings.explore_max_xlsx_cells,
    )


def _overrides(upload: _Upload) -> dict[str, ColumnKind] | None:
    value = upload.fields.get("overrides")
    if not value:
        return None
    try:
        data = json.loads(value)
    except json.JSONDecodeError:
        raise AppError(422, "invalid_overrides", "The type overrides are not valid JSON.") from None
    if not isinstance(data, dict) or not all(isinstance(k, str) and isinstance(v, str) for k, v in data.items()):
        raise AppError(422, "invalid_overrides", "Type overrides must be an object of column name to type.")
    if len(data) > MAX_OVERRIDES:
        raise AppError(422, "invalid_overrides", f"Send at most {MAX_OVERRIDES} type overrides.")
    unknown = sorted({kind for kind in data.values() if kind not in KINDS})
    if unknown:
        raise AppError(
            422, "invalid_overrides",
            f"Unknown column types: {', '.join(unknown[:5])}. Use one of: {', '.join(sorted(KINDS))}.",
        )
    return data


def _sheet(upload: _Upload) -> str | None:
    return upload.fields.get("sheet") or None


def _mapping(upload: _Upload) -> dict[str, str | None] | None:
    value = upload.fields.get("mapping")
    return _parse_mapping(value) if value is not None else None


def _filters(upload: _Upload) -> AnalysisFilters:
    return AnalysisFilters(
        date_from=_parse_date("date_from", upload.fields.get("date_from")),
        date_to=_parse_date("date_to", upload.fields.get("date_to")),
        categories=_parse_categories(upload.fields.get("categories")),
    )


@router.post(
    "/datasets/validate",
    response_model=DatasetValidationResponse,
    responses=_ERRORS,
    summary="Validate a CSV file and report its quality",
)
async def validate_upload(
    request: Request,
    settings: Annotated[Settings, Depends(get_settings)],
) -> DatasetValidationResponse:
    upload = await _read_upload(request, settings)
    # Parsing is CPU work; keep it off the event loop.
    return await run_in_threadpool(
        validate_dataset, upload.raw, upload.filename, _limits(settings), _mapping(upload),
    )


@router.post(
    "/datasets/analyze",
    response_model=DatasetAnalysisResponse,
    responses=_ERRORS,
    summary="Compute revenue, cost, gross profit and gross margin for a CSV file",
)
async def analyze_upload(
    request: Request,
    settings: Annotated[Settings, Depends(get_settings)],
) -> DatasetAnalysisResponse:
    upload = await _read_upload(request, settings)
    return await run_in_threadpool(
        analyze_dataset, upload.raw, _limits(settings), _mapping(upload), _filters(upload),
    )


@router.post(
    "/datasets/export",
    response_class=Response,
    responses={200: {"content": {"text/csv": {}}}, **_ERRORS},
    summary="Download the filtered analysis as a CSV summary report",
)
async def export_summary(
    request: Request,
    settings: Annotated[Settings, Depends(get_settings)],
) -> Response:
    upload = await _read_upload(request, settings)
    analysis = await run_in_threadpool(
        analyze_dataset, upload.raw, _limits(settings), _mapping(upload), _filters(upload),
    )
    content = build_summary_csv(analysis, upload.filename, datetime.now(UTC))
    return _csv_response(content, report_filename(upload.filename))


def _profile(raw: bytes, filename: str, limits: TableLimits, sheet: str | None, overrides) -> ProfileResponse:
    return build_profile(load_table(raw, filename, limits, sheet), filename, overrides)


@router.post(
    "/datasets/profile",
    response_model=ProfileResponse,
    responses=_ERRORS,
    summary="Profile every column of any CSV or XLSX file",
)
async def profile_upload(
    request: Request,
    settings: Annotated[Settings, Depends(get_settings)],
) -> ProfileResponse:
    upload = await _read_upload(request, settings, (".csv", ".xlsx"))
    return await run_in_threadpool(
        _profile, upload.raw, upload.filename, _table_limits(settings), _sheet(upload), _overrides(upload),
    )


def _explore(raw: bytes, filename: str, limits: TableLimits, sheet: str | None, overrides, clauses) -> ExploreResponse:
    return explore_dataset(load_table(raw, filename, limits, sheet), filename, overrides, clauses)


@router.post(
    "/datasets/explore",
    response_model=ExploreResponse,
    responses=_ERRORS,
    summary="Automatic analysis of any CSV or XLSX file, with optional filters",
)
async def explore_upload(
    request: Request,
    settings: Annotated[Settings, Depends(get_settings)],
) -> ExploreResponse:
    upload = await _read_upload(request, settings, (".csv", ".xlsx"))
    return await run_in_threadpool(
        _explore, upload.raw, upload.filename, _table_limits(settings), _sheet(upload),
        _overrides(upload), parse_filters(upload.fields.get("filters")),
    )


def _dashboard(raw: bytes, filename: str, limits: TableLimits, sheet: str | None, overrides) -> DashboardPack:
    return build_pack(load_table(raw, filename, limits, sheet), filename, raw, sheet, overrides)


@router.post(
    "/datasets/dashboard",
    response_model=DashboardPack,
    responses=_ERRORS,
    summary="Dashboard pack of any CSV or XLSX file: exact cube, ranked findings, layout",
)
async def dashboard_upload(
    request: Request,
    settings: Annotated[Settings, Depends(get_settings)],
) -> DashboardPack:
    upload = await _read_upload(request, settings, (".csv", ".xlsx"))
    return await run_in_threadpool(
        _dashboard, upload.raw, upload.filename, _table_limits(settings), _sheet(upload), _overrides(upload),
    )


def _locale(upload: _Upload) -> str:
    locale = upload.fields.get("locale", "").strip() or "en"
    if locale not in EXPORT_LOCALES:
        raise AppError(422, "invalid_locale", f"locale must be one of: {', '.join(EXPORT_LOCALES)}.")
    return locale


def _csv_response(content: bytes, filename: str) -> Response:
    return Response(
        content,
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.post(
    "/datasets/explore/export",
    response_class=Response,
    responses={200: {"content": {"text/csv": {}}}, **_ERRORS},
    summary="Download the filtered explorer view as a CSV report (en/es/fr headers)",
)
async def export_explore(
    request: Request,
    settings: Annotated[Settings, Depends(get_settings)],
) -> Response:
    upload = await _read_upload(request, settings, (".csv", ".xlsx"))
    locale = _locale(upload)
    result = await run_in_threadpool(
        _explore, upload.raw, upload.filename, _table_limits(settings), _sheet(upload),
        _overrides(upload), parse_filters(upload.fields.get("filters")),
    )
    content = build_explore_csv(result, upload.filename, locale, datetime.now(UTC))
    return _csv_response(content, explore_report_filename(upload.filename))


def _ask_input(upload: _Upload) -> tuple[str | None, AskQuery | None]:
    """Exactly one of `text` (a question) or `query` (builder JSON)."""
    text, raw_query = upload.fields.get("text"), upload.fields.get("query")
    if (text is None) == (raw_query is None):
        raise AppError(422, "invalid_query", "Send either a question (text) or a query, not both.")
    if text is not None:
        if not text.strip():
            raise AppError(422, "invalid_query", "Type a question.")
        if len(text) > MAX_QUESTION_CHARS:
            raise AppError(422, "invalid_query", f"Questions are limited to {MAX_QUESTION_CHARS} characters.")
        return text, None
    try:
        return None, AskQuery.model_validate_json(raw_query)
    except ValidationError as error:
        first = error.errors()[0]
        where = ".".join(str(part) for part in first["loc"]) or "query"
        raise AppError(422, "invalid_query", f"The query is not valid ({where}: {first['msg']}).") from None


def _answer(raw: bytes, filename: str, limits: TableLimits, sheet: str | None, overrides, clauses,
            text: str | None, query: AskQuery | None) -> QueryResponse:
    typed = type_table(load_table(raw, filename, limits, sheet).frame, overrides)
    filtered = apply_filters(typed, clauses)
    parsed = None
    if text is not None:
        # Columns and labels come from the whole file, so an explorer
        # filter never hides a value the question names.
        parsed = parse_question(text, ask_columns(typed))
        query = parsed.query
    if query is None:
        return QueryResponse(
            status="needs_builder", query=None, draft=parsed.draft, interpretation=None,
            confidence=parsed.confidence, language=parsed.language, recognised=parsed.recognised,
            unknown=parsed.unknown, result=None, chart_hint=None,
        )
    result, hint = execute_query(filtered, query)
    return QueryResponse(
        status="answered",
        query=query,
        draft=parsed.draft if parsed else QueryDraft.from_query(query),
        interpretation=describe_query(query),
        confidence=parsed.confidence if parsed else 1.0,
        language=parsed.language if parsed else None,
        recognised=parsed.recognised if parsed else [],
        unknown=parsed.unknown if parsed else [],
        result=result,
        chart_hint=hint,
    )


@router.post(
    "/datasets/query",
    response_model=QueryResponse,
    responses=_ERRORS,
    summary="Answer a question about any CSV or XLSX file",
)
async def query_upload(
    request: Request,
    settings: Annotated[Settings, Depends(get_settings)],
) -> QueryResponse:
    upload = await _read_upload(request, settings, (".csv", ".xlsx"))
    text, query = _ask_input(upload)
    return await run_in_threadpool(
        _answer, upload.raw, upload.filename, _table_limits(settings), _sheet(upload),
        _overrides(upload), parse_filters(upload.fields.get("filters")), text, query,
    )
