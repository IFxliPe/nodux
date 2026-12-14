"""Time each stage of the generic pipeline on one workbook or CSV.

Usage (from backend/):
    .venv/Scripts/python.exe scripts/bench_tables.py
    .venv/Scripts/python.exe scripts/bench_tables.py --file PATH [--sheet NAME]
    .venv/Scripts/python.exe scripts/bench_tables.py --dump-pack OUT.json --repeat 1

Without --file the messy synthetic sample is generated in a temp folder
(scripts/generate_messy_sample.py: sheet "Read me" then "Survey", title
rows, 4000 rows x 40 columns, a Total row, formulas without a result).
Prints one line per stage with the median time in seconds.
"""

import argparse
import json
import statistics
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.core.config import Settings  # noqa: E402
from app.services.dashboard_pack import build_pack  # noqa: E402
from app.services.derived import find_derived  # noqa: E402
from app.services.explore import explore_dataset  # noqa: E402
from app.services.profiling import build_profile  # noqa: E402
from app.services.tabular import TableLimits, load_table  # noqa: E402
from app.services.typing_rules import ROLE_OF, type_table  # noqa: E402
from scripts.generate_messy_sample import build_messy_workbook  # noqa: E402

def limits() -> TableLimits:
    settings = Settings()
    return TableLimits(
        max_bytes=settings.upload_max_bytes,
        max_rows=settings.upload_max_rows,
        max_columns=settings.explore_max_columns,
        max_cells=settings.explore_max_cells,
        max_xlsx_cells=settings.explore_max_xlsx_cells,
    )


def timed(repeat: int, action):
    times: list[float] = []
    result = None
    for _ in range(repeat):
        started = time.perf_counter()
        result = action()
        times.append(time.perf_counter() - started)
    return statistics.median(times), result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--file", type=Path)
    parser.add_argument("--sheet")
    parser.add_argument("--dump-pack", type=Path)
    parser.add_argument("--repeat", type=int, default=3)
    args = parser.parse_args()

    if args.file is None:
        folder = Path(tempfile.mkdtemp(prefix="nodux-bench-"))
        path = folder / "nodux-messy-sample-synthetic.xlsx"
        build_messy_workbook(path)
    else:
        path = args.file
    raw = path.read_bytes()
    name = path.name
    table_limits = limits()
    repeat = max(1, args.repeat)

    seconds, loaded = timed(repeat, lambda: load_table(raw, name, table_limits, args.sheet))
    print(f"load     {seconds:7.3f} s  ({len(loaded.frame)} rows x {len(loaded.frame.columns)} cols, sheet {loaded.sheet!r})")
    seconds, _ = timed(repeat, lambda: type_table(loaded.frame, None))
    print(f"type     {seconds:7.3f} s")
    typed = type_table(loaded.frame, None)  # typing outside the timers below: what a cached token call does
    frame = typed.frame
    dimensions = [
        c for c in frame.columns if ROLE_OF[typed.typing[c].kind] == "dimension" and frame[c].nunique(dropna=True) >= 2
    ]
    measures = [c for c in frame.columns if ROLE_OF[typed.typing[c].kind] == "measure"]
    seconds, _ = timed(repeat, lambda: find_derived(frame, dimensions, measures))
    print(f"derived  {seconds:7.3f} s  (inside type)")
    seconds, _ = timed(repeat, lambda: build_profile(loaded, name, None))
    print(f"profile  {seconds:7.3f} s")
    seconds, _ = timed(repeat, lambda: explore_dataset(loaded, name, None, []))
    print(f"explore  {seconds:7.3f} s")
    seconds, _ = timed(repeat, lambda: explore_dataset(loaded, name, None, [], typed))
    print(f"explore* {seconds:7.3f} s  (types cached)")
    seconds, pack = timed(repeat, lambda: build_pack(loaded, name, raw, args.sheet, None))
    print(f"pack     {seconds:7.3f} s")
    if args.dump_pack is not None:
        args.dump_pack.write_text(json.dumps(pack.model_dump(mode="json"), sort_keys=True), encoding="utf-8")
        print(f"pack written to {args.dump_pack}")


if __name__ == "__main__":
    main()
