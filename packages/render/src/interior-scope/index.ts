import type { Scene } from "@babylonjs/core/scene";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import { prefabToShipMetres } from "@sidereal/sim/prefab-construction";
import { hullFill } from "./hull-fill";
import { createRoomCovers } from "./room-covers";
import { createRoomMap, deckRooms } from "./deck-rooms";
import { createRoomScope } from "./room-scope";
import { createVesselCull } from "./vessel-cull";

/**
 * What the server lets this character see of a deck it does not own (`own_interior_visibility`).
 * Absent on an owned ship: the owner sees everything and none of this code runs.
 */
export interface InteriorScopeState {
  instanceId: string;
  deckId: string;
  /** Undefined until the server's row for this deck has arrived. */
  visibleRooms?: readonly string[];
}

/** Rows the server withholds with their room. */
export interface ScopedRows<Crew, Item, Crate> {
  crewmates?: readonly Crew[];
  groundItems?: readonly Item[];
  shipCargoContainers?: readonly Crate[];
}

type Placed = { id: string; localX: number; localY: number };

/** Reach around a door or wall button: it is drawn while either side of its wall is. */
const FITTING_REACH_M = 0.6;

/** Hides the rooms of one loaded ship or station that its visitor is not shown. */
export function createInteriorScope(
  scene: Scene,
  input: {
    root: TransformNode;
    instanceId: string;
    deckId: string;
    documentJson: string;
    /** The plan the hull was built from. */
    prefab?: ShipPrefabDocumentV1;
    /** The closed cover, or none: it hides the halo of whatever is under it. */
    onCover?: (mesh: Mesh | undefined) => void;
    glowMasks: () => readonly Mesh[];
    /** The masks must keep their triangles for as long as this scope cuts them by room. */
    holdGlowMasks?: (on: boolean) => void;
    /** Doors and wall panels draw their own instances. Called when their filter changes. */
    setFittings: (
      shown: ((x: number, y: number) => boolean) | undefined,
    ) => void;
    /** Grid position of a crate in ship-local metres. */
    cratePosition?: (id: string) => readonly [number, number] | undefined;
  },
) {
  const graph = deckRooms(input.documentJson, input.deckId);
  if (!graph) return undefined;
  const map = createRoomMap(graph.rooms);
  // Visibility can arrive several pictures before the room's furniture and
  // paint. The anonymous shell keeps its rectangle but has no room identity.
  const pending = new Set<string>();
  const deck = graph.order;
  function staged(prefab?: ShipPrefabDocumentV1) {
    pending.clear();
    if (!prefab) return;
    const at = prefabToShipMetres(prefab);
    for (const room of prefab.rooms) {
      if (room.deck !== deck || !room.id.startsWith("unseen-")) continue;
      const [x, y, right, bottom] = room.rect;
      const id = map.roomAt(...at([(x + right) / 2, (y + bottom) / 2]));
      if (id) pending.add(id);
    }
  }
  staged(input.prefab);
  const doors = graph.portals.filter((portal) => portal.kind === "door");
  const cull = createVesselCull(scene, input.root, map, input.glowMasks);
  const covers = createRoomCovers(
    scene,
    input.root,
    map,
    doors,
    input.prefab ? hullFill(input.prefab, graph.order, map) : [],
    input.onCover,
  );
  let rooms = createRoomScope(map);
  let listed: readonly string[] | undefined;
  let active = false;
  let fittings = -1;
  const last = new Map<string, Map<string, unknown>>();

  const drawnAt = (x: number, y: number, reach: number) => {
    if (!active) return true;
    for (const [dx, dy] of reach
      ? [
          [0, 0],
          [reach, 0],
          [-reach, 0],
          [0, reach],
          [0, -reach],
        ]
      : [[0, 0]]) {
      const id = map.roomAt(x + dx, y + dy);
      if (id === undefined || rooms.drawn.has(id)) return true;
    }
    return false;
  };

  /** Rows of a room that is still on screen stay until its cover has closed over them. */
  function keep<T extends { id: string }>(
    kind: string,
    next: readonly T[] | undefined,
    at: (row: T) => readonly [number, number] | undefined,
  ): readonly T[] | undefined {
    if (!next) return next;
    const before = last.get(kind) as Map<string, T> | undefined;
    const rows = new Map(next.map((row) => [row.id, row]));
    for (const [id, row] of before ?? []) {
      if (rows.has(id)) continue;
      const point = at(row);
      const room = point && map.roomAt(point[0], point[1]);
      if (room && rooms.drawn.has(room) && !listed?.includes(room))
        rows.set(id, row);
    }
    last.set(kind, rows);
    return rows.size === next.length ? next : [...rows.values()];
  }

  function stop(viewChanged: boolean) {
    if (!active) return false;
    active = false;
    fittings = -1;
    covers.clear();
    cull.restore(viewChanged);
    input.holdGlowMasks?.(false);
    input.setFittings(undefined);
    last.clear();
    // The next visit starts from the server's answer, not from a fade.
    rooms = createRoomScope(map);
    return true;
  }

  return {
    instanceId: input.instanceId,
    deckId: input.deckId,
    /** Changes whenever a room joins or leaves the picture. */
    get revision() {
      return rooms.revision;
    },
    /**
     * Ease and draw one frame. Returns true when the set of drawn things changed, so cached frame
     * lists must be rebuilt.
     */
    frame(next: {
      scope: InteriorScopeState | undefined;
      /** The cut-away deck view is on screen. From outside, the hull hides the rooms by itself. */
      interior: boolean;
      x: number;
      y: number;
      dt: number;
      reducedMotion?: boolean;
    }): boolean {
      if (!next.scope || !next.interior) return stop(!next.interior);
      const started = !active;
      active = true;
      if (started) input.holdGlowMasks?.(true);
      // A row for the deck just left says nothing about this one.
      const current =
        next.scope.instanceId === input.instanceId &&
        next.scope.deckId === input.deckId;
      const visible = current ? next.scope.visibleRooms : undefined;
      if (visible?.length) listed = visible;
      const wasFading = rooms.fading.size;
      const changed = rooms.step({ ...next, visible, pending });
      const redrawn = cull.draw(rooms.drawn);
      covers.update(rooms.drawn, rooms.fading, rooms.revision, rooms.underfoot);
      if (fittings !== rooms.revision) {
        fittings = rooms.revision;
        input.setFittings((x, y) => drawnAt(x, y, FITTING_REACH_M));
      }
      return (
        started || changed || redrawn || wasFading > 0 || rooms.fading.size > 0
      );
    },
    /** Keep withheld rows for as long as their room is still drawn. */
    rows<
      Crew extends Placed,
      Item extends Placed,
      Crate extends { id: string },
    >(
      next: ScopedRows<Crew, Item, Crate> & {
        interiorScope?: InteriorScopeState;
      },
    ): ScopedRows<Crew, Item, Crate> {
      if (next.interiorScope?.visibleRooms?.length)
        listed = next.interiorScope.visibleRooms;
      const at = (row: Placed) => [row.localX, row.localY] as const;
      return {
        crewmates: keep("crew", next.crewmates, at),
        groundItems: keep("item", next.groundItems, at),
        shipCargoContainers: keep("crate", next.shipCargoContainers, (row) =>
          input.cratePosition?.(row.id),
        ),
      };
    },
    /** Whether something at this place (ship-local metres) is drawn. */
    shows: (x: number, y: number, reach = 0) => drawnAt(x, y, reach),
    /** A visitor learned another room on this same deck. */
    extend(prefab?: ShipPrefabDocumentV1) {
      staged(prefab);
      fittings = -1;
      cull.extend();
    },
    /** The ship's own batches were edited: sort them again. */
    refresh() {
      if (active) cull.restore();
    },
    diagnostics: () => ({
      active,
      rooms: map.ids.length,
      drawn: [...rooms.drawn],
      fading: Object.fromEntries(rooms.fading),
      ...cull.stats(),
    }),
    dispose() {
      stop(false);
      cull.dispose();
      covers.dispose();
    },
  };
}
export type InteriorScope = NonNullable<ReturnType<typeof createInteriorScope>>;
