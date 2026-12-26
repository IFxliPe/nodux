"""In-memory table cache: tokens, expiry, byte cap, thread safety."""

import random
import re
import threading

import pandas as pd
import pytest

from app.core.errors import AppError
from app.services.table_cache import CachedLoad, CacheLimits, TableCache, load_table_cached, typed_cached
from app.services.tabular import LoadedTable, TableLimits

TOKEN = re.compile(r"^[A-Za-z0-9_-]{22}$")
LIMITS = TableLimits(max_bytes=5_000_000, max_rows=1000, max_columns=200, max_cells=1_000_000)
CSV = b"name,score\nAna,3\nBen,4\n"


class FakeClock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


def _limits(max_bytes: int = 10_000_000, idle: int = 900, age: int = 7200, entries: int = 8) -> CacheLimits:
    return CacheLimits(max_bytes=max_bytes, idle_seconds=idle, max_age_seconds=age, max_entries=entries)


def _table(rows: int = 3, sheet: str | None = None) -> LoadedTable:
    frame = pd.DataFrame({"a": [str(i) for i in range(rows)], "b": ["x"] * rows}, dtype=object)
    return LoadedTable(frame=frame, file_type="xlsx" if sheet else "csv", sheets=[sheet] if sheet else [], sheet=sheet)


def _frame_bytes(table: LoadedTable) -> int:
    return int(table.frame.memory_usage(deep=True).sum())


def test_store_returns_random_token():
    cache = TableCache(_limits(), clock=FakeClock())
    token = cache.store(b"abc", "a.csv", None, _table())
    assert token is not None and TOKEN.match(token)


def test_same_bytes_give_different_tokens():
    cache = TableCache(_limits(), clock=FakeClock())
    first = cache.store(b"abc", "a.csv", None, _table())
    second = cache.store(b"abc", "a.csv", None, _table())
    assert first != second
    assert cache.lookup(first) == (b"abc", "a.csv")
    assert cache.lookup(second) == (b"abc", "a.csv")


def test_idle_expiry():
    clock = FakeClock()
    cache = TableCache(_limits(), clock=clock)
    token = cache.store(b"abc", "a.csv", None, _table())
    clock.advance(899)
    assert cache.lookup(token) is not None
    clock.advance(899)
    assert cache.lookup(token) is not None
    clock.advance(901)
    assert cache.lookup(token) is None


def test_absolute_expiry():
    clock = FakeClock()
    cache = TableCache(_limits(), clock=clock)
    token = cache.store(b"abc", "a.csv", None, _table())
    for _ in range(11):  # 6600 s
        clock.advance(600)
        assert cache.lookup(token) is not None
    clock.advance(600)  # 7200 s
    assert cache.lookup(token) is None


def test_expires_in_is_the_nearer_limit():
    clock = FakeClock()
    cache = TableCache(_limits(), clock=clock)
    token = cache.store(b"abc", "a.csv", None, _table())
    assert cache.expires_in(token) == 900
    clock.advance(0.5)
    assert cache.expires_in(token) == 900  # ceil of 899.5
    for _ in range(12):
        clock.advance(550)
        cache.lookup(token)
    assert cache.expires_in(token) == 600  # 7200 - 6600.5, rounded up
    assert cache.expires_in("unknown-token-abcdefgh") is None


def _entry_bytes(raw: bytes, table: LoadedTable) -> int:
    return len(raw) + _frame_bytes(table)


def test_lru_eviction_under_byte_cap():
    raw = b"x" * 1000
    size = _entry_bytes(raw, _table())
    clock = FakeClock()
    cache = TableCache(_limits(max_bytes=2 * size + 10), clock=clock)
    first = cache.store(raw, "1.csv", None, _table())
    clock.advance(1)
    second = cache.store(raw, "2.csv", None, _table())
    clock.advance(1)
    assert cache.lookup(first) is not None  # first is now the most recently used
    third = cache.store(raw, "3.csv", None, _table())
    assert cache.lookup(second) is None
    assert cache.lookup(first) is not None and cache.lookup(third) is not None
    assert cache.stats() == (2, 2 * size)


def test_expired_evicted_first():
    raw = b"x" * 1000
    size = _entry_bytes(raw, _table())
    clock = FakeClock()
    cache = TableCache(_limits(max_bytes=2 * size + 10, idle=900, age=1000), clock=clock)
    old = cache.store(raw, "old.csv", None, _table())
    clock.advance(200)
    recent = cache.store(raw, "recent.csv", None, _table())
    clock.advance(400)
    assert cache.lookup(old) is not None  # old is now used more recently than recent
    clock.advance(401)  # old is 1001 s old: past the absolute limit
    cache.store(raw, "new.csv", None, _table())
    assert cache.lookup(recent) is not None  # plain LRU would have dropped it
    assert cache.lookup(old) is None


def test_max_entries():
    clock = FakeClock()
    cache = TableCache(_limits(entries=2), clock=clock)
    tokens = []
    for name in ("1", "2", "3"):
        tokens.append(cache.store(b"abc", f"{name}.csv", None, _table()))
        clock.advance(1)
    assert cache.lookup(tokens[0]) is None
    assert cache.stats()[0] == 2


def test_file_bigger_than_cap_not_stored():
    small = _table(rows=1)
    cap = _entry_bytes(b"a", small) + 100
    cache = TableCache(_limits(max_bytes=cap), clock=FakeClock())
    kept = cache.store(b"a", "small.csv", None, small)
    before = cache.stats()
    assert cache.store(b"x" * (cap + 1), "big.csv", None, _table()) is None
    assert cache.stats() == before
    assert cache.lookup(kept) is not None


def test_zero_cap_disables():
    cache = TableCache(_limits(max_bytes=0), clock=FakeClock())
    assert cache.store(b"a", "a.csv", None, _table()) is None
    assert cache.lookup("abcdefghijklmnopqrstuv") is None
    assert cache.stats() == (0, 0)


def test_add_sheet_never_evicts_its_own_entry():
    raw = b"x" * 100
    first_table = _table(rows=3, sheet="One")
    size = _entry_bytes(raw, first_table)
    clock = FakeClock()
    cache = TableCache(_limits(max_bytes=size + 50), clock=clock)
    token = cache.store(raw, "book.xlsx", "One", first_table)
    big = _table(rows=500, sheet="Two")
    cache.add_sheet(token, "Two", big)  # would not fit next to sheet One
    assert cache.lookup(token) is not None
    assert cache.sheet(token, "One") is first_table
    assert cache.sheet(token, "Two") is None
    assert cache.stats() == (1, size)


def test_add_sheet_evicts_other_entries():
    raw = b"x" * 100
    table = _table(rows=3)
    size = _entry_bytes(raw, table)
    clock = FakeClock()
    extra = _table(rows=3, sheet="Two")
    cache = TableCache(_limits(max_bytes=2 * size + _frame_bytes(extra) - 1), clock=clock)
    other = cache.store(raw, "other.csv", None, _table(rows=3))
    clock.advance(1)
    token = cache.store(raw, "book.xlsx", None, table)
    cache.add_sheet(token, "Two", extra)
    assert cache.sheet(token, "Two") is extra
    assert cache.lookup(other) is None
    assert cache.stats() == (1, size + _frame_bytes(extra))


@pytest.mark.parametrize("token", ["", "../x", "a" * 200, "short", "has space in it 12345"])
def test_malformed_token_is_a_miss(token):
    cache = TableCache(_limits(), clock=FakeClock())
    cache.store(b"abc", "a.csv", None, _table())
    assert cache.lookup(token) is None
    assert cache.sheet(token, None) is None
    assert cache.expires_in(token) is None
    cache.forget(token)


def test_forget_then_lookup_misses():
    cache = TableCache(_limits(), clock=FakeClock())
    token = cache.store(b"abc", "a.csv", None, _table())
    cache.forget(token)
    assert cache.lookup(token) is None
    assert cache.stats() == (0, 0)
    cache.forget("abcdefghijklmnopqrstuv")  # unknown: no error


def test_thread_safety():
    cache = TableCache(_limits(max_bytes=200_000, entries=6), clock=FakeClock())
    tables = [_table(rows=n) for n in (1, 5, 20, 60)]
    errors: list[BaseException] = []
    stored: list[str] = []

    def worker(seed: int) -> None:
        rng = random.Random(seed)
        mine: list[str] = []
        try:
            for _ in range(200):
                action = rng.random()
                if action < 0.4 or not mine:
                    token = cache.store(b"x" * rng.randint(1, 3000), "f.csv", None, rng.choice(tables))
                    if token:
                        mine.append(token)
                        stored.append(token)
                elif action < 0.8:
                    cache.lookup(rng.choice(mine))
                    cache.add_sheet(rng.choice(mine), "S", rng.choice(tables))
                else:
                    cache.forget(mine.pop(rng.randrange(len(mine))))
        except BaseException as error:  # noqa: BLE001 - surfaced by the assert below
            errors.append(error)

    threads = [threading.Thread(target=worker, args=(seed,)) for seed in range(8)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert errors == []
    entries, total = cache.stats()
    assert entries <= 6 and total <= 200_000
    for token in stored:  # byte bookkeeping must come back to zero
        cache.forget(token)
    assert cache.stats() == (0, 0)


def test_load_table_cached_reuses_frame():
    from openpyxl import Workbook
    import io

    wb = Workbook()
    readme = wb.active
    readme.title = "Read me"
    readme.append(["notes only"])
    data = wb.create_sheet("Data")
    data.append(["a", "b"])
    data.append([1, 2])
    buffer = io.BytesIO()
    wb.save(buffer)
    raw = buffer.getvalue()

    cache = TableCache(_limits(), clock=FakeClock())
    first = load_table_cached(cache, LIMITS, token=None, raw=raw, filename="book.xlsx", sheet=None)
    assert first.token is not None and first.expires_in == 900
    assert first.table.sheet == "Data"
    again = load_table_cached(cache, LIMITS, token=first.token, raw=None, filename=None, sheet=None)
    assert again.table.frame is first.table.frame
    assert again.raw == raw and again.filename == "book.xlsx" and again.token == first.token
    by_name = load_table_cached(cache, LIMITS, token=first.token, raw=None, filename=None, sheet="Data")
    assert by_name.table.frame is first.table.frame


def test_load_table_cached_adds_a_new_sheet():
    cache = TableCache(_limits(), clock=FakeClock())
    first = load_table_cached(cache, LIMITS, token=None, raw=CSV, filename="a.csv", sheet=None)
    assert first.table.sheet is None
    assert load_table_cached(cache, LIMITS, token=first.token, raw=None, filename=None, sheet=None).table is first.table


def test_load_error_keeps_entry():
    from openpyxl import Workbook
    import io

    wb = Workbook()
    wb.active.title = "Data"
    wb.active.append(["a", "b"])
    wb.active.append([1, 2])
    wb.create_sheet("Other").append(["x", "y"])
    wb["Other"].append([3, 4])
    buffer = io.BytesIO()
    wb.save(buffer)

    cache = TableCache(_limits(), clock=FakeClock())
    first = load_table_cached(cache, LIMITS, token=None, raw=buffer.getvalue(), filename="b.xlsx", sheet=None)
    with pytest.raises(AppError) as error:
        load_table_cached(cache, LIMITS, token=first.token, raw=None, filename=None, sheet="Missing")
    assert error.value.code == "unknown_sheet"
    other = load_table_cached(cache, LIMITS, token=first.token, raw=None, filename=None, sheet="Other")
    assert list(other.table.frame.columns) == ["x", "y"]
    assert cache.sheet(first.token, "Other") is other.table


def test_load_table_cached_miss_raises_410():
    cache = TableCache(_limits(), clock=FakeClock())
    for token in ("abcdefghijklmnopqrstuv", "../bad"):
        with pytest.raises(AppError) as error:
            load_table_cached(cache, LIMITS, token=token, raw=None, filename=None, sheet=None)
        assert error.value.status == 410
        assert error.value.code == "table_expired"


def test_store_false_creates_no_entry():
    cache = TableCache(_limits(), clock=FakeClock())
    load = load_table_cached(cache, LIMITS, token=None, raw=CSV, filename="a.csv", sheet=None, store=False)
    assert load.token is None and load.expires_in is None
    assert list(load.table.frame.columns) == ["name", "score"]
    assert cache.stats() == (0, 0)


def test_neither_file_nor_token_is_missing_file():
    cache = TableCache(_limits(), clock=FakeClock())
    with pytest.raises(AppError) as error:
        load_table_cached(cache, LIMITS, token=None, raw=None, filename=None, sheet=None)
    assert error.value.status == 422 and error.value.code == "missing_file"


# ---------------------------------------------------------------- typed tables (M15b)


def _typed_table() -> LoadedTable:
    frame = pd.DataFrame({"age": [str(20 + i) for i in range(30)], "team": ["x", "y", "z"] * 10}, dtype=object)
    return LoadedTable(frame=frame, file_type="csv")


def _cached_load(cache: TableCache) -> CachedLoad:
    table = _typed_table()
    token = cache.store(b"raw", "t.csv", None, table)
    assert token is not None
    return CachedLoad(table, b"raw", "t.csv", token, cache.expires_in(token))


def test_typed_cached_reuses_and_counts_bytes():
    cache = TableCache(_limits(), clock=FakeClock())
    load = _cached_load(cache)
    _, bytes_before = cache.stats()
    first = typed_cached(cache, load, None)
    assert typed_cached(cache, load, None) is first
    assert cache.stats()[1] > bytes_before
    other = typed_cached(cache, load, {"age": "category"})
    assert other is not first
    assert other.typing["age"].kind == "category"
    assert typed_cached(cache, load, {"age": "category"}) is other


def test_typed_cached_same_frame_as_type_table():
    from app.services.typing_rules import type_table

    cache = TableCache(_limits(), clock=FakeClock())
    load = _cached_load(cache)
    pd.testing.assert_frame_equal(typed_cached(cache, load, None).frame, type_table(load.table.frame, None).frame)


def test_typed_cached_without_token_types_fresh():
    cache = TableCache(_limits(), clock=FakeClock())
    table = _typed_table()
    load = CachedLoad(table, b"raw", "t.csv", None, None)
    a, b = typed_cached(cache, load, None), typed_cached(cache, load, None)
    assert a is not b
    pd.testing.assert_frame_equal(a.frame, b.frame)
    assert cache.stats() == (0, 0)


def test_typed_cached_keeps_four_per_entry():
    cache = TableCache(_limits(), clock=FakeClock())
    load = _cached_load(cache)
    sets = [None, {"age": "category"}, {"age": "text"}, {"team": "text"}, {"age": "number"}]
    first = typed_cached(cache, load, sets[0])
    for overrides in sets[1:4]:
        typed_cached(cache, load, overrides)
    assert typed_cached(cache, load, sets[0]) is first  # touched: now most recent
    typed_cached(cache, load, sets[4])  # evicts sets[1], the least recently used
    assert typed_cached(cache, load, sets[0]) is first
    _, size_full = cache.stats()
    again = typed_cached(cache, load, sets[1])  # recomputed, evicts another
    assert again.typing["age"].kind == "category"
    assert cache.stats()[1] == size_full


def test_typed_cached_bad_override_stores_nothing():
    cache = TableCache(_limits(), clock=FakeClock())
    load = _cached_load(cache)
    before = cache.stats()
    with pytest.raises(AppError) as error:
        typed_cached(cache, load, {"nope": "text"})
    assert error.value.status == 422 and error.value.code == "invalid_overrides"
    assert cache.stats() == before


def test_typed_cached_dropped_with_entry():
    cache = TableCache(_limits(), clock=FakeClock())
    load = _cached_load(cache)
    typed_cached(cache, load, None)
    cache.forget(load.token)
    assert cache.stats() == (0, 0)
    # A forgotten token still types (the caller already holds the table).
    assert typed_cached(cache, load, None).typing["age"].kind == "integer"


# ---------------------------------------------------------------- joined entries (M17)

from app.services.table_cache import join_seed  # noqa: E402


def _joined(cache: TableCache, seed: bytes = b"nodux-join:seed") -> tuple[str, LoadedTable]:
    table = _table(4)
    token = cache.store_joined(table, "a+b.csv", seed)
    assert token is not None and TOKEN.match(token)
    return token, table


def test_store_joined_returns_token_and_table():
    cache = TableCache(_limits(), clock=FakeClock())
    token, table = _joined(cache)
    load = load_table_cached(cache, LIMITS, token=token, raw=None, filename=None, sheet=None)
    assert load.table is table and load.raw == b"nodux-join:seed" and load.filename == "a+b.csv"
    assert load.token == token and load.expires_in == 900 and load.sample is None
    assert cache.is_joined(token) and cache.stats() == (1, _frame_bytes(table))


def test_joined_entry_ignores_sheet(monkeypatch):
    cache = TableCache(_limits(), clock=FakeClock())
    token, table = _joined(cache)

    def boom(*args, **kwargs):
        raise AssertionError("load_table must not run for a joined entry")

    monkeypatch.setattr("app.services.table_cache.load_table", boom)
    load = load_table_cached(cache, LIMITS, token=token, raw=None, filename=None, sheet="Survey")
    assert load.table is table
    assert typed_cached(cache, load, None) is typed_cached(cache, load, None)


def test_joined_entry_ttl_and_lru():
    clock = FakeClock()
    cache = TableCache(_limits(entries=2), clock=clock)
    token, _ = _joined(cache)
    clock.advance(900)
    with pytest.raises(AppError) as e:
        load_table_cached(cache, LIMITS, token=token, raw=None, filename=None, sheet=None)
    assert e.value.status == 410
    first, _ = _joined(cache)
    clock.advance(1)
    cache.store(CSV, "a.csv", None, _table())
    clock.advance(1)
    cache.store(CSV, "b.csv", None, _table())
    assert cache.lookup(first) is None and cache.stats()[0] == 2


def test_join_seed_differs_by_key_and_sheet():
    base = join_seed(b"m", b"l", None, None, "a", "b")
    swapped = join_seed(b"m", b"l", None, None, "b", "a")
    sheet = join_seed(b"m", b"l", "S", None, "a", "b")
    assert base.startswith(b"nodux-join:")
    assert len({base, swapped, sheet}) == 3
    assert base == join_seed(b"m", b"l", None, None, "a", "b")
    assert base != join_seed(b"m", b"l2", None, None, "a", "b")


def test_store_joined_cache_off():
    cache = TableCache(_limits(max_bytes=0), clock=FakeClock())
    assert cache.store_joined(_table(), "a+b.csv", b"s") is None
    small = TableCache(_limits(max_bytes=10), clock=FakeClock())
    assert small.store_joined(_table(), "a+b.csv", b"s") is None


def test_plain_entry_is_not_joined():
    cache = TableCache(_limits(), clock=FakeClock())
    token = cache.store(CSV, "a.csv", None, _table())
    assert not cache.is_joined(token) and not cache.is_joined("nope")


def test_typed_key_has_calculated(monkeypatch):
    from app.services import table_cache
    from app.services.calculated import parse_calculated

    typings = []
    real = table_cache.type_table
    monkeypatch.setattr(table_cache, "type_table", lambda *args: typings.append(1) or real(*args))
    cache = TableCache(_limits(), clock=FakeClock())
    load = _cached_load(cache)
    double, half = (
        parse_calculated('[{"type": "formula", "name": "x", "formula": "%s"}]' % text) for text in ("age*2", "age/2")
    )
    first = typed_cached(cache, load, None, double)
    second = typed_cached(cache, load, None, half)
    assert first.frame["x"].tolist() != second.frame["x"].tolist()
    assert typed_cached(cache, load, None, double) is first
    assert "x" not in typed_cached(cache, load, None).frame
    assert typed_cached(cache, load, None, []) is typed_cached(cache, load, None)
    assert len(typings) == 1
