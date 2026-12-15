"""Write the synthetic countries lookup used by the M17 join demo.

Columns: country, region, main_language, support_team, market_tier. The
survey sample has six countries; this list leaves Canada out on purpose
(41 survey rows stay unmatched), adds Italy (one unused lookup row) and
writes `mexico` in lowercase to show key normalisation. support_team and
market_tier are invented: the file name says synthetic.

Run:  .venv\\Scripts\\python.exe scripts\\generate_country_lookup.py
Writes the same bytes (UTF-8, LF, no BOM) to frontend/public/samples and
backend/app/samples.
"""

from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
NAME = "nodux-countries-lookup-synthetic.csv"
TARGETS = [ROOT.parent / "frontend" / "public" / "samples" / NAME, ROOT / "app" / "samples" / NAME]

HEADER = ["country", "region", "main_language", "support_team", "market_tier"]
ROWS = [
    ["Colombia", "Latin America", "Spanish", "Team South", "Tier 2"],
    ["France", "Europe", "French", "Team North", "Tier 1"],
    ["Germany", "Europe", "German", "Team North", "Tier 1"],
    ["mexico", "Latin America", "Spanish", "Team South", "Tier 2"],
    ["Spain", "Europe", "Spanish", "Team East", "Tier 1"],
    ["Italy", "Europe", "Italian", "Team East", "Tier 2"],
]


def render() -> bytes:
    lines = [",".join(HEADER)] + [",".join(row) for row in ROWS]
    return ("\n".join(lines) + "\n").encode("utf-8")


def main() -> None:
    content = render()
    for target in TARGETS:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)
        print(f"{target}  {len(content)} bytes")


if __name__ == "__main__":
    main()
