/**
 * What a visitor is told about the inside of a ship they do not own (#493).
 *
 * Every visitor gets a shell and just the rooms they see or watch on a crew screen.
 * A stock hull and the same hull after an edit follow the same path.
 */
import { t, type InferSchema, type ViewCtx } from "spacetimedb/server";
import type world from "./index";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import { readFurnishingOverrides } from "@sidereal/content/wayfarer-furnishings";
import { roomIdsAtPoint } from "@sidereal/sim/interior-visibility";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import {
  furnishingsByRoom,
  splitVisitorDocument,
  type VisitorDocument,
} from "@sidereal/sim/visitor-document";
import { activeCharacterFor } from "./active-character";
import { furnishingState } from "./ship-furnishings-tables";
import { deckVisibilityGraphFor, visitedDeck } from "./interior-visibility";
import { crewCameraRooms } from "./ship-screens";
import { isShipCrew } from "./ship-crew-access";

type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
interface Instance {
  readonly id: string;
  readonly revision: bigint;
  readonly documentJson: string;
}
interface VisitorShip {
  readonly documentJson: string;
  readonly split: VisitorDocument;
  readonly doc: ShipPrefabDocumentV1;
  readonly catalog: string;
  readonly roomIds: readonly string[];
  /** The room of every part that stands indoors. */
  readonly mountRooms: ReadonlyMap<string, string>;
  furniture?: { json: string; rooms: ReturnType<typeof furnishingsByRoom> };
}
/** One entry for each visited ship; made again when the ship is rebuilt. */
const ships = new Map<string, VisitorShip>();

function read(instance: Instance): VisitorShip | null {
  const { documentJson } = instance,
    split = splitVisitorDocument(documentJson);
  if (!split) return null;
  const { prefab } = JSON.parse(documentJson) as {
    prefab: {
      document: ShipPrefabDocumentV1;
      catalog: string;
    };
  };
  // The old one-piece Wayfarer is retained for owner upgrades only.
  if (prefab.document.authoredGameplay) return null;
  return {
    documentJson,
    split,
    doc: prefab.document,
    catalog: prefab.catalog,
    roomIds: split.rooms.map(({ roomId }) => roomId),
    mountRooms: new Map(
      split.rooms.flatMap(({ roomId, pieces }) =>
        pieces
          .filter(([path]) => path.at(-1) === "mounts")
          .map(([, , mount]) => [
            `mount:${(mount as { id: string }).id}`,
            roomId,
          ]),
      ),
    ),
  };
}
/** Null means there is no guest deck. */
function visitorShip(instance: Instance): VisitorShip | null {
  const key = `${instance.id}:${instance.revision}`,
    known = ships.get(key);
  if (known?.documentJson === instance.documentJson) return known;
  if (ships.size >= 32) ships.clear();
  const ship = read(instance);
  if (ship) ships.set(key, ship);
  return ship;
}
/** Public address uses the same current room labels as the guest deck. */
export function shipRoomLabel(instance: Instance, roomId: string) {
  return visitorShip(instance)?.doc.rooms.find((r) => r.id === roomId)?.label;
}

function furnitureOf(ship: VisitorShip, json: string) {
  if (ship.furniture?.json !== json) {
    const overrides = readFurnishingOverrides(json),
      catalog = prefabComponentCatalogFor(ship.catalog);
    ship.furniture = {
      json,
      rooms: furnishingsByRoom(ship.doc, ship.roomIds, overrides, [
        prefabShipObjects(ship.doc, catalog),
        prefabShipObjects(ship.doc, catalog, overrides),
      ]),
    };
  }
  return ship.furniture.rooms;
}

/** The part of a ship's row that every visitor may read, or undefined for a ship without rooms. */
export function visitorShell(instance: Instance) {
  const ship = visitorShip(instance);
  return (
    ship && {
      documentJson: ship.split.shellJson,
      furnishingRevision: 0n,
      furnishingsJson: "{}",
    }
  );
}
/** Which parts of a ship a visitor may read about: those outside, and those in rooms they see now. */
export function visitorSeesMount(ctx: ReadContext, shipId: string) {
  const visit = visitedDeck(ctx),
    aboard = visit?.instance.id === shipId ? visit : undefined,
    instance = aboard?.instance ?? ctx.db.constructionInstance.id.find(shipId),
    ship = instance && visitorShip(instance);
  if (!ship) return () => false;
  const seen = aboard?.visibility();
  return (mountId: string) => {
    const room = ship.mountRooms.get(mountId);
    return room === undefined || !!seen?.isRoomVisible(room);
  };
}

/** What a guest may read of the fitting of a ship (#1786). Undefined for its owner and its crew, who
 * read all of it. A part that is not in the plan has no known place, so a guest is not told of it. */
export function guestSight(ctx: ReadContext, shipId: string) {
  const instance = ctx.db.constructionInstance?.id.find(shipId);
  if (
    ctx.db.ship.id.find(shipId)?.owner.isEqual(ctx.sender) ||
    instance?.owner.isEqual(ctx.sender)
  )
    return undefined;
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (actor && isShipCrew(ctx, actor, shipId)) return undefined;
  const ship = instance && visitorShip(instance),
    visit = visitedDeck(ctx),
    deck = visit?.instance.id === shipId ? visit.deck : undefined,
    seen = deck && visit!.visibility(),
    planned = new Set(ship?.doc.mounts.map(({ id }) => `mount:${id}`)),
    seesMount = ship ? visitorSeesMount(ctx, shipId) : () => false;
  return {
    deck,
    /** `mountId` as in the lines and the power of the ship: with `mount:` before it. */
    mount: (mountId: string) =>
      !!deck && planned.has(mountId) && seesMount(mountId),
    /** A place on `deck`. */
    point: (x: number, y: number) => !!seen?.isPointVisible(x, y),
    /** Is this place in a room they see? Undefined for a place in no room, as the outer side of the
     * hull. False for every place when they may not be aboard. Never reads where they stand. */
    room(x: number, y: number, on: typeof deck | null = deck) {
      if (!deck || !seen) return false;
      const graph = on && deckVisibilityGraphFor(visit!.instance, on),
        rooms = graph ? roomIdsAtPoint(graph, x, y) : [];
      return rooms.length
        ? on!.id === deck.id && rooms.some((id) => seen.isRoomVisible(id))
        : undefined;
    },
  };
}

export const interiorRoomProjection = t.row("InteriorRoomStatus", {
  id: t.string().primaryKey(),
  instanceId: t.string(),
  instanceRevision: t.u64(),
  roomId: t.string(),
  contentJson: t.string(),
});
/** Contents of the rooms this visitor sees now. Owners keep their complete document. */
export function ownInteriorRooms(ctx: ReadContext) {
  const visit = visitedDeck(ctx);
  if (!visit || visit.instance.owner.isEqual(ctx.sender)) return [];
  const { instance } = visit,
    ship = visitorShip(instance);
  if (!ship) return [];
  const { overridesJson } = furnishingState(ctx.db, instance.id),
    moved =
      overridesJson === "{}" ? undefined : furnitureOf(ship, overridesJson);
  const seen = visit.visibility(),
    watched = crewCameraRooms(ctx, instance.id);
  return ship.roomIds.flatMap((roomId, i) => {
    const pieces = ship.split.rooms[i].pieces,
      furnishings = moved?.get(roomId);
    if (
      (!pieces.length && !furnishings) ||
      (!seen.isRoomVisible(roomId) && !watched.has(ship.doc.rooms[i]!.id))
    )
      return [];
    return [
      {
        id: `${instance.id}/${roomId}`,
        instanceId: instance.id,
        instanceRevision: instance.revision,
        roomId,
        contentJson: JSON.stringify({ pieces, furnishings }),
      },
    ];
  });
}
