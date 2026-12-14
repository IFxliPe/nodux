/**
 * "Why?" sentences: the biggest groups behind a gap between two means,
 * from the exact drivers of lib/pack/drivers.ts. Pure; numbers are the
 * exact contribution strings rounded half-up to 2 places.
 */
import { formatMoney } from "@/lib/format";
import { fill, type AppMessages } from "@/lib/i18n/app";
import type { Locale } from "@/lib/i18n/locale";
import type { PackCube } from "@/lib/pack/cube";
import { roundText } from "@/lib/pack/decimal";
import { topDrivers, type Driver } from "@/lib/pack/drivers";

export type Labels = (column: string, code: number) => string;

export interface WhyLine {
  driver: Driver;
  text: string;
}

function signOf(text: string): -1 | 0 | 1 {
  if (/^-?0(\.0*)?$/.test(text)) return 0;
  return text.startsWith("-") ? -1 : 1;
}

/** The top drivers with their sentence; [] for a zero gap. */
export function whyLines(
  t: AppMessages,
  locale: Locale,
  cube: PackCube,
  labels: Labels,
  gap: string,
  list: Driver[],
): WhyLine[] {
  const known = list.filter((d) => cube.dimIndex.has(d.dimension));
  return topDrivers(known, signOf(gap)).map((driver) => ({
    driver,
    text: fill(t.findings.drivers.line, {
      group: labels(driver.dimension, driver.code),
      dimension: driver.dimension,
      direction: driver.contribution.startsWith("-")
        ? t.findings.drivers.direction.down
        : t.findings.drivers.direction.up,
      contribution: formatMoney(
        roundText(driver.contribution.replace(/^-/, ""), 2),
        locale,
      ),
    }),
  }));
}

/** One sentence per top driver, or the "none" sentence. */
export function whyText(
  t: AppMessages,
  locale: Locale,
  cube: PackCube,
  labels: Labels,
  gap: string,
  list: Driver[],
): string[] {
  const lines = whyLines(t, locale, cube, labels, gap, list);
  return lines.length > 0
    ? lines.map((l) => l.text)
    : [t.findings.drivers.none];
}
