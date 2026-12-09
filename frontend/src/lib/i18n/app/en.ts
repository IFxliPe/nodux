/**
 * App (/upload) strings in English. The other app dictionaries must have
 * exactly these keys (checked in app.test.ts). Never put column names,
 * category values or file names from the user's file in here.
 */
export const appEn = {
  common: {
    loading: "Loading…",
    retry: "Try again",
    close: "Close",
    none: "—",
  },
  /** Keyed by the `error.code` the backend or the API client sends. */
  errors: {
    bad_request: "The request could not be read.",
    binary_file: "This file is not text. Upload a CSV or an Excel (.xlsx) file.",
    duplicate_column_names: "Two columns have the same name. Rename one and upload again.",
    empty_column_name: "A column has no name. Add a header to every column.",
    empty_file: "The file is empty.",
    file_too_large: "The file is too large.",
    internal_error: "Something went wrong on the server. Try again in a moment.",
    invalid_filter: "One of the filters is not valid for this file.",
    invalid_locale: "This language is not supported.",
    invalid_mapping: "The column mapping is not valid.",
    invalid_overrides: "One of the type changes is not valid for this column.",
    invalid_query: "This question cannot be answered with this file.",
    invalid_xlsx: "This Excel file could not be opened.",
    malformed_csv: "The CSV could not be read. Check the quotes and separators.",
    mapping_incomplete: "Some required fields are not mapped to a column.",
    missing_file: "Choose a file first.",
    network: "The server could not be reached. Check your connection and try again.",
    no_data_rows: "The file has a header but no data rows.",
    not_a_data_sheet: "This sheet has no table to read.",
    payload_too_large: "The upload is too large.",
    ragged_row: "A row has a different number of cells than the header.",
    single_column: "The file has only one column. Check the separator.",
    timeout: "The server did not answer in time. Try again.",
    too_many_cells: "The file has too many cells.",
    too_many_columns: "The file has too many columns.",
    too_many_requests: "Too many requests. Wait a minute and try again.",
    too_many_rows: "The file has too many rows.",
    unknown_sheet: "This sheet does not exist in the file.",
    unreachable: "The server could not be reached. Check your connection and try again.",
    unsupported_encoding: "The file encoding is not supported. Save it as UTF-8.",
    unsupported_file_type: "This file type is not supported. Upload a CSV or an Excel (.xlsx) file.",
    unsupported_media_type: "This file type is not supported.",
    validation_error: "Some of the values sent are not valid.",
    xlsx_too_large: "This Excel file is too large. Export it as CSV.",
  },
};

export type AppMessages = typeof appEn;
