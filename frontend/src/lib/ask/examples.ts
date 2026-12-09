/**
 * Example questions written from the file's own column names, so that the
 * Ask parser understands them (docs/ASK.md). English only, like the UI.
 */

import type { ColumnProfile } from "@/lib/api/exploreTypes";

const HAS_WORD = /[\p{L}\p{N}]/u;

function names(cols: ColumnProfile[], role: ColumnProfile["role"]): string[] {
  return cols.filter((c) => c.role === role && HAS_WORD.test(c.name)).map((c) => c.name);
}

export function exampleQuestions(cols: ColumnProfile[]): string[] {
  const measures = names(cols, "measure");
  const dimensions = names(cols, "dimension");
  const hasTime = names(cols, "time").length > 0;
  const questions: string[] = [];

  if (measures.length > 0 && dimensions.length > 0) {
    questions.push(`average ${measures[0]} by ${dimensions[0]}`);
  }
  if (dimensions.length > 0) {
    questions.push(`how many rows by ${dimensions[1] ?? dimensions[0]}`);
  }
  if (measures.length > 0 && hasTime) {
    questions.push(`sum of ${measures[measures.length - 1]} per month`);
  }
  if (measures.length > 0 && dimensions.length > 0) {
    questions.push(`top 5 ${dimensions[0]} by average ${measures[1] ?? measures[0]}`);
  }
  if (measures.length > 0 && dimensions.length === 0 && !hasTime) {
    questions.push(`average ${measures[0]}`);
  }
  return questions.slice(0, 4);
}
