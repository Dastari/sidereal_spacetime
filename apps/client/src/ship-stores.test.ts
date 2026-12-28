import { expect, test } from "vitest";
import {
  batteryReading,
  batteryWarnings,
  NO_POWER_NOTICE,
  powerCard,
  powerNews,
  roomPower,
  shipStoreReader,
  restingParts,
} from "./ship-stores";

const read = shipStoreReader((id) => ({
  power: {
    generationKw: id.startsWith("reactor") ? 1800 : 0,
    storageKwh: id.startsWith("battery") ? 100 : 0,
  },
}));
const rows = (share: number, flowW: number, running = false) => [
  {
    shipId: "s",
    mountId: "mount:reactor",
    definition: "c/reactor.lg@1",
    energyJ: 0,
    running,
    flowW: 0,
  },
  {
    shipId: "s",
    mountId: "mount:battery",
    definition: "c/battery.lg@1",
    energyJ: share * 360e6,
    running: false,
    flowW,
  },
];
test("the helm names the battery, its charge and the time left (#1220)", () => {
  const stores = read(rows(0.44, -528_000), "s");
  expect(batteryReading(stores, { generationW: 0 })).toEqual({
    source: "battery",
    level: 0.44,
    left: "5 min",
  });
  // The same picture is not drawn again.
  expect(read(rows(0.44, -528_000), "s")).toBe(stores);
  expect(
    batteryReading(read(rows(0.44, 1, true), "s"), { generationW: 9 }),
  ).toBeUndefined();
  // Longer words push the bars off the panel.
  expect(
    batteryReading(read(rows(0.98, -65_000), "s"), { generationW: 0 }),
  ).toMatchObject({ left: "1.5 h" });
});

test("one warning at a quarter and one at a tenth, only while it drains", () => {
  const warn = batteryWarnings(),
    at = (share: number, flowW = -1) =>
      warn("s", read(rows(share, flowW), "s")!.battery)?.low;
  expect([0.4, 0.25, 0.2, 0.1, 0.05].map((share) => at(share))).toEqual([
    undefined,
    false,
    undefined,
    true,
    undefined,
  ]);
  expect(at(0.3, 1)).toBeUndefined();
  expect(at(0.24)).toBe(false);
});

test("a ship without any power says so once, and a notice goes when the power is back (#1220)", () => {
  const news = powerNews(),
    at = (share: number, flowW: number, lights: "low" | "out", runs = false) =>
      news("s", read(rows(share, flowW, runs), "s"), lights);
  expect(at(0.1, -1, "low")).toMatchObject({ title: "Batteries almost empty" });
  expect(at(0.05, -1, "low")).toBeUndefined();
  expect(at(0, 0, "out")).toBe(NO_POWER_NOTICE);
  expect(at(0, 0, "out")).toBeUndefined();
  expect(at(0, 9, "low", true)).toBeNull();
  expect(news("s", undefined, undefined)).toBeUndefined();
});

test("a running reactor reports its state without guessing its share of grid generation", () => {
  const stores = read(rows(0.8, 10, true), "s");
  expect(powerCard("mount:reactor", stores, true).stats).toEqual([
    { label: "Reactor", value: "Running" },
  ]);
});

test("a hot air motor gets cooling advice and clears while the battery still drains", () => {
  const news = powerNews();
  const stores = read(rows(0.8, -100), "s")!;
  const instruments = new Map([
    ["plant", { airWarning: "Air motor hot" as const, figures: [] }],
  ]);
  expect(
    news("s", { ...stores, instruments }, "normal")?.lines.join(" "),
  ).toContain("cool");
  expect(news("s", stores, "normal")).toBeNull();
});

test("lets parts rest that are switched off or get nothing, and no others", () => {
  const row = (mountId: string, enabled: boolean, shipId = "s") => ({
    ...{ shipId, mountId, enabled },
  });
  expect([
    ...restingParts(
      "s",
      [row("pump", false), row("air", true), row("other", false, "t")],
      { shortJson: '{"mount:bench":0,"mount:shield":0.4}' },
    ),
  ]).toEqual(["mount:pump", "mount:bench"]);
  expect(restingParts("s", [], { shortJson: "" }).size).toBe(0);
});

test("passenger lights follow the room even without grid readings", () => {
  const lights = (figure: number, brownout = false) =>
    roomPower(undefined, { generationW: figure, energyJ: figure, brownout });
  expect([lights(-1), lights(-1, true), lights(0)]).toEqual([
    "normal",
    "low",
    "out",
  ]);
});
