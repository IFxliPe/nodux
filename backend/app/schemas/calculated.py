"""Definitions of calculated columns, as sent in the `calculated` form field (M20)."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

Name = Annotated[str, StringConstraints(strip_whitespace=True)]


class _Definition(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    name: Name


class FormulaColumn(_Definition):
    type: Literal["formula"]
    formula: str


class DatePartColumn(_Definition):
    type: Literal["date_part"]
    column: str
    part: Literal["year", "quarter", "month", "weekday", "hour"]
    locale: Literal["en", "es", "fr"]  # language of month, weekday and quarter names


class RangesColumn(_Definition):
    type: Literal["ranges"]
    column: str
    edges: list[str]  # decimal texts, strictly increasing; shown as given


CalculatedColumn = Annotated[FormulaColumn | DatePartColumn | RangesColumn, Field(discriminator="type")]
