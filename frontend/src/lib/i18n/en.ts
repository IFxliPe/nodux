/**
 * English dictionary. It defines the shape (`Messages`) every other locale
 * must match; the unit tests check that all locales have the same keys.
 * Landing figures are not here: they come from the engine (components/landing/landing-facts.json).
 */
export const en = {
  header: {
    nav: "Main",
    product: "Product",
    howItWorks: "How it works",
    getStarted: "Get started",
    language: "Language",
    themeToLight: "Switch to light theme",
    themeToDark: "Switch to dark theme",
  },
  cue: {
    scroll: "Scroll to enter your data",
  },
  ask: {
    title: "Ask your data.",
    subtitle: "Type a question about your file. Nodux computes the answer in Python and says how.",
    button: "Ask",
    answerLabel: "Answer",
    answerTop: "{group}: {value}",
    answerDetail: "Highest of {groups} groups. Computed from {rows} rows.",
  },
  layers: {
    title: "Under every answer, your data layer by layer.",
    uploadTitle: "Bring any table",
    uploadBody: "A CSV or an Excel sheet. Files are never saved: they stay in memory while you work.",
    validateTitle: "Nodux reads and cleans it",
    validateBody: "Column types, title rows, totals rows and empty columns are found and handled, with a note for each fix.",
    readTitle: "Read the answer",
    readBody: "A dashboard of findings with exact figures, filters you can click, and questions in English, Spanish or French.",
    validationCardTitle: "Cleaning",
    validationCardBody: "Every fix made while reading the file is listed.",
    metricsCardTitle: "Figures",
    metricsCardBody: "Computed in Python. Nothing is invented.",
  },
  start: {
    title: "Start with one file.",
    body: "Open a sample in one click, or bring your own CSV or Excel file.",
    upload: "Try a sample",
    example: "Use your own file",
    inventedValue: "0",
    inventedLabel: "invented figures",
    checkedValue: "100%",
    checkedLabel: "of rows read before any figure",
    languagesValue: "3",
    languagesLabel: "languages",
    previewLabel: "Revenue · Jul–Dec 2025",
    previewDelta: "vs. Jan–Jun",
    previewAria: "Dashboard preview",
  },
  common: {
    synthetic: "Real output on synthetic data",
    skip: "Skip to content",
  },
};
