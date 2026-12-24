/**
 * The Proving Ground in the client (#490): what the character can use from
 * where it stands, and the window of the drone console. The server checks every request again.
 */
import { ARMOURY_ENTRIES } from "@sidereal/content/gear-sets";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { createDroneConsole } from "@sidereal/canvas-ui/drone-console";
import type { DbConnection } from "@sidereal/net";
import type { StationWatchState } from "@sidereal/render/station-cameras";
import { DRONES, type DroneType } from "@sidereal/sim/drones";
import { levelProgress } from "@sidereal/sim/progression";
import {
  armouryOf,
  FIXTURE_REACH_M,
  fixtureSide,
  placeFixture,
  type PlacedFixture,
} from "@sidereal/sim/station-armoury";
import { stationRacks } from "@sidereal/sim/station-racks";
import {
  hostedStation,
  type CompiledStation,
} from "@sidereal/sim/station-structure";

export interface StationSpot {
  station: { stationId: string; planId: string; planRevision: number };
  deck: number;
  x: number;
  y: number;
}
export interface FixtureAction {
  id: string;
  service: "drones" | "armoury" | "machine";
  label: string;
}
const structureOf = ({ station }: StationSpot) => hostedStation(station);
const fixtures = new WeakMap<CompiledStation, readonly PlacedFixture[]>();
function usable(station: CompiledStation) {
  let list = fixtures.get(station);
  if (!list) {
    list = [
      ...station.plan.fixtures
        .filter(
          ({ kind }) => kind === "drone-console" || kind === "damage-board",
        )
        .map((f) => placeFixture(station.plan, f)),
      ...armouryOf(station).values(),
    ];
    fixtures.set(station, list);
  }
  return list;
}

/** Metres to the side of a fixture, or undefined from another deck or room. */
function distance(station: CompiledStation, f: PlacedFixture, h: StationSpot) {
  if (f.deck !== h.deck || station.roomAt(h.deck, h.x, h.y)?.id !== f.room)
    return undefined;
  const side = fixtureSide(f, h.x, h.y);
  return Math.hypot(side.x - h.x, side.y - h.y);
}

/** The console, board or case next to the character, nearest first. */
export function stationFixtureAction(
  here: StationSpot | undefined,
): FixtureAction | undefined {
  const station = here && structureOf(here);
  if (!here || !station) return undefined;
  let best: PlacedFixture | undefined,
    reach = FIXTURE_REACH_M;
  for (const f of usable(station)) {
    const away = distance(station, f, here);
    if (away !== undefined && away <= reach) [best, reach] = [f, away];
  }
  if (!best) return undefined;
  // What hangs in a rack changes, so it goes by its own name, as its window does.
  const rack = stationRacks(station).get(best.id);
  return {
    id: best.id,
    service: rack ? "armoury" : "drones",
    label:
      rack?.name ??
      (best.kind === "damage-board" ? "Damage board" : "Drone console"),
  };
}

/** What the Common Watch tells this person. Each drone they see carries it. */
export function watchNotice(drones: Iterable<{ notice: string }>) {
  for (const { notice } of drones)
    if (notice === "wary" || notice === "warned" || notice === "answered")
      return { kind: "watch", stage: notice } as const;
  return undefined;
}

type WatchRows = Pick<
  DbConnection["db"],
  "ownStationNotices" | "visibleBrokenCameras"
>;
/** Who has noticed this character, and the cameras that do not work. How the
 * body behaves is this client's own knowledge, for the picture on the floor. */
export const stationWatchView = (
  db: WatchRows,
  body: { sprinting: boolean; armed: boolean; crouched?: boolean },
): StationWatchState => ({
  notices: [...db.ownStationNotices.iter()],
  broken: [...db.visibleBrokenCameras.iter()].map(({ cameraId }) => cameraId),
  conduct: {
    running: body.sprinting,
    armed: body.armed,
    crouched: !!body.crouched,
  },
});

/** Every armour a drone can wear: two quick choices, then the game's own sets. */
export const DRONE_ARMOUR_CHOICES = [
  { value: "none", label: "None" },
  { value: "light", label: "Light" },
  { value: "heavy", label: "Heavy" },
  ...ARMOURY_ENTRIES.filter(
    ({ group }) => group === "armour" || group === "suit",
  ).map(({ id, name }) => ({ value: id, label: name })),
];
const HOW: Record<string, string> = { blast: "blast", melee: "close up" };

type Service = {
  display: ReturnType<typeof createDroneConsole>;
  dispose(): void;
};
/** One request at a time; the last refusal shows until the next request. */
function requests(connection: DbConnection, invalidate: () => void) {
  const state = { pending: false, error: "", disposed: false };
  return Object.assign(state, {
    async send(action: () => Promise<unknown>) {
      if (state.disposed || state.pending || !connection.isActive) return;
      state.pending = true;
      state.error = "";
      invalidate();
      try {
        await action();
      } catch (e) {
        state.error = e instanceof Error ? e.message : String(e);
      } finally {
        state.pending = false;
        if (!state.disposed) invalidate();
      }
    },
  });
}

export function openDroneService(
  connection: DbConnection,
  close: () => void,
  invalidate: () => void,
  page: "setup" | "board" = "setup",
): Service {
  const { db, reducers } = connection,
    ask = requests(connection, invalidate);
  const display = createDroneConsole(
    () => {
      const row = [...db.arenaBoard.iter()][0];
      return {
        standing: row?.standing ?? 0,
        room: row?.room ?? 0,
        wave: row?.wave ?? 0,
        endlessAmmo: row?.endlessAmmo ?? false,
        level: levelProgress(
          Number([...db.ownProgress.iter()][0]?.experience ?? 0n),
        ).level,
        armour: DRONE_ARMOUR_CHOICES,
        pending: ask.pending,
        error: ask.error || undefined,
        blocked: row?.usable
          ? undefined
          : "Drones are set up at the console in the ready room or in drone control.",
        scores: row?.scores ?? [],
        falls: [...(row?.deaths ?? [])].reverse().map((d) => ({
          ...d,
          drone: DRONES[d.droneType as DroneType]?.name ?? d.droneType,
          weapon: inventoryDefinition(d.weaponId)?.name ?? d.weaponId,
          how: HOW[d.how] ?? d.how,
        })),
      };
    },
    {
      spawn: (order) => void ask.send(() => reducers.spawnDrones(order)),
      clear: () => void ask.send(() => reducers.clearDrones({})),
      ammo: (endless) =>
        void ask.send(() => reducers.setArenaAmmo({ endless })),
      close,
    },
    page,
  );
  return { display, dispose: () => void (ask.disposed = true) };
}
