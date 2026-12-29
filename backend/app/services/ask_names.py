"""Find the column or the label a question names (Ask, M23).

The parser matches exact names itself. This module adds three ways, all from
fixed word lists: part of a name ("price" for unit_price), a name in another
of the three languages ("pais" for country) and an identifier by its short
name ("orders" for order_id). Labels: countries and two genders. When two
columns or labels fit equally, none is chosen. The lists are in docs/ASK.md.
"""

from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import date

from app.services.ask_words import KEYWORDS, fold_words, singular_forms
from app.services.typing_rules import (
    CODE_LAST_WORDS,
    CODE_WORDS,
    ColumnKind,
    Grain,
    is_code_name,
    name_words,
)

# Words that mean the same in a column name. A word may have two meanings.
CONCEPTS: dict[str, tuple[str, ...]] = {
    "country": ("country", "pais", "pays"),
    "city": ("city", "town", "ciudad", "ville"),
    "state": ("state", "province", "estado", "provincia", "etat"),
    "region": ("region",),
    "continent": ("continent", "continente"),
    "age": ("age", "edad"),
    "gender": ("gender", "sex", "genero", "sexo", "genre", "sexe"),
    "price": ("price", "precio", "prix", "tarifa", "tarif"),
    "cost": ("cost", "costo", "coste", "cout"),
    "quantity": ("quantity", "qty", "units", "cantidad", "unidades", "quantite", "unites"),
    "sales": ("sale", "sales", "venta", "ventas", "vente", "ventes"),
    "revenue": ("revenue", "turnover", "ingresos", "facturacion"),
    "income": ("income", "salary", "wage", "ingreso", "salario", "sueldo", "revenu", "salaire"),
    "amount": ("amount", "importe", "monto", "montant"),
    "budget": ("budget", "presupuesto"),
    "spend": ("spend", "spending", "expense", "expenditure", "gasto", "depense"),
    "profit": ("profit", "ganancia", "beneficio", "benefice"),
    "discount": ("discount", "descuento", "remise", "rebaja"),
    "product": ("product", "item", "article", "producto", "articulo", "produit"),
    "category": ("category", "categoria", "categorie"),
    "channel": ("channel", "canal", "canaux"),
    "customer": ("customer", "client", "cliente"),
    "order": ("order", "pedido", "commande"),
    "invoice": ("invoice", "factura", "facture"),
    "store": ("store", "shop", "tienda", "magasin", "boutique"),
    "satisfaction": ("satisfaction", "satisfaccion"),
    "rating": ("rating", "score", "grade", "nota", "puntuacion", "calificacion", "note"),
    "department": ("department", "departamento", "departement"),
    "weight": ("weight", "peso", "poids"),
    "height": ("height", "altura", "hauteur"),
    "duration": ("duration", "duracion", "duree"),
    "distance": ("distance", "distancia"),
    "language": ("language", "idioma", "langue"),
    "type": ("type", "tipo"),
    "status": ("status", "estado", "statut", "etat"),
    "population": ("population", "poblacion"),
    "date": ("date", "fecha"),
    "subscription": (
        "subscribed", "subscriber", "subscription", "suscrito", "suscrita", "suscriptor", "suscripcion",
        "abonne", "abonnee", "abonnement",
    ),
    "service": ("service", "servicio"),
    "quality": ("quality", "calidad", "qualite"),
    "delivery": ("delivery", "entrega", "livraison"),
    "payment": ("payment", "pago", "paiement"),
    "comment": ("comment", "comentario", "commentaire"),
    "visit": ("visit", "visita", "visite"),
    "monthly": ("monthly", "mensual", "mensuel", "mensuelle"),
    "annual": ("annual", "yearly", "anual", "annuel", "annuelle"),
}
# Concept words that are also keywords: "monthly nps" groups by month, "gasto
# mensual" is monthly_spend (a name of two words goes before a keyword).
SHARED_WITH_KEYWORDS = frozenset(CONCEPTS["monthly"] + CONCEPTS["annual"])

# They describe another word: "monthly nps" does not name monthly_spend.
_UNIT_WORDS = frozenset({"unit", "unitario", "unitaria", "unitaire"})
DESCRIBING_WORDS = frozenset({*_UNIT_WORDS, *CONCEPTS["monthly"], *CONCEPTS["annual"]})

# Measures that people add up, unless the name also says it is a rate or an average.
_ADDITIVE = ("=quantity", "=sales", "=revenue", "=amount", "=profit")
# Averaged when a question says nothing, but a percentage of their total makes sense.
_SHARED_TOTALS = ("=spend", "=budget", "=income", "=cost", "=population")
_NOT_ADDITIVE_WORDS = frozenset({
    "rate", "ratio", "percent", "percentage", "pct", "margin", "per", "tasa", "porcentaje", "margen", "por",
    "taux", "pourcentage", "marge", "par",
})  # fmt: skip

GENDERS: tuple[tuple[str, ...], ...] = (
    ("female", "females", "woman", "women", "mujer", "mujeres", "femme", "femmes", "femenino", "feminin"),
    ("male", "males", "man", "men", "hombre", "hombres", "homme", "hommes", "masculino", "masculin"),
)
# Letters only a gender column may use for them ("M" is also a size).
GENDER_LETTERS: tuple[frozenset[str], ...] = (frozenset({"f"}), frozenset({"m", "h"}))
COUNTRIES: tuple[tuple[str, ...], ...] = (
    ("germany", "alemania", "allemagne"),
    ("france", "francia"),
    ("spain", "espana", "espagne"),
    ("italy", "italia", "italie"),
    ("portugal",),
    ("belgium", "belgica", "belgique"),
    ("netherlands", "holland", "paises bajos", "holanda", "pays bas", "hollande"),
    ("switzerland", "suiza", "suisse"),
    ("austria", "autriche"),
    ("united kingdom", "great britain", "uk", "reino unido", "gran bretana", "royaume uni", "grande bretagne"),
    ("ireland", "irlanda", "irlande"),
    ("poland", "polonia", "pologne"),
    ("sweden", "suecia", "suede"),
    ("norway", "noruega", "norvege"),
    ("denmark", "dinamarca", "danemark"),
    ("finland", "finlandia", "finlande"),
    ("greece", "grecia", "grece"),
    ("russia", "rusia", "russie"),
    ("turkey", "turquia", "turquie"),
    ("united states", "united states of america", "usa", "estados unidos", "etats unis"),
    ("canada",),
    ("mexico", "mexique"),
    ("colombia", "colombie"),
    ("argentina", "argentine"),
    ("brazil", "brasil", "bresil"),
    ("chile", "chili"),
    ("peru", "perou"),
    ("ecuador", "equateur"),
    ("venezuela",),
    ("china", "chine"),
    ("japan", "japon"),
    ("india", "inde"),
    ("australia", "australie"),
    ("morocco", "marruecos", "maroc"),
    ("south africa", "sudafrica", "afrique du sud"),
)
LABEL_GROUPS: tuple[tuple[str, ...], ...] = (*COUNTRIES, *GENDERS)

_MIN_LETTERS = 3


def _concepts_by_word() -> dict[str, frozenset[str]]:
    found: dict[str, set[str]] = {}
    for concept, words in CONCEPTS.items():
        for word in words:
            found.setdefault(word, set()).add(f"={concept}")  # "=" keeps concepts apart from words
    return {word: frozenset(names) for word, names in found.items()}


# Keywords that can also be the words of a column name ("price change").
_ROLES_OF_NAMES = frozenset({"share", "verb", "versus", "compare", "change", "howmuch"})

_CONCEPT_OF = _concepts_by_word()
_GROUP_OF = {fold_words(name): index for index, group in enumerate(LABEL_GROUPS) for name in group}


@dataclass(frozen=True)
class AskColumn:
    name: str
    kind: ColumnKind
    values: tuple[str, ...] = ()  # distinct labels, category/boolean only
    finest: Grain = "day"  # year and month columns have no finer period
    span: tuple[date, date] | None = None  # first and last day, date columns only
    periods: frozenset[str] = frozenset()  # the years or months a column with no finer period has


@dataclass(frozen=True)
class NameMatch:
    column: str | None  # None: two columns fit equally
    short_id: bool = False  # an identifier without its code word ("orders")


def _meanings(word: str) -> frozenset[str]:
    """The word, its singular forms and the concepts they belong to."""
    forms = {form[0] for form in singular_forms((word,))}
    return frozenset(forms).union(*(_CONCEPT_OF.get(form, frozenset()) for form in forms))


def is_additive(name: str) -> bool:
    """Whether a measure is added up when the question does not say how."""
    words = name_words(name)
    means = frozenset().union(*map(_meanings, words))
    averaged = any((keyword := KEYWORDS.get((word,))) is not None and keyword.arg == "mean" for word in words)
    if averaged or "%" in name or "=price" in means or not _NOT_ADDITIVE_WORDS.isdisjoint(words):
        return False
    return not means.isdisjoint(_ADDITIVE)


def can_be_shared(name: str) -> bool:
    """Whether a part of the total makes sense: units or a budget, not a price or a rating."""
    if is_additive(name):
        return True
    words = name_words(name)
    means = frozenset().union(*map(_meanings, words))
    averaged = any((keyword := KEYWORDS.get((word,))) is not None and keyword.arg == "mean" for word in words)
    if averaged or "%" in name or "=price" in means or not (_NOT_ADDITIVE_WORDS | _UNIT_WORDS).isdisjoint(words):
        return False
    return not means.isdisjoint(_SHARED_TOTALS)


def is_quantity(name: str) -> bool:
    return is_additive(name) and any("=quantity" in _meanings(word) for word in name_words(name))


def _is_stop(word: str) -> bool:
    keyword = KEYWORDS.get((word,))
    return keyword is not None and keyword.role == "stop"


@dataclass(frozen=True)
class _Name:
    keys: tuple[frozenset[str], ...]  # one per word that counts
    describing: tuple[bool, ...]
    complete: bool  # no word was left out except stopwords and digits
    is_id: bool


def _name(column: str) -> _Name:
    words, complete = name_words(column), True
    keys, describing = [], []
    for at, word in enumerate(words):
        if _is_stop(word) or word.isdigit():
            continue
        is_code = word in CODE_WORDS or (at == len(words) - 1 and word in CODE_LAST_WORDS)
        keyword = KEYWORDS.get((word,))
        is_keyword = (
            keyword is not None and word not in SHARED_WITH_KEYWORDS and keyword.role not in _ROLES_OF_NAMES
        )
        if is_code or not word.isalpha() or is_keyword:
            complete = False
            continue
        keys.append(_meanings(word))
        describing.append(word in DESCRIBING_WORDS)
    return _Name(tuple(keys), tuple(describing), complete, is_code_name(column))


def _fits(span: Sequence[frozenset[str]], name: _Name) -> bool:
    """Each word of the span meets its own word of the name, one of them a real one."""

    def place(at: int, taken: frozenset[int]) -> bool:
        if at == len(span):
            return any(not name.describing[k] for k in taken)
        return any(
            place(at + 1, taken | {k})
            for k, key in enumerate(name.keys)
            if k not in taken and not key.isdisjoint(span[at])
        )

    return bool(span) and len(span) <= len(name.keys) and place(0, frozenset())


def is_gender_name(column: str) -> bool:
    return any("=gender" in key for key in _name(column).keys)


def is_label_word(words: tuple[str, ...]) -> bool:
    """A country or a gender, in any of the three languages."""
    return words in _GROUP_OF


class Names:
    """The names and labels of one file, ready to be looked up."""

    def __init__(self, columns: Iterable[AskColumn]) -> None:
        columns = list(columns)
        self._names = [(column.name, _name(column.name)) for column in columns]
        self._labels: dict[int, list[tuple[str, str]]] = {}
        for column in columns:
            is_gender = is_gender_name(column.name)
            for label in column.values:
                group = self._group_of_label(fold_words(label), is_gender)
                if group is not None:
                    self._labels.setdefault(group, []).append((column.name, label))

    @staticmethod
    def _group_of_label(words: tuple[str, ...], is_gender: bool) -> int | None:
        if is_gender and len(words) == 1:
            for index, letters in enumerate(GENDER_LETTERS):
                if words[0] in letters:
                    return len(COUNTRIES) + index
        return _GROUP_OF.get(words)

    def column(self, span: tuple[str, ...]) -> NameMatch | None:
        """Whole names first, then identifiers by their short name, then parts."""
        if _is_stop(span[0]) or _is_stop(span[-1]):
            return None
        words = [word for word in span if not _is_stop(word)]
        if any(not word.isalpha() or len(word) < _MIN_LETTERS for word in words):
            return None
        meanings = [_meanings(word) for word in words]
        fits = [(column, name) for column, name in self._names if _fits(meanings, name)]
        whole = [column for column, name in fits if name.complete and len(name.keys) == len(words)]
        short = [column for column, name in fits if name.is_id and len(name.keys) == len(words)]
        for found, short_id in ((whole, False), (short, True), ([column for column, _ in fits], False)):
            if found:
                return NameMatch(found[0] if len(found) == 1 else None, short_id and len(found) == 1)
        return None

    def label(self, span: tuple[str, ...]) -> tuple[str, str] | None:
        """(column, label) for a country or a gender in another language, if only one fits."""
        found = self._labels.get(_GROUP_OF.get(span, -1), [])
        return found[0] if len(found) == 1 else None
