/**
 * The Proving Ground in the client (#490): what the character can use from
 * where it stands, and the windows of the drone console and the armoury
 * cases. The server checks every request again.
 */
import { ARMOURY_ENTRIES } from "@sidereal/content/gear-sets";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { createDroneConsole } from "@sidereal/canvas-ui/drone-console";
import { drawInventoryIcon } from "@sidereal/canvas-ui/inventory";
import {
  createServiceWindow,
  type ServiceRow,
} from "@sidereal/canvas-ui/service-window";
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
import {
  hostedStation,
  type CompiledStation,
} from "@sidereal/sim/station-structure";
import { createOperationId } from "./operation-id";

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
  const crate = armouryOf(station).get(best.id);
  return {
    id: best.id,
    service: crate ? "armoury" : "drones",
    label:
      crate?.label ??
      (best.kind === "damage-board" ? "Damage board" : "Drone console"),
  };
}

/** What the Common Watch tells this person. Each drone it sees carries it. */
export function watchNotice(drones: Iterable<{ notice: string }>) {
  for (const { notice } of drones)
    if (notice === "warned" || notice === "answered")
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

export function openArmouryService(
  connection: DbConnection,
  close: () => void,
  invalidate: () => void,
  /** Read again for each picture: the character may walk away. */
  here: () => StationSpot | undefined,
  /** The case in use: with the window open, another one can be stepped up to. */
  open: () => string,
): Service {
  const { db, reducers } = connection,
    ask = requests(connection, invalidate);
  const change = () => ({
    expectedRevision: [...db.ownInventoryState.iter()][0]?.revision ?? 0n,
    operationId: createOperationId(),
  });
  type Held = {
    id: string;
    definitionId: string;
    containerId: string;
    equipmentSlot: string;
  };
  /** In words, where a carried thing is. */
  const whereIs = (item: Held) => {
    if (item.equipmentSlot)
      return item.equipmentSlot === "hand"
        ? "In your hands"
        : "You're wearing it";
    if (item.containerId === [...db.ownInventoryState.iter()][0]?.pocketsId)
      return "In your pockets";
    const box = [...db.ownInventoryContainers.iter()].find(
        (c) => c.id === item.containerId,
      ),
      bag = [...db.ownInventoryItems.iter()].find(
        (i) => i.id === box?.parentItemId,
      );
    if (!box?.carried) return "Put down nearby";
    return bag?.equipmentSlot === "back"
      ? "In your backpack"
      : "In a packed bag";
  };
  /** What was in the hands or on the body when something was last taken. */
  let wornBefore: Held[] = [];
  const display = createServiceWindow(() => {
    const spot = here(),
      crateId = open(),
      station = spot && structureOf(spot),
      crate = station && armouryOf(station).get(crateId),
      // Its neighbours stand close: in reach is enough, as it is for the server.
      near =
        !!crate &&
        (distance(station, crate, spot) ?? Infinity) <= FIXTURE_REACH_M;
    const testing = new Set([...db.ownTestItems.iter()].map((i) => i.itemId)),
      carried = [...db.ownInventoryItems.iter()],
      held = new Map(
        carried
          .filter((i) => testing.has(i.id))
          .map((i) => [i.definitionId, i]),
      );
    const rows: ServiceRow[] = [
      {
        kind: "text",
        text: "What you take goes into your hands or on your body; what you had there goes into your backpack. Test items work like the real ones and go back when you leave the station.",
        tone: "muted",
      },
    ];
    if (ask.error) rows.push({ kind: "text", text: ask.error, tone: "error" });
    else if (!near)
      rows.push({
        kind: "text",
        text: "Step up to it to take something.",
        tone: "warning",
      });
    else if (!ask.pending) {
      const moved = wornBefore.flatMap(({ id }) => {
        const now = carried.find((i) => i.id === id);
        return now && !now.equipmentSlot
          ? [
              `${inventoryDefinition(now.definitionId)?.name ?? now.definitionId}: ${whereIs(now).toLowerCase()}`,
            ]
          : [];
      });
      if (moved.length)
        rows.push({ kind: "text", text: `Put away. ${moved.join("; ")}.` });
    }
    for (const entry of crate?.entries ?? []) {
      const parts = entry.items.map((id) => inventoryDefinition(id)!),
        first =
          parts.find(({ equipSlot }) => equipSlot === "chest") ?? parts[0]!,
        stack = first.maxStack ?? 1,
        have = stack <= 1 && entry.items.every((id) => held.has(id)),
        copies = have ? entry.items.map((id) => held.get(id)!) : [],
        // Taken before and put away since: it can be taken out again here.
        away = copies.find(
          (i) =>
            !i.equipmentSlot && inventoryDefinition(i.definitionId)?.equipSlot,
        ),
        place =
          have &&
          whereIs(away ?? copies.find((i) => i.equipmentSlot) ?? copies[0]!);
      rows.push({
        kind: "choice",
        id: `armoury-${entry.id}`,
        text: entry.name,
        detail:
          parts.length > 1
            ? parts.map(({ name }) => name).join(", ")
            : (first.role ?? ""),
        badge: place
          ? place
          : parts.length > 1
            ? `${parts.length} parts`
            : stack > 1
              ? `×${stack}`
              : "Take",
        icon: (ui, r) => drawInventoryIcon(ui, first, r),
        disabled:
          (have && (!away || place === "Put down nearby")) ||
          !near ||
          ask.pending,
        run: () => {
          wornBefore = carried.filter((i) => i.equipmentSlot);
          void ask.send(() =>
            reducers.takeFromArmoury({
              crateId,
              entryId: entry.id,
              ...change(),
            }),
          );
        },
      });
    }
    rows.push({
      kind: "button",
      id: "armoury-return",
      text: "Give all test items back",
      disabled: !testing.size,
      reason: "You carry no test items",
      pending: ask.pending,
      run: () => {
        wornBefore = [];
        void ask.send(() => reducers.returnTestItems(change()));
      },
    });
    return {
      title:
        crate && crate.entries.length > 1
          ? "Armoury"
          : (crate?.label ?? "Armoury"),
      rows,
      pending: false,
    };
  }, close);
  return { display, dispose: () => void (ask.disposed = true) };
}
