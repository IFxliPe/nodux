/**
 * Example questions written from the file's own column names, so that the
 * Ask parser understands them. The templates live here, not in the app
 * dictionaries, because they must use the parser's keywords (docs/ASK.md
 * "Keywords"), checked in examples.test.ts.
 */

import type { ColumnProfile } from "@/lib/api/exploreTypes";
import type { Locale } from "@/lib/i18n/locale";

const HAS_WORD = /[\p{L}\p{N}]/u;

type Templates = {
  meanBy(measure: string, dimension: string): string;
  countBy(dimension: string): string;
  shareBy(dimension: string): string;
  sumPerMonth(measure: string): string;
  top5(dimension: string, measure: string): string;
  mean(measure: string): string;
};

const TEMPLATES: Record<Locale, Templates> = {
  en: {
    meanBy: (m, d) => `average ${m} by ${d}`,
    countBy: (d) => `how many rows by ${d}`,
    shareBy: (d) => `percentage of rows by ${d}`,
    sumPerMonth: (m) => `sum of ${m} per month`,
    top5: (d, m) => `top 5 ${d} by average ${m}`,
    mean: (m) => `average ${m}`,
  },
  es: {
    meanBy: (m, d) => `promedio de ${m} por ${d}`,
    countBy: (d) => `cuántas filas por ${d}`,
    shareBy: (d) => `porcentaje de filas por ${d}`,
    sumPerMonth: (m) => `suma de ${m} por mes`,
    top5: (d, m) => `los 5 mejores ${d} por promedio de ${m}`,
    mean: (m) => `promedio de ${m}`,
  },
  fr: {
    meanBy: (m, d) => `moyenne de ${m} par ${d}`,
    countBy: (d) => `nombre de lignes par ${d}`,
    shareBy: (d) => `pourcentage de lignes par ${d}`,
    sumPerMonth: (m) => `somme de ${m} par mois`,
    top5: (d, m) => `les 5 meilleurs ${d} par moyenne de ${m}`,
    mean: (m) => `moyenne de ${m}`,
  },
};

function names(cols: ColumnProfile[], role: ColumnProfile["role"]): string[] {
  return cols.filter((c) => c.role === role && HAS_WORD.test(c.name)).map((c) => c.name);
}

export function exampleQuestions(cols: ColumnProfile[], locale: Locale): string[] {
  const say = TEMPLATES[locale];
  const measures = names(cols, "measure");
  const dimensions = names(cols, "dimension");
  const hasTime = names(cols, "time").length > 0;
  const questions: string[] = [];

  if (measures.length > 0 && dimensions.length > 0) {
    questions.push(say.meanBy(measures[0], dimensions[0]));
  }
  if (dimensions.length > 0) {
    questions.push(say.shareBy(dimensions[1] ?? dimensions[0]));
  }
  if (measures.length > 0 && hasTime) {
    questions.push(say.sumPerMonth(measures[measures.length - 1]));
  }
  if (measures.length > 0 && dimensions.length > 0) {
    questions.push(say.top5(dimensions[0], measures[1] ?? measures[0]));
  }
  if (dimensions.length > 0) {
    // the fourth place, in a file with no date or no measure
    questions.push(say.countBy(dimensions[0]));
  }
  if (measures.length > 0 && dimensions.length === 0 && !hasTime) {
    questions.push(say.mean(measures[0]));
  }
  return questions.slice(0, 4);
}
