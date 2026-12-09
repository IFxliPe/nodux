import math

import pandas as pd
import pytest

from app.core.errors import AppError
from app.services.typing_rules import NULL_MARKERS, ROLE_OF, infer_column, type_table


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
