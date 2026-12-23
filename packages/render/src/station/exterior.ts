/**
 * Hosted stations as seen from space: outer walls and roofs from the plan, and
 * a far version of a few boxes. Hidden for the station the player is inside.
 */
import type { Camera } from "@babylonjs/core/Cameras/camera";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type {
  StationPlan,
  StationPoint,
  StationRect,
} from "@sidereal/content/station-plan";
import { stationServicesOf } from "@sidereal/content/station-services";
import {
  hostedStation,
  rectsWithout,
  type CompiledStation,
  type CompiledStationRoom,
  type StationWall,
} from "@sidereal/sim/station-structure";
import { setMeshRole } from "../mesh-roles";
import { projectedRadiusPx } from "../presentation-lod";
import { roomsSeenFromSpace } from "@sidereal/sim/station-visibility";
import { createStationGeometry, type StationGeometry } from "./geometry";
import { stationFronts } from "./facades";
import { stationRoomStyle, stationSeed } from "./layout";
import { createFadeIn, fadeableMaterial } from "./fade";
import { createGlassFade, GLASS_FADE_MS } from "./glass-fade";
import { createStationGlow, stationGlowCards } from "./glow-cards";
import { stationRoofBatteries, stationRoofFields } from "./roof-fields";
import { createStationRoofPrint } from "./roof-print";
import { createStationRoom, type StationRoomView } from "./room-mesh";
import {
  createStationTilt,
  roofCover,
  viewLean,
  type StationCover,
  type StationTilt,
} from "./tilt";
import type { StationKitPaint } from "../station-kit/paints";
import {
  createStationMaterials,
  STATION_OUTSIDE_ROW,
  type StationMaterials,
} from "./materials";
import { createStationPieces, type StationPieceSet } from "./pieces";
import type { createRemoteCrew, RemoteCrewState } from "../crew/remote-crew";

export interface StationPose {
  id: string;
  planId: string;
  planRevision: number;
  x: number;
  y: number;
  heading: number;
  /** Whose colours it wears. */
  factionId?: string;
}
/** A name painted on a roof: its middle in the wing frame, metres. */
export interface StationRoofField {
  room: string;
  at: StationPoint;
  width: number;
  depth: number;
}
/** Below this size on screen a station is drawn as its far version. */
const FAR_PX = 90;
const ROOF_DROP_M = 0.1;
/** Of a frame, for the outside of the station the player is in. */
const BUILD_SLICE_MS = 3;

export interface StationRoof {
  room: CompiledStationRoom;
  /** Wing frame. A room partly under another one has several. */
  rect: StationRect;
}
/** Everything that is open to the sky, in pieces that never overlap. */
export function stationRoofs(station: CompiledStation): StationRoof[] {
  const rooms = [...station.rooms.values()].filter(
    ({ id }) => !id.startsWith("joint:"),
  );
  return rooms.flatMap((room) => {
    const above = rooms.filter(
      (other) =>
        other.wing === room.wing &&
        (other.deck > room.deck ||
          // A hole in the floor of a room has its own piece of roof.
          (other.deck === room.deck &&
            other.kind === "void" &&
            room.kind !== "void")),
    );
    return rectsWithout(
      room.rect,
      above.map(({ rect }) => rect),
    ).map((rect) => ({ room, rect }));
  });
}

export interface StationRoofItem extends StationRoofField {
  /** Ship component catalogue id. */
  component: string;
  quarterTurns: number;
}
/** What is installed on the roofs, each on its own whole tiles: shield emitters,
 * radiators, solar panels, aerials. Guns are drawn by themselves. */
export const stationRoofItems = (
  plan: Pick<StationPlan, "id" | "revision">,
): StationRoofItem[] =>
  (stationServicesOf(plan.id, plan.revision)?.equipment ?? []).flatMap(
    ({ component, mount, arm, room, at, quarterTurns, size: [w, d] }) => {
      if (mount !== "roof" || arm) return [];
      const [width, depth] = quarterTurns % 2 ? [d, w] : [w, d];
      return [{ component, quarterTurns, room, at, width, depth }];
    },
  );

/** The roof over the open upper storey of a hall belongs to that hall. */
export function isOnRoof(
  station: CompiledStation,
  field: Pick<StationRoofField, "room">,
  room: CompiledStationRoom,
): boolean {
  const under = station.rooms.get(field.room);
  return (
    field.room === room.id ||
    (room.kind === "void" &&
      under?.wing === room.wing &&
      room.deck >= under.deck &&
      room.deck < under.deck + under.storeys)
  );
}

/** The batteries that reach over a roof; level roof may belong to several rooms. */
export const batteriesOver = (
  station: CompiledStation,
  batteries: readonly StationRoofField[],
  { room, rect: [x0, y0, x1, y1] }: StationRoof,
): StationRoofField[] =>
  batteries.filter(
    ({ room: under, at: [x, y], width, depth }) =>
      station.rooms.get(under)?.wing === room.wing &&
      x + width / 2 > x0 &&
      x - width / 2 < x1 &&
      y + depth / 2 > y0 &&
      y - depth / 2 < y1,
  );

/**
 * What is painted large on the outside: the code of the room behind a wall, as
 * on its door, once for a room and on its longest wall. Short walls, one room in
 * five and rooms that share a code with one on the main deck go without.
 */
export function stationSections(
  station: CompiledStation,
): Map<StationWall, string> {
  const longest = new Map<string, { wall: StationWall; length: number }>();
  for (const deck of station.decks.values())
    for (const wall of deck.walls) {
      if (wall.kind !== "hull" || wall.glass) continue;
      const room = (wall.rooms[0] ?? wall.rooms[1])!,
        length = Math.hypot(wall.b[0] - wall.a[0], wall.b[1] - wall.a[1]);
      if (length >= 14 && length > (longest.get(room)?.length ?? 0) + 0.01)
        longest.set(room, { wall, length });
    }
  const rooms = [...longest.keys()]
      .map((id) => station.rooms.get(id)!)
      .sort((a, b) => Math.abs(a.deck - 2) - Math.abs(b.deck - 2)),
    known = new Set<string>(),
    out = new Map<StationWall, string>();
  for (const room of rooms) {
    const code = room.code.replace(/^\d+-/, "");
    if (!/^[A-Z0-9]+$/.test(code) || known.has(code)) continue;
    known.add(code);
    if (stationSeed(room.id) % 5) out.set(longest.get(room.id)!.wall, code);
  }
  return out;
}

/** Rooms that are open to space for good. */
const cargoRooms = ({ plan }: CompiledStation) =>
  new Set(
    (plan.cargoBays ?? []).flatMap(({ berth }) =>
      plan.berths.filter(({ id }) => id === berth).map(({ room }) => room),
    ),
  );

/** Only what is solid: through glass one also sees the backs of things. */
function tiltRoom(
  tilt: StationTilt,
  { node }: StationRoomView,
  materials: StationMaterials,
  cover?: StationCover,
) {
  for (const mesh of node.getChildMeshes(false))
    if (mesh instanceof Mesh && mesh.material === materials.solid)
      tilt.add(mesh, cover);
}

/** Hands back control between its parts, so it can be spread over frames. */
function* buildExterior(
  scene: Scene,
  parent: TransformNode,
  station: CompiledStation,
  pieces: StationPieceSet,
  materials: StationMaterials,
  fields: readonly StationRoofField[],
  glowOn?: () => boolean,
) {
  const { plan } = station;
  const near = new TransformNode("station-near", scene);
  near.parent = parent;
  const roofs = new Map<string, Mesh>();
  /** Leaves out what the camera cannot see from where it leans. */
  const tilt = createStationTilt();
  const finish = (
    geometry: ReturnType<typeof createStationGeometry>,
    name: string,
    owner: TransformNode,
    material = materials.solid,
    parts = false,
  ) => {
    // Lamps light the plates round them; the sun and the stars do the rest.
    if (material === materials.solid && geometry.lamps.length)
      geometry.light(
        geometry.lamps.map(({ at, watts, slot, row }) => ({
          at,
          watts,
          color: materials.lampColor(slot, row),
        })),
        1,
      );
    const id = `station-exterior:${name}`,
      whole = parts ? undefined : geometry.build(id, scene),
      meshes = parts ? geometry.buildParts(id, scene) : whole ? [whole] : [];
    for (const mesh of meshes) {
      mesh.parent = owner;
      mesh.material = material;
      setMeshRole(mesh, "remote");
      if (material === materials.solid) tilt.add(mesh);
    }
    return whole;
  };
  const turn = (wing: string) => {
    const { origin, angleDeg } = plan.wings.find(({ id }) => id === wing)!;
    return { origin, angle: (angleDeg * Math.PI) / 180 };
  };
  const top = plan.deckPitchM - ROOF_DROP_M;
  const isOpen = (room: CompiledStationRoom | undefined) =>
    room?.glassMode === "open";
  // Glass of an open room is swapped for clear glass when somebody is near.
  const glass = new Map<
    string,
    { glow: StationGeometry; clear: StationGeometry }
  >();
  const glassOf = (room: CompiledStationRoom) => {
    let parts = glass.get(room.id);
    if (!parts)
      glass.set(
        room.id,
        (parts = {
          glow: createStationGeometry(STATION_OUTSIDE_ROW),
          clear: createStationGeometry(STATION_OUTSIDE_ROW),
        }),
      );
    return parts;
  };
  // Bays keep a roof of their own, so a ship flying in can look inside.
  const shell = createStationGeometry(STATION_OUTSIDE_ROW);
  const bayRoofs = new Map<string, StationGeometry>();
  const items = stationRoofItems(plan),
    batteries = stationRoofBatteries(plan);
  for (const { room, rect } of stationRoofs(station)) {
    const own = room.kind === "bay";
    if (own && !bayRoofs.has(room.id))
      bayRoofs.set(room.id, createStationGeometry(STATION_OUTSIDE_ROW));
    const { origin, angle } = turn(room.wing),
      [x0, y0, x1, y1] = rect,
      size = { w: x1 - x0, d: y1 - y0 },
      elevation = station.decks.get(room.deck)!.elevationM,
      place = (geometry: StationGeometry) =>
        geometry.at(origin[0], origin[1], elevation + top, angle).at(x0, y0),
      standing = items.filter(
        (item) =>
          isOnRoof(station, item, room) &&
          item.at[0] > x0 &&
          item.at[0] < x1 &&
          item.at[1] > y0 &&
          item.at[1] < y1,
      ),
      rectOf = ({ at, width, depth }: StationRoofField): StationRect => [
        at[0] - width / 2 - x0,
        at[1] - depth / 2 - y0,
        at[0] + width / 2 - x0,
        at[1] + depth / 2 - y0,
      ];
    if (room.roof === "glass") {
      pieces.roofGlass(place(shell), { ...size, part: "frame" });
      if (isOpen(room)) {
        const { glow, clear } = glassOf(room);
        pieces.roofGlass(place(glow), { ...size, part: "glow" });
        pieces.roofGlass(place(clear), { ...size, part: "clear" });
      } else pieces.roofGlass(place(shell), { ...size, part: "glow" });
    } else
      pieces.roof(place(own ? bayRoofs.get(room.id)! : shell), {
        ...size,
        room: room.id,
        bay: own,
        clear: fields
          .filter((field) => isOnRoof(station, field, room))
          .map(rectOf),
        taken: [
          ...standing,
          ...batteriesOver(station, batteries, { room, rect }),
        ].map(rectOf),
      });
    for (const { at, component, quarterTurns } of standing)
      pieces.roofItem?.(
        place(own ? bayRoofs.get(room.id)! : shell).at(
          at[0] - x0,
          at[1] - y0,
          0,
          (quarterTurns * Math.PI) / 2,
        ),
        { component },
      );
    yield;
  }
  // Between two wings lies a small piece in the shape of the angle.
  for (const { id, deck, polygon } of station.rooms.values()) {
    if (!id.startsWith("joint:")) continue;
    const [x, y] = [0, 1].map(
        (i) => polygon.reduce((sum, p) => sum + p[i]!, 0) / polygon.length,
      ) as [number, number],
      z = station.decks.get(deck)!.elevationM + top;
    // Under the edges of the roofs on both sides.
    shell.plate(
      "metal",
      polygon.map(([px, py]) => {
        const far = 1 + 0.3 / Math.max(0.3, Math.hypot(px - x, py - y));
        return [x + (px - x) * far, y + (py - y) * far];
      }),
      z,
      0.3,
    );
  }
  const sections = stationSections(station),
    isPublic = (room: CompiledStationRoom) =>
      room.access === "public" &&
      ["public", "medical", "garden"].includes(stationRoomStyle(room));
  // Walls in one line are one front; what the pieces cannot do is drawn below.
  const fronted = new Set<StationWall>();
  if (pieces.front)
    for (const front of stationFronts(station, sections, cargoRooms(station))) {
      const { at, turn, elevationM, walls } = front,
        place = (geometry: StationGeometry) =>
          geometry.at(at[0], at[1], elevationM, turn),
        closed = (id: string | undefined) =>
          !isOpen(id === undefined ? id : station.rooms.get(id));
      for (const wall of walls) fronted.add(wall);
      pieces.front(place(shell), { front, part: "frame" });
      pieces.front(place(shell), {
        front,
        part: "glow",
        room: (id) => closed(id) && !bayRoofs.has(id ?? ""),
      });
      // What shows in the mouth of a bay goes with its roof.
      for (const [id, roof] of bayRoofs)
        pieces.front(place(roof), {
          front,
          part: "glow",
          room: (other) => other === id,
        });
      for (const id of new Set(
        front.facade.parts.flatMap(({ room }) => (closed(room) ? [] : [room!])),
      )) {
        const { glow, clear } = glassOf(station.rooms.get(id)!),
          room = (other: string | undefined) => other === id;
        pieces.front(place(glow), { front, part: "glow", room });
        pieces.front(place(clear), { front, part: "clear", room });
      }
      yield;
    }
  for (const deck of station.decks.values())
    for (const wall of deck.walls) {
      if (wall.kind !== "hull" && wall.kind !== "curtain") continue;
      if (fronted.has(wall)) continue;
      // Seen from outside: the room is on the far side of the wall.
      const outsideLeft = wall.rooms[0] === undefined,
        [from, to] = outsideLeft ? [wall.b, wall.a] : [wall.a, wall.b],
        length = Math.hypot(to[0] - from[0], to[1] - from[1]),
        height = top - 0.5,
        place = (geometry: StationGeometry) =>
          geometry.at(
            from[0],
            from[1],
            deck.elevationM,
            Math.atan2(to[1] - from[1], to[0] - from[0]),
          ),
        room = station.rooms.get((wall.rooms[0] ?? wall.rooms[1])!)!,
        seed = stationSeed(
          room.id,
          deck.elevationM,
          Math.round(from[0]),
          Math.round(from[1]),
        );
      if (wall.glass) {
        pieces.hullGlass(place(shell), { length, height, seed, part: "frame" });
        if (isOpen(room)) {
          const { glow, clear } = glassOf(room);
          pieces.hullGlass(place(glow), { length, height, seed, part: "glow" });
          pieces.hullGlass(place(clear), {
            length,
            height,
            seed,
            part: "clear",
          });
        } else
          pieces.hullGlass(place(shell), {
            length,
            height,
            seed,
            part: "glow",
          });
      } else if (wall.kind === "hull")
        pieces.hull(place(shell), {
          length,
          height,
          seed,
          style: stationRoomStyle(room),
          section: sections.get(wall),
          glass: isPublic(room),
          // One belt round the whole station, on its main deck.
          stripe: room.deck === 2,
        });
      pieces.roofEdge(place(shell).at(0, 0, top), { length });
      yield;
    }
  shell.aside();
  for (const { kind, at, mount } of plan.outside ?? [])
    if (kind === "shield-pylon" && mount) {
      const [dx, dy] = [mount[0] - at[0], mount[1] - at[1]];
      pieces.pylon?.(shell.at(at[0], at[1], 0, Math.atan2(-dx, dy)), {
        armM: Math.hypot(dx, dy),
      });
    }
  for (const [room, geometry] of bayRoofs) {
    const mesh = finish(geometry, `roof:${room}`, near);
    if (mesh) roofs.set(room, mesh);
    yield;
  }
  const panes = new Map<string, { glow?: Mesh; clear?: Mesh }>();
  for (const [room, parts] of glass) {
    const clear = finish(parts.clear, `clear:${room}`, near, materials.clear);
    clear?.setEnabled(false);
    panes.set(room, { glow: finish(parts.glow, `glow:${room}`, near), clear });
    yield;
  }
  finish(shell, "shell", near, materials.solid, true);
  const print = createStationRoofPrint(
    scene,
    near,
    plan,
    (deck) => station.decks.get(deck)!.elevationM,
  );
  yield;
  const glow = createStationGlow(scene, near, glowOn);
  const cards = (geometry: StationGeometry) =>
      stationGlowCards(geometry.glows, materials.lampColor),
    roomCards = (room: StationRoomView) => [
      room.glow,
      ...room.sides.map(({ fullGlow }) => fullGlow),
    ],
    shellCards = [cards(shell)],
    roofCards = [...bayRoofs].map(([id, roof]) => [id, cards(roof)] as const),
    bays = new Map<string, StationRoomView>();
  // A cargo bay is open to space, so its room belongs to the outside too.
  for (const id of cargoRooms(station)) {
    const room = createStationRoom(
      scene,
      near,
      station,
      id,
      pieces,
      materials,
      true,
    );
    if (room) {
      shellCards.push(...roomCards(room));
      tiltRoom(tilt, room, materials);
    }
    yield;
  }
  /** The lamps on the roof of a bay go with that roof, and those inside come. */
  const light = (open?: ReadonlySet<string>) =>
    glow.set([
      ...shellCards,
      ...roofCards.filter(([id]) => !open?.has(id)).map(([, roof]) => roof),
      ...[...bays].flatMap(([id, bay]) =>
        open?.has(id) ? roomCards(bay) : [],
      ),
    ]);
  light();
  // Each wing and deck becomes its outline box in the far version.
  const far = createStationGeometry(STATION_OUTSIDE_ROW);
  for (const wing of plan.wings)
    for (const deck of wing.decks) {
      const rects = plan.rooms
        .filter((r) => r.wing === wing.id && r.deck === deck)
        .map(({ rect }) => rect);
      if (!rects.length) continue;
      const [x0, y0, x1, y1] = [
          Math.min(...rects.map((r) => r[0])),
          Math.min(...rects.map((r) => r[1])),
          Math.max(...rects.map((r) => r[2])),
          Math.max(...rects.map((r) => r[3])),
        ],
        full = rects.reduce((n, r) => n + (r[2] - r[0]) * (r[3] - r[1]), 0);
      const { origin, angle } = turn(wing.id),
        sink = far.at(
          origin[0],
          origin[1],
          station.decks.get(deck)!.elevationM,
          angle,
        );
      // A deck that fills its outline is one block; else one for each room.
      for (const r of full > (x1 - x0) * (y1 - y0) * 0.9
        ? [[x0, y0, x1, y1] as StationRect]
        : rects)
        pieces.farBlock(sink.at(r[0], r[1]), {
          w: r[2] - r[0],
          d: r[3] - r[1],
          h: plan.deckPitchM,
        });
    }
  const farMesh = finish(far, "far", parent);
  const all = [...station.rooms.values()].flatMap(({ polygon }) => polygon),
    xs = all.map((p) => p[0]),
    ys = all.map((p) => p[1]);
  const center = {
    x: (Math.min(...xs) + Math.max(...xs)) / 2,
    y: (Math.min(...ys) + Math.max(...ys)) / 2,
  };
  return {
    near,
    print,
    glow,
    light,
    tilt,
    far: farMesh,
    roofs,
    panes,
    rooms: new Map<string, StationRoomView>(),
    bays,
    seen: new Set<string>() as ReadonlySet<string>,
    center,
    radius: Math.max(
      ...all.map(([x, y]) => Math.hypot(x - center.x, y - center.y)),
    ),
  };
}

type BuiltExterior =
  ReturnType<typeof buildExterior> extends Generator<unknown, infer T>
    ? T
    : never;

/** The part of `createRemoteCrew` that is used here. */
export type StationCrew = Pick<
  ReturnType<typeof createRemoteCrew>,
  "sync" | "frame" | "meshes" | "dispose"
>;
/** Somebody on a station, seen from space. Position in the station frame. */
export type StationPersonSeen = RemoteCrewState & { stationId: string };

export function createStationExteriors(
  scene: Scene,
  options: {
    /** The player's choice for glow; lamps have a soft edge while it is on. */
    glow?: () => boolean;
    /** Pieces still on their way: no station is drawn before they come. */
    pieces?:
      Partial<StationPieceSet> | (() => Promise<Partial<StationPieceSet>>);
    /** Where letters stand on the roofs, which stay clear of machines there. */
    roofFields?: (plan: StationPlan) => readonly StationRoofField[];
    paintSets?: readonly StationKitPaint[];
    onError?: (error: unknown) => void;
    /** How long the real hall behind the glass takes to come in; zero shows
     * it at once. */
    glassFadeMs?: number;
    /** How long a station takes to come in; without it, it is there at once. */
    fadeInMs?: number;
    /** Draws the people behind the glass, in the frame of the station. */
    crew?: (root: TransformNode) => StationCrew;
  } = {},
) {
  const { pieces: given } = options;
  let pieces =
    typeof given === "function" ? undefined : createStationPieces(given);
  let asked = false,
    disposed = false;
  function ask() {
    if (asked || typeof given !== "function") return;
    asked = true;
    given()
      .catch((error: unknown) => {
        options.onError?.(error);
        return {};
      })
      .then((set) => {
        if (!disposed) pieces = createStationPieces(set);
      });
  }
  interface Entry {
    key: string;
    root: TransformNode;
    built?: BuiltExterior;
    /** What is left to build, for a station the player is inside of. */
    work?: ReturnType<typeof buildExterior>;
    fade?: ReturnType<typeof createFadeIn>;
    shown?: boolean;
    materials?: StationMaterials;
    structure?: CompiledStation;
    crew?: StationCrew;
    /** The halls whose glass is changing. */
    glass: ReturnType<typeof createGlassFade>;
    dispose(): void;
  }
  const entries = new Map<string, Entry>(),
    openRoofs = new Map<string, ReadonlySet<string>>();
  function entry(pose: StationPose, pieces: StationPieceSet) {
    const key = `${pose.planId}@${pose.planRevision}:${pose.factionId ?? ""}`;
    let found = entries.get(pose.id);
    if (found?.key === key) return found;
    found?.dispose();
    const root = new TransformNode(`station-exterior:${pose.id}`, scene);
    const structure = hostedStation({ ...pose, stationId: pose.id });
    const materials =
      structure &&
      createStationMaterials(
        scene,
        structure.plan,
        options.paintSets,
        pose.factionId,
      );
    found = {
      key,
      root,
      structure,
      materials,
      glass: createGlassFade(options.glassFadeMs ?? GLASS_FADE_MS),
      work:
        structure &&
        materials &&
        buildExterior(
          scene,
          root,
          structure,
          pieces,
          materials,
          (options.roofFields ?? stationRoofFields)(structure.plan),
          options.glow,
        ),
      dispose() {
        this.crew?.dispose();
        this.built?.glow.dispose();
        this.built?.print.dispose();
        root.dispose();
        materials?.dispose();
      },
    };
    if (materials) fadeableMaterial(materials.solid);
    else options.onError?.(new Error(`Station plan ${key} cannot be drawn`));
    entries.set(pose.id, found);
    return found;
  }
  /** Builds for a while, or to the end. */
  function build(own: Entry, sliceMs = Infinity) {
    const until = performance.now() + sliceMs;
    while (own.work) {
      const { done, value } = own.work.next();
      if (done) {
        own.work = undefined;
        own.built = value;
        own.fade = createFadeIn(
          () => own.root.getChildMeshes(),
          options.fadeInMs,
        );
      } else if (performance.now() > until) return;
    }
  }
  /** Swaps the glow for clear glass and the real room, by the server's rule. */
  function lookIn(
    { root, structure, materials, built, glass }: Entry,
    at: StationPoint,
  ) {
    if (!structure || !materials || !built || !pieces) return false;
    const next = roomsSeenFromSpace(structure, at),
      { seen, rooms, panes } = built;
    if (next.size === seen.size && [...next].every((id) => seen.has(id)))
      return false;
    built.seen = next;
    for (const id of next)
      if (!rooms.has(id)) {
        const room = createStationRoom(
          scene,
          built.near,
          structure,
          id,
          pieces,
          materials,
          true,
        );
        if (room) {
          rooms.set(id, room);
          tiltRoom(
            built.tilt,
            room,
            materials,
            roofCover(structure, id, structure.plan.deckPitchM - ROOF_DROP_M),
          );
        }
      }
    const now = performance.now();
    for (const id of new Set([...seen, ...next]))
      if (seen.has(id) !== next.has(id))
        glass.show(
          id,
          {
            far: panes.get(id)?.glow,
            near(shown) {
              panes.get(id)?.clear?.setEnabled(shown);
              rooms.get(id)?.node.setEnabled(shown);
            },
          },
          next.has(id),
          now,
        );
    root.computeWorldMatrix(true);
    return true;
  }
  return {
    /** `origin` is the world point the scene is drawn around. True when what
     * is drawn changed other than by moving. */
    update(
      stations: readonly StationPose[],
      origin: { x: number; y: number },
      insideId: string | undefined,
      camera: Camera,
      heightPx: number,
      /** Where the player's ship or suit is, in the world. */
      viewer: { x: number; y: number } = origin,
      /** False until the player has the first picture: until then no outside is
       * built, and after that it fades in. */
      opened = true,
    ) {
      let changed = false;
      const lean = viewLean(camera, scene.getEngine().getAspectRatio(camera));
      if (stations.length) ask();
      const kept = new Set(stations.map(({ id }) => id));
      for (const [id, old] of entries)
        if (!kept.has(id)) {
          old.dispose();
          entries.delete(id);
          changed = true;
        }
      for (const pose of pieces ? stations : []) {
        const inside = pose.id === insideId;
        if (!opened && !entries.has(pose.id)) continue;
        const own = entry(pose, pieces!),
          known = !!own.built && !!own.shown;
        // Nobody sees it from inside, so there it may take its time.
        build(own, inside ? BUILD_SLICE_MS : Infinity);
        const { root, built } = own;
        if (root.isEnabled(false) === inside) {
          root.setEnabled(!inside);
          changed = true;
        }
        if (inside) own.fade?.(Infinity);
        if (inside || !built) continue;
        if (!known) changed = own.shown = true;
        root.position.set(pose.x - origin.x, 0, -(pose.y - origin.y));
        root.rotation.y = pose.heading;
        const c = Math.cos(pose.heading),
          s = Math.sin(pose.heading),
          { center, radius } = built;
        const dx = root.position.x + center.x * c - center.y * s,
          dz = root.position.z - (center.x * s + center.y * c);
        const distance = Math.hypot(
          camera.globalPosition.x - dx,
          camera.globalPosition.y,
          camera.globalPosition.z - dz,
        );
        const px = projectedRadiusPx(radius, distance, camera.fov, heightPx),
          far = px < (built.far?.isEnabled(false) ? FAR_PX * 1.15 : FAR_PX);
        if (built.near.isEnabled(false) === far || !known) {
          built.near.setEnabled(!far);
          built.far?.setEnabled(far);
          changed = true;
        }
        const vx = viewer.x - pose.x,
          vy = viewer.y - pose.y;
        if (!far && lookIn(own, [vx * c + vy * s, vy * c - vx * s]))
          changed = true;
        // A station that has just come into view starts as it is.
        if (own.glass.step(known ? performance.now() : Infinity))
          changed = true;
        if (built.glow.sync()) changed = true;
        const open = openRoofs.get(pose.id);
        let turned = false;
        for (const [room, roof] of built.roofs)
          if (roof.isEnabled(false) === !!open?.has(room)) {
            roof.setEnabled(!open?.has(room));
            // Under the roof lies the real room; it is built when it is first looked into.
            const { bays, near } = built;
            if (open?.has(room) && !cargoRooms(own.structure!).has(room)) {
              const bay =
                bays.get(room) ??
                createStationRoom(
                  scene,
                  near,
                  own.structure!,
                  room,
                  pieces!,
                  own.materials!,
                  true,
                );
              if (bay && !bays.has(room)) {
                bays.set(room, bay);
                tiltRoom(built.tilt, bay, own.materials!);
              }
            }
            bays.get(room)?.node.setEnabled(!!open?.has(room));
            root.computeWorldMatrix(true);
            changed = turned = true;
          }
        if (turned) {
          built.light(open);
          built.print.lift(open);
        }
        if (built.print.sync()) changed = true;
        if (built.tilt.update(lean, performance.now())) changed = true;
        if (own.fade?.(performance.now())) changed = true;
      }
      return changed;
    },
    /** Bays whose roof is taken off, for a ship that is flying in. */
    setOpenRoofs(stationId: string, rooms: ReadonlySet<string>) {
      openRoofs.set(stationId, rooms);
    },
    /** Everyone the server shows behind glass; nobody else may be passed in. */
    syncPeople(people: readonly StationPersonSeen[]) {
      for (const [id, own] of entries) {
        const here = people.filter(({ stationId }) => stationId === id);
        if (here.length) own.crew ??= options.crew?.(own.root);
        own.crew?.sync(here);
      }
    },
    framePeople(show: boolean, view: { reducedMotion?: boolean }) {
      for (const { crew } of entries.values()) crew?.frame(show, view);
    },
    peopleMeshes: () =>
      [...entries.values()].flatMap(({ crew }) => crew?.meshes() ?? []),
    /** For measuring: rooms shown through glass now. */
    roomsSeen: (stationId: string): ReadonlySet<string> =>
      entries.get(stationId)?.built?.seen ?? new Set(),
    /** For parts on the outside: station frame, metres. */
    root: (stationId: string) => entries.get(stationId)?.root,
    dispose() {
      disposed = true;
      for (const old of entries.values()) old.dispose();
      entries.clear();
    },
  };
}
