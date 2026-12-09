"""Generate the SYNTHETIC customer survey sample (CSV and XLSX).

Synthetic data, invented by a seeded generator. It does not describe any
real person, company or answer. The output is deterministic: running the
script again produces the same rows.

Columns: respondent_id, submitted_at, age, gender, country, channel,
satisfaction (1-5), nps (0-10, follows satisfaction), monthly_spend (decimal,
about 8 % missing, a few outliers), subscribed (yes/no), comment (free text,
about 40 % empty).

Run from backend/:
    .venv\\Scripts\\python.exe scripts\\generate_survey_sample.py
"""

import csv
import random
from datetime import date, datetime, timedelta
from pathlib import Path

from openpyxl import Workbook

SEED = 42
ROWS = 600
START = date(2026, 5, 1)
DAYS = 183  # about six months
SAMPLES = Path(__file__).resolve().parents[2] / "frontend" / "public" / "samples"
CSV_OUTPUT = SAMPLES / "nexus-survey-sample-synthetic.csv"
XLSX_OUTPUT = SAMPLES / "nexus-survey-sample-synthetic.xlsx"
LABEL = "Synthetic data, invented by a seeded generator. Not real people or answers."

HEADER = [
    "respondent_id", "submitted_at", "age", "gender", "country", "channel",
    "satisfaction", "nps", "monthly_spend", "subscribed", "comment",
]
GENDERS = (("female", 46), ("male", 46), ("non-binary", 4), ("prefer not to say", 4))
COUNTRIES = (("France", 30), ("Spain", 20), ("Colombia", 18), ("Germany", 14), ("Mexico", 10), ("Canada", 8))
CHANNELS = (("app", 40), ("web", 35), ("store", 15), ("phone", 10))

OPENINGS = {
    "low": ["Delivery was late again", "The app keeps logging me out", "Support never answered my message",
            "Prices went up without notice", "The product broke after a week"],
    "mid": ["Service is fine overall", "Delivery times are acceptable", "The app works but feels slow",
            "Good prices, average support", "Nothing special to report"],
    "high": ["Fast delivery and friendly staff", "The new app is really easy to use",
             "Support solved my problem in minutes", "Great value for the monthly price",
             "I recommend it to all my friends"],
}
DETAILS = ["and I hope it improves soon.", "compared with last month.", "in my city.",
           "even on weekends.", "for the second time.", "when I order online.", "this season."]


def _pick(rng: random.Random, weighted: tuple[tuple[str, int], ...]) -> str:
    values, weights = zip(*weighted)
    return rng.choices(values, weights=weights)[0]


def build_rows() -> list[dict]:
    rng = random.Random(SEED)
    rows = []
    for index in range(1, ROWS + 1):
        satisfaction = rng.choices([1, 2, 3, 4, 5], weights=[6, 10, 24, 35, 25])[0]
        nps = max(0, min(10, round(satisfaction * 2 - 1 + rng.gauss(0, 1.2))))
        spend: float | None = round(rng.lognormvariate(3.3, 0.45), 2)
        if rng.random() < 0.015:
            spend = round(spend * rng.uniform(6, 12), 2)  # a few heavy spenders
        if rng.random() < 0.08:
            spend = None
        comment = ""
        if rng.random() >= 0.40:
            mood = "low" if satisfaction <= 2 else ("mid" if satisfaction == 3 else "high")
            comment = f"{rng.choice(OPENINGS[mood])} {rng.choice(DETAILS)}"
        rows.append({
            "respondent_id": f"R-{index:04d}",
            "submitted_at": START + timedelta(days=rng.randrange(DAYS)),
            "age": rng.randint(18, 75),
            "gender": _pick(rng, GENDERS),
            "country": _pick(rng, COUNTRIES),
            "channel": _pick(rng, CHANNELS),
            "satisfaction": satisfaction,
            "nps": nps,
            "monthly_spend": spend,
            "subscribed": "yes" if rng.random() < 0.3 + satisfaction * 0.08 else "no",
            "comment": comment,
        })
    rows.sort(key=lambda row: (row["submitted_at"], row["respondent_id"]))
    return rows


def write_csv(rows: list[dict]) -> None:
    with CSV_OUTPUT.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle, lineterminator="\n")
        writer.writerow(HEADER)
        for row in rows:
            writer.writerow([
                "" if row[name] is None else (row[name].isoformat() if name == "submitted_at" else row[name])
                for name in HEADER
            ])


def write_xlsx(rows: list[dict]) -> None:
    workbook = Workbook()
    fixed = datetime(2026, 12, 9)
    workbook.properties.created = fixed
    workbook.properties.modified = fixed
    sheet = workbook.active
    sheet.title = "Responses"
    sheet.append(HEADER)
    for row in rows:
        values = []
        for name in HEADER:
            value = row[name]
            if name == "submitted_at":
                value = datetime.combine(value, datetime.min.time())
            elif name == "comment" and not value:
                value = None
            values.append(value)
        sheet.append(values)
    for cell in sheet["B"][1:]:
        cell.number_format = "yyyy-mm-dd"
    about = workbook.create_sheet("About")
    about.append(["field", "note"])
    about.append(["source", LABEL])
    about.append(["rows", f"{len(rows)} responses, seed {SEED}"])
    workbook.save(XLSX_OUTPUT)


def main() -> None:
    SAMPLES.mkdir(parents=True, exist_ok=True)
    rows = build_rows()
    write_csv(rows)
    write_xlsx(rows)
    print(f"Wrote {CSV_OUTPUT} and {XLSX_OUTPUT}")


if __name__ == "__main__":
    main()
