import { describe, expect, it } from "vitest";

import { autoState, type BlockState } from "@/lib/dashboard/state";
import { appMessages, fill } from "@/lib/i18n/app";
import { ALL, prepareCube, type Slice } from "@/lib/pack/cube";
import { shareFinding } from "@/lib/pack/findings";
import { fixtureCase } from "@/lib/pack/fixtures";
import { formatPercent } from "@/lib/format";

import { blockText, labelText } from "./blockText";

const en = appMessages.en;
const survey = fixtureCase("survey").pack;
const surveyCube = prepareCube(survey.cube);
const retail = fixtureCase("retail").pack;
const retailCube = prepareCube(retail.cube);
const edge = fixtureCase("edge").pack;

function block(id: string, agg: "mean" | "sum" = "mean"): BlockState {
  return { id, width: "half", view: "chart", hidden: false, agg };
}

/** Static parts of every English findings template, long enough to be unambiguous. */
function englishFragments(): string[] {
  const out: string[] = [];
  const walk = (node: unknown) => {
    if (typeof node === "string") {
      for (const part of node.split(/\{[a-zA-Z]+\}/)) if (part.trim().length >= 6) out.push(part.trim());
    } else if (node && typeof node === "object") Object.values(node).forEach(walk);
  };
  walk(en.findings);
  walk({ source: en.dashboard.source, sourceAll: en.dashboard.sourceAll, note: en.dashboard.allRowsNote });
  return out;
}

describe("blockText", () => {
  it("fills the share title with the top gender and a percent share", () => {
    const share = shareFinding(surveyCube, ALL, "gender");
    const dim = survey.cube.dimensions.find((d) => d.column === "gender")!;
    const top = dim.values[share.top!.code];
    const text = blockText(en, "en", survey, surveyCube, block("share:-:gender:-"), ALL);
    expect(text.title).toBe(fill(en.findings.share.title, { top, share: formatPercent(share.top!.share, "en") }));
    expect(text.title).toMatch(/%/);
    expect(text.words).toContainEqual({ column: "gender", code: share.top!.code, text: top });
  });

  it("uses the sum template for a rank block with agg sum", () => {
    const text = blockText(en, "en", retail, retailCube, block("rank_bars:unit_cost:product:-", "sum"), ALL);
    const prefix = en.findings.rank.title.sum.split("{top}")[1].split("{measure}")[0];
    expect(text.title).toContain(prefix);
    expect(text.title.endsWith("unit_cost")).toBe(true);
  });

  it("gives the empty sentence for an empty slice", () => {
    const empty: Slice = { where: { country: [0] }, time: [0, 0] };
    const text = blockText(en, "en", survey, surveyCube, block("share:-:gender:-"), { where: { country: [99] }, time: null });
    expect(text.title).toBe(en.findings.empty);
    expect(text.empty).toBe(true);
    // a real slice with rows is not empty
    expect(blockText(en, "en", survey, surveyCube, block("share:-:gender:-"), empty).title).not.toBe(en.findings.empty);
  });

  it("an association has nothing to say for an empty slice", () => {
    const text = blockText(en, "en", survey, surveyCube, block("association:satisfaction:-:nps"), { where: { country: [99] }, time: null });
    expect(text.title).toBe(en.findings.empty);
    expect(text.empty).toBe(true);
  });

  it("says goes together with, never causes, for an association", () => {
    const text = blockText(en, "en", survey, surveyCube, block("association:satisfaction:-:nps"), ALL);
    expect(text.title).toBe("satisfaction goes together with nps");
    expect(text.why.replace("not that one causes the other", "")).not.toMatch(/cause/i);
  });

  it("names the source line with rows and filters", () => {
    const all = blockText(en, "en", survey, surveyCube, block("share:-:gender:-"), ALL);
    expect(all.source).toBe(fill(en.dashboard.sourceAll, { rows: "600" }));
    const filtered = blockText(en, "en", survey, surveyCube, block("share:-:gender:-"), { where: { country: [3] }, time: null });
    expect(filtered.source).toContain("country: Germany");
  });

  it("has no English template text in es or fr", () => {
    const fragments = englishFragments();
    for (const [pack, cube] of [
      [survey, surveyCube],
      [retail, retailCube],
    ] as const) {
      for (const b of autoState(pack).blocks) {
        for (const locale of ["es", "fr"] as const) {
          const text = blockText(appMessages[locale], locale, pack, cube, b, ALL);
          const sentence = `${text.title} ${text.why} ${text.source}`;
          for (const fragment of fragments) expect(sentence).not.toContain(fragment);
        }
      }
    }
  });
});

describe("labelText", () => {
  it("names Other with the count in Spanish and never reads it as a label", () => {
    const dim = edge.cube.dimensions.find((d) => d.column === "region")!;
    expect(dim.values[0]).toBe("__other__");
    expect(labelText(appMessages.es, "es", dim, dim.values.length, null)).toBe(
      fill(appMessages.es.dashboard.other, { count: dim.other_distinct }),
    );
    // a real value spelled "__other__" stays a value
    expect(labelText(appMessages.es, "es", dim, 0, null)).toBe("__other__");
  });

  it("names missing values and formats months", () => {
    const time = survey.cube.dimensions[0];
    expect(labelText(en, "en", time, -1, "month")).toBe(en.dashboard.missing);
    expect(labelText(en, "en", time, 1, "month")).toBe("Jun 2026");
  });
});
