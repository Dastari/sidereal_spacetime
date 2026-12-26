import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { it, expect } from "vitest";
import { layout, speakerLevels } from "./lightning-sound";
it("uses a real centre, rears and sides and sends only filtered bass to the sub", () => {
  expect(layout("automatic", 8)).toBe(8);
  expect(layout("surround", 2)).toBe("speakers");
  expect(layout("headphones", 6)).toBe("headphones");
  expect(layout("speakers", 8)).toBe("speakers");
  for (const count of [6, 8] as const) {
    for (let d = -180; d <= 180; d++) {
      const g = speakerLevels((d * Math.PI) / 180, count);
      expect(g[3]).toBe(0);
      expect(g.reduce((s, v) => s + v * v, 0)).toBeCloseTo(1);
    }
    expect(speakerLevels(0, count)[2]).toBeCloseTo(1);
    expect(speakerLevels(Math.PI, count)[4]).toBeCloseTo(Math.SQRT1_2);
  }
  expect(speakerLevels(-Math.PI / 2, 8)[6]).toBeCloseTo(1);
  expect(speakerLevels(Math.PI / 2, 8)[7]).toBeCloseTo(1);
});
it("pins all five cuts of each independently timed layer, including the long return", () => {
  const root = new URL(
    "../../../apps/client/public/audio/lightning/r001/",
    import.meta.url,
  );
  const rows = JSON.parse(readFileSync(new URL("bank.json", root), "utf8"));
  const total = { opus: 0, mp3: 0 };
  for (const key of ["crack", "fork", "rip", "roll"]) {
    expect(rows[key].count).toBe(5);
    for (const ext of ["opus", "mp3"] as const) {
      const b = readFileSync(new URL(key + "." + ext, root));
      expect(createHash("sha256").update(b).digest("hex")).toBe(
        rows[key][ext].sha256,
      );
      total[ext] += b.length;
    }
  }
  // Only fetched on a storm visit. Five 9.6 second rolls account for most of this.
  expect(total.opus).toBeLessThanOrEqual(681278);
  expect(total.mp3).toBeLessThanOrEqual(658400);
});
