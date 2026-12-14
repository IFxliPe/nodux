"""The committed messy synthetic sample (M15b): a real-life survey export.

Read through the API like the site does: title rows, a totals row, an
empty unnamed column, formulas without a saved result, an id column with a
French name, brackets and a code/label pair.
"""

import pytest

from tests.pack_helpers import SAMPLES
from tests.test_table_cache_api import XLSX_MIME, make_client, multipart, strip

MESSY = SAMPLES / "nodux-messy-sample-synthetic.xlsx"
BASE = "/api/v1/datasets"


def _upload(client, endpoint: str):
    response = client.post(f"{BASE}/{endpoint}", files={"file": (MESSY.name, MESSY.read_bytes(), XLSX_MIME)})
    assert response.status_code == 200, response.text
    return response.json()


@pytest.fixture(scope="module")
def client():
    return make_client()[0]


@pytest.fixture(scope="module")
def profile(client):
    return _upload(client, "profile")


def test_messy_profile_notices(profile):
    notices = {n["code"]: n["params"] for n in profile["notices"]}
    assert notices["title_rows_skipped"]["count"] == 2
    assert notices["total_rows_dropped"]["count"] == 1
    assert notices["empty_columns_dropped"]["count"] == 1
    assert notices["uncached_formulas"]["count"] == 30
    assert profile["rows"] == 4000
    assert profile["sheet"] == "Survey"
    assert len(profile["columns"]) == 39


def test_messy_profile_derived(profile):
    columns = {c["name"]: c for c in profile["columns"]}
    assert columns["Tranche d'âge"]["derived_from"] == [{"column": "Âge", "relation": "bracket"}]
    assert columns["Achats (tranche)"]["derived_from"] == [{"column": "Achats / an", "relation": "bracket"}]
    assert columns["Code pays"]["derived_from"] == [{"column": "Pays", "relation": "code"}]
    assert columns["Région"]["derived_from"] == []
    assert columns["Identifiant"]["kind"] == "id"


def test_messy_dashboard(client):
    pack = _upload(client, "dashboard")
    pairs = {("Âge", "Tranche d'âge"), ("Achats / an", "Achats (tranche)")}
    for block in pack["layout"]:
        parts = block.split(":")
        assert (parts[1], parts[2]) not in pairs, block
    dimensions = {d["column"] for d in pack["cube"]["dimensions"]}
    assert "Détail" not in dimensions and "Code pays" not in dimensions


@pytest.mark.parametrize("endpoint", ["explore", "dashboard"])
def test_messy_cached_equals_uncached(client, endpoint: str):
    token = _upload(client, "profile")["table_token"]
    cached = client.post(f"{BASE}/{endpoint}", files=multipart(table_token=token))
    assert cached.status_code == 200, cached.text
    plain = _upload(make_client(table_cache_max_mb=0)[0], endpoint)
    assert strip(cached.json()) == strip(plain)
