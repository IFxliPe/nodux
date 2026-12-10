"""Exact fixed-scale numbers for the dashboard pack.

A float read from the file is turned back into the decimal the user typed
(``Decimal(repr(value))``: the shortest text that round-trips), so 42.37 is
exactly 42.37, not 42.369999... Sums are integers scaled by ``10**scale`` and
sent as strings; the browser adds them with BigInt. See docs/METRICS.md,
"Dashboard pack".
"""

import math
from collections.abc import Iterable
from decimal import ROUND_HALF_UP, Context, Decimal

MAX_SCALE = 6
# Wide enough for the largest float (~1.8e308) times 10**MAX_SCALE.
_EXACT = Context(prec=400, Emax=999_999, Emin=-999_999)


def decimal_of(value: float) -> Decimal:
    return Decimal(repr(float(value)))


def _finite(values: Iterable[float]) -> Iterable[float]:
    return (value for value in values if math.isfinite(value))


def scale_of(values: Iterable[float]) -> tuple[int, bool]:
    """Return (decimals to keep, capped at MAX_SCALE; True when some value had more)."""
    widest = 0
    for value in _finite(values):
        # normalize(): "3.0" has no real decimals.
        exponent = decimal_of(value).normalize().as_tuple().exponent
        decimals = -exponent if isinstance(exponent, int) and exponent < 0 else 0
        widest = max(widest, decimals)
    return min(widest, MAX_SCALE), widest > MAX_SCALE


def scaled(value: float, scale: int) -> int:
    """value rounded half-up to ``scale`` decimals, times 10**scale."""
    quantum = Decimal(1).scaleb(-scale)
    rounded = decimal_of(value).quantize(quantum, rounding=ROUND_HALF_UP, context=_EXACT)
    return int(rounded.scaleb(scale, context=_EXACT))


def scaled_sum(values: Iterable[float], scale: int) -> str:
    """Exact sum of the scaled values as an integer string; NaN is skipped."""
    return str(sum(scaled(value, scale) for value in _finite(values)))
