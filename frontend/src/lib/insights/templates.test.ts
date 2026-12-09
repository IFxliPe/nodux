import { describe, expect, test } from "vitest";
import type { Insight } from "@/lib/api/types";
import { appMessages } from "@/lib/i18n/app";
import { describeInsight as describeWith, severityLabel } from "./templates";

const en = appMessages.en;
const describeInsight = (i: Insight) => describeWith(i, en, "en");

function insight(partial: Partial<Insight> & Pick<Insight, "rule">): Insight {
  return {
    severity: "watch",
    dimension: "dataset",
    subject: null,
    values: {},
    baseline: {},
    threshold: "0",
    limitations: [],
    ...partial,
  };
}

const monthDrop = insight({
  rule: "month_change",
  severity: "alert",
  dimension: "month",
  subject: "2025-11",
  values: {
    revenue: "700.00",
    gross_margin: "0.4286",
    change: "-0.3000",
    lines: "40",
    first_date: "2025-10-01",
    last_date: "2025-11-14",
  },
  baseline: { month: "2025-10", revenue: "1000.00", gross_margin: "0.4000" },
  threshold: "0.10",
  limitations: ["partial_month", "few_rows", "excluded_rows"],
});

describe("describeInsight", () => {
  test("month_change drop", () => {
    const text = describeInsight(monthDrop);
    expect(text.title).toBe("Revenue fell 30.00% in Nov 2025 compared with Oct 2025.");
    expect(text.evidence).toBe("Nov 2025: 700.00 · Oct 2025: 1,000.00");
    expect(text.why).toBe("Shown when revenue changes by at least 10.00% between two consecutive months.");
    expect(text.notes).toEqual([
      "Nov 2025 may be incomplete: data ends on 14 Nov 2025.",
      "Based on fewer than 30 rows, so treat it with care.",
      "Some rows were left out because of errors.",
    ]);
  });

  test("month_change with an incomplete previous month", () => {
    const cut = {
      ...monthDrop,
      values: { ...monthDrop.values, first_date: "2025-10-15", last_date: "2025-11-30" },
      limitations: ["partial_month" as const],
    };
    expect(describeInsight(cut).notes).toEqual(["Oct 2025 may be incomplete: data starts on 15 Oct 2025."]);
  });

  test("month_change rise", () => {
    const rise = { ...monthDrop, severity: "info" as const, limitations: [], values: { ...monthDrop.values, change: "0.1000" } };
    expect(describeInsight(rise).title).toBe("Revenue rose 10.00% in Nov 2025 compared with Oct 2025.");
  });

  test("concentration", () => {
    const text = describeInsight(
      insight({
        rule: "concentration",
        dimension: "region",
        subject: "North",
        values: { revenue: "6000.00", share: "0.6000" },
        baseline: { total_revenue: "10000.00", groups: "3" },
        threshold: "0.50",
      }),
    );
    expect(text.title).toBe("North brings in 60.00% of all revenue.");
    expect(text.evidence).toBe("6,000.00 of 10,000.00 in sales, across 3 regions");
    expect(text.why).toBe("Shown when one region brings in at least 50.00% of revenue.");
  });

  test("lowest_margin", () => {
    const text = describeInsight(
      insight({
        rule: "lowest_margin",
        dimension: "category",
        subject: "Garden",
        values: { gross_margin: "0.1000", revenue: "100.00" },
        baseline: { gross_margin: "0.3143" },
        threshold: "0.05",
      }),
    );
    expect(text.title).toBe(
      "Garden keeps the smallest share of each sale as profit: 10.00%, against 31.43% overall.",
    );
  });

  test("loss_making", () => {
    const text = describeInsight(
      insight({
        rule: "loss_making",
        severity: "alert",
        dimension: "category",
        subject: "Toys",
        values: { revenue: "100.00", cost: "150.00", gross_profit: "-50.00" },
      }),
    );
    expect(text.title).toBe("Toys is losing money: costs are higher than sales.");
    expect(text.evidence).toBe("Sales 100.00 · Costs 150.00 · Result -50.00");
  });

  test("excluded_rows", () => {
    const text = describeInsight(
      insight({ rule: "excluded_rows", values: { excluded: "12", total: "1200", share: "0.0100" } }),
    );
    expect(text.title).toBe("12 of 1,200 rows have errors and are left out of every figure.");
  });

  test("short_history", () => {
    const text = describeInsight(
      insight({ rule: "short_history", severity: "info", values: { months: "1" }, baseline: { needed: "2" } }),
    );
    expect(text.title).toBe("There is only one month of data, so changes over time cannot be compared yet.");
  });

  test("a missing margin shows a dash", () => {
    const noMargin = { ...monthDrop, values: { ...monthDrop.values, gross_margin: "" } };
    expect(describeInsight(noMargin).evidence).toBe("Nov 2025: 700.00 · Oct 2025: 1,000.00");
    const lowest = insight({ rule: "lowest_margin", subject: "A", values: { gross_margin: "" }, baseline: { gross_margin: "0.3000" } });
    expect(describeInsight(lowest).title).toContain(": —, against 30.00% overall.");
  });

  test("severity labels are words", () => {
    expect([severityLabel(en, "alert"), severityLabel(en, "watch"), severityLabel(en, "info")]).toEqual([
      "Alert",
      "Watch",
      "Note",
    ]);
    expect(severityLabel(appMessages.es, "alert")).toBe("Alerta");
    expect(severityLabel(appMessages.fr, "info")).toBe("Note");
  });
});

describe("describeInsight in Spanish and French", () => {
  test("es month_change: localized percent, months and money", () => {
    const text = describeWith(monthDrop, appMessages.es, "es");
    expect(text.title).toBe("Los ingresos bajaron un 30,00 % en nov 2025 frente a oct 2025.");
    expect(text.evidence).toBe("nov 2025: 700,00 · oct 2025: 1.000,00");
    expect(text.notes[0]).toBe("nov 2025 puede estar incompleto: los datos terminan el 14 nov 2025.");
  });

  test("fr month_change: localized percent, months and money", () => {
    const rise = { ...monthDrop, limitations: [], values: { ...monthDrop.values, change: "0.1250" } };
    const text = describeWith(rise, appMessages.fr, "fr");
    expect(text.title).toBe("Le chiffre d’affaires a augmenté de 12,50 % en nov. 2025 par rapport à oct. 2025.");
    expect(text.evidence).toBe("nov. 2025 : 700,00 · oct. 2025 : 1 000,00");
  });

  test("es and fr have a sentence for every rule", () => {
    const rules: Insight["rule"][] = [
      "month_change",
      "concentration",
      "lowest_margin",
      "loss_making",
      "excluded_rows",
      "short_history",
    ];
    for (const locale of ["es", "fr"] as const) {
      for (const rule of rules) {
        const text = describeWith(insight({ rule, subject: "A" }), appMessages[locale], locale);
        expect(text.title).not.toMatch(/\{\w+\}/);
        expect(text.why).not.toMatch(/\{\w+\}/);
      }
    }
  });
});
