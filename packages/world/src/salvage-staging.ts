/** A batch uses ordinary ship-local loot, one free metre of deck per parcel.
 * A parcel waiting for a safe handoff stays accessible on that tile. */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import { prefabCargoGrids, prefabOrigin } from "@sidereal/content/ship-prefab";
import {
  canOccupyDeck,
  sweepDeckCircle,
  type DeckCollisionFrame,
} from "@sidereal/sim/construction-collision";
import {
  walkRouteOnDeck,
  PREFAB_DECK_ID,
} from "@sidereal/sim/prefab-construction";
import {
  inChamber,
  inDoorway,
  type LogicChamber,
  type LogicDoor,
} from "@sidereal/sim/ship-logic-model";
import { deckRouteGroups } from "@sidereal/sim/ship-furnishings";
import type { InnerDoor } from "@sidereal/sim/salvage-route";
import type { P2 } from "@sidereal/sim/eva";
import type world from "./index";
import type { ShipPrefabBinding } from "./ship-logic";
import { constructionCollisionForShip } from "./construction-doors";
import { placeKeptForBeam } from "./cargo-in-beam";
import { holdsBoundItem } from "./item-binding";
import { numberSetting } from "./salvage-doorway";

type Context = ReducerCtx<InferSchema<typeof world>>;
export type FloorPlace = { deckId: string; x: number; y: number; at: P2 };
export const batchSize = numberSetting(
  "batch",
  "Maximum loads before refill",
  "loads",
  8,
  1,
  16,
  0,
);
export const batchTime = numberSetting(
  "batch-time",
  "Maximum time holding freight in vacuum",
  "s",
  45,
  1,
  120,
);
export const batchIdle = numberSetting(
  "batch-idle",
  "Wait for the next pickup before refill",
  "s",
  0.6,
  0.1,
  5,
);

/** Wrecks, bodies, contracts and loads requiring several drone trips still
 * use the single handover. Only a loose parcel can occupy one floor tile. */
export function looseParcel(ctx: Context, id: string) {
  const pile = ctx.db.salvageContainer.id.find(id);
  if (
    !pile ||
    pile.shipId ||
    !ctx.db.inventoryContainer.id.find(pile.containerId) ||
    pile.id.startsWith("load:") ||
    (pile.kind !== "scrap" &&
      pile.kind !== "ore_chunk" &&
      pile.kind !== "loot_crate")
  )
    return false;
  const items = ctx.db.inventoryItem.by_container
    .filter(pile.containerId)
    [Symbol.iterator]();
  const item = items.next().value;
  return (
    !!item &&
    !item.characterId &&
    !item.equipmentSlot &&
    !ctx.db.itemRoll.itemId.find(item.id) &&
    ctx.db.inventoryContainer.by_parent_item
      .filter(item.id)
      [Symbol.iterator]()
      .next().done &&
    !holdsBoundItem(ctx, item.id) &&
    !!items.next().done
  );
}

export function deckFrame(ctx: Context, shipId: string) {
  const deck = [...ctx.db.constructionDeck.by_instance.filter(shipId)].find(
    (d) => d.sourceDeckId === PREFAB_DECK_ID,
  );
  if (deck) return constructionCollisionForShip(ctx, shipId, deck.id);
}

// A raised load can pass above the cargo grid. Machinery and walls still
// block it. Use the same deck snapshot as crew collision, including refits.
// Cache per DeckCollisionFrame so bounding boxes and walk lattices stay warm.
const fixed = ({ id }: { id: string }) => !id.startsWith("ship-cargo:");
const raisedFrames = new WeakMap<DeckCollisionFrame, DeckCollisionFrame>();
function aboveCargo(frame: DeckCollisionFrame) {
  let cached = raisedFrames.get(frame);
  if (!cached) {
    cached = {
      ...frame,
      obstacles: frame.obstacles.filter(fixed),
      segments: frame.segments.filter(fixed),
    };
    raisedFrames.set(frame, cached);
  }
  return cached;
}

const parcelRadius = 0.25;

/** Stop just clear of the door. A drive opposite a wide door can require
 * setting down slightly to one side. Test only straight, short crossings. */
export function cargoHandoff(
  frame: DeckCollisionFrame | undefined,
  chamber: LogicChamber,
  door: LogicDoor | undefined,
  entry: ShipPrefabBinding["eva"]["entries"][number],
  salvageId: string,
) {
  if (!frame || !door) return;
  // The load is still raised at the hatch. Its final placement is
  // checked against the full deck, including all the crates below it.
  frame = aboveCargo(frame);
  // Carried freight can fill a whole metre. Ordinary salvage uses the
  // same radius on descent as during the crossing.
  const radius = salvageId.startsWith("load:") ? 0.5 : parcelRadius;
  const start = {
    shipId: frame.shipId,
    deckId: frame.deckId,
    position: entry.inside,
  };
  if (!canOccupyDeck(frame, start, parcelRadius)) return;
  for (let d = 0; d <= door.span / 2 - radius; d += parcelRadius) {
    for (const offset of d ? [-d, d] : [0]) {
      const at: P2 = [
        entry.hatch[0] - entry.normal[0] * 1.2 + door.along[0] * offset,
        entry.hatch[1] - entry.normal[1] * 1.2 + door.along[1] * offset,
      ];
      if (
        !inChamber(chamber, at) ||
        inDoorway(door, at, 0.5) ||
        !canOccupyDeck(frame, { ...start, position: at }, radius)
      )
        continue;
      const hit = sweepDeckCircle(
        frame,
        start,
        [at[0] - entry.inside[0], at[1] - entry.inside[1]],
        parcelRadius,
      );
      if (!hit.exhausted && !hit.contacts.length) return at;
    }
  }
}

export function freightPath(
  frame: DeckCollisionFrame,
  from: P2,
  way: InnerDoor[],
  dest: P2,
): P2[] | undefined {
  const points: P2[] = [];
  const append = (to: P2, square = false) => {
    const path = walkRouteOnDeck(frame, from, to, parcelRadius, 0.25, 512);
    if (square && path.length !== 1) return false;
    points.push(...path);
    from = to;
    return true;
  };
  try {
    for (const { at, toward } of way) {
      if (!toward) return; // Older, unstarted handovers have no direction.
      // Give each side a full metre. A bunk, desk or drive may stand
      // opposite an opening. Then make the turn half a metre away.
      const side = (sign: number): P2 => {
        const offset = (d: number): P2 => [
          at[0] + toward[0] * d,
          at[1] + toward[1] * d,
        ];
        const position = offset(sign);
        return canOccupyDeck(
          frame,
          { shipId: frame.shipId, deckId: frame.deckId, position },
          parcelRadius,
        )
          ? position
          : offset(sign / 2);
      };
      append(side(-1));
      if (!append(side(1), true)) return;
    }
    append(dest);
    return points;
  } catch {
    // The deck has no clear route within the local search budget.
    return;
  }
}

export function insidePath(
  ctx: Context,
  shipId: string,
  from: P2,
  way: InnerDoor[],
  dest: P2,
  knownFrame?: DeckCollisionFrame,
) {
  const frame = knownFrame ?? deckFrame(ctx, shipId);
  return frame && freightPath(aboveCargo(frame), from, way, dest);
}

type ChamberSpots = {
  clear: readonly FloorPlace[];
  anyEmpty: boolean;
};
const chamberSpotCache = new WeakMap<
  DeckCollisionFrame,
  Map<string, ChamberSpots>
>();

function staticChamberSpots(
  frame: DeckCollisionFrame,
  b: ShipPrefabBinding,
  chamber: LogicChamber,
): ChamberSpots {
  let byRoom = chamberSpotCache.get(frame);
  if (!byRoom) {
    byRoom = new Map();
    chamberSpotCache.set(frame, byRoom);
  }
  const existing = byRoom.get(chamber.room);
  if (existing) return existing;
  const { shipId } = b;
  const { deckId } = frame;
  const [ox, oy] = prefabOrigin(b.doc);
  const grid = prefabCargoGrids(b.doc).find(
    (g) => g.room === chamber.room,
  )?.rect;
  const [x0, y0, x1, y1] = grid
    ? [oy - grid[3], grid[0] - ox, oy - grid[1], grid[2] - ox]
    : chamber.bounds;
  const all: P2[] = [];
  for (let u = x0 + 0.5; u <= x1 - 0.5; u++)
    for (let v = y0 + 0.5; v <= y1 - 0.5; v++) all.push([u, v]);
  // A fitted drive can cover the whole grid. Look for a row alongside
  // either end, still inside this chamber, one lattice unit off the casing.
  const drive =
    grid && frame.obstacles.find((o) => o.id === "jump-drive:drive");
  if (drive) {
    const ys = drive.vertices.map((p) => p[1]),
      gap = 0.5 + 1 / 16;
    for (const v of [Math.min(...ys) - gap, Math.max(...ys) + gap]) {
      if (v - 0.5 < chamber.bounds[1] || v + 0.5 > chamber.bounds[3]) continue;
      for (let u = x0 + 0.5; u <= x1 - 0.5; u++) all.push([u, v]);
    }
  }
  const clear: FloorPlace[] = [];
  for (const at of all) {
    if (
      b.logic?.doors.some((d) => inDoorway(d, at, 0.5)) ||
      !canOccupyDeck(frame, { shipId, deckId, position: at }, 0.5)
    )
      continue;
    const [u, v] = at;
    clear.push({ at, x: v + ox - 0.5, y: oy - u - 0.5, deckId });
  }
  let anyEmpty = clear.length > 0;
  if (!anyEmpty) {
    const empty = aboveCargo(frame);
    for (const at of all)
      if (
        !b.logic?.doors.some((d) => inDoorway(d, at, 0.5)) &&
        canOccupyDeck(empty, { shipId, deckId, position: at }, 0.5)
      ) {
        anyEmpty = true;
        break;
      }
  }
  const result: ChamberSpots = { clear, anyEmpty };
  byRoom.set(chamber.room, result);
  return result;
}

function freeChecker(
  ctx: Context,
  shipId: string,
  deckId: string,
  ownFloor?: FloorPlace,
) {
  const { db } = ctx;
  const cargo = [...db.salvageContainer.by_ship.filter(shipId)].filter(
    (p) => p.deckId === deckId,
  );
  const crew = [...db.character.by_ship.filter(shipId)].filter(
    (c) => c.connected && !db.evaBody.characterId.find(c.id),
  );
  return (place: FloorPlace) => {
    const [u, v] = place.at;
    return (
      !cargo.some((c) => Math.abs(c.x - u) < 1 && Math.abs(c.y - v) < 1) &&
      !crew.some((c) => Math.hypot(c.localX - u, c.localY - v) < 0.8) &&
      !placeKeptForBeam(
        db,
        shipId,
        deckId,
        { x: place.x, y: place.y, width: 1, height: 1 },
        ownFloor,
      )
    );
  };
}

/** A movable obstruction (undefined) can clear. If even the empty
 * deck has no place (null), hand each parcel through the lock alone. */
export function floorPlace(
  ctx: Context,
  b: ShipPrefabBinding,
  chamber: LogicChamber,
  check?: FloorPlace,
  knownFrame?: DeckCollisionFrame,
): FloorPlace | null | undefined {
  const { shipId } = b;
  const frame = knownFrame ?? deckFrame(ctx, shipId);
  if (!frame) return;
  const { deckId } = frame;
  const dynamicFree = freeChecker(ctx, shipId, deckId, check);
  if (check) {
    if (check.deckId !== deckId) return undefined;
    const [u, v] = check.at;
    if (
      b.logic?.doors.some((d) => inDoorway(d, check.at, 0.5)) ||
      !canOccupyDeck(frame, { shipId, deckId, position: [u, v] }, 0.5) ||
      !dynamicFree(check)
    )
      return undefined;
    return check;
  }
  const spots = staticChamberSpots(frame, b, chamber);
  for (const place of spots.clear) {
    if (dynamicFree(place)) return place;
  }
  return spots.anyEmpty ? undefined : null;
}

/**
 * Nearest free floor place inside `chamber` that is clear of doorways and
 * reachable on foot from a chamber door approach (or hatch interior).
 */
export function nearestFloorPlace(
  ctx: Context,
  b: ShipPrefabBinding,
  chamber: LogicChamber,
  near: P2,
  knownFrame?: DeckCollisionFrame,
  ownFloor?: FloorPlace,
): FloorPlace | undefined {
  const { shipId } = b;
  const frame = knownFrame ?? deckFrame(ctx, shipId);
  if (!frame) return undefined;
  const { deckId } = frame;
  const [ox, oy] = prefabOrigin(b.doc);
  const dynamicFree = freeChecker(ctx, shipId, deckId, ownFloor);
  const candidates: FloorPlace[] = [];
  const seen = new Set<string>();
  const add = (place: FloorPlace) => {
    const k = `${Math.round(place.at[0] * 16)},${Math.round(place.at[1] * 16)}`;
    if (seen.has(k)) return;
    seen.add(k);
    if (!inChamber(chamber, place.at)) return;
    if (b.logic?.doors.some((d) => inDoorway(d, place.at, 0.5))) return;
    if (!canOccupyDeck(frame, { shipId, deckId, position: place.at }, 0.5))
      return;
    if (!dynamicFree(place)) return;
    candidates.push(place);
  };
  for (const place of staticChamberSpots(frame, b, chamber).clear) add(place);
  // Use a reachable cargo spot before spilling into a passage. This also
  // lets the lock refill when a cancelled pull occupies the final spot.
  const cargoSpots = candidates.length;
  // Also consider clear 1 m floor tiles anywhere inside the chamber.
  const [bx0, by0, bx1, by1] = chamber.bounds;
  for (let u = Math.floor(bx0) + 0.5; u <= bx1 - 0.5; u += 1)
    for (let v = Math.floor(by0) + 0.5; v <= by1 - 0.5; v += 1)
      add({ at: [u, v], x: v + ox - 0.5, y: oy - u - 0.5, deckId });
  if (!candidates.length) return undefined;

  // Verify reachability on foot from inside a doorway of this chamber.
  const anchors: P2[] = [];
  const exteriorIds = new Set(b.eva.entries.map((e) => e.id));
  for (const door of b.logic?.doors ?? []) {
    if (exteriorIds.has(door.doorId)) continue;
    for (const sign of [1, -1]) {
      const p: P2 = [
        door.center[0] + door.normal[0] * 0.75 * sign,
        door.center[1] + door.normal[1] * 0.75 * sign,
      ];
      if (
        inChamber(chamber, p) &&
        canOccupyDeck(frame, { shipId, deckId, position: p }, 0.25)
      )
        anchors.push(p);
    }
  }
  if (!anchors.length) {
    for (const entry of b.eva.entries) {
      if (
        entry.room === chamber.room &&
        inChamber(chamber, entry.inside) &&
        canOccupyDeck(frame, { shipId, deckId, position: entry.inside }, 0.25)
      )
        anchors.push(entry.inside);
    }
  }
  if (!anchors.length) return undefined;

  const groups = deckRouteGroups(
    frame,
    [...anchors, ...candidates.map((c) => c.at)],
    0.25,
  );
  const anchorGroups = new Set(
    groups.slice(0, anchors.length).filter((g) => g >= 0),
  );
  if (!anchorGroups.size) return undefined;

  let best: FloorPlace | undefined;
  let bestDist = Infinity;
  for (let i = 0; i < candidates.length; i++) {
    if (i === cargoSpots && best) break;
    const g = groups[anchors.length + i];
    if (g === undefined || !anchorGroups.has(g)) continue;
    const c = candidates[i]!;
    const d = Math.hypot(c.at[0] - near[0], c.at[1] - near[1]);
    if (d < bestDist) {
      bestDist = d;
      best = c;
    }
  }
  return best;
}
