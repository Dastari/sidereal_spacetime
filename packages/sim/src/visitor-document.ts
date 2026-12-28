/**
 * What a visitor is told about the inside of a ship (#493): the shell, which is everything that can be
 * seen from outside or is needed to walk (hull, floors, walls, doors, windows, outlines of rooms), and
 * one content for each room, which the server hands out while it lets the visitor see that room.
 *
 * `mergeVisitorDocument` puts contents back at the places they were taken from. With all of them it
 * gives the document of the owner again, letter for letter.
 */
import { CONSTRUCTION_GRAMMAR as G } from "@sidereal/content/construction-grammar";
import { compileConstruction } from "./construction-transactions";
import type { FurnishingOverrides } from "@sidereal/content/wayfarer-furnishings";
import type {
  PrefabRoom,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";

type Path = readonly string[];
/** [container, position in it, value], and for an object the name of the entry. `true`: stands in
 * place of what the shell has there. */
type Piece = readonly [
  path: Path,
  index: number,
  value: unknown,
  key: string | null,
  replaces?: true,
];
export interface VisitorRoom {
  /** Id of the room in the layout of this ship. */
  readonly roomId: string;
  readonly pieces: readonly Piece[];
}
export interface VisitorDocument {
  readonly shellJson: string;
  readonly rooms: readonly VisitorRoom[];
}
interface Source {
  layout: {
    rooms: Record<string, unknown>[];
    tiles: Record<string, unknown>[];
  };
  prefab: {
    document: ShipPrefabDocumentV1;
    identities?: Record<string, string>;
    furnishings?: { deckIndex: number; x: number; y: number }[];
    servicePipes?: { deckIndex: number; waypoints: [number, number][] }[];
  };
}
const DOCUMENT = ["prefab", "document"] as const;
/** The plainest room there is: no furniture and nothing that says what it is for. */
const PLAIN = "corridor";
const NORMAL: Readonly<Record<string, readonly [number, number]>> = {
  fore: [1, 0],
  aft: [-1, 0],
  port: [0, 1],
  starboard: [0, -1],
};

/** The room of a point in plan metres, or the nearest one; a thing indoors always has a room. */
function roomAt(
  rooms: readonly PrefabRoom[],
  deck: number,
  [x, y]: readonly [number, number],
) {
  let best = -1,
    least = Infinity;
  for (const [i, { deck: at, rect }] of rooms.entries()) {
    if (at !== deck) continue;
    const away = Math.hypot(
      Math.max(rect[0] - x, 0, x - rect[2]),
      Math.max(rect[1] - y, 0, y - rect[3]),
    );
    if (away < least) [best, least] = [i, away];
  }
  return { room: best, away: least };
}

const UNSEEN = "unseen-";
const CONTROL_ROOMS = Object.entries(G.roomTypes)
  .filter(([, type]) => type.control)
  .map(([id]) => `"type":"${id}"`);
/** For the client: a ship as this player knows it. While rooms are missing it differs from its design,
 * so only the server's word stands for it. Without a bridge it is a ship that the player still
 * designs (#1491). */
export function compileShownShip(documentJson: string) {
  let known = compiled.get(documentJson);
  compiled.delete(documentJson);
  known ??= compileConstruction(documentJson, {
    prefabDerivation:
      documentJson.includes(`"id":"${UNSEEN}`) ||
      !CONTROL_ROOMS.some((type) => documentJson.includes(type)),
  });
  compiled.set(documentJson, known);
  if (compiled.size > KEPT) compiled.delete(compiled.keys().next().value!);
  return known;
}
/** The last ships aboard which somebody was: whoever comes in again does not wait for them.
 * Readers take the text and parse it for themselves. */
const compiled = new Map<string, ReturnType<typeof compileConstruction>>(),
  KEPT = 3;

/** Undefined for a document without a prefab or without rooms: there is nothing to hide by. */
export function splitVisitorDocument(
  documentJson: string,
): VisitorDocument | undefined {
  const own = JSON.parse(documentJson) as Source,
    doc = own.prefab?.document;
  if (!doc?.rooms?.length || !own.layout?.rooms?.length) return undefined;
  const pieces: Piece[][] = doc.rooms.map(() => []),
    rooms = doc.rooms;
  /** Takes entries out of a list; each goes to the rooms `of` names, or stays without any. */
  const take = <T>(
    path: Path,
    list: T[] | undefined,
    of: (value: T) => readonly number[] | undefined,
  ) => {
    if (!list) return;
    const left: T[] = [];
    for (const [index, value] of list.entries()) {
      const to = of(value);
      if (!to) left.push(value);
      else
        for (const room of to) pieces[room]?.push([path, index, value, null]);
    }
    list.splice(0, list.length, ...left);
  };
  const at = (deck: number, point: readonly [number, number]) => [
    roomAt(rooms, deck, point).room,
  ];

  const mountRoom = new Map<string, number>();
  take([...DOCUMENT, "mounts"], doc.mounts, (mount) => {
    if (mount.attach !== "interior") return undefined;
    // `at` is a corner of the footprint, so a little further in is inside the room.
    const to = at(0, [mount.at[0] + 0.1, mount.at[1] + 0.1]);
    mountRoom.set(mount.id, to[0]);
    return to;
  });
  take([...DOCUMENT, "fixtures"], doc.fixtures, (fixture) =>
    at(0, [fixture.at[0] + 0.1, fixture.at[1] + 0.1]),
  );
  take(["prefab", "furnishings"], own.prefab.furnishings, (f) =>
    at(f.deckIndex, [f.x, f.y]),
  );
  take(["prefab", "servicePipes"], own.prefab.servicePipes, (pipe) => [
    ...new Set(pipe.waypoints.flatMap((point) => at(pipe.deckIndex, point))),
  ]);
  const panels = new Map<string, number>();
  take([...DOCUMENT, "logic", "devices"], doc.logic?.devices, (device) => {
    if (!device.at) return undefined;
    const [nx, ny] = NORMAL[device.normal ?? ""] ?? [0, 0],
      { room, away } = roomAt(rooms, 0, [
        device.at[0] + nx * 0.2,
        device.at[1] + ny * 0.2,
      ]);
    // A panel that faces space can be seen from outside.
    if (away > 0.1) return undefined;
    panels.set(device.id, room);
    return [room];
  });
  take([...DOCUMENT, "logic", "links"], doc.logic?.links, (link) => {
    const to = [link.from.device, link.to.device].flatMap(
      (id) => panels.get(id) ?? [],
    );
    return to.length ? [...new Set(to)] : undefined;
  });
  // A line would say what stands at its ends.
  take([...DOCUMENT, "serviceLines"], doc.serviceLines, (line) => {
    const to = [line.from, line.to].flatMap(
      (id) => mountRoom.get(id.slice("mount:".length)) ?? [],
    );
    return to.length ? [...new Set(to)] : undefined;
  });
  const bed = doc.wakeBeside && mountRoom.get(doc.wakeBeside);
  if (typeof bed === "number") {
    pieces[bed].push([
      DOCUMENT,
      Object.keys(doc).indexOf("wakeBeside"),
      doc.wakeBeside,
      "wakeBeside",
    ]);
    delete doc.wakeBeside;
  }

  const names = own.prefab.identities,
    listed = Object.keys(names ?? {}),
    ids = rooms.map(({ id }) => names?.[`room-${id}`] ?? `room-${id}`);
  for (const [i, room] of [...rooms.entries()]) {
    const name = `room-${room.id}`;
    pieces[i].push([[...DOCUMENT, "rooms"], i, room, null, true]);
    const plain: PrefabRoom = {
      id: `${UNSEEN}${i}`,
      label: "Room",
      type: PLAIN,
      deck: room.deck,
      rect: room.rect,
      placedOnly: true,
    };
    rooms[i] = plain;
    if (names && name in names) {
      const index = listed.indexOf(name);
      pieces[i].push([["prefab", "identities"], index, names[name], name]);
      delete names[name];
    }
  }
  const floor = G.roomTypes[PLAIN].floor;
  for (const [index, room] of own.layout.rooms.entries()) {
    const i = ids.indexOf(room.id as string);
    if (i < 0) continue;
    pieces[i].push([["layout", "rooms"], index, { ...room }, null, true]);
    Object.assign(room, { name: "Room", type: PLAIN, floorTheme: floor });
    // The floor would say what the room is for.
    const tiles = new Set(room.tileIds as string[] | undefined);
    for (const [t, tile] of own.layout.tiles.entries()) {
      if (!tiles.has(tile.id as string)) continue;
      pieces[i].push([["layout", "tiles"], t, { ...tile }, null, true]);
      tile.material = `prefab.${floor}`;
    }
  }
  return {
    shellJson: JSON.stringify(own),
    rooms: ids.map((roomId, i) => ({ roomId, pieces: pieces[i] })),
  };
}

/** The shell with the contents of the rooms seen so far. */
export function mergeVisitorDocument(
  shellJson: string,
  contents: Iterable<readonly Piece[]>,
): string {
  const own = JSON.parse(shellJson) as Record<string, unknown>;
  const lists = new Map<string, Map<string, Piece>>();
  for (const pieces of contents)
    for (const piece of pieces) {
      const key = piece[0].join("/"),
        list = lists.get(key) ?? new Map<string, Piece>();
      list.set(`${piece[1]}`, piece);
      lists.set(key, list);
    }
  const inside = (path: Path) =>
    path.reduce<Record<string, unknown> | undefined>(
      (node, key) => node?.[key] as Record<string, unknown> | undefined,
      own,
    );
  for (const found of lists.values()) {
    const list = [...found.values()].sort((a, b) => a[1] - b[1]),
      [path, , , key] = list[0],
      node = inside(path);
    if (!node) continue;
    if (key === null) {
      const values = node as unknown as unknown[];
      for (const [, index, value, , replaces] of list)
        values.splice(index, replaces ? 1 : 0, value);
    } else {
      const entries = Object.entries(node);
      for (const [, index, value, name] of list)
        entries.splice(index, 0, [name!, value]);
      for (const name of Object.keys(node)) delete node[name];
      Object.assign(node, Object.fromEntries(entries));
    }
  }
  // A wire between the panels of two rooms waits until both ends are known.
  const logic = inside([...DOCUMENT, "logic"]) as ShipPrefabDocumentV1["logic"];
  if (logic) {
    const known = new Set(logic.devices.map(({ id }) => id));
    logic.links = logic.links.filter(
      ({ from, to }) => known.has(from.device) && known.has(to.device),
    );
  }
  return JSON.stringify(own);
}

/** The owner's changes to the furniture, by layout room. What was carried from one room to another is
 * told in both: gone here, and new there. */
export function furnishingsByRoom(
  doc: ShipPrefabDocumentV1,
  roomIds: readonly string[],
  overrides: FurnishingOverrides,
  /** The furniture of the ship in plan metres (`prefabShipObjects`), as designed and as changed. */
  objects: readonly (readonly {
    sourceId: string;
    room: string | null;
    min: readonly number[];
    max: readonly number[];
  }[])[],
) {
  const found = new Map<string, Record<string, FurnishingOverrides[string]>>();
  for (const list of objects)
    for (const { sourceId, room, min, max } of list) {
      const change = overrides[sourceId];
      if (!change) continue;
      const named = doc.rooms.findIndex(({ id }) => id === room),
        middle = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2] as const;
      for (const i of new Set([named, roomAt(doc.rooms, 0, middle).room])) {
        if (i < 0) continue;
        const own = found.get(roomIds[i]) ?? {};
        own[sourceId] = change;
        found.set(roomIds[i], own);
      }
    }
  return found;
}
