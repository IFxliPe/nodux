"""Generate the SYNTHETIC retail sample dataset.

All values are invented by a seeded random generator. They do not describe
any real company, product or customer. The output is deterministic: running
the script again produces the same file.

Run from backend/:
    .venv\\Scripts\\python.exe scripts\\generate_sample_data.py
"""

import csv
import random
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path

SEED = 20261204
ORDERS = 400
START = date(2025, 1, 1)
DAYS = 365
OUTPUT = (
    Path(__file__).resolve().parents[2]
    / "frontend" / "public" / "samples" / "nodux-retail-sample-synthetic.csv"
)

# category -> list of (product, base unit price, cost ratio)
CATALOG: dict[str, list[tuple[str, str, str]]] = {
    "Electronics": [("Wireless Earbuds", "59.90", "0.62"), ("Smart Watch", "149.00", "0.66"),
                    ("USB-C Charger", "24.50", "0.48"), ("Bluetooth Speaker", "79.00", "0.58")],
    "Home": [("Ceramic Mug Set", "18.90", "0.42"), ("Desk Lamp", "39.00", "0.51"),
             ("Cotton Throw", "34.00", "0.45"), ("Storage Box", "12.50", "0.40")],
    "Sports": [("Yoga Mat", "29.00", "0.47"), ("Water Bottle", "16.00", "0.38"),
               ("Running Socks", "11.90", "0.35"), ("Resistance Bands", "22.00", "0.41")],
    "Beauty": [("Face Cream", "26.00", "0.33"), ("Shampoo", "9.90", "0.36"),
               ("Lip Balm", "4.50", "0.30"), ("Hand Soap", "6.90", "0.34")],
}
REGIONS = ["North", "South", "East", "West"]
CENT = Decimal("0.01")


def build_rows() -> list[list[str]]:
    rng = random.Random(SEED)
    rows: list[list[str]] = []
    for number in range(1, ORDERS + 1):
        order_id = f"SYN-{number:05d}"
        order_date = START + timedelta(days=rng.randrange(DAYS))
        region = rng.choice(REGIONS)
        for _ in range(rng.choice([1, 1, 1, 2, 2, 3])):
            category = rng.choice(list(CATALOG))
            product, base_price, cost_ratio = rng.choice(CATALOG[category])
            price = (Decimal(base_price) * Decimal(rng.uniform(0.9, 1.1))).quantize(CENT)
            cost = (Decimal(base_price) * Decimal(cost_ratio)).quantize(CENT)
            quantity = rng.choice([1, 1, 1, 2, 2, 3, 4, 6])
            rows.append([order_id, order_date.isoformat(), category, product, region,
                         str(quantity), str(price), str(cost)])
    rows.sort(key=lambda row: (row[1], row[0]))
    return rows


def main() -> None:
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    with OUTPUT.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(["order_id", "order_date", "category", "product", "region",
                         "quantity", "unit_price", "unit_cost"])
        writer.writerows(build_rows())
    print(f"Wrote {OUTPUT}")


if __name__ == "__main__":
    main()
