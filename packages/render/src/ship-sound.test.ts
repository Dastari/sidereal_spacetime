import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import {
  LOOP_GUARD,
  loopSeconds,
  type ShipLoop,
  fieldSounds,
  environmentSounds,
  handlingSounds,
  flightSounds,
  soundscapeSounds,
  equipmentSounds,
  stellarSounds,
  stormShipSounds,
  takes,
  actionShipSounds,
} from "./ship-sound-catalogue";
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
const rows: Record<string, Row> = Object.assign(
  {},
  JSON.parse(file("/audio/notices/r001/bank.json").toString()),
  ...[
    "r002",
    "r003",
    "r004",
    "r005",
    "r006",
    "r007",
    "r008",
    "r009",
    "r010",
    "r011",
    "r012",
    "r013",
    "r014",
    "r015",
  ].map((rev) => JSON.parse(file(`/audio/ship/${rev}/bank.json`).toString())),
);

it("ends the two gate rises on the light without sprite padding", () => {
  expect(rows["gate-charge"].frames).toBe(5.5 * 48_000);
  expect(rows["gate-charge-ring"].frames).toBe(7.1 * 48_000);
});
it("ships every cue with its catalogued takes, and every bed at the loop length", () => {
  for (const [cue, count] of Object.entries(takes))
    expect(rows[cue]?.count, cue).toBe(count);
  const beds = Object.keys(rows).filter((k) => !(k in takes));
  expect(beds.length).toBe(80);
  for (const key of beds) {
    expect(rows[key].channels, key).toBe(1);
    expect(rows[key].frames, key).toBe(
      Math.round((loopSeconds(key as ShipLoop) + 2 * LOOP_GUARD) * 48_000),
    );
  }
});
it("repeats the sounds heard most often with at least four takes", () => {
  for (const cue of [
    "vision-on",
    "vision-off",
    "fade-out",
    "come-round",
    "static-burst",
    "front-on",
    "front-off",
    "spot-on",
    "spot-off",
    "pad-lock",
    "thunder-near",
    "thunder-far",
    "cutter-bite",
    "ore-split",
    "air-loss",
    "departure",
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
    "guide-alert",
    "guide-evacuate",
    "station-door-open",
    "station-door-close",
    "lift-doors-open",
    "lift-doors-close",
    "door-crank",
  ] as const)
    expect(takes[cue], cue).toBeGreaterThanOrEqual(4);
});
it("pins both formats by content and stays inside the download budget", () => {
  // Charge the 19 on-demand sprites separately. Four takes each, including
  // two full-length pad movements. The first-minute allowance is unchanged.
  const flight = { opus: 0, mp3: 0 };
  const extra = { opus: 0, mp3: 0 };
  const handling = { opus: 0, mp3: 0 };
  const environment = { opus: 0, mp3: 0 };
  const field = { opus: 0, mp3: 0 };
  const equipment = { opus: 0, mp3: 0 };
  const stars = { opus: 0, mp3: 0 };
  const storm = { opus: 0, mp3: 0 };
  const actions = { opus: 0, mp3: 0 };
  const notices = { opus: 0, mp3: 0 };
  const mining = { opus: 0, mp3: 0 };
  const total = { opus: 0, mp3: 0 };
  for (const [key, row] of Object.entries(rows))
    for (const ext of ["opus", "mp3"] as const) {
      const data = file(
        shipUrl(key as Parameters<typeof shipUrl>[0]).replace(
          ".opus",
          "." + ext,
        ),
      );
      const budget = flightSounds.has(key)
        ? flight
        : soundscapeSounds.has(key)
          ? extra
          : handlingSounds.has(key)
            ? handling
            : environmentSounds.has(key)
              ? environment
              : fieldSounds.has(key)
                ? field
                : equipmentSounds.has(key)
                  ? equipment
                  : stellarSounds.has(key)
                    ? stars
                    : stormShipSounds.has(key)
                      ? storm
                      : actionShipSounds.has(key)
                        ? actions
                        : key === "air-loss" || key === "departure"
                          ? notices
                          : key === "cutter-bite" || key === "ore-split"
                            ? mining
                            : total;
      budget[ext] += data.length;
      expect(data.length, key).toBe(row[ext].bytes);
      expect(createHash("sha256").update(data).digest("hex"), key).toBe(
        row[ext].sha256,
      );
    }
  // On demand only. 36 events with three takes each and one guarded jet loop.
  for (const key of flightSounds)
    expect(rows[key].count, key).toBe(key in takes ? 3 : 1);
  expect(flight.opus).toBeLessThanOrEqual(2_850_000);
  expect(flight.mp3).toBeLessThanOrEqual(3_160_000);
  for (const key of soundscapeSounds)
    expect(rows[key].count, key).toBe(key in takes ? 4 : 1);
  expect(extra.opus).toBeLessThanOrEqual(800_000);
  expect(extra.mp3).toBeLessThanOrEqual(900_000);
  // Three local motors and thirteen four-take cues. No first-minute preload.
  for (const key of handlingSounds)
    expect(rows[key].count, key).toBe(key in takes ? 4 : 1);
  expect(handling.opus).toBeLessThanOrEqual(652_304);
  expect(handling.mp3).toBeLessThanOrEqual(752_720);
  // Five guarded field and terminal loops, sixteen four-take events.
  // Keep the additional on-demand downloads separate from speculative loading.
  for (const key of environmentSounds)
    expect(rows[key].count, key).toBe(key in takes ? 4 : 1);
  expect(environment.opus).toBeLessThanOrEqual(1_441_781);
  expect(environment.mp3).toBeLessThanOrEqual(1_697_268);
  // On demand only. Three display sizes and one cave bed, plus four
  // independent cuts of each screen, reading, damage and mining event.
  for (const key of fieldSounds)
    expect(rows[key].count, key).toBe(key in takes ? 4 : 1);
  expect(field.opus).toBeLessThanOrEqual(1_411_249);
  expect(field.mp3).toBeLessThanOrEqual(1_566_944);
  // Six local loops and ten four-take files. No menu or first-minute
  // preload increase. Charge just these downloads to the new bank.
  expect(equipment.opus).toBeLessThanOrEqual(843_985);
  expect(equipment.mp3).toBeLessThanOrEqual(1_013_840);
  // Eight 24–36 s loops and one warning. A star requests at most three
  // loops, plus the two density layers only inside a radiation ring.
  expect(stars.opus).toBeLessThanOrEqual(2_021_803);
  expect(stars.mp3).toBeLessThanOrEqual(2_107_092);
  // Four recorded strikes at each distance and a 24 s bed, requested only
  // by the dark field. The existing ship and first-minute budgets stay fixed.
  expect(storm.opus).toBeLessThanOrEqual(406_619);
  expect(storm.mp3).toBeLessThanOrEqual(515_196);
  // Two observed transitions, four short takes each. Charged separately
  // so older assets and first-minute preloading retain their own caps.
  for (const key of actionShipSounds) expect(rows[key].count, key).toBe(4);
  expect(actions.opus).toBeLessThanOrEqual(1_199_730);
  expect(actions.mp3).toBeLessThanOrEqual(1_388_684);
  expect(notices.opus).toBeLessThanOrEqual(96513);
  expect(notices.mp3).toBeLessThanOrEqual(113560);
  expect(mining.opus).toBeLessThanOrEqual(48_640);
  expect(mining.mp3).toBeLessThanOrEqual(55_720);
  // r003 adds 21 local events including the guarded tractor bed. This is
  // the whole distributed bank, not the menu or first scene preload.
  // The gate update replaces the 3.53 s file with 5.5 and 7.1 s rises. Apply
  // only the net encoded increase to the existing budget below.
  total.opus -= 109_979 - 31_127;
  total.mp3 -= 127_240 - 36_020;
  // r006 replaces two gate impacts and adds the pull, return and drive
  // pair. Only the six jump files remain after retiring both station horns.
  total.opus -= 85_661 - 52_011;
  total.mp3 -= 103_560 - 67_960;
  // r004 adds 19 actions and five guarded beds. Remove the retired
  // reactor horn from the original bank's allowance as well.
  expect(total.opus).toBeLessThanOrEqual(8_215_000 + 1_107_815 - 21_867);
  expect(total.mp3).toBeLessThanOrEqual(10_147_000 + 1_317_120 - 24_980);
}, 30_000);
