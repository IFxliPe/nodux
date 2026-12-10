import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NoduxLogo } from "./NoduxLogo";

describe("NoduxLogo", () => {
  it("draws two interlocked rings of radius 11", () => {
    const html = renderToStaticMarkup(createElement(NoduxLogo));
    expect(html.match(/<circle[^>]*r="11"/g)?.length).toBe(2);
  });

  it("is decorative without a title and labelled with one", () => {
    expect(renderToStaticMarkup(createElement(NoduxLogo))).toContain('aria-hidden="true"');
    const labelled = renderToStaticMarkup(createElement(NoduxLogo, { title: "Nodux Studio" }));
    expect(labelled).toContain('role="img"');
    expect(labelled).toContain("<title>Nodux Studio</title>");
    expect(labelled).not.toContain("aria-hidden");
  });

  it("gives every instance its own gradient and mask ids", () => {
    const html = renderToStaticMarkup(createElement(Fragment, null, createElement(NoduxLogo), createElement(NoduxLogo)));
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    expect(ids.length).toBe(6);
    expect(new Set(ids).size).toBe(6);
  });
});
