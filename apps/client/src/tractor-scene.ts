/** The way of a load into the hold (#3030): the server plans it once (`salvage-intake.ts`) and sends it
 * with the row. Direct pulls still use the installed projector lens. */
import type { ContextNotice } from "@sidereal/canvas-ui";
import {
  CARGO_CONTAINER_SIZE_CLASSES,
  CARGO_CONTAINER_SPECS,
  type CargoContainerSizeClass,
} from "@sidereal/content/cargo-containers";
import type { DbConnection } from "@sidereal/net";
import type {
  SalvageDroneSceneState,
  TractorSceneState,
} from "@sidereal/render";
import type { ShipPose } from "@sidereal/sim/eva";
import { type SalvageProjector } from "@sidereal/sim/salvage-projector";
import { pullPosition, type PullPath } from "@sidereal/sim/salvage-route";
import { serverSeconds, shipModels } from "./station-docking";

type Db = DbConnection["db"];
type Row = { pullPath?: string; pullStartMicros?: bigint };
type Load = TractorSceneState["loads"][number];

/** A row stays the same object until the server changes it. */
type LoadPath = PullPath & { phase: Load["phase"] };
const read = new WeakMap<Row, LoadPath>();
export function pullPathOf(row: Row): LoadPath | undefined {
  if (!row.pullPath) return undefined;
  let path = read.get(row);
  if (!path) {
    // The shared route union also includes the drone's empty return.
    // A container can only travel on a loaded leg.
    const parsed = JSON.parse(row.pullPath) as PullPath;
    const { phase } = parsed;
    if (phase !== "approach" && phase !== "hold" && phase !== "inside") return;
    if (!parsed.points.length) return;
    // Older rows could append another route after the lock. Stop at
    // the first stationary handoff. Storage has no animation of its own.
    const stop =
      phase === "inside"
        ? parsed.points.findIndex(
            (p, i, a) => i > 0 && p.x === a[i - 1]!.x && p.y === a[i - 1]!.y,
          )
        : -1;
    path = {
      ...parsed,
      phase,
      points:
        stop > 0 && stop < parsed.points.length - 1
          ? parsed.points.slice(0, stop + 1)
          : parsed.points,
    };
    read.set(row, path);
  }
  return path;
}
/** Seconds that a load has been on the part of its way that the row tells. */
const since = ({ pullStartMicros: from = 0n }: Row) =>
  serverSeconds([from]) - Number(from) / 1e6;
/** Where a load is now, ship-local. */
export const pullPlace = (row: Row, { points }: PullPath) =>
  pullPosition(points, since(row));

// The two optional columns are absent on older worlds. The container carries
// the loaded leg there, but it can never imply an empty return.
type DroneRoute = NonNullable<SalvageDroneSceneState["route"]>;
export function droneRoute(
  row: {
    salvageId: string;
    shipId: string;
    mountId: string;
    slot: number;
    routePath?: string;
    routeStartMicros?: bigint;
  },
  load?: Row,
): DroneRoute | undefined {
  if (row.routePath) {
    const path = JSON.parse(row.routePath) as Omit<DroneRoute, "startedMs"> & {
      shipId: string;
      mountId: string;
      slot: number;
      salvageId: string;
    };
    if (
      path.shipId !== row.shipId ||
      path.mountId !== row.mountId ||
      path.slot !== row.slot ||
      path.salvageId !== row.salvageId ||
      !path.points.length
    )
      return;
    return {
      phase: path.phase,
      carrying: path.carrying,
      points: path.points,
      startedMs:
        Date.now() - since({ pullStartMicros: row.routeStartMicros }) * 1000,
    };
  }
  const path = load && pullPathOf(load);
  if (
    !load ||
    path?.kind !== "drone" ||
    path.shipId !== row.shipId ||
    path.mountId !== row.mountId
  )
    return;
  return {
    phase: path.phase,
    carrying: true,
    startedMs: Date.now() - since(load) * 1000,
    points: path.points.map((p) => ({ ...p, h: p.h + 1.2 })),
  };
}

/** The opening in the hull that a load goes through. */
function doorOf(db: Db, { shipId, doorId }: PullPath): Load["door"] {
  const models = doorId ? shipModels(db, shipId) : null,
    entry = models?.eva.entries.find(({ id }) => id === doorId);
  if (!entry) return undefined;
  const door = models!.logic?.doors.find((d) => d.doorId === doorId);
  return {
    ...{ x: entry.hatch[0], y: entry.hatch[1] },
    ...{ nx: entry.normal[0], ny: entry.normal[1] },
    ...{ wide: door?.span ?? 2 * (entry.clearHalfM ?? 1), high: 2.4 },
  };
}
/** Everything about tractor projectors in this picture. `undefined`: there is nothing new to draw. */
export function tractorForScene(
  db: Db,
  /** The piles that the picture draws. */
  drawn: readonly { id: string }[],
  /** The ship that the player is aboard, with its projectors. */
  own: (ShipPose & { id: string }) | undefined,
  projectors: readonly SalvageProjector[],
  /** The projector that the player has selected on the ship. */
  selected: (mountId: string) => boolean = () => false,
): TractorSceneState | undefined {
  const here = new Set(drawn.map(({ id }) => id)),
    busy = new Set<string>(),
    loads: Load[] = [];
  let incoming: CargoContainerSizeClass[] | undefined;
  for (const row of db.visibleSalvageContainers.iter()) {
    if (row.pulledBy) busy.add(`${row.pulledBy}/${row.pulledMount}`);
    const path = here.has(row.id) && pullPathOf(row);
    // A model hint only. The grid must wait for the placed cargo projection.
    if (
      own &&
      here.has(row.id) &&
      row.id.startsWith("load:crate:") &&
      (path ? path.shipId : row.pulledBy) === own.id
    ) {
      const kind = CARGO_CONTAINER_SIZE_CLASSES.find(
        (k) => CARGO_CONTAINER_SPECS[k].displayName === row.sourceName,
      );
      if (kind && !incoming?.includes(kind)) (incoming ??= []).push(kind);
    }
    if (!path) {
      if (
        here.has(row.id) &&
        row.pulledBy &&
        row.pulledMount &&
        !row.pulledMount.startsWith("line:") &&
        (row.pulledBy !== own?.id ||
          projectors.some((p) => p.mountId === row.pulledMount))
      ) {
        loads.push({
          id: row.id,
          shipId: row.pulledBy,
          mountId: row.pulledMount,
          phase: "approach",
          points: [],
          startedMs: Date.now(),
          direct: { x: row.x, y: row.y, seconds: row.pullSeconds },
        });
      }
      continue;
    }
    const { shipId, mountId, phase, points } = path;
    loads.push({
      ...{ id: row.id, shipId, mountId, phase, points },
      drone: path.kind === "drone",
      startedMs: Date.now() - since(row) * 1000,
      door: doorOf(db, path),
    });
  }
  const heads: TractorSceneState["heads"][number][] = [];
  if (own && projectors.length) {
    const ofShip = <T extends { shipId: string }>(rows: Iterable<T>) =>
        [...rows].filter(({ shipId }) => shipId === own.id),
      grid = ofShip(db.ownShipPower.iter())[0],
      share = JSON.parse(grid?.shortJson || "{}") as Record<string, number>,
      damage = ofShip(db.ownShipComponentDamage.iter()),
      switches = ofShip(db.ownShipSwitches.iter());
    for (const { mountId } of projectors) {
      const id = "mount:" + mountId,
        off =
          grid?.corePowered === false ||
          (share[id] ?? 1) < 1 ||
          damage.some((d) => d.objectId === id && d.hp <= 0) ||
          switches.some((s) => s.mountId === mountId && !s.enabled);
      heads.push({
        ...{ shipId: own.id, mountId, marked: selected(mountId) },
        lamp: off
          ? "off"
          : busy.has(`${own.id}/${mountId}`)
            ? "working"
            : "ready",
      });
    }
  }
  return loads.length || heads.length ? { loads, heads, incoming } : undefined;
}

/** What the player can do about a load that waits, the most useful first. The rest passes by itself. */
const HELP: readonly (readonly [words: string, help?: string])[] = [
  ["Seal suits", "The door opens as soon as nobody in there needs the air."],
  ["Make room", "Loose goods need a free place in a crate on the grid."],
  ["Clear a metre", "The load is set down there until there is air again."],
  ["Clear the way", "Something stands between the door and the crate."],
  ["inner door", "It is locked, broken or without power."],
  ["previous load", "The door cannot shut while somebody stands in it."],
  ["Waiting for power", "Open Systems to see what the ship lacks."],
  ["Waiting for the ship"],
  ["to finish using the airlock"],
  ["to leave the hold"],
  ["Waiting for air"],
  ["Cycling the cargo door"],
];
/** Loads wait for each other for some seconds, which needs no words. */
const PATIENCE_S = 20;
/** One message at a time, however many loads wait. */
export function tractorNotice(
  db: Db | undefined,
  shipId: string | undefined,
): ContextNotice | undefined {
  if (!db || !shipId) return undefined;
  let best = HELP.length,
    said = "";
  for (const row of db.visibleSalvageContainers.iter()) {
    if (!row.pullNotice || pullPathOf(row)?.shipId !== shipId) continue;
    const at = HELP.findIndex(([words]) => row.pullNotice.includes(words));
    if (at < 0 || at >= best) continue;
    if (row.pullNotice.includes("previous load") && since(row) < PATIENCE_S)
      continue;
    best = at;
    said = row.pullNotice;
  }
  if (!said) return undefined;
  const help = HELP[best]![1];
  return {
    ...{ title: said.replace(/\.$/, ""), lines: help ? [help] : [] },
    ...{ icon: "cargo", tone: help ? "warning" : "news" },
    // What passes by itself is said once for a row of loads.
    ...(help ? { knownS: 20 } : { seconds: 5, knownS: 60 }),
  };
}
