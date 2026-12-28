import { LEVELS } from "@sidereal/content/progression";
/**
 * The Proving Ground in the client (#490): what its consoles and racks offer,
 * and the window of the drone console. The server checks every request again.
 */
import { actionText } from "@sidereal/canvas-ui/kit";
import { ARMOURY_ENTRIES } from "@sidereal/content/gear-sets";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { createArenaSource } from "@sidereal/canvas-ui/screens";
import type { PageOptions } from "./page-screens";
import {
  createDroneConsole,
  type DroneConsoleActions,
  type DroneConsoleState,
} from "@sidereal/canvas-ui/drone-console";
import type { DbConnection } from "@sidereal/net";
import type { StationWatchState } from "@sidereal/render/station-cameras";
import { DRONES, type DroneType } from "@sidereal/sim/drones";
import { levelProgress } from "@sidereal/sim/progression";
import type { DeckCollisionFrame } from "@sidereal/sim/construction-collision";
import {
  armouryOf,
  canReachStationFixture,
  FIXTURE_REACH_M,
  fixtureSide,
  placeFixture,
  type PlacedFixture,
} from "@sidereal/sim/station-armoury";
import { CRANE_DESK_KIND, craneDesks } from "@sidereal/sim/crane-desk";
import { RESEARCH_DESK_KIND, researchDesk } from "@sidereal/sim/research-desk";
import { stationRacks } from "@sidereal/sim/station-racks";
import type { CompiledStation } from "@sidereal/sim/station-structure";
import type { TipOffer } from "./object-tip";

export interface StationSpot {
  station: { stationId: string; planId: string; planRevision: number };
  deck: number;
  x: number;
  y: number;
  /** They are on the stairs of a ship, which are closed at the sides: every way begins here. */
  foot?: readonly [number, number];
}
export interface FixtureAction {
  id: string;
  service: "drones" | "armoury" | "machine" | "research" | "crane";
  label: string;
  /** Goods go in and out of it by hand. */
  byHand?: true;
}
const fixtures = new WeakMap<CompiledStation, readonly PlacedFixture[]>();
/** The consoles and boards of the range, the research desk, the desks of cranes, and every rack, case and stand. */
export function openableFixtures(station: CompiledStation) {
  let list = fixtures.get(station);
  if (!list) {
    list = [
      ...station.plan.fixtures
        .filter(
          ({ kind }) => kind === "drone-console" || kind === "damage-board",
        )
        .map((f) => placeFixture(station.plan, f, station.furnish)),
      ...armouryOf(station).values(),
      ...[researchDesk(station)].filter((desk) => !!desk),
      ...craneDesks(station).map(({ desk }) => desk),
    ];
    fixtures.set(station, list);
  }
  return list;
}

/** A console, board or case as an offer, measured from its side (#864). */
export function fixtureOffer(
  station: CompiledStation,
  f: PlacedFixture,
  here: { deck: number; x: number; y: number },
  sight?: { stationId: string; frame: DeckCollisionFrame | undefined },
): TipOffer {
  const side = fixtureSide(f, here.x, here.y),
    // What hangs in a rack changes, so it goes by its own name, as its window does.
    rack = stationRacks(station).get(f.id),
    research = f.kind === RESEARCH_DESK_KIND,
    crane = f.kind === CRANE_DESK_KIND,
    name =
      rack?.name ??
      (research
        ? "Research desk"
        : crane
          ? "Crane desk"
          : f.kind === "damage-board"
            ? "Damage board"
            : "Drone console"),
    distanceM =
      f.deck === here.deck
        ? Math.hypot(side.x - here.x, side.y - here.y)
        : Infinity,
    wrongRoom = station.roomAt(here.deck, here.x, here.y)?.id !== f.room,
    obstructed =
      !!sight &&
      distanceM <= FIXTURE_REACH_M &&
      !canReachStationFixture(
        sight.frame,
        sight.stationId,
        here,
        f,
        FIXTURE_REACH_M,
      );
  return {
    id: rack ? "rack" : "open",
    verb: rack ? "rack" : "screen",
    label: actionText("Open", name),
    distanceM,
    reachM: FIXTURE_REACH_M,
    blocked: wrongRoom || obstructed,
    run: {
      kind: "fixture",
      action: {
        id: f.id,
        service: rack
          ? "armoury"
          : research
            ? "research"
            : crane
              ? "crane"
              : "drones",
        label: name,
      },
    },
  };
}

/** What the Common Watch tells this person. Each drone they see carries it. */
export function watchNotice(drones: Iterable<{ notice: string }>) {
  for (const { notice } of drones)
    if (notice === "wary" || notice === "warned" || notice === "answered")
      return { kind: "watch", stage: notice } as const;
  return undefined;
}

/** What the hit message calls a drone. Guards of a station wear its colours. */
export function droneName(
  drones: Iterable<{ id: string; droneType: string; paint: string }> = [],
  id: string,
) {
  for (const drone of drones)
    if (drone.id === id)
      return drone.paint
        ? "Sentry drone"
        : Object.hasOwn(DRONES, drone.droneType)
          ? `${DRONES[drone.droneType as DroneType].name} drone`
          : "Drone";
  return "Drone";
}

type WatchRows = Pick<
  DbConnection["db"],
  | "ownStationNotices"
  | "ownLockPanel"
  | "visibleBrokenCameras"
  | "visibleWatchingCameras"
>;
/** Who has noticed this character, the cameras that do not work and
 * those that look after somebody. How the
 * body behaves is this client's own knowledge, for the picture on the floor. */
export const stationWatchView = (
  db: WatchRows,
  body: { sprinting: boolean; armed: boolean; crouched?: boolean },
): StationWatchState => ({
  notices: [...db.ownStationNotices.iter()],
  cutCameras: [...db.ownLockPanel.iter()].some(
    (p) => p.status === "Cameras off",
  ),
  broken: [...db.visibleBrokenCameras.iter()].map(({ cameraId }) => cameraId),
  watching: [...db.visibleWatchingCameras.iter()],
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
  page(options: PageOptions): ReturnType<typeof createArenaSource>;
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
  inventoryRevision: () => string = () => "0",
): Service {
  const { db, reducers } = connection,
    ask = requests(connection, invalidate);
  const read = (): DroneConsoleState => {
    const row = [...db.arenaBoard.iter()][0];
    return {
      standing: row?.standing ?? 0,
      room: row?.room ?? 0,
      wave: row?.wave ?? 0,
      endlessAmmo: row?.endlessAmmo ?? false,
      level: levelProgress(
        Number([...db.ownProgress.iter()][0]?.experience ?? 0n),
        LEVELS,
      ).level,
      armour: DRONE_ARMOUR_CHOICES,
      prizes: new Map(
        [...db.ownArenaPrizes.iter()].map(
          (p) => [p.definitionId, p.collected ? "collected" : "won"] as const,
        ),
      ),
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
  };
  const actions: DroneConsoleActions = {
    spawn: (order) => void ask.send(() => reducers.spawnDrones(order)),
    clear: () => void ask.send(() => reducers.clearDrones({})),
    collect: (definitionId) =>
      void ask.send(() =>
        reducers.collectArenaPrize({
          definitionId,
          expectedRevision: BigInt(inventoryRevision()),
          operationId: crypto.randomUUID(),
        }),
      ),
    ammo: (endless) => void ask.send(() => reducers.setArenaAmmo({ endless })),
    close,
  };
  const display = createDroneConsole(read, actions, page);
  return {
    display,
    page: (options) =>
      createArenaSource(
        read,
        actions,
        options,
        page === "board" ? "scores" : "setup",
      ),
    dispose: () => void (ask.disposed = true),
  };
}
