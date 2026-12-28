"""Record what loading, typing and profiling give today, for every corpus file.

Usage (from backend/):
    .venv/Scripts/python.exe scripts/make_typing_golden.py

Writes tests/fixtures/typing_golden.json. tests/test_typing_golden.py
rebuilds every record and compares: any change to a loaded cell, a column
kind or a converted value fails the test. Regenerate only when a change in
behaviour is intended (never to make a refactor pass).

Full records are tens of MB, so the file keeps one sha256 per column (cells,
typing + converted values) and per profile field: a failing test still names
the column or field that changed.
"""

import hashlib
import json
import sys
import tempfile
from dataclasses import asdict
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:  # run as a script
    sys.path.insert(0, str(BACKEND))

from app.services.profiling import build_profile  # noqa: E402
from app.services.tabular import TableLimits, load_table  # noqa: E402
from app.services.typing_rules import ROLE_OF, ColumnTyping, type_table  # noqa: E402
from scripts.generate_messy_sample import build_messy_workbook  # noqa: E402

SAMPLES = BACKEND.parent / "frontend" / "public" / "samples"
EDGE = BACKEND / "tests" / "fixtures" / "typing_edge_cases.csv"
GOLDEN = BACKEND / "tests" / "fixtures" / "typing_golden.json"
LIMITS = TableLimits(
    max_bytes=10_000_000, max_rows=100_000, max_columns=200, max_cells=1_000_000, max_xlsx_cells=300_000
)


def corpus() -> list[tuple[str, bytes, str | None]]:
    """(file name, bytes, sheet) for every file in the corpus."""
    items: list[tuple[str, bytes, str | None]] = []
    for name in (
        "nodux-retail-sample-synthetic.csv",
        "nodux-survey-sample-synthetic.csv",
        "nodux-survey-sample-synthetic.xlsx",
        "nodux-messy-sample-synthetic.xlsx",
    ):
        items.append((name, (SAMPLES / name).read_bytes(), None))
    items.append((EDGE.name, EDGE.read_bytes(), None))
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "messy-rebuilt.xlsx"
        build_messy_workbook(path)
        rebuilt = path.read_bytes()
    items.append(("messy-rebuilt.xlsx", rebuilt, None))
    items.append(("messy-rebuilt.xlsx", rebuilt, "Read me"))
    return items


def forced_overrides(raw: bytes, filename: str, sheet: str | None) -> dict[str, str]:
    """First measure column forced to text, first dimension forced to number."""
    loaded = load_table(raw, filename, LIMITS, sheet)
    typed = type_table(loaded.frame)
    overrides: dict[str, str] = {}
    for column, typing in typed.typing.items():
        role = ROLE_OF[typing.kind]
        if role == "measure" and "text" not in overrides.values():
            overrides[column] = "text"
        elif role == "dimension" and "number" not in overrides.values():
            overrides[column] = "number"
    return overrides


def _typing_record(typing: ColumnTyping) -> dict:
    record = asdict(typing)
    if not typing.reading:
        record.pop("reading")
    return record


def golden_record(raw: bytes, filename: str, sheet: str | None, overrides: dict[str, str] | None = None) -> dict:
    try:
        loaded = load_table(raw, filename, LIMITS, sheet)
    except Exception as error:  # a rejected file is a result too (single-column sheet)
        return {"error": f"{type(error).__name__}: {getattr(error, 'code', error)}"}
    frame = loaded.frame
    typed = type_table(frame, overrides)
    profile = build_profile(loaded, filename, overrides, typed).model_dump(mode="json")
    profile.pop("table_token", None)
    profile.pop("table_expires_in", None)
    profile.pop("fingerprint", None)  # set by the API, like the token fields
    for column in profile["columns"]:
        if not column["reading"]:  # M22: only a column read by a new rule has notes
            column.pop("reading")
    return {
        "loaded": {
            "sheet": loaded.sheet,
            "file_type": loaded.file_type,
            "columns": list(frame.columns),
            "cells": frame.to_numpy().tolist(),
            "notices": [notice.model_dump(mode="json") for notice in loaded.notices],
        },
        "typed": {
            column: {**_typing_record(typed.typing[column]), "values": [repr(v) for v in typed.frame[column].tolist()]}
            for column in frame.columns
        },
        "profile": profile,
    }


def digest(value: object) -> str:
    text = json.dumps(value, sort_keys=True, ensure_ascii=False, default=repr)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]


def hashed(record: dict) -> dict:
    """One short hash per column and per profile field."""
    if "error" in record:
        return record
    loaded = record["loaded"]
    columns = loaded["columns"]
    return {
        "loaded": {
            "sheet": loaded["sheet"],
            "file_type": loaded["file_type"],
            "columns": columns,
            "rows": len(loaded["cells"]),
            "cells": {c: digest([row[i] for row in loaded["cells"]]) for i, c in enumerate(columns)},
            "notices": loaded["notices"],
        },
        "typed": {c: digest(t) for c, t in record["typed"].items()},
        "profile": {k: digest(v) for k, v in record["profile"].items()},
    }


def cases() -> list[tuple[str, bytes, str | None, dict[str, str] | None]]:
    """(record key, bytes, sheet, overrides): default typing and forced overrides per file."""
    out: list[tuple[str, bytes, str | None, dict[str, str] | None]] = []
    for name, raw, sheet in corpus():
        base = f"{name}|{sheet or ''}"
        out.append((f"{base}|default", raw, sheet, None))
        try:
            overrides = forced_overrides(raw, name, sheet)
        except Exception:
            continue
        if overrides:
            out.append((f"{base}|forced", raw, sheet, overrides))
    return out


def filename_of(key: str) -> str:
    return key.split("|", 1)[0]


def build_all() -> dict[str, dict]:
    return {
        key: hashed(golden_record(raw, filename_of(key), sheet, overrides))
        for key, raw, sheet, overrides in cases()
    }


def main() -> None:
    records = build_all()
    GOLDEN.write_text(json.dumps(records, sort_keys=True, indent=1, ensure_ascii=False), encoding="utf-8")
    print(f"{len(records)} records written to {GOLDEN}")


if __name__ == "__main__":
    main()
