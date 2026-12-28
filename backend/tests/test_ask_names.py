"""Ask finds columns by part of their name and in three languages (M23)."""

import pytest

from app.services.ask_names import CONCEPTS, LABEL_GROUPS, SHARED_WITH_KEYWORDS, AskColumn, Names, is_additive
from app.services.ask_words import KEYWORDS, fold_words


def _names(*columns) -> Names:
    return Names([c if isinstance(c, AskColumn) else AskColumn(c, "number") for c in columns])


def _column(names: Names, text: str) -> str | None:
    match = names.column(fold_words(text))
    return match.column if match is not None else None


RETAIL = _names("order_id", "order_date", "category", "quantity", "unit_price", "unit_cost")
SURVEY = _names("age", "country", "channel", "monthly_spend", "subscribed")
FORMS = _names("Horodateur", "Votre ville", "Âge", "Satisfaction (1-10)", "Budget mensuel")


@pytest.mark.parametrize(
    ("names", "text", "column"),
    [
        (RETAIL, "price", "unit_price"),
        (FORMS, "satisfaction", "Satisfaction (1-10)"),
        (FORMS, "ville", "Votre ville"),
        (FORMS, "city", "Votre ville"),
        (FORMS, "ciudades", "Votre ville"),
        (FORMS, "budget", "Budget mensuel"),
    ],
)
def test_part_of_a_name(names, text, column):
    assert _column(names, text) == column


@pytest.mark.parametrize(
    ("text", "column"),
    [
        ("país", "country"),
        ("países", "country"),
        ("pays", "country"),
        ("gasto mensual", "monthly_spend"),
        ("mensual gasto", "monthly_spend"),
        ("gasto", "monthly_spend"),
        ("dépense", "monthly_spend"),
        ("edad", "age"),
        ("canal", "channel"),
        ("abonnés", "subscribed"),
    ],
)
def test_other_language(text, column):
    assert _column(SURVEY, text) == column


def test_words_with_a_stopword_between():
    assert _column(RETAIL, "fecha de pedido") == "order_date"


def test_a_word_that_only_describes_is_no_name():
    # "monthly nps" is not monthly_spend and "units" is not unit_price.
    assert SURVEY.column(("monthly",)) is None
    assert _names("unit_price").column(("units",)) is None


def test_every_word_must_be_in_the_name():
    assert SURVEY.column(("spend", "growth")) is None
    assert SURVEY.column(("spend", "gasto")) is None


def test_shared_word():
    two = _names("unit_price", "sale_price")
    match = two.column(("price",))
    assert match is not None and match.column is None
    codes = _names(AskColumn("country_code", "category"), AskColumn("country", "category"))
    assert _column(codes, "país") == "country"


def test_identifier_by_its_short_name():
    match = RETAIL.column(("orders",))
    assert match.column == "order_id" and match.short_id
    assert _names("CustomerID").column(("clientes",)).short_id
    assert not RETAIL.column(("price",)).short_id
    # a real column with that name is not an identifier
    assert _column(_names(AskColumn("Code pays", "category"), AskColumn("Pays", "category")), "country") == "Pays"


def test_labels():
    names = Names([
        AskColumn("country", "category", ("Germany", "United States", "Spain")),
        AskColumn("gender", "category", ("female", "male")),
        AskColumn("size", "category", ("S", "M", "F")),
    ])
    assert names.label(("alemania",)) == names.label(("allemagne",)) == ("country", "Germany")
    assert names.label(("estados", "unidos")) == ("country", "United States")
    assert names.label(("mujeres",)) == names.label(("femmes",)) == names.label(("women",)) == ("gender", "female")
    assert names.label(("francia",)) is None
    assert names.label(("banana",)) is None


def test_one_letter_genders_need_a_gender_column():
    assert Names([AskColumn("Sexo", "category", ("F", "M"))]).label(("mujeres",)) == ("Sexo", "F")
    assert Names([AskColumn("size", "category", ("F", "M"))]).label(("women",)) is None


def test_two_labels_fit():
    names = Names([AskColumn("country", "category", ("Germany", "Alemania"))])
    assert names.label(("allemagne",)) is None


def test_word_lists_are_clean():
    words = [w for group in CONCEPTS.values() for w in group]
    assert all(fold_words(w) == (w,) for w in words)
    clash = {w for w in words if (w,) in KEYWORDS}
    assert clash == set(SHARED_WITH_KEYWORDS)
    labels = [name for group in LABEL_GROUPS for name in group]
    assert len(labels) == len(set(labels))
    # "usa" is also a Spanish verb: in a file with that country it is the country
    assert {name for name in labels if fold_words(name) in KEYWORDS} == {"usa"}


@pytest.mark.parametrize(
    "name", ["quantity", "Sales", "Ventas", "total_amount", "Quantité", "revenue", "Units", "Ingresos", "profit"]
)
def test_additive(name):
    assert is_additive(name)


@pytest.mark.parametrize(
    "name",
    [
        "unit_price", "sale_price", "sales_rate", "average_sales", "Sales %", "profit margin", "satisfaction",
        "Revenu mensuel (€)", "age", "monthly_spend", "sales per day",
    ],
)
def test_not_additive(name):
    assert not is_additive(name)
