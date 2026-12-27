/** One index of occupied cells for the whole survey. No target's precise
 * motion, signature or fittings need to be loaded from an uncovered cell. */
import { SPATIAL_CELL_WIDTH_METERS as WIDTH } from "@sidereal/sim/spatial-cells";
import type { Signature } from "@sidereal/sim/sensor-signature";
import type { ReducerCtx, InferSchema } from "spacetimedb/server";
import type world from "./index";
import { shipsBelow, shipMotionOf, type ShipMotionRow } from "./ship-motion";
import type { signalsFor } from "./scanner-signals";

export type FlightSurvey = ReturnType<typeof flightSurvey>;
type Cell = { x: number; y: number; id: string };
export function flightSurvey(db: ReducerCtx<InferSchema<typeof world>>["db"]) {
  let cells: Cell[] | undefined;
  const signatures = new Map<string, Signature>();
  const excluded = shipsBelow(db);
  function index() {
    if (cells) return cells;
    cells = [];
    for (const { shipId, cellX, cellY } of db.shipCell.iter()) {
      if (excluded.has(shipId)) continue;
      cells.push({
        id: shipId,
        x: (Number(cellX) + 0.5) * WIDTH,
        y: (Number(cellY) + 0.5) * WIDTH,
      });
    }
    return cells;
  }
  return {
    scene(id: string, systemId: string): ReturnType<typeof signalsFor> {
      const source = excluded.has(id)
        ? undefined
        : shipMotionOf<ShipMotionRow>(db, id);
      return {
        ships: source?.systemId === systemId ? [source] : [],
        bodies: [],
        signatureOf(shipId, station, read) {
          const key = station ? "station/" + shipId : shipId;
          let signature = signatures.get(key);
          if (!signature) signatures.set(key, (signature = read()));
          return signature;
        },
      };
    },
    *near(origin: ShipMotionRow, rangeSq: number) {
      for (const { x, y, id } of index()) {
        if (id === origin.shipId) continue;
        const dx = Math.max(0, Math.abs(origin.x - x) - WIDTH / 2),
          dy = Math.max(0, Math.abs(origin.y - y) - WIDTH / 2);
        if (
          dx * dx + dy * dy > rangeSq ||
          db.shipPlace.shipId.find(id)?.systemId !== origin.systemId
        )
          continue;
        const target = shipMotionOf<ShipMotionRow>(db, id);
        if (target?.systemId === origin.systemId) yield target;
      }
    },
  };
}
