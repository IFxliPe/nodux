"""Lookup join engine (services/join.py)."""

import pandas as pd
import pytest

from app.core.errors import AppError
from app.services.join import join_tables, normalise_key, suggest_keys
from app.services.tabular import LoadedTable

BIG = {"max_columns": 200, "max_cells": 1_000_000}


def table(data: dict[str, list]) -> LoadedTable:
    return LoadedTable(frame=pd.DataFrame(data, dtype=object), file_type="csv")


def details(err: AppError) -> dict[str, list[str]]:
    out: dict[str, list[str]] = {}
    for d in err.details or []:
        out.setdefault(d.field, []).append(d.message)
    return out


@pytest.fixture
def main() -> LoadedTable:
    return table({"id": ["1", "2", "3", "4"], "country": ["Spain", " spain ", "Canada", None]})


@pytest.fixture
def lookup() -> LoadedTable:
    return table({"country": ["Spain", "Italy"], "region": ["Europe", "Europe"]})


def test_normalise_key():
    assert normalise_key("  Spain ") == "spain"
    assert normalise_key("7.0") == "7" and normalise_key("7.5") == "7.5"
    assert normalise_key("007") == "007"
    assert normalise_key("-3.000") == "-3"
    assert normalise_key("") is None and normalise_key(None) is None and normalise_key("   ") is None


def test_left_join_keeps_rows_and_main_columns(main, lookup):
    r = join_tables(main, lookup, "country", "country", "lookup", **BIG)
    assert list(r.table.frame.columns) == ["id", "country", "region"]
    assert r.table.frame["region"].tolist() == ["Europe", "Europe", None, None]
    pd.testing.assert_frame_equal(r.table.frame[["id", "country"]], main.frame)
    assert r.table.file_type == "csv" and r.table.sheets == [] and r.table.sheet is None
    s = r.summary
    assert (s.main_rows, s.matched_rows, s.unmatched_rows, s.unused_lookup_rows) == (4, 2, 2, 1)
    assert s.match_share == "0.5000"
    assert [(u.value, u.rows) for u in s.unmatched_examples] == [("Canada", 1)]
    assert s.added_columns == ["region"] and s.renamed == {}
    assert s.lookup_filename == "lookup" and s.main_key == "country" and s.lookup_key == "country"


def test_main_notices_kept(main, lookup):
    from app.schemas.explore import Notice

    main.notices.append(Notice(code="x", params={}, message="m"))
    r = join_tables(main, lookup, "country", "country", "lookup", **BIG)
    assert [n.code for n in r.table.notices] == ["x"]
    assert main.notices == [Notice(code="x", params={}, message="m")]


def test_empty_main_key_unmatched():
    main = table({"k": ["a", "", None, "  "], "v": ["1", "2", "3", "4"]})
    lookup = table({"key": ["A"], "extra": ["x"]})
    r = join_tables(main, lookup, "k", "key", "l", **BIG)
    assert r.table.frame["extra"].tolist() == ["x", None, None, None]
    assert r.summary.matched_rows == 1 and r.summary.unmatched_rows == 3
    assert r.summary.unmatched_examples == []
    assert r.summary.added_columns == ["extra"]


def test_lookup_key_dropped(main, lookup):
    r = join_tables(main, lookup, "country", "country", "l", **BIG)
    assert "country_2" not in r.table.frame.columns
    assert r.summary.renamed == {} and r.table.notices == []


def test_lookup_key_with_other_name_dropped(main):
    lookup = table({"nation": ["Spain"], "region": ["Europe"]})
    r = join_tables(main, lookup, "country", "nation", "l", **BIG)
    assert list(r.table.frame.columns) == ["id", "country", "region"]


def test_rename_on_clash():
    main = table({"id": ["1"], "name": ["a"], "name (lookup)": ["b"]})
    lookup = table({"id": ["1"], "name": ["z"]})
    r = join_tables(main, lookup, "id", "id", "lookup", **BIG)
    assert list(r.table.frame.columns) == ["id", "name", "name (lookup)", "name (lookup)_2"]
    assert r.summary.renamed == {"name": "name (lookup)_2"}
    assert r.summary.added_columns == ["name (lookup)_2"]
    [notice] = r.table.notices
    assert notice.code == "join_renamed"
    assert notice.params == {"column": "name", "name": "name (lookup)_2"}


def test_rename_simple():
    main = table({"id": ["1"], "name": ["a"]})
    lookup = table({"id": ["1"], "name": ["z"]})
    r = join_tables(main, lookup, "id", "id", "lookup", **BIG)
    assert r.summary.renamed == {"name": "name (lookup)"}


def test_duplicates_after_normalisation(main):
    dup = table({"country": ["Spain", " spain ", "Italy"], "region": ["E", "E", "E"]})
    with pytest.raises(AppError) as e:
        join_tables(main, dup, "country", "country", "l", **BIG)
    assert e.value.status == 422 and e.value.code == "lookup_key_not_unique"
    d = details(e.value)
    assert d["column"] == ["country"] and d["duplicates"] == ["1"] and d["example"] == ["Spain"]
    assert "'Spain'" in e.value.message and "' spain '" in e.value.message


def test_unknown_column(main, lookup):
    with pytest.raises(AppError) as e:
        join_tables(main, lookup, "nope", "country", "l", **BIG)
    assert e.value.status == 422 and e.value.code == "join_unknown_column"
    assert details(e.value) == {"side": ["main"], "column": ["nope"]}
    with pytest.raises(AppError) as e:
        join_tables(main, lookup, "country", "nope", "l", **BIG)
    assert details(e.value) == {"side": ["lookup"], "column": ["nope"]}


def test_too_large(main, lookup):
    with pytest.raises(AppError) as e:
        join_tables(main, lookup, "country", "country", "l", max_columns=2, max_cells=10**6)
    assert e.value.code == "join_too_large"
    assert details(e.value)["columns"] == ["3"]
    with pytest.raises(AppError) as e:
        join_tables(main, lookup, "country", "country", "l", max_columns=200, max_cells=4)
    assert e.value.code == "join_too_large" and details(e.value)["cells"] == ["12"]


def test_zero_rows():
    main = table({"k": [], "v": []})
    lookup = table({"k": ["a"], "x": ["1"]})
    r = join_tables(main, lookup, "k", "k", "l", **BIG)
    assert r.summary.match_share == "0.0000" and r.summary.unused_lookup_rows == 1
    assert list(r.table.frame.columns) == ["k", "v", "x"]


def test_unmatched_examples_top5_by_count():
    keys = ["g"] * 3 + ["b"] * 2 + ["a"] * 2 + ["c", "d", "e", "f"] + ["hit"]
    main = table({"k": keys})
    lookup = table({"k": ["HIT"], "x": ["1"]})
    r = join_tables(main, lookup, "k", "k", "l", **BIG)
    assert [(u.value, u.rows) for u in r.summary.unmatched_examples] == [
        ("g", 3), ("a", 2), ("b", 2), ("c", 1), ("d", 1),
    ]
    assert r.summary.unmatched_rows == 11


def test_unmatched_examples_group_by_normalised_key():
    main = table({"k": ["Canada", " canada", "x"]})
    lookup = table({"k": ["x"], "v": ["1"]})
    r = join_tables(main, lookup, "k", "k", "l", **BIG)
    assert [(u.value, u.rows) for u in r.summary.unmatched_examples] == [("Canada", 2)]


def test_numeric_keys_match_float_text():
    main = table({"id": ["7", "8.0", "009"]})
    lookup = table({"id": ["7.0", "8", "9"], "v": ["a", "b", "c"]})
    r = join_tables(main, lookup, "id", "id", "l", **BIG)
    assert r.table.frame["v"].tolist() == ["a", "b", None]


def test_suggest_keys_ranks_and_filters():
    main = table({
        "respondent_id": ["r1", "r2", "r3", "r4"],
        "country": ["Spain", "France", "Spain", "Peru"],
    })
    lookup = table({"country": ["Spain", "France", "Italy"], "region": ["Europe", "Europe", "Europe"]})
    out = suggest_keys(main, lookup)
    assert [(s.main_key, s.lookup_key) for s in out] == [("country", "country")]
    s = out[0]
    assert s.match_share == "0.7500" and s.lookup_unique
    assert (s.matched_rows, s.main_rows) == (3, 4)


def test_suggest_keys_explicit_pair():
    main = table({"country": ["Spain", "France"]})
    lookup = table({"country": ["Spain", "France"], "region": ["Europe", "Europe"]})
    [s] = suggest_keys(main, lookup, ("country", "region"))
    assert (s.main_key, s.lookup_key) == ("country", "region")
    assert s.lookup_unique is False and s.matched_rows == 0 and s.match_share == "0.0000"


def test_suggest_keys_explicit_unknown_column():
    main = table({"country": ["Spain"]})
    lookup = table({"country": ["Spain"]})
    with pytest.raises(AppError) as e:
        suggest_keys(main, lookup, ("country", "nope"))
    assert e.value.code == "join_unknown_column"


def test_suggest_keys_name_tiebreak():
    main = table({"code": ["a", "b"], "Country": ["a", "b"]})
    lookup = table({"country": ["a", "b"], "label": ["x", "y"]})
    out = suggest_keys(main, lookup)
    assert [(s.main_key, s.lookup_key) for s in out][:2] == [("Country", "country"), ("code", "country")]


def test_suggest_keys_top3_and_empty_keys_excluded():
    main = table({c: ["a", "b", None] for c in ["p", "q", "r", "s"]})
    lookup = table({"k": ["a", "b"]})
    out = suggest_keys(main, lookup)
    assert len(out) == 3
    assert out[0].match_share == "1.0000" and out[0].main_rows == 2
