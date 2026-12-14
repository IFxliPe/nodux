"""Small, safe readers for the XML parts inside an .xlsx archive.

python-calamine reads cell values fast but hides two facts the explorer
reports to the visitor: formula cells saved without a result, and cells that
hold an Excel error (#DIV/0!, #N/A, ...). Both read as blank. This module
counts them from the sheet XML, only when the sheet has blanks.
"""

import posixpath
import re
import zipfile
from dataclasses import dataclass

from defusedxml import ElementTree

_REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
_HAS_FORMULA = re.compile(rb"<(?:\w+:)?f[\s>/]")
_HAS_ERROR = re.compile(rb"\bt\s*=\s*[\"']e[\"']")
_SHEET_DATA_START = re.compile(rb"<(?:\w+:)?sheetData\b")
# A cell start tag whose type is "e" (an Excel error such as #DIV/0!).
_ERROR_CELL = re.compile(rb"<(?:\w+:)?c\b[^>]*?\bt\s*=\s*[\"']e[\"']")
_FORMULA = re.compile(rb"<(?:\w+:)?f[\s>/]")
_CELL_END = re.compile(rb"</(?:\w+:)?c>")
_VALUE = re.compile(rb"<(?:\w+:)?v(?:\s[^>]*)?>\s*[^<\s]")
# Every match of _HAS_ERROR holds one of these; bytes.find is far faster than
# the regex (which starts at every "t"), so the regex runs only after a hit.
_ERROR_QUOTES = (b'"e"', b"'e'", b'"e\'', b"'e\"")


def _has_error(data: bytes) -> bool:
    return any(quote in data for quote in _ERROR_QUOTES) and _HAS_ERROR.search(data) is not None


@dataclass(frozen=True)
class SheetScan:
    uncached_formulas: int
    error_cells: int


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def sheet_paths(archive: zipfile.ZipFile) -> dict[str, str]:
    """Sheet name -> zip member, following xl/_rels/workbook.xml.rels."""
    workbook = ElementTree.fromstring(archive.read("xl/workbook.xml"))
    rels = ElementTree.fromstring(archive.read("xl/_rels/workbook.xml.rels"))
    targets: dict[str, str] = {}
    for rel in rels:
        if _local(rel.tag) != "Relationship":
            continue
        target = rel.get("Target", "")
        if target.startswith("/"):
            member = target.lstrip("/")
        else:
            member = posixpath.normpath(posixpath.join("xl", target))
        targets[rel.get("Id", "")] = member
    paths: dict[str, str] = {}
    for element in workbook.iter():
        if _local(element.tag) != "sheet":
            continue
        rel_id = element.get(f"{{{_REL_NS}}}id")
        name = element.get("name")
        if name is not None and rel_id in targets:
            paths[name] = targets[rel_id]
    return paths


def scan_sheet(archive: zipfile.ZipFile, path: str) -> SheetScan:
    """Count formula cells without a saved result and error cells.

    A sheet part can hold hundreds of thousands of cells, so the raw bytes
    are searched with regular expressions (no entity is ever expanded) and
    only formula cells are looked at one by one. Inside a cell the formula
    comes before its saved value, so the value is searched between the
    formula and the end of the cell.
    """
    data = archive.read(path)
    if not _HAS_FORMULA.search(data) and not _has_error(data):
        return SheetScan(0, 0)
    # Formulas also live outside the cells (conditional formats in extLst),
    # so only the <sheetData> part is searched.
    start = _SHEET_DATA_START.search(data)
    if start is None:
        return SheetScan(0, 0)
    stop = data.rfind(b"sheetData>")
    cells = data[start.start():stop if stop > start.start() else len(data)]
    errors = sum(1 for _ in _ERROR_CELL.finditer(cells)) if _has_error(cells) else 0
    formulas = 0
    for formula in _FORMULA.finditer(cells):
        end = _CELL_END.search(cells, formula.end())
        stop = end.start() if end else len(cells)
        if not _VALUE.search(cells, formula.end(), stop):
            formulas += 1
    return SheetScan(formulas, errors)
