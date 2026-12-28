"""Derived columns: brackets of a measure and 1:1 code/label pairs (M15b).

Rules are strict: every real relationship below (near-misses) must stay.
"""

import random

import pandas as pd

from app.services.derived import DerivedColumns, find_derived
from app.services.typing_rules import type_table


def _typed(data: dict, overrides=None):
    return type_table(pd.DataFrame(data, dtype=object), overrides)


def _bracket(age: int) -> str:
    if age < 30:
        return "18-29"
    if age < 45:
        return "30-44"
    if age < 65:
        return "45-64"
    return "65+"


def _ages(n: int = 200, seed: int = 1) -> list[int]:
    rng = random.Random(seed)
    return [rng.randint(18, 90) for _ in range(n)]


def _people(ages, brackets=None, **extra):
    brackets = brackets if brackets is not None else [_bracket(a) for a in ages]
    return _typed({"age": [None if a is None else str(a) for a in ages], "bracket": brackets, **extra})


def test_age_bracket_detected():
    typed = _people(_ages())
    assert ("age", "bracket") in typed.derived.brackets
    assert typed.derived.brackets_of("bracket") == ["age"]
    assert typed.derived.brackets_of("age") == []


def test_equal_endpoints_allowed():
    low = [str(v) for v in range(0, 11)] * 3  # 0..10
    high = [str(v) for v in range(10, 21)] * 3  # 10..20: 10 sits in both groups
    typed = _typed({"score": low + high, "band": ["low"] * len(low) + ["high"] * len(high)})
    assert ("score", "band") in typed.derived.brackets


def test_one_overlapping_row_not_bracket():
    ages = _ages()
    brackets = [_bracket(a) for a in ages]
    ages[0], brackets[0] = 31, "18-29"
    typed = _people(ages, brackets)
    assert typed.derived.brackets == frozenset()


def test_coverage_below_95_not_bracket():
    ages: list[int | None] = list(_ages(200))
    brackets = [_bracket(a) for a in ages]
    for i in range(12):  # 6 % of bracket rows have no age
        ages[i] = None
    typed = _people(ages, brackets)
    assert typed.derived.brackets == frozenset()


def test_coverage_at_95_is_bracket():
    ages: list[int | None] = list(_ages(200))
    brackets = [_bracket(a) for a in ages]
    for i in range(10):  # exactly 5 % missing
        ages[i] = None
    assert ("age", "bracket") in _people(ages, brackets).derived.brackets


def test_constant_measure_not_bracket():
    n = 60
    typed = _typed({
        "five": ["5"] * (n - 1) + [None],  # constant: ignored, never a measure
        "five_or_six": ["5"] * (n - 1) + ["6"],
        "group": ["a", "b", "c"] * (n // 3),
    })
    assert typed.derived.brackets == frozenset()


def test_single_value_groups_overlap():
    # Groups a and b both hold only 3: same range, so not brackets.
    typed = _typed({"m": ["3"] * 20 + ["3"] * 20 + ["5"] * 20, "g": ["a"] * 20 + ["b"] * 20 + ["c"] * 20})
    assert typed.derived.brackets == frozenset()


def test_real_relationship_stays():
    rng = random.Random(3)
    regions = ["north", "south", "east", "west"] * 50
    base = {"north": 2000, "south": 2600, "east": 3100, "west": 3500}
    income = [str(base[r] + rng.randint(-700, 700)) for r in regions]
    typed = _typed({"region": regions, "income": income})
    assert typed.derived.brackets == frozenset()


def test_small_table_never_flagged():
    typed = _typed({"age": ["20", "35", "50", "70"] * 4, "bracket": ["18-29", "30-44", "45-64", "65+"] * 4})
    assert typed.derived == DerivedColumns()


def test_code_label_one_to_one():
    names = {"DE": "Germany", "FR": "France", "ES": "Spain", "IT": "Italy"}
    codes = list(names) * 15
    typed = _typed({"country_code": codes, "country": [names[c] for c in codes]})
    assert typed.derived.codes == (("country_code", "country"),)
    assert typed.derived.code_columns == frozenset({"country_code"})
    assert typed.derived.label_of("country_code") == "country"
    assert typed.derived.label_of("country") is None


def test_numeric_label_loses_to_words():
    # "1"/"2"/"3" as categories (forced) against words: the words are kept.
    words = {"1": "Low", "2": "Mid", "3": "High"}
    level = list(words) * 20
    typed = _typed({"level_label": [words[v] for v in level], "level_id": level}, {"level_id": "category"})
    assert typed.derived.codes == (("level_id", "level_label"),)


def test_code_label_with_few_missing_still_one_to_one():
    names = {"DE": "Germany", "FR": "France"}
    codes = list(names) * 30
    labels = [names[c] for c in codes]
    labels[0] = None  # 1 of 60 rows: 98 % coverage
    typed = _typed({"cc": codes, "country": labels})
    assert typed.derived.codes == (("cc", "country"),)


def test_hierarchy_not_merged():
    region_of = {"Germany": "Europe", "France": "Europe", "Japan": "Asia", "China": "Asia"}
    countries = list(region_of) * 15
    typed = _typed({"country": countries, "region": [region_of[c] for c in countries]})
    assert typed.derived.codes == ()


def test_one_value_breaks_one_to_one():
    names = {"DE": "Germany", "FR": "France", "ES": "Spain"}
    codes = list(names) * 20
    labels = [names[c] for c in codes]
    labels[3] = "Spain"  # DE (row 3) once labelled Spain
    typed = _typed({"cc": codes, "country": labels})
    assert typed.derived.codes == ()


def test_chain_keeps_one():
    short = {"D": "DEU", "F": "FRA", "S": "ESP"}
    long = {"D": "Germany (Federal Republic)", "F": "France", "S": "Spain"}
    keys = list(short) * 20
    typed = _typed({
        "code": keys,
        "short": [short[k] for k in keys],
        "long": [long[k] for k in keys],
    })
    assert typed.derived.codes == (("code", "long"), ("short", "long"))
    assert typed.derived.code_columns == frozenset({"code", "short"})


def test_numeric_column_with_words_is_bracket():
    words = {1: "Low", 2: "Mid", 3: "High"}
    level = [1, 2, 3] * 20
    typed = _typed({"points": [str(v) for v in level], "level": [words[v] for v in level]})
    assert typed.typing["points"].kind == "integer"
    assert ("points", "level") in typed.derived.brackets


def test_numeric_code_with_a_code_name_restates_its_label():
    # M22: "level_code" is a code by name, so it pairs with its label instead
    words = {1: "Low", 2: "Mid", 3: "High"}
    level = [1, 2, 3] * 20
    typed = _typed({"level_code": [str(v) for v in level], "level": [words[v] for v in level]})
    assert typed.typing["level_code"].kind == "category"
    assert typed.derived.codes == (("level_code", "level"),)


def test_boolean_dimension_can_be_a_bracket():
    ages = _ages()
    typed = _typed({"age": [str(a) for a in ages], "senior": ["yes" if a >= 65 else "no" for a in ages]})
    assert ("age", "senior") in typed.derived.brackets


def test_find_derived_direct():
    typed = _people(_ages())
    again = find_derived(typed.frame, ["bracket"], ["age"])
    assert again == typed.derived


def test_price_list_not_bracket():
    # Each product has one fixed decimal cost: a lookup (a real attribute), not brackets.
    costs = {"Lip Balm": "1.35", "Soap": "2.35", "Mug": "7.94", "Lamp": "19.89"}
    products = list(costs) * 15
    typed = _typed({"product": products, "unit_cost": [costs[p] for p in products]})
    assert typed.typing["unit_cost"].kind == "number"
    assert typed.derived.brackets == frozenset()


def test_retail_sample_has_no_derived():
    from pathlib import Path

    path = Path(__file__).resolve().parents[2] / "frontend" / "public" / "samples" / "nodux-retail-sample-synthetic.csv"
    frame = pd.read_csv(path, dtype=str, keep_default_na=False).astype(object)
    assert type_table(frame).derived == DerivedColumns()
