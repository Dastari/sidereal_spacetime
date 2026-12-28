/** One index of occupied cells for the whole survey. No target's precise
 * motion, signature or fittings need to be loaded from an uncovered cell. */
import { SPATIAL_CELL_WIDTH_METERS as WIDTH } from "@sidereal/sim/spatial-cells";
import type { Signature } from "@sidereal/sim/sensor-signature";
import type { ReducerCtx, InferSchema } from "spacetimedb/server";
import type world from "./index";
import { shipsBelow, shipMotionOf, type ShipMotionRow } from "./ship-motion";
import { areaRulesReader } from "./zones";
import { STEP_MICROS } from "./world-clock";
import type { readShipArmament } from "./ship-mount-activation";
import type { currentShipPower } from "./ship-power";
import type { signalsFor } from "./scanner-signals";

export type FlightSurvey = ReturnType<typeof flightSurvey>;
type Cell = { x: number; y: number; id: string; systemId?: string };
export function flightSurvey(
  db: ReducerCtx<InferSchema<typeof world>>["db"],
  positions?: ReadonlyMap<string, ShipMotionRow>,
) {
  let cells: Cell[] | undefined;
  const signatures = new Map<string, Signature>();
  const excluded = shipsBelow(db);
  function index() {
    if (cells) return cells;
    cells = [];
    for (const cell of positions?.values() ?? db.shipCell.iter()) {
      const { shipId, cellX, cellY } = cell;
      if (excluded.has(shipId)) continue;
      cells.push({
        id: shipId,
        systemId: positions?.get(shipId)?.systemId,
        x: (Number(cellX) + 0.5) * WIDTH,
        y: (Number(cellY) + 0.5) * WIDTH,
      });
    }
    return cells;
  }
  return {
    areaAt: areaRulesReader(db),
    equipment: new Map<
      string,
      {
        rig: ReturnType<typeof readShipArmament>;
        power: ReturnType<typeof currentShipPower>;
      }
    >(),
    receivers: new Map<
      string,
      {
        key: string;
        hits: readonly {
          contactId: string;
          x: number;
          y: number;
          channel: string;
          station: boolean;
        }[];
      }
    >(),
    scene(id: string, systemId: string): ReturnType<typeof signalsFor> {
      const source = excluded.has(id)
        ? undefined
        : (positions?.get(id) ?? shipMotionOf<ShipMotionRow>(db, id));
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
      for (const { x, y, id, systemId } of index()) {
        if (id === origin.shipId) continue;
        const dx = Math.max(0, Math.abs(origin.x - x) - WIDTH / 2),
          dy = Math.max(0, Math.abs(origin.y - y) - WIDTH / 2);
        if (
          dx * dx + dy * dy > rangeSq ||
          (systemId ?? db.shipPlace.shipId.find(id)?.systemId) !==
            origin.systemId
        )
          continue;
        const target =
          positions?.get(id) ?? shipMotionOf<ShipMotionRow>(db, id);
        if (target?.systemId === origin.systemId) yield target;
      }
    },
  };
}

const SURVEY_STEPS = Number(1_000_000n / STEP_MICROS);
const COHORTS = 4;
const PERIOD = SURVEY_STEPS / COHORTS;
export const surveyStep = (step: number) => step % PERIOD === 0;
/** Split each second into four groups of receivers sharing one cell index.
 * Keep each receiver in the same group when the map opens, adding a
 * reading on intervening seconds. Slow steps never skip a group. */
export function dueForSurvey(
  shipId: string,
  completedSteps: number,
  seconds = 1,
) {
  const group = parseInt(shipId.slice(-4), 16) || 0;
  return (
    (group % (COHORTS * seconds)) * PERIOD ===
    completedSteps % (SURVEY_STEPS * seconds)
  );
}
