"""The public synthetic samples, parsed and typed once per process.

A visitor who clicks "Try ..." sends the sample id (form field `sample`)
instead of the file. The store keeps each sample's bytes, parsed table and
default typed table for the life of the process, and memoises its default
dashboard pack. Samples are keyed by their public id only, never by file
name or content: an uploaded file named like a sample is parsed from its
own bytes.

Pinned objects are shared by every token made from a sample, so nothing
may write into them (filters and packs always build new frames).
"""

import logging
import threading
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any, TypeVar

from pydantic import BaseModel

from app.core.errors import AppError
from app.schemas.dashboard import DashboardPack
from app.services.tabular import LoadedTable, TableLimits, load_table
from app.services.typing_rules import TypedTable, type_table

T = TypeVar("T", bound=BaseModel)

logger = logging.getLogger("nodux.samples")

SAMPLES_DIR = Path(__file__).resolve().parents[1] / "samples"
SAMPLE_FILES: dict[str, str] = {
    "sales": "nodux-retail-sample-synthetic.csv",
    "survey": "nodux-survey-sample-synthetic.csv",
    "messy": "nodux-messy-sample-synthetic.xlsx",
    "countries": "nodux-countries-lookup-synthetic.csv",  # M17 join lookup
}


def unknown_sample() -> AppError:
    return AppError(422, "unknown_sample", "Unknown sample. Use one of: sales, survey, messy, countries.")


@dataclass(frozen=True)
class PinnedSample:
    id: str
    raw: bytes
    filename: str
    table: LoadedTable
    typed: TypedTable


class SampleStore:
    def __init__(self, limits: TableLimits, folder: Path = SAMPLES_DIR) -> None:
        self._limits = limits
        self._folder = folder
        self._samples: dict[str, PinnedSample] = {}
        self._answers: dict[tuple[str, str], Any] = {}
        self._lock = threading.Lock()

    def get(self, sample_id: str) -> PinnedSample:
        """The pinned sample, loaded on first use. A load error is raised and nothing is kept."""
        name = SAMPLE_FILES.get(sample_id)
        if name is None:
            raise unknown_sample()
        with self._lock:
            found = self._samples.get(sample_id)
            if found is None:
                raw = (self._folder / name).read_bytes()
                table = load_table(raw, name, self._limits, None)
                found = PinnedSample(sample_id, raw, name, table, type_table(table.frame, None))
                self._samples[sample_id] = found
            return found

    def warm(self) -> None:
        """Load every sample now; a broken one is logged and retried on first request."""
        for sample_id in SAMPLE_FILES:
            try:
                self.get(sample_id)
            except Exception:  # noqa: BLE001 - startup must never crash on a sample
                logger.warning("Sample %r could not be loaded at startup", sample_id, exc_info=True)

    def is_default(self, sample_id: str, sheet: str | None, overrides, calculated=None) -> bool:
        """True for the default view: no overrides or calculated columns, and no
        sheet or the default sheet's own name."""
        return not overrides and not calculated and sheet in (None, self.get(sample_id).table.sheet)

    def answer(self, kind: str, sample_id: str, build: Callable[[], T]) -> T:
        """The default answer of one endpoint (`kind`) for a sample, built once.

        Only for the default view (see `is_default`, and no filters). Stored
        without token fields; callers add their own token to a copy. The
        stored model is shared between requests and never mutated.
        """
        key = (kind, sample_id)
        with self._lock:
            found = self._answers.get(key)
        if found is not None:
            return found
        built = build().model_copy(update={"table_token": None, "table_expires_in": None})
        with self._lock:
            return self._answers.setdefault(key, built)

    def pack(self, sample_id: str, build: Callable[[], DashboardPack]) -> DashboardPack:
        """The default dashboard pack (no sheet, overrides or filters), built once."""
        return self.answer("dashboard", sample_id, build)
