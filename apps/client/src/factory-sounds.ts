/** Machines and belts that stand near the player, for sound (#494). The renderer
 * runs the lines the server sent; this reads what each machine does there. */
import { BELT_SPEEDS, SLOT_M, TICK_MS } from "@sidereal/content/conveyor";
import type { Belt, Machine } from "@sidereal/render/ship-sound";
import {
  machineCells,
  type FactoryLayout,
} from "@sidereal/sim/conveyor-layout";
import type { PlantStatus } from "@sidereal/sim/factory-floor";
import type {
  FactoryLineRow,
  LiveLine,
} from "@sidereal/sim/factory-line-client";
import { readStationDeckId } from "@sidereal/sim/station-structure";

type Place = { distance: number; pan: number; muffle?: number };
/** `deck` is undefined on a ship. */
type PlaceOf = (x: number, y: number, deck?: number) => Place;

const STATES: Record<PlantStatus, Machine["state"]> = {
  working: "working",
  completed: "batch-done",
  blocked: "blocked",
  starved: "starved",
  power: "stopping",
  off: "stopping",
  paused: "stopping",
  idle: "idle",
  cooling: "fault",
  fuel: "fault",
  damaged: "fault",
};
const BELT_M_S = SLOT_M / ((BELT_SPEEDS.standard * TICK_MS) / 1000);
/** Farther than this nothing of a line is heard. */
const HEARD_M = 40;

function readLine({ x, y, deckId, instanceId, layoutJson }: FactoryLineRow) {
  const { machines, pieces, bounds } = JSON.parse(layoutJson) as FactoryLayout;
  const middle = (of: readonly number[]) =>
    (Math.min(...of) + Math.max(...of) + 1) / 2;
  return {
    ...{ layoutJson, instanceId },
    deck: readStationDeckId(deckId)?.deck,
    x: x + (bounds.x0 + bounds.x1) / 2,
    y: y + (bounds.y0 + bounds.y1) / 2,
    machines: machines.map((m) => {
      const cells = machineCells(m);
      return {
        ...{ id: m.id, facility: m.facility, size: m.size },
        x: x + middle(cells.map((c) => c.x)),
        y: y + middle(cells.map((c) => c.y)),
        state: "idle" as Machine["state"],
      };
    }),
    belts: pieces.map(({ id, kind, x: px, y: py }) => ({
      ...{ id, kind, x: x + px + 0.5, y: y + py + 0.5 },
      state: "idle" as Belt["state"],
    })),
    load: 0,
  };
}

export function createFactorySounds() {
  const known = new Map<string, ReturnType<typeof readLine>>();
  let live: ReadonlyMap<string, LiveLine> | undefined;

  return {
    /** The lines as they are drawn, from the renderer. */
    moment(lines: ReadonlyMap<string, LiveLine>) {
      live = lines;
    },
    clear() {
      known.clear();
      live = undefined;
    },
    update(
      rows: readonly FactoryLineRow[] | undefined,
      placeOf: PlaceOf,
    ): { machines?: Machine[]; belts?: Belt[] } {
      for (const row of rows ?? []) {
        let line = known.get(row.id);
        if (line?.layoutJson !== row.layoutJson)
          known.set(row.id, (line = readLine(row)));
        const state = live?.get(row.id)?.floor.state;
        if (!state) continue;
        const { status, faults, belts } = state;
        for (const m of line.machines) m.state = STATES[status[m.id]] ?? "idle";
        for (const b of line.belts)
          b.state =
            state.powered === false
              ? "unpowered"
              : faults[b.id]
                ? "damaged"
                : "running";
        line.load =
          belts.loads.filter(Boolean).length / (belts.loads.length || 1);
      }
      if (!known.size) return {};
      const machines: Machine[] = [],
        belts: Belt[] = [];
      for (const [id, line] of known) {
        const { deck } = line,
          at = placeOf(line.x, line.y, deck);
        // The server stops sending what a shut door hides. The player was there
        // and knows it runs, so it goes on, dull, until they could see it again.
        if (
          !rows?.some((row) => row.id === id) &&
          ((at.muffle ?? 0) < 0.5 ||
            rows?.some((row) => row.instanceId !== line.instanceId))
        ) {
          known.delete(id);
          continue;
        }
        if (at.distance > HEARD_M) continue;
        for (const {
          id: machine,
          facility,
          size,
          x,
          y,
          state,
        } of line.machines)
          machines.push({
            ...placeOf(x, y, deck),
            ...{ id: `${id}#${machine}`, facility, size, state, power: 1 },
          });
        for (const { kind, x, y, state } of line.belts)
          belts.push({
            ...placeOf(x, y, deck),
            ...{ kind, state, speed: BELT_M_S, load: line.load },
          });
      }
      return { machines, belts };
    },
  };
}
