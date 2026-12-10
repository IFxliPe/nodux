import io
import zipfile

from openpyxl import Workbook

from app.services.xlsx_parts import SheetScan, scan_sheet, sheet_paths


def _archive(wb: Workbook) -> zipfile.ZipFile:
    buffer = io.BytesIO()
    wb.save(buffer)
    return zipfile.ZipFile(io.BytesIO(buffer.getvalue()))


def test_sheet_paths_follow_relationships():
    wb = Workbook()
    wb.active.title = "ReadMe"
    wb.create_sheet("Base lisible")
    assert sheet_paths(_archive(wb)) == {
        "ReadMe": "xl/worksheets/sheet1.xml",
        "Base lisible": "xl/worksheets/sheet2.xml",
    }


def test_sheet_paths_accepts_relative_targets():
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr(
            "xl/workbook.xml",
            '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
            'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
            '<sheets><sheet name="Data" sheetId="1" r:id="rId7"/></sheets></workbook>',
        )
        archive.writestr(
            "xl/_rels/workbook.xml.rels",
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId7" Type="x" Target="worksheets/data.xml"/></Relationships>',
        )
    assert sheet_paths(zipfile.ZipFile(io.BytesIO(buffer.getvalue()))) == {"Data": "xl/worksheets/data.xml"}


def test_scan_sheet_without_formulas_or_errors_is_zero():
    wb = Workbook()
    wb.active.append(["a", "b"])
    wb.active.append([1, "text"])
    assert scan_sheet(_archive(wb), "xl/worksheets/sheet1.xml") == SheetScan(0, 0)


def test_scan_sheet_counts_formulas_and_errors():
    wb = Workbook()
    ws = wb.active
    ws.append(["a", "b", "c"])
    ws.append([1, "=A2*2", "#N/A"])
    ws["C2"].data_type = "e"
    assert scan_sheet(_archive(wb), "xl/worksheets/sheet1.xml") == SheetScan(1, 1)


def test_scan_sheet_counts_namespaced_prefix():
    xml = (
        '<x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheetData>'
        '<x:row r="1"><x:c r="A1"><x:f>1+1</x:f></x:c><x:c r="B1"><x:f>2+2</x:f><x:v>4</x:v></x:c>'
        '<x:c r="C1" t="e"><x:v>#REF!</x:v></x:c></x:row>'
        "</x:sheetData></x:worksheet>"
    )
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("xl/worksheets/sheet1.xml", xml)
    assert scan_sheet(zipfile.ZipFile(io.BytesIO(buffer.getvalue())), "xl/worksheets/sheet1.xml") == SheetScan(1, 1)


def test_scan_sheet_ignores_formulas_outside_cells():
    xml = (
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        'xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"><sheetData>'
        '<row r="1"><c r="A1"><v>1</v></c><c r="B1"><f>A1*2</f><v>2</v></c></row>'
        "</sheetData><extLst><ext><xm:f>Sheet1!$A$1</xm:f></ext></extLst></worksheet>"
    )
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("xl/worksheets/sheet1.xml", xml)
    assert scan_sheet(zipfile.ZipFile(io.BytesIO(buffer.getvalue())), "xl/worksheets/sheet1.xml") == SheetScan(0, 0)
