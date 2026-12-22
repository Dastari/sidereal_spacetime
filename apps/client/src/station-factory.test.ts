import { expect, it, vi } from "vitest";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import type { DbConnection } from "@sidereal/net";
import { createFloor } from "@sidereal/sim/factory-floor";
import { advanceFloor, saveLine } from "@sidereal/sim/factory-line";
import type { FactoryLineRow } from "@sidereal/sim/factory-line-client";
import { lineDesign } from "@sidereal/sim/factory-line-designs";
import { stationDeckId } from "@sidereal/sim/station-structure";
import { kitFixture } from "../../../packages/canvas-ui/src/kit/test-fixture";
import { factoryAction, openMachineService } from "./station-factory";

vi.stubGlobal(
  "Image",
  class {
    complete = false;
  },
);
const design = lineDesign("keystone-iron")!;
function lineRow(broken?: string[]): FactoryLineRow {
  const floor = createFloor(
    manufacturingCatalog(),
    design.layout,
    design.orders,
    {
      ore: {
        stock: { "iron-ore": 400 },
        capacity: 1200,
        lanes: design.crates[0]!.lanes,
      },
      goods: { stock: {}, capacity: 1200 },
    },
  );
  advanceFloor(floor, 2000);
  floor.state.broken = broken;
  return {
    id: "s/keystone-iron",
    instanceId: "s",
    deckId: stationDeckId("s", 1),
    designId: design.id,
    name: design.name,
    x: 126,
    y: 63,
    layoutJson: JSON.stringify(design.layout),
    stateJson: saveLine(floor),
    stockJson: JSON.stringify(floor.state.bins),
    savedMicros: BigInt(Date.now()) * 1000n,
    cratesJson: "{}",
  };
}

it("offers the machine from beside it, on its own deck only", () => {
  const station = { stationId: "s", planId: "keystone", planRevision: 1 };
  const at = (x: number, y: number, deck = 1) =>
    factoryAction({ station, deck, x: 126 + x, y: 63 + y }, [lineRow()]);
  // The smelter is centred at 9.5, 4.5.
  expect(at(9.5, 1.5)).toEqual({
    id: "s/keystone-iron#smelter",
    service: "machine",
    label: "Medium smelter",
  });
  expect(at(9.5, 1.5, 2)).toBeUndefined();
  expect(at(9.5, -3)).toBeUndefined();
  expect(factoryAction(undefined, [lineRow()])).toBeUndefined();
});

it("draws the window, and closes it when the line is out of view", () => {
  const close = vi.fn();
  let row: FactoryLineRow | undefined = lineRow();
  const service = openMachineService(
    {
      isActive: true,
      db: { visibleFactoryLines: { id: { find: () => row } } },
    } as unknown as DbConnection,
    close,
    () => "s/keystone-iron#smelter",
  );
  const { ui, paint } = kitFixture(1280, 800);
  ui.draw = () => service.display.draw(ui);
  paint();
  expect(ui.hits.some(({ id }) => id === "factory-machine-line")).toBe(true);
  expect(close).not.toHaveBeenCalled();
  row = undefined;
  paint();
  expect(close).toHaveBeenCalled();
});
