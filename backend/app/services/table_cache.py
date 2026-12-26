"""Keep recent uploads in memory so later requests skip the upload and parse.

The first request with a file parses it and stores the raw bytes plus the
parsed table under a random token. Later requests send the token instead of
the file. Only parsed input is kept, never results, so a cached request
returns exactly what an uncached one would.

Memory only (never disk), one process: a restart or a new worker simply
misses, and the client sends the file again. Entries expire after an idle
time and an absolute age, and the least recently used ones are dropped when
the byte cap or the entry cap is reached.

A public sample (app/services/samples.py) gets a normal token whose entry
shares the pinned table and typed table: only SHARED_ENTRY_BYTES are counted
for it, and sheets or typed tables added later count as usual.

A joined table (M17, services/join.py) gets its own entry: it has one table,
no sheets, and `raw` is a seed made from both sources and the key pair, so
the dashboard fingerprint differs from the main file's.
"""

import hashlib
import json
import math
import re
import secrets
import threading
import time
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import dataclass, field

from app.core.errors import AppError
from app.schemas.calculated import CalculatedColumn
from app.services.calculated import extend_table
from app.services.samples import PinnedSample
from app.services.tabular import LoadedTable, TableLimits, load_table
from app.services.typing_rules import ColumnKind, TypedTable, type_table

_TOKEN = re.compile(r"^[A-Za-z0-9_-]{16,64}$")
MAX_TYPED_PER_ENTRY = 4
SHARED_ENTRY_BYTES = 4096

# (sheet, sorted overrides, canonical JSON of the calculated columns or "")
TypedKey = tuple[str, tuple[tuple[str, str], ...], str]


@dataclass(frozen=True)
class CacheLimits:
    max_bytes: int  # 0 disables the cache
    idle_seconds: int
    max_age_seconds: int
    max_entries: int


@dataclass(frozen=True)
class CachedLoad:
    table: LoadedTable
    raw: bytes
    filename: str
    token: str | None
    expires_in: int | None
    sample: str | None = None  # set when the table is a pinned public sample


@dataclass
class _Entry:
    raw: bytes
    filename: str
    created: float
    last_used: float
    tables: dict[str, LoadedTable] = field(default_factory=dict)
    # Typed tables per TypedKey, least recently used first: (table, bytes).
    typed: OrderedDict[TypedKey, tuple[TypedTable, int]] = field(default_factory=OrderedDict)
    size: int = 0
    sample: str | None = None
    joined: bool = False  # one table, read for any sheet; raw is a seed, never parsed


def table_expired() -> AppError:
    """A new error each time: an exception instance keeps its traceback."""
    return AppError(410, "table_expired", "This table is no longer in memory. Send the file again.")


def join_seed(
    main_raw: bytes, lookup_raw: bytes,
    main_sheet: str | None, lookup_sheet: str | None,
    main_key: str, lookup_key: str,
) -> bytes:
    """The `raw` of a joined entry: unique per (sources, sheets, keys)."""
    parts = "\x1f".join(part or "" for part in (main_sheet, lookup_sheet, main_key, lookup_key))
    return (
        b"nodux-join:" + hashlib.sha256(main_raw).digest() + hashlib.sha256(lookup_raw).digest()
        + parts.encode("utf-8")
    )


def _frame_bytes(table: LoadedTable) -> int:
    return int(table.frame.memory_usage(deep=True).sum())


def _typed_bytes(typed: TypedTable) -> int:
    # Shallow: the typed frame shares its strings with the parsed table.
    return int(typed.frame.memory_usage(index=True, deep=False).sum())


def _sheet_keys(sheet: str | None, table: LoadedTable) -> list[str]:
    """A default-sheet load is reachable by None ("") and by its real name."""
    keys = [sheet or ""]
    if sheet is None and table.sheet is not None:
        keys.append(table.sheet)
    return keys


class TableCache:
    def __init__(self, limits: CacheLimits, clock: Callable[[], float] = time.monotonic) -> None:
        self.limits = limits
        self._clock = clock
        self._entries: dict[str, _Entry] = {}
        self._bytes = 0
        self._lock = threading.Lock()

    # ------------------------------------------------------------ public

    def store(self, raw: bytes, filename: str, sheet: str | None, table: LoadedTable) -> str | None:
        """Keep a new upload; returns its token, or None when it cannot be kept."""
        size = len(raw) + _frame_bytes(table)
        if self.limits.max_bytes <= 0 or size > self.limits.max_bytes:
            return None
        token = secrets.token_urlsafe(16)
        with self._lock:
            now = self._clock()
            self._make_room(size, extra_entry=True, keep=None, now=now)
            entry = _Entry(raw=raw, filename=filename, created=now, last_used=now, size=size)
            for key in _sheet_keys(sheet, table):
                entry.tables[key] = table
            self._entries[token] = entry
            self._bytes += size
        return token

    def store_shared(self, sample: PinnedSample) -> str | None:
        """A new token for a pinned sample; its table and default typed table are shared, not counted."""
        size = SHARED_ENTRY_BYTES
        if self.limits.max_bytes <= 0 or size > self.limits.max_bytes:
            return None
        token = secrets.token_urlsafe(16)
        with self._lock:
            now = self._clock()
            self._make_room(size, extra_entry=True, keep=None, now=now)
            entry = _Entry(raw=sample.raw, filename=sample.filename, created=now, last_used=now, size=size)
            for key in _sheet_keys(None, sample.table):
                entry.tables[key] = sample.table
            # Counted as 0 bytes: dropping it from the LRU frees nothing.
            entry.typed[(sample.table.sheet or "", (), "")] = (sample.typed, 0)
            entry.sample = sample.id
            self._entries[token] = entry
            self._bytes += size
        return token

    def store_joined(self, table: LoadedTable, filename: str, seed: bytes) -> str | None:
        """Keep a joined table under a new token; None when it cannot be kept."""
        size = _frame_bytes(table)
        if self.limits.max_bytes <= 0 or size > self.limits.max_bytes:
            return None
        token = secrets.token_urlsafe(16)
        with self._lock:
            now = self._clock()
            self._make_room(size, extra_entry=True, keep=None, now=now)
            entry = _Entry(raw=seed, filename=filename, created=now, last_used=now, size=size, joined=True)
            entry.tables[""] = table
            self._entries[token] = entry
            self._bytes += size
        return token

    def is_joined(self, token: str) -> bool:
        with self._lock:
            entry = self._entries.get(token) if isinstance(token, str) else None
            return entry is not None and entry.joined

    def sample_of(self, token: str) -> str | None:
        with self._lock:
            entry = self._entries.get(token) if isinstance(token, str) else None
            return None if entry is None else entry.sample

    def lookup(self, token: str) -> tuple[bytes, str] | None:
        with self._lock:
            entry = self._live(token, touch=True)
            return None if entry is None else (entry.raw, entry.filename)

    def sheet(self, token: str, sheet: str | None) -> LoadedTable | None:
        with self._lock:
            entry = self._live(token, touch=True)
            return None if entry is None else entry.tables.get(sheet or "")

    def add_sheet(self, token: str, sheet: str | None, table: LoadedTable) -> None:
        """Remember another sheet (or the same sheet under its other key)."""
        with self._lock:
            entry = self._live(token, touch=True)
            if entry is None:
                return
            known = {id(t.frame) for t in entry.tables.values()}
            extra = 0 if id(table.frame) in known else _frame_bytes(table)
            if entry.size + extra > self.limits.max_bytes:
                return  # this entry alone would pass the cap
            self._make_room(extra, extra_entry=False, keep=token, now=self._clock())
            for key in _sheet_keys(sheet, table):
                entry.tables[key] = table
            entry.size += extra
            self._bytes += extra

    def typed(self, token: str, key: TypedKey) -> TypedTable | None:
        with self._lock:
            entry = self._live(token, touch=True)
            if entry is None or key not in entry.typed:
                return None
            entry.typed.move_to_end(key)
            return entry.typed[key][0]

    def add_typed(self, token: str, key: TypedKey, typed: TypedTable) -> None:
        """Remember a typed table; keeps at most MAX_TYPED_PER_ENTRY per entry."""
        extra = _typed_bytes(typed)
        with self._lock:
            entry = self._live(token, touch=True)
            if entry is None or key in entry.typed:
                return
            if entry.size + extra > self.limits.max_bytes:
                return  # this entry alone would pass the cap
            entry.typed[key] = (typed, extra)
            entry.size += extra
            self._bytes += extra
            while len(entry.typed) > MAX_TYPED_PER_ENTRY:
                _, (_, size) = entry.typed.popitem(last=False)
                entry.size -= size
                self._bytes -= size
            self._make_room(0, extra_entry=False, keep=token, now=self._clock())

    def forget(self, token: str) -> None:
        with self._lock:
            self._drop(token)

    def expires_in(self, token: str) -> int | None:
        with self._lock:
            entry = self._live(token, touch=False)
            if entry is None:
                return None
            now = self._clock()
            left = min(
                self.limits.idle_seconds - (now - entry.last_used),
                self.limits.max_age_seconds - (now - entry.created),
            )
            return math.ceil(left)

    def stats(self) -> tuple[int, int]:
        """(entries, bytes)."""
        with self._lock:
            return len(self._entries), self._bytes

    # ------------------------------------------------------------ private (lock held)

    def _expired(self, entry: _Entry, now: float) -> bool:
        return (
            now - entry.last_used >= self.limits.idle_seconds
            or now - entry.created >= self.limits.max_age_seconds
        )

    def _live(self, token: str, touch: bool) -> _Entry | None:
        if not isinstance(token, str) or not _TOKEN.match(token):
            return None
        entry = self._entries.get(token)
        if entry is None:
            return None
        now = self._clock()
        if self._expired(entry, now):
            self._drop(token)
            return None
        if touch:
            entry.last_used = now
        return entry

    def _drop(self, token: str) -> None:
        entry = self._entries.pop(token, None)
        if entry is not None:
            self._bytes -= entry.size

    def _make_room(self, size: int, extra_entry: bool, keep: str | None, now: float) -> None:
        """Drop expired entries, then the least recently used, until `size`
        more bytes (and one more entry when `extra_entry`) fit. Never drops `keep`."""
        for token in [t for t, e in self._entries.items() if t != keep and self._expired(e, now)]:
            self._drop(token)

        def full() -> bool:
            too_many = extra_entry and len(self._entries) + 1 > self.limits.max_entries
            return too_many or self._bytes + size > self.limits.max_bytes

        while full():
            others = [(e.last_used, t) for t, e in self._entries.items() if t != keep]
            if not others:
                return
            self._drop(min(others)[1])


def load_table_cached(
    cache: TableCache,
    limits: TableLimits,
    *,
    token: str | None,
    raw: bytes | None,
    filename: str | None,
    sheet: str | None,
    store: bool = True,
    sample: PinnedSample | None = None,
) -> CachedLoad:
    """Load a table from the cache (token), a pinned sample or the upload (raw bytes).

    A token that is unknown, expired or malformed raises 410 table_expired.
    Parsing runs outside the cache lock; a parse error (unknown sheet, ...)
    leaves the entry as it was.
    """
    if sample is not None:
        token = cache.store_shared(sample) if store else None
        if token is None:
            table = sample.table if sheet in (None, sample.table.sheet) else load_table(
                sample.raw, sample.filename, limits, sheet,
            )
            return CachedLoad(table, sample.raw, sample.filename, None, None, sample=sample.id)
    if token is not None:
        found = cache.lookup(token)
        if found is None:
            raise table_expired()
        cached_raw, cached_name = found
        joined = cache.is_joined(token)
        table = cache.sheet(token, None if joined else sheet)
        if table is None and joined:
            raise table_expired()  # dropped between the two reads; never parse a seed
        if table is None:
            table = load_table(cached_raw, cached_name, limits, sheet)
            cache.add_sheet(token, sheet, table)
        return CachedLoad(
            table, cached_raw, cached_name, token, cache.expires_in(token), sample=cache.sample_of(token),
        )
    if raw is None or filename is None:
        raise AppError(422, "missing_file", "No file was sent. Choose a CSV or XLSX file to upload.")
    table = load_table(raw, filename, limits, sheet)
    new_token = cache.store(raw, filename, sheet, table) if store else None
    expires = cache.expires_in(new_token) if new_token else None
    return CachedLoad(table, raw, filename, new_token, expires)


def typed_cached(
    cache: TableCache,
    load: CachedLoad,
    overrides: dict[str, ColumnKind] | None,
    calculated: list[CalculatedColumn] | None = None,
) -> TypedTable:
    """`type_table(load.table.frame, overrides)` plus the calculated columns,
    reused while the token lives.

    Typing runs outside the cache lock. An error (bad overrides, a formula
    that does not fit) stores nothing new. Callers must not mutate the
    result: filters build new frames, they never write into this one.
    """
    if calculated:
        def build() -> TypedTable:
            # The plain typed table comes from the cache too: editing the list types nothing again.
            return extend_table(typed_cached(cache, load, overrides), calculated)
    else:
        def build() -> TypedTable:
            return type_table(load.table.frame, overrides)

    if load.token is None:
        return build()
    definitions = json.dumps([c.model_dump() for c in calculated], ensure_ascii=False, sort_keys=True) if calculated else ""
    key: TypedKey = (load.table.sheet or "", tuple(sorted((overrides or {}).items())), definitions)
    found = cache.typed(load.token, key)
    if found is not None:
        return found
    typed = build()
    cache.add_typed(load.token, key, typed)
    return typed
