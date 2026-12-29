import type { DbConnection } from "@sidereal/net";
import { expect, test } from "vitest";
import {
  batteryReading,
  batteryWarnings,
  NO_POWER_NOTICE,
  powerCard,
  powerNews,
  roomPower,
  shipStoreReader,
  shipStoreSource,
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

test("the device join stays fresh across updates, replacements and a gap in listening", () => {
  const listeners = new Set<() => void>();
  const events = {
    onInsert: (f: () => void) => listeners.add(f),
    onDelete: (f: () => void) => listeners.add(f),
    onUpdate: (f: () => void) => listeners.add(f),
    removeOnInsert: (f: () => void) => listeners.delete(f),
    removeOnDelete: (f: () => void) => listeners.delete(f),
    removeOnUpdate: (f: () => void) => listeners.delete(f),
  };
  let device = "first",
    charge = 5,
    reads = 0;
  const db = {
    ownShipPowerDevices: {
      ...events,
      *iter() {
        reads++;
        yield { ...rows(0, 0)[1], id: device, energyJ: charge };
      },
    },
    ownShipInstruments: {
      ...events,
      id: {
        find: (id: string) => (id === "first" ? { heatPct: 37 } : undefined),
      },
    },
  };
  const connection = {
    db,
    subscriptionBuilder: () => ({
      onApplied: () => ({ subscribe: () => ({ isActive: () => false }) }),
    }),
  } as unknown as DbConnection;
  let heat: number | undefined;
  const source = shipStoreSource(connection, "s", (rows, ship) => {
    const devices = [...rows];
    heat = devices[0]?.heatPct;
    return read(devices, ship);
  });
  expect(source.now()?.battery?.energyJ).toBe(5);
  charge = 7;
  let observed: number | undefined;
  const stop = source.subscribe(() => {
    observed = source.now()?.battery?.energyJ;
  });
  expect(source.now()?.battery?.energyJ).toBe(7);
  expect(source.now()).toBe(source.now());
  expect(reads).toBe(2);
  expect(heat).toBe(37);
  device = "replacement";
  for (const notify of listeners) notify();
  expect(observed).toBe(7);
  expect(heat).toBeUndefined();
  expect(reads).toBe(3);
  stop();
  expect(listeners.size).toBe(0);
  device = "first";
  expect(source.now()?.battery?.energyJ).toBe(7);
});

test("the helm sums only its own capacitors by capacity and reports net flow", () => {
  const bank = shipStoreReader((id) => ({
    power: { generationKw: 0, storageKwh: id.endsWith(".lg") ? 3 : 1 },
  }));
  const cell = {
    ...rows(1, 0)[1]!,
    mountId: "c",
    definition: "c/capacitor.sm@1",
    energyJ: 3600000,
    flowW: 100,
  };
  const large = {
    ...cell,
    mountId: "d",
    definition: "c/capacitor.lg@1",
    energyJ: 0,
    flowW: -500,
  };
  expect(bank(rows(1, 1), "s")?.capacitors).toBeUndefined();
  const both = [
    cell,
    large,
    ...rows(1, 2000),
    { ...cell, shipId: "other", mountId: "e" },
  ];
  const shown = bank(both, "s");
  expect(shown?.capacitors).toEqual({ percent: 25, direction: -1 });
  expect(bank(both, "s")).toBe(shown);
  expect(bank([cell], "s")?.capacitors).toEqual({ percent: 100, direction: 0 });
});

test("capacitor arrows wait for a change of charge through reversals of flow", () => {
  const read = shipStoreReader(() => ({
    power: { generationKw: 0, storageKwh: 1 },
  }));
  const arrow = (percent: number, flowW: number) =>
    read(
      [
        {
          ...rows(1, 0)[1]!,
          definition: "c/capacitor.sm@1",
          energyJ: percent * 36000,
          flowW,
        },
      ],
      "s",
    )?.capacitors?.direction;
  expect(arrow(100, 500)).toBe(0);
  expect(arrow(95, -500)).toBe(-1);
  expect(arrow(95, 500)).toBe(0);
  expect(arrow(95, -500)).toBe(0);
  expect(arrow(96, 500)).toBe(0);
  expect(arrow(97, 500)).toBe(1);
  expect(arrow(90, -500)).toBe(-1);
  expect(arrow(0, -500)).toBe(0);
  expect(arrow(0, 500)).toBe(0);
  expect(arrow(5, 500)).toBe(0);
  expect(arrow(10, 500)).toBe(1);
});
