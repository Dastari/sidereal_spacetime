import { expect, it } from "vitest";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import { prefabById } from "@sidereal/content/prefabs";
import { createFloor, type Floor } from "@sidereal/sim/factory-floor";
import { advanceFloor, saveLine } from "@sidereal/sim/factory-line";
import type { FactoryLineRow } from "@sidereal/sim/factory-line-client";
import { lineDesign } from "@sidereal/sim/factory-line-designs";
import {
  airEntries,
  createShipLines,
  doorEntries,
  productionEntries,
} from "./component-control-aboard";
import { powerText } from "./component-control-ship";

const design = lineDesign("bastion-iron")!,
  CATALOG = "ship-components-v1@4",
  first = design.layout.machines[0]!.id;
/** The iron line of a ship, run for a while, as the window reads it. */
function read(change: (floor: Floor) => void, ore = 400, ticks = 2000) {
  const floor = createFloor(
    manufacturingCatalog(),
    design.layout,
    design.orders,
    Object.fromEntries(
      design.crates.map((c) => [
        c.store,
        {
          stock: { ...(c.store === "ore" && { "iron-ore": ore }) },
          capacity: 1200,
          lanes: c.lanes,
        },
      ]),
    ),
  );
  change(floor);
  advanceFloor(floor, ticks);
  const row: FactoryLineRow = {
    id: "ship/iron",
    instanceId: "ship",
    deckId: "ship-deck",
    designId: design.id,
    name: design.name,
    x: 0,
    y: 0,
    layoutJson: JSON.stringify(design.layout),
    stateJson: saveLine(floor),
    stockJson: JSON.stringify(floor.state.bins),
    savedMicros: 5_000_000n,
    cratesJson: "{}",
    mayOrder: true,
  };
  const machine = design.layout.machines[0]!,
    entries = (x: number) =>
      productionEntries(
        createShipLines()([row], 5000),
        { deckId: "ship-deck", x, y: machine.y },
        () => "deck-0",
      );
  return { far: entries(machine.x - 50), near: entries(machine.x) };
}
const belts = (rows: ReturnType<typeof read>["far"]) =>
  rows.find((r) => r.id.startsWith("belts:"))!;

it("says that machines and belts wait for the power of the ship", () => {
  const { far } = read((f) => void (f.state.powered = false));
  expect(far.length).toBe(design.layout.machines.length + 1);
  for (const row of far.filter((r) => r.control || r === belts(far)))
    expect([row.id, row.missing[0]]).toEqual([
      row.id,
      "Waiting for ship power",
    ]);
});

it("names the cause of a stop once, and not at every machine that waits", () => {
  const { far } = read(() => {}, 0, 200);
  const told = far.filter((r) => r.missing.length);
  expect(told.map((r) => r.id)).toEqual(["belts:ship/iron"]);
  expect(told[0]!.missing[0]).toMatch(/no iron ore$/i);
});

it("pauses the order of a machine only for who stands at it", () => {
  const { far, near } = read((f) => {
    f.state.orders = { ...f.state.orders, [first]: { batches: 900, done: 0 } };
  });
  const of = (rows: typeof far) =>
    rows.find((r) => r.id === `machine:ship/iron#${first}`)?.control;
  expect(of(far)).toMatchObject({ on: true, refusal: "Go to the machine" });
  expect(of(near)).toMatchObject({ on: true, refusal: undefined });
});

it("reads the rooms and doors of a real ship by their names", () => {
  const doc = prefabById("fed.l.bastion")!,
    catalog = CATALOG;
  const room = doc.rooms[0]!;
  const [air] = airEntries(
    doc,
    catalog,
    [
      {
        id: "a",
        shipId: "ship",
        compartmentId: room.id,
        pressureKpa: 20,
        vented: true,
        powered: true,
        breathable: false,
        exposureSeverity: "hypoxia",
        revision: 1n,
        updatedMicros: 0n,
      },
    ],
    [],
    () => "deck-0",
  );
  expect(air).toMatchObject({
    name: `Air, ${room.label}`,
    tone: "danger",
    missing: ["There is too little air here", "Its vent is open"],
    control: { on: true },
  });
  const doors = doorEntries(
    doc,
    catalog,
    doc.logic!.devices.map((d) => ({
      key: d.id,
      shipId: "ship",
      deviceId: d.id,
      kind: d.kind,
      state: d.kind === "door" ? "locked" : "pressurised",
      light: "off",
      open: false,
      endsMicros: 0n,
      pressedMicros: 0n,
    })),
    () => "deck-0",
  );
  expect(doors.length).toBeGreaterThan(0);
  for (const d of doors) expect(d.name).toMatch(/, [A-Z]/);
});

it("says where the power comes from when no reactor runs", () => {
  const grid = { demandW: 232_486, generationW: 0, energyJ: 5e8 };
  expect(powerText({ ...grid, generationW: 232_486 }, 3500)).toBe(
    "232 kW of 3.5 MW",
  );
  expect(powerText(grid, 0)).toBe("232 kW from the batteries");
  expect(powerText({ ...grid, generationW: 232_486 }, 0)).toBe(
    "232 kW from the station",
  );
  expect(powerText({ ...grid, energyJ: 0 }, 0)).toBe("232 kW needed");
});
