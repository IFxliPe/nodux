import { describe, expect, it } from "vitest";

import { pngFilename, slug } from "./exportPng";

describe("PNG file names", () => {
  it("slugs titles with accents and punctuation", () => {
    expect(slug("Alemania es el país más satisfecho")).toBe("alemania-es-el-pais-mas-satisfecho");
    expect(slug("« Été » — 100 %")).toBe("ete-100");
    expect(slug("!!!")).toBe("block");
    expect(slug("x".repeat(80))).toHaveLength(60);
  });

  it("joins the file stem and the block title", () => {
    expect(pngFilename("nodux-survey-sample-synthetic.csv", "Germany is the most satisfied")).toBe(
      "nodux-survey-sample-synthetic-germany-is-the-most-satisfied.png",
    );
  });
});
