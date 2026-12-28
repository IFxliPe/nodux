import math

import pandas as pd
import pytest

from app.core.errors import AppError
from app.services.typing_rules import NULL_MARKERS, ROLE_OF, infer_column, name_words, type_table


def _infer(values, name="col"):
    return infer_column(name, pd.Series(values, dtype=object))


@pytest.mark.parametrize(
    ("values", "kind", "separator"),
    [
        (["1.234,56", "12,5", "3"], "number", ","),
        (["1,234.56", "12.5"], "number", "."),
        (["$ 1,200", "€3", "45%"], "number", "."),
        (["1", "2", "3"], "integer", "."),
        (["-4", "+7", "1 000"], "integer", "."),
    ],
)
def test_numbers(values, kind, separator):
    typing = _infer(values)
    assert typing.kind == kind
    assert typing.decimal_separator == separator
    assert typing.unparsed == 0


def test_spanish_excel_export_numbers_convert():
    frame = pd.DataFrame({"amount": ["1.234,56", "12,5", "3"], "x": ["a", "b", "c"]}, dtype=object)
    typed = type_table(frame)
    assert typed.frame["amount"].tolist() == [1234.56, 12.5, 3.0]


def test_null_markers_are_missing_not_mixed():
    typing = _infer(["5", "N/A", "-", None, "7", "nan", "#N/A", "null", "None", "—", "na"])
    assert typing.kind == "integer"
    assert typing.unparsed == 0
    assert "#n/a" in NULL_MARKERS


def test_95_percent_rule_keeps_numeric_with_unparsed():
    typing = _infer([str(i) for i in range(19)] + ["abc"])
    assert typing.kind == "integer"
    assert typing.unparsed == 1


def test_below_95_percent_is_not_numeric():
    typing = _infer([str(i) for i in range(18)] + ["abc", "def"])
    assert typing.kind not in ("integer", "number")


@pytest.mark.parametrize(
    ("values", "kind", "fmt", "ambiguous"),
    [
        (["2026-01-05", "2026-02-10"], "date", "%Y-%m-%d", False),
        (["31/12/2026", "05/01/2026"], "date", "%d/%m/%Y", False),
        (["12/31/2026", "05/01/2026"], "date", "%m/%d/%Y", False),
        (["01/02/2026", "03/04/2026"], "date", "%d/%m/%Y", True),
        (["2026-01-05T08:30:00"] * 2 + ["2026-01-06T09:00:00"], "datetime", "%Y-%m-%dT%H:%M:%S", False),
        (["31.12.2026", "05.01.2026"], "date", "%d.%m.%Y", False),
    ],
)
def test_dates(values, kind, fmt, ambiguous):
    typing = _infer(values)
    assert typing.kind == kind
    assert typing.date_format == fmt
    assert typing.ambiguous_dates is ambiguous


def test_spanish_dates_convert():
    frame = pd.DataFrame({"day": ["31/12/2026", "05/01/2026"], "x": ["a", "b"]}, dtype=object)
    typed = type_table(frame)
    assert [d.isoformat()[:10] for d in typed.frame["day"]] == ["2026-12-31", "2026-01-05"]


def test_boolean_vocabulary_ignores_accents_and_case():
    typing = _infer(["yes", "no", "Sí", "oui", "non", "TRUE"])
    assert typing.kind == "boolean"


def test_boolean_values_convert():
    frame = pd.DataFrame({"ok": ["yes", "No", None], "x": ["a", "b", "c"]}, dtype=object)
    assert type_table(frame).frame["ok"].tolist() == [True, False, None]


def test_integer_id_by_name():
    assert _infer([str(i) for i in range(1, 51)], name="respondent_id").kind == "id"


def test_unique_floats_are_numbers():
    assert _infer([f"{i}.25" for i in range(50)], name="price").kind == "number"


def test_unique_integers_without_id_name_are_integers():
    assert _infer([str(i) for i in range(50)], name="age").kind == "integer"


def test_short_codes_are_id():
    assert _infer([f"A-{i:04d}" for i in range(1, 51)]).kind == "id"


def test_few_distinct_values_are_category():
    assert _infer(["red", "green", "blue", "cyan", "gray"] * 120).kind == "category"


def test_long_distinct_sentences_are_text():
    values = [f"Sentence number {i:04d} says something long enough to be free text." for i in range(600)]
    assert _infer(values).kind == "text"


def test_empty_and_constant():
    assert _infer([None, "NA", "-"]).kind == "empty"
    assert _infer(["x", "x", None]).kind == "constant"


def test_roles():
    assert ROLE_OF["integer"] == "measure"
    assert ROLE_OF["boolean"] == "dimension"
    assert ROLE_OF["date"] == "time"
    assert ROLE_OF["id"] == "identifier"
    assert ROLE_OF["text"] == "free_text"
    assert ROLE_OF["constant"] == "ignored"


def _frame():
    return pd.DataFrame(
        {
            "zip": ["75001", "75002", "75003", "75004"],
            "note": ["good", "bad", "12", "ok"],
        },
        dtype=object,
    )


def test_override_to_category():
    typed = type_table(_frame(), overrides={"zip": "category"})
    assert typed.typing["zip"].kind == "category"
    assert "zip" in typed.overridden
    assert typed.frame["zip"].tolist() == ["75001", "75002", "75003", "75004"]


def test_override_to_number_counts_unparsed():
    typed = type_table(_frame(), overrides={"note": "number"})
    assert typed.typing["note"].kind == "number"
    assert typed.typing["note"].unparsed == 3
    values = typed.frame["note"].tolist()
    assert values[2] == 12.0
    assert math.isnan(values[0])


def test_override_unknown_column():
    with pytest.raises(AppError) as err:
        type_table(_frame(), overrides={"missing": "number"})
    assert err.value.status == 422
    assert err.value.code == "invalid_overrides"


def test_override_unknown_kind():
    with pytest.raises(AppError) as err:
        type_table(_frame(), overrides={"zip": "banana"})
    assert err.value.code == "invalid_overrides"


def test_typed_frame_dtypes():
    frame = pd.DataFrame(
        {"n": ["1", "2"], "d": ["2026-01-01", "2026-01-02"], "c": ["a", "NA"]}, dtype=object
    )
    typed = type_table(frame)
    assert typed.frame["n"].dtype == "float64"
    assert str(typed.frame["d"].dtype).startswith("datetime64")
    assert typed.frame["c"].tolist() == ["a", None]


# ---------------------------------------------------------------- id names + derived (M15b)


@pytest.mark.parametrize("name", ["Identifiant", "identificador", "Numéro", "N°", "ref", "Código cliente"])
def test_id_names(name):
    values = pd.Series([str(1000 + i) for i in range(100)], dtype=object)
    assert infer_column(name, values).kind == "id"


@pytest.mark.parametrize("name", ["Nombre de vigilances", "Numéro de semaine"])
def test_id_near_misses(name):
    values = pd.Series([str(i % 7) for i in range(100)], dtype=object)
    assert infer_column(name, values).kind == "integer"


def test_unique_integers_without_id_name_stay_integer():
    values = pd.Series([str(1000 + i) for i in range(100)], dtype=object)
    assert infer_column("Budget annuel (€)", values).kind == "integer"


def _bracketed():
    ages = [18 + (i * 7) % 70 for i in range(100)]
    return pd.DataFrame({
        "age": [str(a) for a in ages],
        "bracket": ["young" if a < 40 else "old" for a in ages],
    }, dtype=object)


def test_type_table_sets_derived():
    typed = type_table(_bracketed())
    assert typed.derived.brackets == frozenset({("age", "bracket")})


def test_apply_filters_keeps_derived():
    from app.schemas.explore import FilterClause
    from app.services.filters import apply_filters

    typed = type_table(_bracketed())
    filtered = apply_filters(typed, [FilterClause(column="bracket", op="eq", value="young")])
    assert len(filtered.frame) < len(typed.frame)
    assert filtered.derived == typed.derived


def test_bare_n_is_a_count_not_an_id():
    values = pd.Series([str(i) for i in range(100)], dtype=object)
    assert infer_column("n", values).kind == "integer"


# ---------------------------------------------------------------- no-answer words (M22)


def _with_word(word: str, times: int, total: int = 60) -> list[str]:
    return [word if i < times else f"{i},5" for i in range(total)]


@pytest.mark.parametrize("word", ["n.c.", "NSP", "..", "?", "Sin dato", "#DIV/0!", "--", "unknown"])
def test_no_answer_words_in_numbers(word):
    frame = pd.DataFrame({"x": _with_word(word, 6)}, dtype=object)
    typed = type_table(frame)
    assert typed.typing["x"].kind == "number"
    assert typed.typing["x"].unparsed == 6
    assert typed.typing["x"].decimal_separator == ","
    assert typed.frame["x"].isna().sum() == 6
    assert typed.frame["x"].iloc[6] == 6.5


def test_no_answer_words_do_not_vote_for_the_separator():
    # 25 whole numbers, 15 with a comma, 20 "n.c.": the dots of the word are not decimals
    values = [str(i) for i in range(25)] + [f"{i},5" for i in range(15)] + ["n.c."] * 20
    typing = _infer(values)
    assert (typing.kind, typing.decimal_separator, typing.unparsed) == ("number", ",", 20)


def test_no_answer_words_need_half():
    assert _infer(_with_word("n.c.", 36)).kind not in ("number", "integer")


def test_other_words_still_break_a_number_column():
    assert _infer(_with_word("voir note", 6)).kind not in ("number", "integer")


def test_no_answer_words_stay_in_categories():
    frame = pd.DataFrame({"x": ["Oui", "Non", "NSP"] * 20}, dtype=object)
    typed = type_table(frame)
    assert typed.typing["x"].kind == "category"
    assert set(typed.frame["x"]) == {"Oui", "Non", "NSP"}


# ---------------------------------------------------------------- more dates (M22)


def test_ambiguous_two_digit_years():
    frame = pd.DataFrame({"d": ["01/02/25", "03/04/25", "05/06/25"] * 20}, dtype=object)
    typed = type_table(frame)
    assert typed.typing["d"].kind == "date"
    assert typed.typing["d"].ambiguous_dates
    assert str(typed.frame["d"].iloc[0].date()) == "2025-02-01"


def test_ambiguous_day_and_month_with_a_time():
    typing = _infer(["1/2/2010 8:26", "3/4/2010 9:10"] * 20)
    assert (typing.kind, typing.ambiguous_dates) == ("datetime", True)
    clear = _infer(["1/2/2010 8:26", "23/4/2010 9:10"] * 20)
    assert (clear.kind, clear.ambiguous_dates) == ("datetime", False)


def test_one_order_per_column():
    assert _infer(["31/12/25", "12/31/25"] * 30).kind == "category"


def test_flex_unparsed():
    values = ["bad", "worse"] + [f"{i % 28 + 1}/12/2025 09:{i % 60:02}:22" for i in range(98)]
    typing = _infer(values)
    assert (typing.kind, typing.unparsed) == ("datetime", 2)


def test_flex_date_only_and_dropped_zone():
    assert _infer([f"Jan {i % 28 + 1}, 2024" for i in range(60)]).kind == "date"
    typing = _infer([f"2024-01-{i % 28 + 1:02}T10:00:00Z" for i in range(60)])
    assert (typing.kind, typing.date_format) == ("datetime", "flex:ymd:zone")


def test_override_to_date_uses_new_reader():
    values = ["Jan 5, 2024"] * 5 + ["?"] * 5  # half unread: never a date by itself
    frame = pd.DataFrame({"d": values}, dtype=object)
    typed = type_table(frame, {"d": "date"})
    assert typed.typing["d"].unparsed == 5
    assert str(typed.frame["d"].iloc[0].date()) == "2024-01-05"
    plain = type_table(pd.DataFrame({"d": ["2024-01-05", "2024-01-06"]}, dtype=object), {"d": "date"})
    assert plain.typing["d"].date_format == "%Y-%m-%d"


# ---------------------------------------------------------------- codes and repeated names (M22)


@pytest.mark.parametrize(
    ("name", "words"),
    [
        ("CustomerID", ["customer", "id"]), ("PassengerId", ["passenger", "id"]), ("IDClient", ["id", "client"]),
        ("Code postal", ["code", "postal"]), ("N° élève", ["no", "eleve"]), ("NuméroÉlève", ["numero", "eleve"]),
        ("order_id_2", ["order", "id", "2"]), ("iPhone", ["iphone"]), ("", []),
    ],
)
def test_name_words(name, words):
    assert name_words(name) == words


@pytest.mark.parametrize(
    "name",
    ["CustomerID", "customer_id", "Postal Code", "code_postal", "ZIP", "StockCode", "SIRET", "Code INSEE",
     "InvoiceNo", "Téléphone", "Order ref", "key"],
)
def test_codes_are_never_measures(name):
    repeated = _infer([str(17850 + i % 10) for i in range(60)], name)
    assert (repeated.kind, repeated.decimal_separator) == ("category", None)
    many = _infer([str(17850 + i % 70) for i in range(200)], name)  # too many for a category
    assert many.kind == "id"
    assert _infer([str(17850 + i) for i in range(60)], name).kind == "id"


def test_codes_exported_as_floats():
    assert _infer([f"{17850 + i % 10}.0" for i in range(60)], "CustomerID").kind == "category"


def test_leading_zeros_are_codes_and_stay():
    frame = pd.DataFrame({"region": ["07030", "42420", "90036"] * 20}, dtype=object)
    typed = type_table(frame)
    assert typed.typing["region"].kind == "category"
    assert set(typed.frame["region"]) == {"07030", "42420", "90036"}
    assert _infer([f"{i:05}" for i in range(60)], "x").kind == "id"


@pytest.mark.parametrize(
    "name",
    ["num_enfants", "number of rooms", "phone_calls", "Nombre d'enfants", "Humid", "decode_time", "Quantity",
     "iPhone", "no_children", "keyboards"],
)
def test_counts_stay_measures(name):
    assert _infer([str(i % 12) for i in range(120)], name).kind == "integer"
    assert _infer(["0", "10", "20"] * 20, name).kind == "integer"


def test_amounts_with_a_code_name_stay_measures():
    # not whole numbers: "unit price ref" is a price
    assert _infer([f"{i % 9}.5" for i in range(60)], "price ref").kind == "number"


def test_repeated_names():
    countries = [f"Country {i}" for i in range(142)]
    assert _infer(countries * 12, "country").kind == "category"
    assert _infer([c.ljust(60, "x") for c in countries] * 12, "country").kind == "text"
    assert _infer((countries + ["a", "b", "c", "d", "e"] + countries)[:204], "cabin").kind == "text"
