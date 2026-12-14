"""Fill the table cache to its cap and print the process memory (M15a).

Run from backend/:  .venv/Scripts/python.exe scripts/measure_cache_rss.py

An in-process app with the default cache settings (rate limit off) receives
seeded synthetic CSVs (~4 MB each, the bench_tables.py columns) on /profile
until the cache stops growing. Render's free plan has 512 MB: the process
should stay well under 400 MB with a full cache.
"""

import ctypes
import io
import os
import random
import sys
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi.testclient import TestClient  # noqa: E402

from app.core.config import Settings  # noqa: E402
from app.main import create_app  # noqa: E402

ROWS = 15_000
MB = 1024 * 1024


def synthetic_csv(seed: int) -> bytes:
    rng = random.Random(seed)
    categories = [[f"c{k}_{v}" for v in range(3 + (k * 7) % 13)] for k in range(12)]
    header = (
        ["id", "age", "age_bracket"]
        + [f"cat_{k + 1}" for k in range(12)]
        + [f"num_{k + 1}" for k in range(13)]
        + [f"likert_{k + 1}" for k in range(5)]
        + ["signup_date", "last_visit", "comment", "remark"]
    )
    words = "good bad price service quality slow fast friendly late clean noisy calm".split()
    start = date(2023, 1, 1)
    out = io.StringIO()
    out.write(",".join(header) + "\n")
    for row in range(ROWS):
        age = rng.randint(18, 90)
        values: list[object] = [row + 1, age, f"{(age // 10) * 10}-{(age // 10) * 10 + 9}"]
        values += [rng.choice(options) for options in categories]
        values += [round(rng.gauss(100 * (k + 1), 15 * (k + 1)), 2) for k in range(13)]
        values += [rng.randint(1, 5) for _ in range(5)]
        first = start + timedelta(days=rng.randint(0, 700))
        values += [first.isoformat(), (first + timedelta(days=rng.randint(0, 200))).isoformat()]
        values += [" ".join(rng.choices(words, k=rng.randint(3, 9))), rng.choice(words) + f" #{rng.randint(1, 999)}"]
        out.write(",".join(str(v) for v in values) + "\n")
    return out.getvalue().encode("utf-8")


def rss_bytes() -> int:
    if sys.platform == "win32":
        class Counters(ctypes.Structure):
            _fields_ = [
                ("cb", ctypes.c_ulong), ("PageFaultCount", ctypes.c_ulong),
                ("PeakWorkingSetSize", ctypes.c_size_t), ("WorkingSetSize", ctypes.c_size_t),
                ("QuotaPeakPagedPoolUsage", ctypes.c_size_t), ("QuotaPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t), ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                ("PagefileUsage", ctypes.c_size_t), ("PeakPagefileUsage", ctypes.c_size_t),
            ]
        counters = Counters()
        counters.cb = ctypes.sizeof(Counters)
        kernel32, psapi = ctypes.windll.kernel32, ctypes.windll.psapi
        kernel32.GetCurrentProcess.restype = ctypes.c_void_p  # a 64-bit handle
        psapi.GetProcessMemoryInfo.argtypes = [ctypes.c_void_p, ctypes.POINTER(Counters), ctypes.c_ulong]
        if not psapi.GetProcessMemoryInfo(kernel32.GetCurrentProcess(), ctypes.byref(counters), counters.cb):
            raise OSError("GetProcessMemoryInfo failed")
        return int(counters.WorkingSetSize)
    with open("/proc/self/statm") as statm:
        return int(statm.read().split()[1]) * os.sysconf("SC_PAGE_SIZE")


def main() -> None:
    settings = Settings(_env_file=None, rate_limit_per_minute=0)
    app = create_app(settings)
    client = TestClient(app)
    cache = app.state.table_cache
    app.state.samples.warm()  # pinned public samples count in the process RSS (M15c)
    print(f"pinned samples warmed; cap {settings.table_cache_max_mb} MB, {settings.table_cache_max_entries} entries; start RSS {rss_bytes() / MB:.0f} MB")
    previous, flat = -1, 0
    for seed in range(1, 30):
        raw = synthetic_csv(seed)
        response = client.post(
            "/api/v1/datasets/profile", files={"file": (f"synthetic-{seed}.csv", raw, "text/csv")},
        )
        response.raise_for_status()
        entries, used = cache.stats()
        print(f"upload {seed:2d}: {len(raw) / MB:.1f} MB file -> cache {entries} entries, "
              f"{used / MB:.0f} MB; RSS {rss_bytes() / MB:.0f} MB")
        flat = flat + 1 if used <= previous else 0
        previous = max(previous, used)
        if flat >= 3:
            break
    print(f"full cache: {cache.stats()[1] / MB:.0f} MB; RSS {rss_bytes() / MB:.0f} MB")


if __name__ == "__main__":
    main()
