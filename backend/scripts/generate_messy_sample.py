"""Generate the SYNTHETIC messy survey workbook (M15b).

Synthetic data, invented by a seeded generator. It does not describe any
real person, company or answer. It looks like a real survey export, mess
included, so the site can show how Nodux Studio cleans it:

- sheet "Read me" (one column) comes first; the data is on sheet "Survey";
- two title rows and a blank row above the header;
- a "Total" row at the bottom with the sums of the numeric columns;
- one column with no name and no value;
- 30 formula cells saved without a result (read as blank);
- an id column with a French name ("Identifiant");
- brackets of a measure (age -> age bracket, purchases -> purchase bracket),
  a country code 1:1 with the country name, a region above the country;
- a detail column that is 85 % blank.

40 columns, 4000 answers. Same seed, same content (zip timestamps may still
change the bytes).

Run from backend/:
    .venv\\Scripts\\python.exe scripts\\generate_messy_sample.py
"""

import random
from datetime import date, datetime, timedelta
from pathlib import Path

from openpyxl import Workbook

SEED = 21
ROWS = 4000
OUTPUT = Path(__file__).resolve().parents[2] / "frontend" / "public" / "samples" / "nodux-messy-sample-synthetic.xlsx"
FIXED_TIME = datetime(2026, 12, 11, 12, 0, 0)

COUNTRIES = [
    ("FR", "France", "Europe"), ("ES", "Espagne", "Europe"), ("DE", "Allemagne", "Europe"),
    ("BE", "Belgique", "Europe"), ("CO", "Colombie", "Amérique"), ("MX", "Mexique", "Amérique"),
    ("CA", "Canada", "Amérique"), ("MA", "Maroc", "Afrique"),
]
COUNTRY_WEIGHTS = [30, 12, 10, 8, 14, 10, 9, 7]
DETAILS = [f"Remarque {k:02d}" for k in range(1, 26)]
WORDS = "bon prix service qualité lent rapide aimable retard propre bruyant calme livraison site".split()
HEADER = [
    "Identifiant", None, "Date de réponse", "Âge", "Tranche d'âge", "Genre", "Code pays", "Pays", "Région",
    "Canal", "Achats / an", "Achats (tranche)", "Budget annuel (€)", "Panier moyen (€)", "Ancienneté (mois)",
    "Q1 Qualité", "Q2 Prix", "Q3 Service", "Q4 Livraison", "Q5 Site web", "Satisfaction (0-10)",
    "Abonné", "Détail", "Commentaire", "Suggestion", "Date d'inscription", "Catégorie préférée",
    "Mode de paiement", "Visites / mois", "Temps sur le site (min)", "Retours / an", "Note produit",
    "Réductions utilisées", "Distance magasin (km)", "Taille du foyer", "Revenu mensuel (€)",
    "Score fidélité", "Remise (%)", "Tickets support", "Points cumulés",
]
FORMULA_COLUMN = HEADER.index("Score fidélité")
FORMULA_ROWS = 30
READ_ME = [
    "Synthetic data, invented by a seeded generator. Not real people or answers.",
    "Made for the Nodux Studio demo: it looks like a messy survey export on purpose.",
    "The answers are on the sheet 'Survey'.",
    "Title rows, a Total row, an empty column and formulas without a saved result are included.",
    "Generator: backend/scripts/generate_messy_sample.py (seed 21).",
]


def age_bracket(age: int) -> str:
    if age < 25:
        return "18-24"
    if age < 35:
        return "25-34"
    if age < 50:
        return "35-49"
    if age < 65:
        return "50-64"
    return "65+"


def purchase_bracket(count: int) -> str:
    if count <= 5:
        return "0-5"
    if count <= 15:
        return "6-15"
    if count <= 30:
        return "16-30"
    return "31+"


def _likert(rng: random.Random, mood: float) -> int:
    return min(5, max(1, round(mood + rng.gauss(0, 0.9))))


def build_rows(seed: int = SEED) -> list[list[object]]:
    rng = random.Random(seed)
    start = date(2026, 3, 1)
    rows: list[list[object]] = []
    for i in range(ROWS):
        age = rng.randint(18, 80)
        code, country, region = rng.choices(COUNTRIES, weights=COUNTRY_WEIGHTS)[0]
        purchases = max(0, round(rng.gauss(4 + age / 6, 7)))
        budget = round(max(50.0, purchases * rng.uniform(25, 60) + rng.gauss(300, 120)), 2)
        mood = rng.uniform(1.8, 4.6)
        likert = [_likert(rng, mood) for _ in range(5)]
        satisfaction = min(10, max(0, round(mood * 2 + rng.gauss(0, 1.2))))
        answered = start + timedelta(days=rng.randint(0, 270))
        signed_up = answered - timedelta(days=rng.randint(30, 1500))
        rows.append([
            i + 1,
            None,
            answered,
            age,
            age_bracket(age),
            rng.choices(["Femme", "Homme", "Autre"], weights=[48, 48, 4])[0],
            code,
            country,
            region,
            rng.choices(["Application", "Site web", "Magasin", "Téléphone"], weights=[40, 33, 18, 9])[0],
            purchases,
            purchase_bracket(purchases),
            budget,
            round(budget / max(1, purchases), 2),
            rng.randint(1, 120),
            *likert,
            satisfaction,
            rng.choice(["oui", "non"]),
            rng.choice(DETAILS) if rng.random() < 0.15 else None,
            " ".join(rng.choices(WORDS, k=rng.randint(4, 10))).capitalize() + f" ({i % 97 + 1}).",
            (" ".join(rng.choices(WORDS, k=rng.randint(6, 14))).capitalize() + ".") if rng.random() < 0.6 else None,
            signed_up,
            rng.choice(["Vêtements", "Chaussures", "Accessoires", "Maison", "Sport"]),
            rng.choice(["Carte", "Espèces", "Virement", "Mobile"]),
            rng.randint(0, 25),
            round(rng.uniform(1, 60), 1),
            rng.randint(0, 6),
            round(rng.uniform(1, 5), 1),
            rng.randint(0, 12),
            round(rng.expovariate(1 / 8), 1),
            rng.randint(1, 6),
            round(rng.gauss(2400, 700), 2),
            None,  # Score fidélité, set below
            rng.choice([0, 5, 10, 15, 20]),
            rng.randint(0, 4),
            rng.randint(0, 5000),
        ])
        excel_row = i + 5  # 2 title rows, 1 blank row, header on row 4
        if i < FORMULA_ROWS:
            rows[-1][FORMULA_COLUMN] = f"=N{excel_row}/10+AD{excel_row}"
        else:
            rows[-1][FORMULA_COLUMN] = round(purchases * 1.5 + rng.uniform(0, 40), 1)
    return rows


def total_row(rows: list[list[object]]) -> list[object]:
    """'Total' under the id column, sums under the numeric columns."""
    total: list[object] = ["Total"]
    for j in range(1, len(HEADER)):
        values = [row[j] for row in rows]
        numbers = [v for v in values if isinstance(v, (int, float)) and not isinstance(v, bool)]
        total.append(round(sum(numbers), 2) if numbers and len(numbers) == len([v for v in values if v is not None]) else None)
    return total


def build_messy_workbook(path: Path, seed: int = SEED) -> None:
    wb = Workbook()
    readme = wb.active
    readme.title = "Read me"
    for line in READ_ME:
        readme.append([line])
    sheet = wb.create_sheet("Survey")
    sheet.append(["Enquête clients 2026 — export brut"])
    sheet.append(["Source : données synthétiques", "Généré le 2026-12-11"])
    sheet.append([])
    sheet.append(HEADER)
    rows = build_rows(seed)
    for row in rows:
        sheet.append(row)
    sheet.append(total_row(rows))
    wb.properties.created = FIXED_TIME
    wb.properties.modified = FIXED_TIME
    wb.properties.creator = "Nodux Studio sample generator"
    path.parent.mkdir(parents=True, exist_ok=True)
    wb.save(path)


def main() -> None:
    build_messy_workbook(OUTPUT)
    print(f"wrote {OUTPUT} ({OUTPUT.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
