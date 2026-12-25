import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { fixtureCase } from "@/lib/pack/fixtures";

import { tableFingerprint } from "./fingerprint";

/** The sample as the fixtures and the server read it: Windows checks it out with CRLF. */
function surveyBytes(): ArrayBuffer {
  const path = fileURLToPath(new URL("../../../public/samples/nodux-survey-sample-synthetic.csv", import.meta.url));
  const text = readFileSync(path, "utf-8").replace(/\r\n/g, "\n");
  return new TextEncoder().encode(text).buffer as ArrayBuffer;
}

describe("tableFingerprint", () => {
  it("fingerprint equals Python", async () => {
    expect(await tableFingerprint(surveyBytes(), null)).toBe(fixtureCase("survey").pack.facts.fingerprint);
  });

  it("fingerprint depends on the sheet", async () => {
    // hashlib.sha256(b"abc\0" + "Año".encode()).hexdigest()[:32]
    const bytes = new TextEncoder().encode("abc").buffer as ArrayBuffer;
    expect(await tableFingerprint(bytes, "Año")).toBe("e60a8495c7b137c3a01557e0329b8f8a");
    expect(await tableFingerprint(bytes, null)).not.toBe(await tableFingerprint(bytes, "Año"));
  });
});
