/**
 * English dictionary. It defines the shape (`Messages`) every other locale
 * must match; the unit tests check that all locales have the same keys.
 * Example figures (the answer card) are synthetic and labelled as such.
 */
export const en = {
  header: {
    nav: "Main",
    product: "Product",
    howItWorks: "How it works",
    getStarted: "Get started",
    signIn: "Sign in",
    signInSoon: "Coming soon",
    language: "Language",
    themeToLight: "Switch to light theme",
    themeToDark: "Switch to dark theme",
  },
  cue: {
    scroll: "Scroll to enter your data",
  },
  ask: {
    title: "Ask your data.",
    subtitle: "Type a question. NEXUS computes the answer and shows you the math.",
    button: "Ask",
    question: "Which category had the best margin in March?",
    chipRegion: "Which region sold most?",
    chipMargin: "Why did margin drop?",
    chipCompare: "Compare 2025 and 2026",
    answerLabel: "Answer",
    answerValue: "Home: 41.8% margin",
    answerDetail: "3.2 points above February. Computed from 1,204 rows.",
  },
  layers: {
    title: "Under every answer, your data layer by layer.",
    uploadTitle: "Upload your file",
    uploadBody: "Drop a sales CSV. Nothing is stored without your consent.",
    validateTitle: "NEXUS validates it",
    validateBody: "Dates, quantities and prices checked row by row, with an error report.",
    readTitle: "Read the answer",
    readBody: "Revenue, margin and trends, with the calculation behind every number.",
    validationCardTitle: "Validation",
    validationCardBody: "Every row is checked before it counts in a metric.",
    metricsCardTitle: "Metrics",
    metricsCardBody: "Computed in Python. The AI explains, never invents.",
  },
  start: {
    title: "Start with one file.",
    body: "Upload your first CSV and see your data clearly.",
    upload: "Upload a CSV",
    example: "See an example",
    inventedValue: "0",
    inventedLabel: "invented figures",
    checkedValue: "100%",
    checkedLabel: "rows checked before any metric",
    languagesValue: "4",
    languagesLabel: "languages",
    previewLabel: "Revenue · last 6 months",
    previewDelta: "vs. previous period",
    previewAria: "Dashboard preview",
  },
  common: {
    synthetic: "Synthetic example",
    skip: "Skip to content",
  },
};
