/**
 * The inside of a hosted station. Rooms are built when they first come into
 * view and shown only while they are in view; the server decides separately
 * which people and items are sent, with the same rules.
 */
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import "@babylonjs/core/Meshes/instancedMesh";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import type { StationPoint } from "@sidereal/content/station-plan";
import { castPrefabBeam } from "@sidereal/sim/prefab-beam";
import {
  CLOSED_PASSAGES,
  hostedStation,
  readStationDeckId,
  type StationOpening,
  type StationPassages,
} from "@sidereal/sim/station-structure";
import {
  withBerthPassages,
  type BerthPassages,
} from "@sidereal/sim/station-berth-floor";
import { visibleStationRooms } from "@sidereal/sim/station-visibility";
import {
  doorsNearPeople,
  stationBeamModel,
  stationDeckFrame,
} from "@sidereal/sim/station-walk";
import { createHitSurface, type HitSurfaceQuery } from "../hit-surface";
import { loadProgress } from "../load-progress";
import { setMeshRole } from "../mesh-roles";
import { createStationGeometry } from "./geometry";
import { stationWallIsLow } from "./layout";
import type { StationKitPaint } from "../station-kit/paints";
import { createStationGlow } from "./glow-cards";
import { createStationMaterials, stationPaletteRow } from "./materials";
import {
  createStationPieces,
  STATION_CUT_M,
  STATION_OPENING_HEIGHT_M,
  type StationPieceSet,
} from "./pieces";
import {
  createStationRoom,
  STATION_LEAF_KINDS,
  type StationRoomView,
} from "./room-mesh";

const COVERED = 0x10000000;

/** The hosted station the player stands on, as the server names it. */
export interface StationInput {
  id: string;
  planId: string;
  planRevision: number;
  /** Whose colours it wears. */
  factionId?: string;
}
export interface StationPerson {
  deck: number;
  x: number;
  y: number;
}
export interface StationViewFrame {
  deck: number;
  player: StationPoint;
  /** Direction from the player to the camera over the ground, station frame. */
  toCamera: StationPoint;
  /** Everyone the player can see, the player too: doors open for them. */
  people: readonly StationPerson[];
  dt: number;
  /** For the first look, `dt` Infinity: stop building after this long and go on
   * at the next call, until `settled`. Without it all is built at once. */
  sliceMs?: number;
  /** The rooms to show, when somebody else knows better: on a stair, in a lift. */
  rooms?: ReadonlySet<string>;
}
/** What signs, docking, ways and the shops hang their own parts on. */
export interface StationRooms {
  /** Station frame at the floor of the room; undefined until first seen. */
  node(roomId: string): TransformNode | undefined;
  readonly visible: ReadonlySet<string>;
  /** Told at once and at each change of the rooms in view. */
  onVisible(listener: (rooms: ReadonlySet<string>) => void): () => void;
  /** Told when a wall drops or rises: hide what hangs on it. */
  onCut(
    listener: (roomId: string, normal: StationPoint, low: boolean) => void,
  ): () => void;
}

export function createStationView(
  scene: Scene,
  parent: TransformNode,
  input: StationInput,
  options: {
    pieces?: Partial<StationPieceSet>;
    paintSets?: readonly StationKitPaint[];
    /** Live doors and links; until the ways lane brings them, people open doors. */
    passages?: (people: readonly StationPerson[]) => StationPassages;
    /** Ships at the berths: open hatches, collars, hulls in the bays. The same object while nothing changes. */
    berths?: () => BerthPassages | undefined;
    /** How far a door is open, 0..1, when something else drives it. */
    doorOpen?: (id: string) => number | undefined;
    /** Kinds of door whose leaves are drawn elsewhere. */
    foreignLeaves?: ReadonlySet<StationOpening["kind"]>;
    onChange?: () => void;
    /** The player's choice for glow; lamps have a soft edge while it is on. */
    glow?: () => boolean;
  } = {},
) {
  const structure = hostedStation({ ...input, stationId: input.id });
  if (!structure)
    throw new Error(
      `Station plan ${input.planId}@${input.planRevision} cannot be drawn`,
    );
  const station = structure,
    { plan } = station;
  const pieces = createStationPieces(options.pieces),
    materials = createStationMaterials(
      scene,
      plan,
      options.paintSets,
      input.factionId,
    );
  const glow = createStationGlow(scene, parent, options.glow);
  /** Rooms that were tried, so one that cannot be drawn is not tried again. */
  const tried = new Set<string>();
  /** The first look takes several frames; until then it is not complete. */
  let settled = true;
  const rooms = new Map<string, StationRoomView>(),
    shown = new Map<string, boolean[]>();
  let visible: ReadonlySet<string> = new Set();
  const seen = new Set<(ids: ReadonlySet<string>) => void>(),
    cut = new Set<
      (roomId: string, normal: StationPoint, low: boolean) => void
    >();
  const passagesOf = (people: readonly StationPerson[]): StationPassages =>
    withBerthPassages(
      options.passages?.(people) ?? { doors: doorsNearPeople(station, people) },
      options.berths?.(),
    );

  // ---- door leaves: one source mesh for each size, an instance for each leaf
  interface Door {
    opening: StationOpening;
    elevation: number;
    open: number;
    leaves: InstancedMesh[];
    drawn: string;
  }
  const doors = new Map<string, Door>(),
    sources = new Map<string, Mesh>();
  for (const deck of station.decks.values())
    for (const opening of deck.openings)
      if (
        STATION_LEAF_KINDS.has(opening.kind) &&
        !options.foreignLeaves?.has(opening.kind)
      )
        doors.set(opening.id, {
          opening,
          elevation: deck.elevationM,
          open: 0,
          leaves: [],
          drawn: "",
        });
  function leavesOf(door: Door) {
    if (door.leaves.length) return door.leaves;
    const { a, b, kind, id } = door.opening,
      width = Math.hypot(b[0] - a[0], b[1] - a[1]) / 2,
      key = `${kind}:${width.toFixed(2)}`;
    let source = sources.get(key);
    if (!source) {
      const geometry = createStationGeometry(stationPaletteRow(plan, ""));
      pieces.doorLeaf(geometry, {
        width,
        height: STATION_OPENING_HEIGHT_M[kind],
        kind: kind as "sliding",
      });
      geometry.light([], 0.7);
      source = geometry.build(`station-door:${key}`, scene)!;
      source.parent = parent;
      source.material = materials.solid;
      source.layerMask |= COVERED;
      setMeshRole(source, "wall");
      source.isVisible = false;
      sources.set(key, source);
    }
    for (const [from, to] of [
      [a, b],
      [b, a],
    ] as const) {
      const leaf = source.createInstance(`station-door:${id}`);
      leaf.parent = parent;
      leaf.isPickable = false;
      leaf.layerMask |= COVERED;
      setMeshRole(leaf, "wall");
      leaf.position.set(from[0], door.elevation, -from[1]);
      leaf.rotation.y = Math.atan2(to[1] - from[1], to[0] - from[0]);
      door.leaves.push(leaf);
    }
    return door.leaves;
  }

  // ---- the rest of the deck: dark plating where the player cannot see
  const underlays = new Map<number, Mesh>();
  function underlay(number: number) {
    let mesh = underlays.get(number);
    const deck = station.decks.get(number);
    if (mesh || !deck) return mesh;
    const geometry = createStationGeometry(0);
    for (const room of deck.rooms)
      for (const floor of room.drawnFloors)
        geometry.plate("dark", floor, deck.elevationM - 0.08, 0.6);
    mesh = geometry.build(`station-underlay:${number}`, scene);
    if (!mesh) return undefined;
    mesh.parent = parent;
    mesh.material = materials.solid;
    mesh.layerMask |= COVERED;
    setMeshRole(mesh, "floor");
    underlays.set(number, mesh);
    return mesh;
  }
  function room(id: string) {
    let built = rooms.get(id);
    if (!built) {
      tried.add(id);
      built = createStationRoom(scene, parent, station, id, pieces, materials);
      if (built) {
        rooms.set(id, built);
        shown.set(id, []);
      }
    }
    return built;
  }
  const facade: StationRooms = {
    node: (id) => rooms.get(id)?.node,
    get visible() {
      return visible;
    },
    onVisible(listener) {
      seen.add(listener);
      listener(visible);
      return () => seen.delete(listener);
    },
    onCut(listener) {
      cut.add(listener);
      for (const [id, state] of shown)
        rooms.get(id)?.sides.forEach(({ side }, i) => {
          if (state[i] !== undefined) listener(id, side.normal, state[i]);
        });
      return () => cut.delete(listener);
    },
  };
  let passages: StationPassages = { doors: new Set() };
  let beams: { key: string; model: ReturnType<typeof stationBeamModel> } = {
    key: "",
    model: undefined,
  };
  /** Faces for hits, per deck, with every door shut: a shot that passed an open
   * door does not end in it, and one that ended in it was stopped by it. */
  const surfaces = new Map<number, HitSurfaceQuery | undefined>();
  const surfaceOf = (deckNumber: number) => {
    if (surfaces.has(deckNumber)) return surfaces.get(deckNumber);
    const deck = station.decks.get(deckNumber),
      model = stationBeamModel(station, deckNumber, CLOSED_PASSAGES);
    const kinds = new Map(deck?.blockers.map(({ id, kind }) => [id, kind])),
      glass = new Set(deck?.walls.filter((w) => w.glass).map(({ id }) => id)),
      openings = new Map(deck?.openings.map(({ id, kind }) => [id, kind]));
    const query =
      model &&
      createHitSurface(
        model,
        (id) => kinds.get(id),
        (id) => {
          const opening = openings.get(id);
          if (opening === "window" || opening === "glass" || glass.has(id))
            return "glass";
          return opening && "door";
        },
      );
    surfaces.set(deckNumber, query);
    return query;
  };
  const doorKey = () => [...passages.doors].sort().join();
  let walk: {
    key: string;
    extra?: StationPassages["extra"];
    frame: ReturnType<typeof stationDeckFrame>;
  } = { key: "", frame: undefined };
  const inverse = new Matrix(),
    from = Vector3.Zero(),
    along = Vector3.Zero();

  let more: readonly Float32Array[] = [];
  /** Cards for every lamp in view, in the one mesh that draws them. */
  const light = () =>
    glow.set([
      ...[...visible].flatMap((id) => {
        const view = rooms.get(id);
        if (!view) return [];
        const low = shown.get(id)!;
        return [
          view.glow,
          ...view.furniture.glows(),
          ...view.sides.map(({ fullGlow, lowGlow }, i) =>
            low[i] ? lowGlow : fullGlow,
          ),
        ];
      }),
      ...more,
    ]);

  /** Rooms beside those in view, made ready before somebody opens the door. */
  let nextDoor: string[] = [],
    idle = 0;
  function buildAhead(dt: number) {
    idle += dt;
    if (idle < 0.4) return;
    const id = nextDoor.pop();
    if (id === undefined || tried.has(id)) return;
    idle = 0;
    room(id)?.node.setEnabled(false);
  }
  return {
    input,
    station,
    /** False while the first look at the station is still being built. */
    settled: () => settled,
    rooms: facade,
    materials,
    /** Collision for walking and prediction: the frame the server uses. Its
     * identity is kept while nothing changed. */
    walkFrame(deckId: string | undefined, people: readonly StationPerson[]) {
      const deck = deckId && readStationDeckId(deckId);
      if (!deck || deck.stationId !== input.id) return undefined;
      passages = passagesOf(people);
      const key = `${deck.deck}:${doorKey()}`;
      if (passages.extra !== walk.extra || walk.key !== key)
        walk = {
          key,
          extra: passages.extra,
          frame: stationDeckFrame(station, input.id, deck.deck, passages),
        };
      return walk.frame;
    },
    /** Where a beam drawn on this client stops. Render-world in and out. */
    beamClip(
      shipRoot: TransformNode,
      deckNumber: number,
      origin: Vector3,
      direction: Vector3,
      range: number,
    ) {
      const elevation = station.decks.get(deckNumber)?.elevationM;
      if (elevation === undefined) return undefined;
      const key = `${deckNumber}:${doorKey()}`;
      if (beams.key !== key)
        beams = { key, model: stationBeamModel(station, deckNumber, passages) };
      if (!beams.model) return undefined;
      shipRoot.computeWorldMatrix(true).invertToRef(inverse);
      Vector3.TransformCoordinatesToRef(origin, inverse, from);
      Vector3.TransformNormalToRef(direction, inverse, along);
      along.normalize();
      const flat = Math.hypot(along.x, along.z);
      if (flat < 1e-6) return undefined;
      const hit = castPrefabBeam(
        beams.model,
        [from.x, -from.z],
        Math.atan2(along.x, -along.z),
        range * flat,
        Math.max(0.05, from.y - elevation),
        along.y / flat,
      );
      return hit.kind === "none" ? undefined : hit.distanceM / flat;
    },
    /** Face and material an accepted shot stopped at on a deck. */
    surface(deckNumber: number, ...hit: Parameters<HitSurfaceQuery>) {
      return surfaceOf(deckNumber)?.(...hit);
    },
    update(frame: StationViewFrame) {
      let changed = false;
      passages = passagesOf(frame.people);
      const see = new Set(passages.doors);
      for (const [id, door] of doors) {
        const given = options.doorOpen?.(id),
          goal = given ?? (passages.doors.has(id) ? 1 : 0);
        if (given !== undefined) door.open = given;
        else if (door.open !== goal)
          door.open =
            goal > door.open
              ? Math.min(goal, door.open + frame.dt * 4)
              : Math.max(goal, door.open - frame.dt * 2.5);
        if (door.open > 0.02) see.add(id);
        else if (given !== undefined) see.delete(id);
      }
      const first = frame.dt === Infinity,
        until = performance.now() + (frame.sliceMs ?? Infinity);
      const inView =
        frame.rooms ??
        visibleStationRooms(
          station,
          frame.deck,
          frame.player[0],
          frame.player[1],
          see,
        );
      let next = inView;
      const own = station.roomAt(frame.deck, ...frame.player)?.id;
      settled = true;
      if (first) {
        // The room of the player first, the others as time allows.
        const missing = [...inView]
          .filter((id) => !tried.has(id))
          .sort((a, b) => Number(b === own) - Number(a === own));
        for (const [i, id] of missing.entries()) {
          if (i && performance.now() > until) {
            settled = false;
            break;
          }
          room(id);
          loadProgress.advance(
            "place",
            [...inView].filter((id) => tried.has(id)).length /
              (inView.size + 1),
            station.rooms.get(id)?.name,
          );
        }
        if (!settled) next = new Set([...inView].filter((id) => tried.has(id)));
      }
      const moved =
        next.size !== visible.size || [...next].some((id) => !visible.has(id));
      if (moved && next.size) {
        for (const id of next) room(id);
        for (const [id, { node }] of rooms) node.setEnabled(next.has(id));
        for (const number of station.decks.keys())
          if (number === frame.deck) underlay(number)?.setEnabled(true);
          else underlays.get(number)?.setEnabled(false);
        visible = next;
        changed = true;
        nextDoor = station.decks
          .get(frame.deck)!
          .openings.filter(({ rooms }) => rooms.some((id) => next.has(id)))
          .flatMap(({ rooms }) => rooms)
          .filter((id) => !tried.has(id));
      }
      if (!first && !moved) buildAhead(frame.dt);
      // One square of furniture in full detail a frame, so walking stays even.
      let most = first ? Infinity : 1;
      const sliced = first && frame.sliceMs !== undefined;
      let started = false;
      for (const id of visible) {
        const view = rooms.get(id),
          state = shown.get(id)!;
        if (sliced)
          while (true) {
            if (started && performance.now() > until) {
              settled = false;
              break;
            }
            if (!view?.furniture.update(frame.player, id === own, 1)) break;
            // Something is made in every frame, however slow the computer.
            started = changed = true;
          }
        else if (view?.furniture.update(frame.player, id === own, most)) {
          changed = true;
          most--;
        }
        view?.sides.forEach(({ side, full, low }, i) => {
          const isLow = stationWallIsLow(side, frame.player, frame.toCamera);
          if (state[i] === isLow) return;
          state[i] = isLow;
          changed = true;
          for (const mesh of full) mesh.setEnabled(!isLow);
          for (const mesh of low) mesh.setEnabled(isLow);
          for (const listener of cut) listener(id, side.normal, isLow);
        });
      }
      if (changed) light();
      if (glow.sync()) changed = true;
      for (const door of doors.values()) {
        const { opening } = door,
          inView = opening.rooms.some((id) => visible.has(id)),
          isLow =
            inView &&
            stationWallIsLow(
              {
                at: opening.a,
                normal: normalOf(opening),
              },
              frame.player,
              frame.toCamera,
            ),
          drawn = `${inView && door.open < 0.98}:${isLow}:${door.open.toFixed(3)}`;
        if (drawn === door.drawn || (!inView && !door.leaves.length)) continue;
        door.drawn = drawn;
        changed = true;
        for (const leaf of leavesOf(door)) {
          leaf.setEnabled(inView && door.open < 0.98);
          leaf.scaling.set(
            Math.max(0.02, 1 - door.open),
            isLow ? STATION_CUT_M / STATION_OPENING_HEIGHT_M[opening.kind] : 1,
            1,
          );
        }
      }
      if (moved) for (const listener of seen) listener(visible);
      if (changed) options.onChange?.();
      return changed;
    },
    /** Lamps that others draw, station frame. Pass the same array while they
     * stay as they are. True when that changed the picture. */
    addGlow(cards: readonly Float32Array[]) {
      if (cards === more) return false;
      more = cards;
      light();
      return true;
    },
    /** For measuring: what is drawn now. */
    stats() {
      let triangles = 0,
        draws = 0;
      const count = (mesh: AbstractMesh) => {
        if (!mesh.isEnabled()) return;
        draws++;
        triangles += (mesh.getIndices()?.length ?? 0) / 3;
      };
      for (const { node } of rooms.values())
        for (const mesh of node.getChildMeshes()) count(mesh);
      if (glow.mesh) count(glow.mesh);
      return { rooms: visible.size, draws, triangles };
    },
    dispose() {
      seen.clear();
      cut.clear();
      for (const { node } of rooms.values()) node.dispose();
      for (const door of doors.values())
        for (const leaf of door.leaves) leaf.dispose();
      for (const source of sources.values()) source.dispose();
      for (const mesh of underlays.values()) mesh.dispose();
      glow.dispose();
      materials.dispose();
    },
  };
}
function normalOf({ a, b }: StationOpening): StationPoint {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return [-(b[1] - a[1]) / length, (b[0] - a[0]) / length];
}
export type StationView = ReturnType<typeof createStationView>;
