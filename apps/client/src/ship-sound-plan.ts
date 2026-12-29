import { structureSurface } from "@sidereal/content/surface-parts";
import type { SurfaceMaterialId } from "@sidereal/content/surface-materials";
import { acousticPlan } from "./room-acoustics";
/** Which way a sound comes to the player aboard a ship: its rooms and doors as the
 * client was sent them, for the ways of `@sidereal/sim/sound-path`. */
import type { PrefabComponentCatalog } from "@sidereal/content/ship-prefab";
import {
  deriveInterior,
  roomFinish,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { createRoomMap, deckRooms } from "@sidereal/render/deck-rooms";
import { AUTO_DOOR_APPROACH_M } from "@sidereal/sim/interior-visibility";
import { prefabToShipMetres } from "@sidereal/sim/prefab-construction";
import { boxOf, type SoundGap } from "@sidereal/sim/sound-path";

/** The deck of a ship as the client was sent it. */
export interface ShipCabin {
  documentJson: string;
  deckId: string;
  prefab?: { doc: ShipPrefabDocumentV1; catalog: PrefabComponentCatalog };
}
/** Live doors of a ship, as they are drawn. */
export interface ShipDoors {
  constructionDoors?: readonly { openingId: string; fraction: number }[];
  logic?: ReadonlyMap<string, boolean>;
  fields?: ReadonlySet<string>;
  /** Everybody the client sees there: automatic doors open for them. */
  bodies: readonly { x: number; y: number }[];
}
/** A muzzle or a wall panel is at most this far outside the floor of its room. */
const SILL_M = 0.5;

export function shipSoundPlan({ documentJson, deckId, prefab }: ShipCabin) {
  const deck = deckRooms(documentJson, deckId);
  if (!deck) return undefined;
  const map = createRoomMap(deck.rooms);
  const gaps: SoundGap[] = deck.portals
    .filter(({ kind, roomIds }) => kind !== "glazed" && roomIds.length > 1)
    .map(({ id, kind, a, b, roomIds }) => ({
      id,
      rooms: [roomIds[0], roomIds[1]],
      ...boxOf(a, b),
      door: kind === "door",
    }));
  /** Doors by the id ship logic uses, and which doorway of the live ship each is. */
  const spots = new Map<string, { x: number; y: number; gap?: string }>();
  const named = new Map<string, { id: string; field: boolean }>();
  const mounts = new Map<string, readonly [number, number]>();
  const floors: (ReturnType<typeof boxOf> & { surface: SurfaceMaterialId })[] =
    [];
  // A grate's frame is enamel, but it rings on the open bars. Smooth
  // plate follows the same room rule as the ship material pass.
  function finish(
    room: ShipPrefabDocumentV1["rooms"][number],
  ): SurfaceMaterialId {
    switch (roomFinish(room).floor) {
      case "plate":
        return structureSurface("floor.plate", "deck", room.type);
      case "tread":
        return "deckplate";
      case "carpet":
        return "carpet";
      case "grate":
        return "grating";
      case "tile":
        return "ceramic";
    }
  }
  if (prefab) {
    const toShip = prefabToShipMetres(prefab.doc);
    for (const m of prefab.doc.mounts)
      mounts.set("mount:" + m.id, toShip(m.at));
    for (const room of prefab.doc.rooms) {
      if (room.deck !== deck.order) continue;
      const [x0, y0, x1, y1] = room.rect;
      floors.push({
        ...boxOf(toShip([x0, y0]), toShip([x1, y1])),
        surface: finish(room),
      });
    }
    for (const door of deriveInterior(prefab.doc, deck.order, prefab.catalog)
      .doors) {
      const [ax, ay] = toShip(door.a),
        [bx, by] = toShip(door.b),
        x = (ax + bx) / 2,
        y = (ay + by) / 2;
      const gap = gaps.find(
        (g) =>
          g.door &&
          Math.hypot((g.x0 + g.x1) / 2 - x, (g.y0 + g.y1) / 2 - y) < 0.3,
      );
      spots.set(door.id, { x, y, gap: gap?.id });
      if (gap)
        named.set(gap.id, {
          id: door.id,
          field: door.type === "door.forcefield",
        });
    }
  }
  for (const g of gaps)
    if (g.door)
      spots.set(g.id, {
        x: (g.x0 + g.x1) / 2,
        y: (g.y0 + g.y1) / 2,
        gap: g.id,
      });
  const carpets = floors.filter((f) => f.surface === "carpet");
  const acoustics = acousticPlan();
  for (const room of deck.rooms) {
    const x = (room.minX + room.maxX) / 2,
      y = (room.minY + room.maxY) / 2;
    const carpet = carpets.some(
      (r) => x >= r.x0 && y >= r.y0 && x < r.x1 && y < r.y1,
    );
    acoustics.add(
      room.roomId,
      room.maxX - room.minX,
      room.maxY - room.minY,
      deck.height,
      carpet ? 0.88 : 0,
    );
  }
  acoustics.connect(gaps);
  return {
    acoustics,
    gaps,
    mounts,
    surface: (x: number, y: number, wall = false) =>
      wall
        ? map.nearest(x, y, SILL_M)
          ? "enamel"
          : "steel"
        : (floors.find((r) => x >= r.x0 && y >= r.y0 && x < r.x1 && y < r.y1)
            ?.surface ?? "deckplate"),
    hasCarpets: carpets.length > 0,
    carpet: (x: number, y: number) =>
      carpets.some((r) => x >= r.x0 && y >= r.y0 && x < r.x1 && y < r.y1),
    roomAt: (_deck: number, x: number, y: number) => map.roomAt(x, y),
    /** Close to a room, or outside the hull. */
    inside: (x: number, y: number) => map.nearest(x, y, SILL_M),
    spots,
    /** How shut a doorway is, by the rules the leaves are drawn with. */
    shut(gap: SoundGap, now: ShipDoors): number {
      const row = now.constructionDoors?.find((d) => d.openingId === gap.id);
      if (row) return 1 - Math.max(0, Math.min(1, row.fraction));
      const door = named.get(gap.id);
      if (!door) return 1;
      const open = now.logic?.get(door.id);
      if (open !== undefined) return open && !now.fields?.has(door.id) ? 0 : 1;
      if (door.field) return 0;
      const x = (gap.x0 + gap.x1) / 2,
        y = (gap.y0 + gap.y1) / 2;
      return now.bodies.some(
        (b) => Math.hypot(b.x - x, b.y - y) < AUTO_DOOR_APPROACH_M,
      )
        ? 0
        : 1;
    },
  };
}
