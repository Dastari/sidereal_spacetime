import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { LOOP_GUARD, LOOP_SECONDS, takes } from "./ship-sound-catalogue";
import { shipUrl } from "./ship-sound";

const site = new URL("../../../apps/client/public", import.meta.url);
const file = (url: string) => readFileSync(new URL(site.href + url));
type Pin = { bytes: number; sha256: string };
type Row = {
  count: number;
  frames: number;
  channels: number;
  opus: Pin;
  mp3: Pin;
};
const rows: Record<string, Row> = JSON.parse(
  file(shipUrl("step").replace("step.opus", "bank.json")).toString(),
);

it("ships every cue with its catalogued takes, and every bed at the loop length", () => {
  for (const [cue, count] of Object.entries(takes))
    expect(rows[cue]?.count, cue).toBe(count);
  const beds = Object.keys(rows).filter((k) => !(k in takes));
  expect(beds.length).toBe(38);
  for (const key of beds) {
    expect(rows[key].channels, key).toBe(1);
    expect(rows[key].frames, key).toBe(
      Math.round((LOOP_SECONDS + 2 * LOOP_GUARD) * 48_000),
    );
  }
});
it("repeats the sounds heard most often with at least four takes", () => {
  for (const cue of [
    "step",
    "grating",
    "magboot",
    "land",
    "hull-hit",
    "pdc",
    "cannon",
    "door-open",
    "door-close",
    "gate",
    "merge",
    "corner",
    "ramp-roller",
    "feed",
    "batch-done",
    "click",
    "glass-door-open",
    "glass-door-close",
    "station-door-open",
    "station-door-close",
    "lift-doors-open",
    "lift-doors-close",
    "door-crank",
  ] as const)
    expect(takes[cue], cue).toBeGreaterThanOrEqual(4);
});
it("pins both formats by content and stays inside the download budget", () => {
  const total = { opus: 0, mp3: 0 };
  for (const [key, row] of Object.entries(rows))
    for (const ext of ["opus", "mp3"] as const) {
      const data = file(shipUrl("step").replace("step.opus", `${key}.${ext}`));
      total[ext] += data.length;
      expect(data.length, key).toBe(row[ext].bytes);
      expect(createHash("sha256").update(data).digest("hex"), key).toBe(
        row[ext].sha256,
      );
    }
  expect(total.opus).toBeLessThanOrEqual(7_500_000);
  expect(total.mp3).toBeLessThanOrEqual(9_300_000);
}, 30_000);
