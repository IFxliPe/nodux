"""Exact fixed-scale sums used by the dashboard pack (M14a)."""

from decimal import Decimal

from app.schemas.dashboard import CubeCell
from app.services.pack_numbers import MAX_SCALE, decimal_of, scale_of, scaled, scaled_sum


def test_decimal_of_uses_shortest_repr():
    assert decimal_of(42.37) == Decimal("42.37")


def test_scaled_keeps_exact_cents():
    assert scaled(42.37, 2) == 4237
    assert scaled_sum([0.1, 0.2], 1) == "3"  # exact, no 0.30000000000000004


def test_scaled_negative_and_large():
    assert scaled(-1.005, 3) == -1005
    assert scaled_sum([1e12, 1e12], 0) == "2000000000000"


def test_scale_of_caps_at_six_and_flags_rounding():
    assert MAX_SCALE == 6
    assert scale_of([1.5, 2.25]) == (2, False)
    assert scale_of([0.12345678]) == (6, True)
    assert scale_of([3.0, 4.0]) == (0, False)


def test_scale_of_ignores_nan_and_empty():
    assert scale_of([float("nan"), 1.5]) == (1, False)
    assert scale_of([]) == (0, False)


def test_scale_of_large_exponent_values():
    assert scale_of([1e15, 2.5e20]) == (0, False)


def test_scaled_rounds_half_up_at_cap():
    assert scaled(0.0000005, 6) == 1
    assert scaled(-0.0000005, 6) == -1


def test_scaled_sum_skips_nan():
    assert scaled_sum([1.5, float("nan")], 1) == "15"


def test_scaled_sum_of_nothing_is_zero():
    assert scaled_sum([], 2) == "0"


def test_pack_schema_round_trips():
    cell = CubeCell(k=[0, -1], rows=3, n=[2], s=["15"])
    assert CubeCell.model_validate(cell.model_dump()) == cell


def test_scaled_handles_the_largest_floats():
    assert scaled(1e300, 1) == 10**301
    assert scaled(-1.7976931348623157e308, 6) == -17976931348623157 * 10**298
