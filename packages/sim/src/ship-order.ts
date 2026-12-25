import {
  placedTileSize,
  type ShapeTilePlacement,
} from "@sidereal/content/construction-grammar";
import type {
  PrefabComponentCatalog,
  PrefabRoom,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { addBill, shipMaterials } from "@sidereal/content/ship-materials";
import {
  editVessel,
  PLAYER_PROFILE,
  roomDoorOf,
  vesselPieces,
  type VesselCommand,
  type VesselPiece,
  type VesselProfile,
} from "./vessel-edit";
import { fighterChanges, type FighterModule } from "./fighter-modules";
import {
  LETTERING_PAINT,
  lookChanges,
  shipLookOf,
  type LookChange,
} from "./ship-look";
import { designLinesCost, sameLines } from "./vessel-lines";
import { wallDifferences } from "./vessel-walls";

type Bill = Record<string, number>;
const PAINT = "hull-paint";

/** What a shipyard does to turn one design into another (#985). Pure: the window shows what the
 * server will do. */
export interface ShipOrder {
  goesIn: VesselPiece[];
  comesOut: VesselPiece[];
  /** The same thing at another place, never paid for again. */
  moves: { from: VesselPiece; to: VesselPiece }[];
  stays: number;
  /** Pieces that got another ID on the way, such as one taken out and put in again. They are the
   * same thing, with all that is in it. */
  renamed: { from: string; to: string }[];
  /** What is new about its look (#1493). */
  look?: LookChange[];
  /** The nose, wings or drive that a fighter gets (#434). */
  modules?: (FighterModule & { from?: string })[];
  /** Pipes and cables under the floor are laid another way. */
  lines?: true;
  /** Material of walls, floors, furniture and paint that is needed on top, and that is left over. */
  needs: Bill;
  left: Bill;
}

/** Rooms, walls and doors are as they were. */
export const sameRooms = (a: ShipPrefabDocumentV1, b: ShipPrefabDocumentV1) =>
  JSON.stringify([a.rooms, a.edges]) === JSON.stringify([b.rooms, b.edges]);

/** The yard would have nothing to do. */
export const changesNothing = (
  order: ShipOrder,
  before: ShipPrefabDocumentV1,
  after: ShipPrefabDocumentV1,
) =>
  !order.goesIn.length &&
  !order.comesOut.length &&
  !order.moves.length &&
  !order.modules &&
  !order.lines &&
  !Object.keys(order.needs).length &&
  !Object.keys(order.left).length &&
  sameRooms(before, after);

const samePlace = (a: VesselPiece, b: VesselPiece) =>
  a.at[0] === b.at[0] &&
  a.at[1] === b.at[1] &&
  a.turn === b.turn &&
  a.on === b.on;

export function shipOrder(
  before: ShipPrefabDocumentV1,
  after: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): ShipOrder {
  const old = new Map(vesselPieces(before, catalog).map((p) => [p.id, p]));
  const order: ShipOrder = {
    goesIn: [],
    comesOut: [],
    moves: [],
    stays: 0,
    renamed: [],
    needs: {},
    left: {},
  };
  const fresh: VesselPiece[] = [];
  for (const to of vesselPieces(after, catalog)) {
    const from = old.get(to.id);
    if (from?.what !== to.what) {
      fresh.push(to);
      continue;
    }
    old.delete(to.id);
    if (samePlace(from, to)) order.stays++;
    else order.moves.push({ from, to });
  }
  // One that was taken out is used again before the yard gets a new one.
  for (const to of fresh) {
    const from = [...old.values()].find((p) => p.what === to.what);
    if (!from) {
      order.goesIn.push(to);
      continue;
    }
    old.delete(from.id);
    order.renamed.push({ from: from.id, to: to.id });
    if (samePlace(from, to)) order.stays++;
    else order.moves.push({ from, to });
  }
  order.comesOut = [...old.values()];
  const change = addBill(
    { ...shipMaterials(after, catalog).built },
    shipMaterials(before, catalog).built,
    -1,
  );
  addBill(change, designLinesCost(after, catalog.revision));
  addBill(change, designLinesCost(before, catalog.revision), -1);
  if (!sameLines(before, after)) order.lines = true;
  for (const [id, n] of Object.entries(change))
    if (n > 0) order.needs[id] = n;
    else order.left[id] = -n;
  const look = lookChanges(shipLookOf(before), shipLookOf(after));
  if (look.length) order.look = look;
  const modules = fighterChanges(before, after);
  if (modules.length) order.modules = modules;
  // The old paint does not come off again, and lettering is painted along with new colours.
  if (look.includes("colours")) {
    order.needs[PAINT] = shipMaterials(after, catalog).built[PAINT] ?? 0;
    delete order.left[PAINT];
  } else if (look.includes("lettering"))
    addBill(order.needs, { [PAINT]: LETTERING_PAINT });
  return order;
}

function pieceDiffCommands(
  before: ShipPrefabDocumentV1,
  after: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): VesselCommand[] {
  const old = new Map(vesselPieces(before, catalog).map((p) => [p.id, p]));
  const now = vesselPieces(after, catalog);
  const kept = new Set(now.map((p) => p.id));
  const commands: VesselCommand[] = [];
  const later: VesselCommand[] = [];
  const spot = (p: VesselPiece) => ({
    at: p.at,
    ...(p.turn && p.kind !== "roof" ? { turn: p.turn } : {}),
    ...(p.on === undefined ? {} : { on: p.on }),
  });
  /** Roof mounts that are there; a new gun brings the one it stands on. */
  const mounts = new Set((before.mountTiles ?? []).map((t) => t.id));
  const moved = new Set<string>();
  const stand = (p: VesselPiece) => {
    const { on, ...rest } = spot(p);
    if (on === undefined || mounts.has(on)) return spot(p);
    mounts.add(on);
    const { kind, facing } = after.mountTiles!.find((t) => t.id === on)!;
    return { ...rest, roof: { kind, facing } };
  };
  const gone = [...old.values()].filter((p) => !kept.has(p.id));
  for (const to of now) {
    const from = old.get(to.id);
    if (from) {
      if (samePlace(from, to)) continue;
      if (to.on === undefined || to.on !== from.on)
        commands.push({ do: "move", id: to.id, ...spot(to) });
      // A mount takes all that stands on it along.
      else if (!moved.has(to.on)) {
        moved.add(to.on);
        commands.push({ do: "move", id: to.id, at: to.at });
      }
      continue;
    }
    // What belongs to the hull can only make room for another one.
    const out = gone.findIndex(
      (p) => p.kind === to.kind && samePlace(p, to) && p.kind !== "furniture",
    );
    if (out >= 0)
      commands.push({
        do: "replace",
        id: gone.splice(out, 1)[0]!.id,
        newId: to.id,
        what: to.what,
      });
    else later.push({ do: "place", id: to.id, what: to.what, ...stand(to) });
  }
  const isBunk = (p: VesselPiece) => (catalog.get(p.what)?.berths ?? 0) > 0;
  const remove = (pieces: VesselPiece[]) =>
    pieces.map(({ id }): VesselCommand => ({ do: "remove", id }));
  return [
    ...remove(gone.filter((p) => p.kind === "furniture")),
    ...remove(gone.filter((p) => p.kind !== "furniture" && !isBunk(p))),
    ...commands,
    ...later,
    ...remove(gone.filter(isBunk)),
  ];
}

const sameRoom = (a: PrefabRoom, b: PrefabRoom) =>
  a.rect[0] === b.rect[0] &&
  a.rect[1] === b.rect[1] &&
  a.rect[2] === b.rect[2] &&
  a.rect[3] === b.rect[3] &&
  (a.stampTurn ?? "fore") === (b.stampTurn ?? "fore");

const hullTileKey = (t: ShapeTilePlacement) =>
  `${t.shape}:${t.x},${t.y},${t.rot},${t.reflected ? 1 : 0}`;

const hullAddCommand = (t: ShapeTilePlacement): VesselCommand => ({
  do: "hull-add",
  cell: [t.x, t.y],
  ...(t.shape !== "square" || t.rot !== 0 || t.reflected
    ? { shape: t.shape, rot: t.rot, reflected: t.reflected }
    : {}),
});

function hullCellsOf(tiles: readonly ShapeTilePlacement[]): Set<string> {
  const out = new Set<string>();
  for (const t of tiles) {
    const [w, h] = placedTileSize(t);
    for (let dx = 0; dx < w; dx++)
      for (let dy = 0; dy < h; dy++) out.add(`${t.x + dx},${t.y + dy}`);
  }
  return out;
}

function tileOverlapsCells(
  t: ShapeTilePlacement,
  cells: ReadonlySet<string>,
): boolean {
  const [w, h] = placedTileSize(t);
  for (let dx = 0; dx < w; dx++)
    for (let dy = 0; dy < h; dy++)
      if (cells.has(`${t.x + dx},${t.y + dy}`)) return true;
  return false;
}

/** Greedily applies hull commands whose preconditions hold now so chains/replacements stay valid at every step. */
function applyValidHullSteps(
  cursor: ShipPrefabDocumentV1,
  pending: VesselCommand[],
  catalog: PrefabComponentCatalog,
  profile: VesselProfile,
): { cursor: ShipPrefabDocumentV1; applied: VesselCommand[] } {
  const applied: VesselCommand[] = [];
  while (pending.length) {
    let progressed = false;
    for (let i = 0; i < pending.length; i++) {
      const cmd = pending[i]!;
      const step = editVessel(cursor, [cmd], {
        catalog,
        profile,
      });
      if (step.ok) {
        applied.push(cmd);
        cursor = step.document;
        pending.splice(i, 1);
        progressed = true;
        break;
      }
    }
    if (!progressed) break;
  }
  return { cursor, applied };
}

/** The shortest way from one design to the other, for the server. All that somebody tried in
 * between is not told, so many steps still fit into one order. */
export function orderCommands(
  before: ShipPrefabDocumentV1,
  after: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  profile: VesselProfile = PLAYER_PROFILE,
): VesselCommand[] {
  const look = shipLookOf(after),
    { made, at } = withModules(before, after, catalog, profile),
    build = [...made, ...withWalls(at, after, catalog, profile)];
  // Last, because the cockpit has to fit the finished bow and new tiles are painted along, and a
  // line ends at machines that stand.
  return [
    ...build,
    ...(sameLines(before, after)
      ? []
      : [{ do: "under-floor" as const, lines: after.serviceLines ?? null }]),
    ...(lookChanges(shipLookOf(before), look).length
      ? [{ do: "look" as const, look }]
      : []),
  ];
}

/** New parts of a fighter come first, after whatever stands in their way has been taken out. */
function withModules(
  before: ShipPrefabDocumentV1,
  after: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  profile: VesselProfile,
) {
  const modules = fighterChanges(before, after).map(
    ({ slot, to, id }): VesselCommand => ({ do: "module", slot, to, id }),
  );
  if (!modules.length) return { made: [], at: before };
  const kept = new Set(vesselPieces(after, catalog).map((p) => p.id)),
    clear = vesselPieces(before, catalog)
      .filter((p) => p.kind !== "door" && !kept.has(p.id))
      .map(({ id }): VesselCommand => ({ do: "remove", id }));
  for (const made of [modules, [...clear, ...modules]]) {
    const done = editVessel(before, made, { catalog, profile });
    if (done.ok) return { made, at: done.document };
  }
  return { made: modules, at: before };
}

/** The walls and doors that were changed one by one (#1494). They come after the rest, or before
 * it when something now stands where a door was. */
function withWalls(
  before: ShipPrefabDocumentV1,
  after: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  profile: VesselProfile,
): VesselCommand[] {
  const build = buildCommands(before, after, catalog, profile),
    edit = (from: ShipPrefabDocumentV1, commands: VesselCommand[]) => {
      if (!commands.length) return from;
      const done = editVessel(from, commands, { catalog, profile });
      return done.ok ? done.document : undefined;
    };
  /** Every change takes the other stretches it touches along, so it looks again after each. */
  const walls = (from: ShipPrefabDocumentV1) => {
    const made: VesselCommand[] = [];
    for (let at = from; ;) {
      const left = wallDifferences(at, after);
      let next: ShipPrefabDocumentV1 | undefined;
      for (const command of left)
        if ((next = edit(at, [command]))) {
          made.push(command);
          at = next;
          break;
        }
      if (!next) return { made, at, left };
    }
  };
  const built = edit(before, build);
  if (built) {
    const { made, left } = walls(built);
    return [...build, ...made, ...left];
  }
  const first = walls(before),
    rest = edit(first.at, build);
  if (!rest) return build;
  const { made, left } = walls(rest);
  return [...first.made, ...build, ...made, ...left];
}

function buildCommands(
  before: ShipPrefabDocumentV1,
  after: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  profile: VesselProfile,
): VesselCommand[] {
  // Hull tile additions run before new exterior pieces and rooms; removals run after (#940).
  const hullOf = (doc: ShipPrefabDocumentV1) =>
    doc.volumes.find((v) => v.kind === "hull" && v.deck === 0)?.tiles ?? [];
  const beforeHull = hullOf(before);
  const afterHull = hullOf(after);
  const beforeKeys = new Set(beforeHull.map(hullTileKey));
  const afterKeys = new Set(afterHull.map(hullTileKey));
  const beforeOccupied = hullCellsOf(beforeHull);
  const addedTiles = afterHull.filter((t) => !beforeKeys.has(hullTileKey(t)));
  const removedTiles = beforeHull.filter((t) => !afterKeys.has(hullTileKey(t)));
  const disjointAdds = addedTiles
    .filter((t) => !tileOverlapsCells(t, beforeOccupied))
    .map(hullAddCommand);
  const overlapAdds = addedTiles
    .filter((t) => tileOverlapsCells(t, beforeOccupied))
    .map(hullAddCommand);
  const hullRemovals: VesselCommand[] = removedTiles.map((t) => ({
    do: "hull-remove",
    cell: [t.x, t.y],
  }));

  const beforeRooms = before.rooms.filter((r) => (r.deck ?? 0) === 0);
  const afterRooms = after.rooms.filter((r) => (r.deck ?? 0) === 0);
  const beforeRoomMap = new Map(beforeRooms.map((r) => [r.id, r]));
  const afterRoomMap = new Map(afterRooms.map((r) => [r.id, r]));
  const removedRooms = beforeRooms.filter((r) => !afterRoomMap.has(r.id));
  const movedRooms = afterRooms.filter((r) => {
    const prev = beforeRoomMap.get(r.id);
    return prev !== undefined && !sameRoom(prev, r);
  });
  const addedRooms = afterRooms.filter(
    (r) => !beforeRoomMap.has(r.id) && !!r.stamp,
  );

  const beforePieceList = vesselPieces(before, catalog);
  const afterPieceList = vesselPieces(after, catalog);
  const afterPieceIdSet = new Set(afterPieceList.map((p) => p.id));
  // Only remove genuinely deleted exterior pieces (never replaced ones) before expanding hull tiles.
  const removedExterior: VesselCommand[] = addedTiles.length
    ? beforePieceList
        .filter(
          (p) =>
            (p.kind === "side" || p.kind === "roof") &&
            !afterPieceIdSet.has(p.id) &&
            !afterPieceList.some(
              (to) => to.kind === p.kind && samePlace(p, to),
            ),
        )
        .map((p): VesselCommand => ({ do: "remove", id: p.id }))
    : [];

  if (
    !removedRooms.length &&
    !movedRooms.length &&
    !addedRooms.length &&
    !overlapAdds.length &&
    disjointAdds.length <= 1 &&
    hullRemovals.length <= 1
  ) {
    const rest = pieceDiffCommands(before, after, catalog);
    const removedExtIds = new Set(
      removedExterior.map((c) => ("id" in c ? c.id : "")),
    );
    return [
      ...removedExterior,
      ...disjointAdds,
      ...rest.filter((c) => !(c.do === "remove" && removedExtIds.has(c.id))),
      ...hullRemovals,
    ];
  }

  // Apply structural steps onto a working copy so chains of hull tiles, replacements, and rooms replay cleanly.
  const prefix: VesselCommand[] = [];
  let cursor = before;
  for (const cmd of removedExterior) {
    const applied = editVessel(cursor, [cmd], {
      catalog,
      profile,
    });
    if (applied.ok) {
      prefix.push(cmd);
      cursor = applied.document;
    }
  }
  const pendingHullAdds: VesselCommand[] = [...disjointAdds];
  {
    const step = applyValidHullSteps(cursor, pendingHullAdds, catalog, profile);
    prefix.push(...step.applied);
    cursor = step.cursor;
  }

  // Clear pieces removed from unchanged rooms first (e.g. freeing a doorway before stamping a room).
  const unchangedRects = beforeRooms
    .filter((r) => {
      const next = afterRoomMap.get(r.id);
      return next !== undefined && sameRoom(r, next);
    })
    .map((r) => r.rect);
  const inUnchanged = (p: VesselPiece) => {
    const cx = (p.rect[0] + p.rect[2]) / 2;
    const cy = (p.rect[1] + p.rect[3]) / 2;
    return unchangedRects.some(
      (r) => cx >= r[0] && cx <= r[2] && cy >= r[1] && cy <= r[3],
    );
  };
  const afterPieceIds = new Set(vesselPieces(after, catalog).map((p) => p.id));
  const isBunk = (p: VesselPiece) => (catalog.get(p.what)?.berths ?? 0) > 0;
  for (const p of vesselPieces(cursor, catalog)) {
    if (
      (p.kind === "furniture" || p.kind === "part") &&
      !isBunk(p) &&
      inUnchanged(p) &&
      !afterPieceIds.has(p.id)
    ) {
      const cmd: VesselCommand = { do: "remove", id: p.id };
      const step = editVessel(cursor, [cmd], {
        catalog,
        profile,
      });
      if (step.ok) {
        prefix.push(cmd);
        cursor = step.document;
      }
    }
  }

  // Parts come after the rooms, so an empty room would choose another door than the one shown.
  const doorOf = (id: string) => {
    const door = roomDoorOf(after, id);
    return door ? { door } : {};
  };
  // Remove rooms iteratively (leaf-first so connectivity holds at every step).
  const pendingRemoves = [...removedRooms];
  while (pendingRemoves.length) {
    let progressed = false;
    for (let i = 0; i < pendingRemoves.length; i++) {
      const cmd: VesselCommand = {
        do: "room-remove",
        id: pendingRemoves[i]!.id,
      };
      const step = editVessel(cursor, [cmd], {
        catalog,
        profile,
      });
      if (step.ok) {
        prefix.push(cmd);
        cursor = step.document;
        pendingRemoves.splice(i, 1);
        progressed = true;
        break;
      }
    }
    if (!progressed) {
      for (const rm of pendingRemoves.splice(0))
        prefix.push({ do: "room-remove", id: rm.id });
    }
  }

  // Move existing rooms.
  for (const rm of movedRooms) {
    const cmd: VesselCommand = {
      do: "room-move",
      id: rm.id,
      at: [rm.rect[0], rm.rect[1]],
      ...(rm.stampTurn ? { turn: rm.stampTurn } : {}),
      ...doorOf(rm.id),
    };
    const step = editVessel(cursor, [cmd], {
      catalog,
      profile,
    });
    if (step.ok) cursor = step.document;
    prefix.push(cmd);
  }

  // Stamp added rooms iteratively so chains of new rooms connect outward from existing rooms.
  const pendingStamps = [...addedRooms];
  while (pendingStamps.length) {
    let progressed = false;
    for (let i = 0; i < pendingStamps.length; i++) {
      const rm = pendingStamps[i]!;
      const cmd: VesselCommand = {
        do: "room-stamp",
        id: rm.id,
        stamp: rm.stamp!,
        at: [rm.rect[0], rm.rect[1]],
        ...(rm.stampTurn ? { turn: rm.stampTurn } : {}),
        ...doorOf(rm.id),
      };
      const step = editVessel(cursor, [cmd], {
        catalog,
        profile,
      });
      if (step.ok) {
        prefix.push(cmd);
        cursor = step.document;
        pendingStamps.splice(i, 1);
        progressed = true;
        break;
      }
    }
    if (!progressed) {
      for (const rm of pendingStamps.splice(0)) {
        prefix.push({
          do: "room-stamp",
          id: rm.id,
          stamp: rm.stamp!,
          at: [rm.rect[0], rm.rect[1]],
          ...(rm.stampTurn ? { turn: rm.stampTurn } : {}),
          ...doorOf(rm.id),
        });
      }
    }
  }

  const pieceRest = pieceDiffCommands(cursor, after, catalog);
  const appliedPieces: VesselCommand[] = [];
  for (const cmd of pieceRest) {
    const step = editVessel(cursor, [cmd], {
      catalog,
      profile,
    });
    if (step.ok) cursor = step.document;
    appliedPieces.push(cmd);
  }

  // Now peel remaining hull removals and add any tiles that replaced them (or chained off them).
  const tailHull: VesselCommand[] = [];
  const remainingHull: VesselCommand[] = [
    ...hullRemovals,
    ...pendingHullAdds,
    ...overlapAdds,
  ];
  {
    const step = applyValidHullSteps(cursor, remainingHull, catalog, profile);
    tailHull.push(...step.applied);
    cursor = step.cursor;
  }
  tailHull.push(...remainingHull);

  return [...prefix, ...appliedPieces, ...tailHull];
}
