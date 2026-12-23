/** A production line as the row a client would get, at work for a while. */
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import { createFloor } from "@sidereal/sim/factory-floor";
import { advanceFloor, saveLine } from "@sidereal/sim/factory-line";
import type { LineDesign } from "@sidereal/sim/factory-line-designs";
import type { FactoryLineRow } from "@sidereal/sim/factory-line-client";

export function lineRow(
  design: LineDesign,
  place: Pick<FactoryLineRow, "instanceId" | "deckId" | "x" | "y">,
  savedMicros: bigint,
  /** `ore`, `warm` (seconds of work) and `factory=power|damaged`. */
  query: URLSearchParams,
): FactoryLineRow {
  const { layout, orders, crates } = design;
  const floor = createFloor(manufacturingCatalog(), layout, orders, {
    ore: {
      stock: { "iron-ore": Number(query.get("ore") ?? 1200) },
      capacity: 1200,
      lanes: crates[0]!.lanes,
    },
    goods: { stock: {}, capacity: 1200 },
  });
  advanceFloor(floor, Number(query.get("warm") ?? 90) * 20);
  if (query.get("factory") === "power") floor.state.powered = false;
  if (query.get("factory") === "damaged") floor.state.broken = ["smelter"];
  return {
    ...place,
    id: `${place.instanceId}/${design.id}`,
    designId: design.id,
    name: design.name,
    layoutJson: JSON.stringify(layout),
    stateJson: saveLine(floor),
    stockJson: JSON.stringify(
      Object.fromEntries(
        Object.entries(floor.state.bins).map(([id, { stock, capacity }]) => [
          id,
          { stock, capacity },
        ]),
      ),
    ),
    savedMicros,
    cratesJson: "{}",
    mayOrder: true,
  };
}
