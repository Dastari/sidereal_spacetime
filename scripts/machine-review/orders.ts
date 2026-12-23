/** The machine window of a line as the game opens it, with the order rules of the
 * server run in the page: `?orders[=keystone-iron|bastion-iron]`. */
import { openMachineService } from "../../apps/client/src/station-factory";
import type { CanvasUI } from "../../packages/canvas-ui/src/toolkit";
import { manufacturingCatalog } from "../../packages/content/src/manufacturing";
import { isInventoryItem } from "../../packages/content/src/inventory";
import type { DbConnection } from "../../packages/net/src";
import { createFloor, type Floor } from "../../packages/sim/src/factory-floor";
import {
  advanceFloor,
  saveLine,
  ticksBetween,
} from "../../packages/sim/src/factory-line";
import { LINE_DESIGNS } from "../../packages/sim/src/factory-line-designs";
import type { FactoryLineRow } from "../../packages/sim/src/factory-line-client";
import { changeOrder, startOrder } from "../../packages/sim/src/factory-orders";

export function createOrdersDemo(designId: string, now: () => number) {
  const design =
    LINE_DESIGNS.find(({ id }) => id === designId) ?? LINE_DESIGNS[0]!;
  const stock: Record<string, Record<string, number>> = {
    ore: { "iron-ore": 420, "copper-ore": 300, "nickel-ore": 60 },
    goods: {},
  };
  const floor: Floor = createFloor(
    manufacturingCatalog(),
    structuredClone(design.layout),
    design.orders,
    Object.fromEntries(
      design.crates.map(({ store, lanes }) => [
        store,
        { stock: stock[store]!, capacity: 1200, lanes: structuredClone(lanes) },
      ]),
    ),
  );
  advanceFloor(floor, 2200);
  let at = BigInt(Math.round(now())) * 1000n;
  let row: FactoryLineRow;
  const save = () => {
    const { bins } = floor.state;
    row = {
      id: `review/${design.id}`,
      instanceId: "review",
      deckId: "review",
      designId: design.id,
      name: design.name,
      x: 0,
      y: 0,
      layoutJson: JSON.stringify(design.layout),
      stateJson: saveLine(floor),
      stockJson: JSON.stringify(
        Object.fromEntries(
          Object.entries(bins).map(([id, { stock, capacity, lanes }]) => [
            id,
            {
              stock,
              capacity,
              other: Object.fromEntries(
                Object.entries(stock).filter(
                  ([product]) => lanes && !lanes.flat().includes(product),
                ),
              ),
            },
          ]),
        ),
      ),
      savedMicros: at,
      cratesJson: "{}",
      mayOrder: true,
    };
  };
  save();
  const change = async (run: () => void) => {
    const to = BigInt(Math.round(now())) * 1000n;
    advanceFloor(floor, ticksBetween(at, to));
    at = to;
    try {
      run();
    } finally {
      save();
    }
  };
  type Request = {
    machineId: string;
    productId: string;
    batches: number;
    change: "pause" | "resume" | "stop";
  };
  const connection = {
    isActive: true,
    db: { visibleFactoryLines: { id: { find: () => row } } },
    reducers: {
      orderFactoryMachine: (r: Request) =>
        change(() => {
          const { store, goods } = startOrder(
            floor,
            r.machineId,
            r.productId,
            r.batches,
            isInventoryItem,
          );
          const bin = floor.state.bins[store!]!;
          for (const [id, n] of Object.entries(goods))
            bin.stock[id] = (bin.stock[id] ?? 0) + n;
        }),
      changeFactoryOrder: (r: Request) =>
        change(() => changeOrder(floor, r.machineId, r.change)),
    },
  } as unknown as DbConnection;
  const service = openMachineService(
    connection,
    () => {},
    () => `review/${design.id}#${design.layout.machines[0]!.id}`,
    now,
  );
  return { floor, draw: (ui: CanvasUI) => service.display.draw(ui) };
}
