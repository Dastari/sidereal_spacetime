import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { it, expect } from "vitest";
import { fieldBytes, fieldUrl } from "./flight-sound";

it("charges the real codec sizes and pins both guarded loops and four collapse slots", () => {
  const site = new URL("../../../apps/client/public", import.meta.url);
  const file = (url: string) => readFileSync(new URL(site.href + url));
  const rows = JSON.parse(file("/audio/flight/r001/bank.json").toString());
  for (const cue of ["flow", "field", "lurch"] as const) {
    const row = rows[cue];
    expect(row.count).toBe(cue === "lurch" ? 4 : 1);
    expect(row.frames).toBe(cue === "lurch" ? 46080 : 393600);
    expect(row.channels).toBe(1);
    expect([row.opus.bytes, row.mp3.bytes]).toEqual(fieldBytes[cue]);
    for (const codec of ["opus", "mp3"]) {
      const data = file(fieldUrl(cue).replace(/opus$/, codec));
      expect(data.length).toBe(row[codec].bytes);
      expect(createHash("sha256").update(data).digest("hex")).toBe(
        row[codec].sha256,
      );
    }
  }
});
