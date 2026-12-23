/**
 * Machines and belts of a station in the client (#565): the machine beside the
 * character, its window, and the request that brings the crates up to now. The
 * server works out every change; this shows it.
 */
import { lineDesign } from "@sidereal/sim/factory-line-designs";
import {
  machineCells,
  type FactoryLayout,
} from "@sidereal/sim/conveyor-layout";
import {
  createLiveLines,
  type FactoryLineRow,
} from "@sidereal/sim/factory-line-client";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { itemModelIcon } from "@sidereal/content/item-models";
import { FIXTURE_REACH_M } from "@sidereal/sim/station-armoury";
import { stationDeckId } from "@sidereal/sim/station-structure";
import {
  createFloorLine,
  createMachineService,
  machineName,
} from "@sidereal/canvas-ui/machines";
import { requestImage } from "@sidereal/canvas-ui/service-window";
import type { DbConnection } from "@sidereal/net";
import type { FixtureAction, StationSpot } from "./station-arena";

const layouts = new Map<string, FactoryLayout>();
function layoutOf({ layoutJson }: Pick<FactoryLineRow, "layoutJson">) {
  let layout = layouts.get(layoutJson);
  if (!layout) {
    if (layouts.size > 32) layouts.clear();
    layouts.set(layoutJson, (layout = JSON.parse(layoutJson) as FactoryLayout));
  }
  return layout;
}

/** The machine next to the character, nearest first. */
export function factoryAction(
  here: StationSpot | undefined,
  rows: Iterable<FactoryLineRow>,
): FixtureAction | undefined {
  if (!here) return undefined;
  const deckId = stationDeckId(here.station.stationId, here.deck);
  let best: FixtureAction | undefined,
    reach = FIXTURE_REACH_M;
  for (const row of rows) {
    if (row.deckId !== deckId) continue;
    for (const machine of layoutOf(row).machines) {
      const cells = machineCells(machine),
        xs = cells.map((c) => c.x),
        ys = cells.map((c) => c.y);
      const gap = (at: number, low: number, high: number) =>
        Math.max(low - at, 0, at - high);
      const away = Math.hypot(
        gap(here.x, row.x + Math.min(...xs), row.x + Math.max(...xs) + 1),
        gap(here.y, row.y + Math.min(...ys), row.y + Math.max(...ys) + 1),
      );
      if (away > reach) continue;
      reach = away;
      best = {
        id: `${row.id}#${machine.id}`,
        service: "machine",
        label: machineName(machine.facility, machine.size),
      };
    }
  }
  return best;
}

/** While somebody stands at a line, its crates are brought up to now this often.
 * The line itself moves on the screen without it. */
const LOOK_MS = 10_000;
export function lookAtFactory(connection: DbConnection) {
  if (connection.isActive && connection.db.visibleFactoryLines.count())
    void connection.reducers.lookAtFactory({}).catch(() => {});
}
/** Looks now and then until the returned function is called. */
export function watchFactory(connection: DbConnection) {
  lookAtFactory(connection);
  const timer = setInterval(() => lookAtFactory(connection), LOOK_MS);
  return () => clearInterval(timer);
}

export function openMachineService(
  connection: DbConnection,
  close: () => void,
  /** `line#machine` that the character opened. */
  open: () => string,
  localMs: () => number = Date.now,
) {
  const live = createLiveLines(manufacturingCatalog());
  const history = (made: number[], output: number) =>
    made.map((batches) => ({ made: batches * output }));
  let last = performance.now();
  let line: ReturnType<typeof createFloorLine> | undefined;
  const display = createMachineService(
    () => {
      const [lineId, machine] = open().split("#");
      const row = connection.db.visibleFactoryLines.id.find(lineId ?? "");
      if (!row || !machine) return undefined;
      const now = performance.now();
      const state = live
        .update([row], localMs(), (now - last) / 1000)
        .get(row.id)!;
      last = now;
      const { floor } = state;
      if (line?.floor !== floor)
        line = createFloorLine(floor, {
          ...Object.fromEntries(
            floor.state.layout.machines.map((m) => [
              m.id,
              machineName(m.facility, m.size),
            ]),
          ),
          ...Object.fromEntries(
            (lineDesign(row.designId)?.crates ?? []).map((c) => [
              c.store,
              c.name,
            ]),
          ),
        });
      const { powered, plants, tick } = floor.state;
      return {
        name: row.name,
        machine,
        line: line.read(
          Object.fromEntries(
            Object.entries(plants).map(([id, { target }]) => [
              id,
              {
                history: history(
                  state.lastMinute(id),
                  floor.catalog.get(target)?.recipe?.output ?? 1,
                ),
                elapsedMs: ((tick % 20) + state.ahead) * 50,
                taps: { power: powered, coolant: true, fuel: true },
              },
            ]),
          ),
        ),
      };
    },
    close,
    {
      art: (ui) => ({
        item: (id) => {
          const d = inventoryDefinition(id),
            url = d && (itemModelIcon(d) ?? d.iconUrl);
          const image = url ? requestImage(ui, url) : undefined;
          return image?.complete && image.naturalWidth ? { image } : undefined;
        },
      }),
    },
  );
  return { display, dispose() {} };
}
