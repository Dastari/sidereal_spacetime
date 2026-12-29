/**
 * Hosted stations as seen from space: outer walls and roofs from the plan, and
 * a flat far version (`far-view.ts`). Hidden for the station the player is inside.
 */
import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { Material } from "@babylonjs/core/Materials/material";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Node } from "@babylonjs/core/node";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type {
  StationPlan,
  StationPoint,
  StationRect,
} from "@sidereal/content/station-plan";
import { UNDRAWN_PLANS } from "@sidereal/content/jump-gates";
import {
  STATION_ARM_TOP_M,
  stationServicesOf,
} from "@sidereal/content/station-services";
import {
  homeStationName,
  hostedStation,
  pinnedStationPlan,
  prepareStationPlan,
  rectsWithout,
  type CompiledStation,
  type CompiledStationRoom,
  type StationWall,
} from "@sidereal/sim/station-structure";
import {
  enqueueWebGPUPipelinePrewarmRoot,
  getWebGPUPipelinePrewarm,
} from "../webgpu-pipeline-prewarm";
import { appearFades } from "../appear-fade";
import { answersPing } from "../sensor-ping/answers";
import { buildShadersAhead, framePassed } from "../mesh-readiness";
import type { ShaderPriority } from "../shader-budget";
import { setMeshRole } from "../mesh-roles";
import { opensForShip } from "../see-player";
import { projectedRadiusPx } from "../presentation-lod";
import { berthFrame } from "@sidereal/sim/station-docking";
import { roomsSeenFromSpace } from "@sidereal/sim/station-visibility";
import {
  createStationGeometry,
  finishSteps,
  OUTSIDE_PART_M,
  type StationGeometry,
  type StationSink,
} from "./geometry";
import { stepUntil } from "../steps";
import { stationFarView } from "./far-view";
import { joinedMesh } from "./joined";
import { approachFront, padRooms } from "./pad-fronts";
import { stationFrontSteps } from "./facades";
import { ROOF_DROP_M, stationRoomStyle, stationSeed } from "./layout";
import { createStationDrift, drawScenery, WORN_LIGHT } from "./scenery";
import { createStationRock } from "./rock-view";
import { createStationFailingLights } from "../station-failing-lights";
import { createFadeIn, createFadeOut, fadeableMaterial } from "./fade";
import { createGlassFade, GLASS_FADE_MS } from "./glass-fade";
import { createStationGlow, stationGlowCards } from "./glow-cards";
import { stationRoofBatteries, stationRoofFields } from "./roof-fields";
import { createStationRoofPrint } from "./roof-print";
import { stationRoomSteps, type StationRoomView } from "./room-mesh";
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
  stationWingRow,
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
/** Below this size on screen a station is drawn as its far version; it has to be
 * a good deal larger again before the near one comes back. */
const FAR_PX = 150,
  NEAR_PX = FAR_PX * 1.15;
/** Of a frame, for the outside of the station the player is in, and for the far
 * version of others. */
const BUILD_SLICE_MS = 3;
const ENTRY_SLICE_MS = 50;
/** A station so far away is built like that too, when the player comes into its star system. */
const FAR_AWAY_M = 10_000;
/** What a jump left behind waits so long for its twin at the other end. */
const TWIN_MS = 5000;

export interface StationRoof {
  room: CompiledStationRoom;
  /** Wing frame. A room partly under another one has several. */
  rect: StationRect;
}
/** Everything that is open to the sky, in pieces that never overlap. */
export function stationRoofs(station: CompiledStation): StationRoof[] {
  const rooms = [...station.rooms.values()].filter(
    ({ id, within }) => !within && !id.startsWith("joint:"),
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

/** Drawn as soon as `root` is, which may still wait for the rest of the station. */
function isShown(mesh: Mesh, root: TransformNode) {
  for (let node: Node | null = mesh; node && node !== root; node = node.parent)
    if (!node.isEnabled(false)) return false;
  return true;
}

/** The bay whose roof this is: it opens for a ship. A bay two storeys high has it over its upper one. */
export const bayUnderRoof = (
  station: CompiledStation,
  room: CompiledStationRoom,
): string | undefined =>
  [room.id, ...room.below].find((id) => station.rooms.get(id)?.kind === "bay");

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
function* tiltRoom(
  tilt: StationTilt,
  { node }: StationRoomView,
  materials: StationMaterials,
  cover?: StationCover,
) {
  for (const mesh of node.getChildMeshes(false))
    if (mesh instanceof Mesh && mesh.material === materials.solid)
      yield* tilt.addSteps(mesh, cover);
}

/** Static rooms on a pilot's approach. The shell may itself still be in
 * progress, so the two builders share a parent and tilt list from the outset.
 * Preparing a room never changes the visibility set, panes, lights or roofs. */
function dockRooms(
  scene: Scene,
  parent: TransformNode,
  station: CompiledStation,
  pieces: StationPieceSet,
  materials: StationMaterials,
) {
  const near = new TransformNode("station-near", scene);
  near.parent = parent;
  const tilt = createStationTilt(),
    rooms = new Map<string, StationRoomView>(),
    bays = new Map<string, StationRoomView>(),
    hangars = new Map<string, StationRoomView>();
  type Part = "glass" | "bay" | "hangar";
  const targets = { glass: rooms, bay: bays, hangar: hangars };
  const pending = new Map<string, Generator<unknown, void>>();
  function* make(part: Part, id: string): Generator<unknown, void> {
    const work = stationRoomSteps(
      scene,
      part === "hangar" ? parent : near,
      station,
      id,
      pieces,
      materials,
      true,
    );
    const first = work.next();
    if (first.done) return;
    // The first step only creates the root. Hide it before adding any mesh.
    first.value.setEnabled(false);
    yield;
    const room = yield* work;
    if (!room) return;
    if (part !== "hangar")
      yield* tiltRoom(
        tilt,
        room,
        materials,
        part === "glass"
          ? roofCover(station, id, station.plan.deckPitchM - ROOF_DROP_M)
          : undefined,
      );
    targets[part].set(id, room);
  }
  function ready(part: Part, id: string, until = Infinity) {
    if (targets[part].has(id)) return true;
    const key = part + ":" + id;
    let work = pending.get(key);
    if (!work) pending.set(key, (work = make(part, id)));
    if (!stepUntil(work, until)) return false;
    pending.delete(key);
    return true;
  }
  function* approach(berthId: string): Generator<[Part, string]> {
    const { plan } = station;
    const berth = plan.berths.find((b) => b.id === berthId);
    if (!berth || berth.kind !== "pad") return;
    yield ["bay", berth.room];
    if (berth.hangar) yield ["hangar", berth.hangar];
    for (const id of roomsSeenFromSpace(station, berthFrame(plan, berth).at))
      yield ["glass", id];
  }
  let current: string | undefined;
  let next: [Part, string][] = [];
  return {
    near,
    tilt,
    rooms,
    bays,
    hangars,
    ready,
    prepare(berthId: string) {
      if (current !== berthId) {
        current = berthId;
        next = [...approach(berthId)];
      }
      if (!next.length) return;
      const until = performance.now() + BUILD_SLICE_MS;
      while (next.length && performance.now() < until) {
        if (!ready(...next[0]!, until)) break;
        next.shift();
      }
    },
  };
}

/** Hands back control between its parts, so it can be spread over frames. */
function* buildExterior(
  scene: Scene,
  parent: TransformNode,
  station: CompiledStation,
  pieces: StationPieceSet,
  materials: StationMaterials,
  dock: ReturnType<typeof dockRooms>,
  resources: { dispose(): void }[],
  fields: readonly StationRoofField[],
  glowOn?: () => boolean,
  farParts?: (sink: StationSink, plan: StationPlan) => void,
) {
  const { plan } = station;
  const { near, tilt, bays, rooms, hangars } = dock,
    outsideParts = [scene, 0, false, OUTSIDE_PART_M] as const;
  const roofs = new Map<string, Mesh>();
  type Built = ReturnType<typeof createStationGeometry>;
  /** Lamps light the plates round them; the sun and the stars do the rest. Nobody
   * washes a station in a rock: it is dark with dirt between its lamps. */
  const worn = !!station.furnish?.outside;
  // Old dirt does not shine: seen from straight above the roofs would be as pale as new ones.
  if (worn) {
    materials.solid.specularIntensity = 0.35;
    materials.solid.metallicF0Factor = 0.4;
  }
  function* lit(geometry: Built, lamps = geometry.lamps) {
    if (lamps.length || worn)
      yield* geometry.lightSteps(
        lamps.map(({ at, watts, slot, row }) => ({
          at,
          watts,
          color: materials.lampColor(slot, row),
        })),
        worn ? WORN_LIGHT : 1,
        false,
        worn,
      );
  }
  function* put(mesh: Mesh, owner: TransformNode, material: Material) {
    mesh.parent = owner;
    mesh.material = material;
    setMeshRole(mesh, "remote");
    if (material === materials.solid) yield* tilt.addSteps(mesh);
  }
  function* finish(
    geometry: Built,
    name: string,
    owner: TransformNode,
    material = materials.solid,
  ) {
    if (material === materials.solid) yield* lit(geometry);
    const make = yield* geometry.packSteps();
    const mesh = make(`station-exterior:${name}`, scene);
    if (mesh) yield* put(mesh, owner, material);
    return mesh;
  }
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
          glow: createStationGeometry(stationWingRow(plan, room.wing)),
          clear: createStationGeometry(stationWingRow(plan, room.wing)),
        }),
      );
    return parts;
  };
  // One shell for each paint: most stations have one, a patched one has more.
  const shells = new Map<number, StationGeometry>();
  const shellIn = (row: number) => {
    let shell = shells.get(row);
    if (!shell) shells.set(row, (shell = createStationGeometry(row)));
    return shell;
  };
  const shell = shellIn(STATION_OUTSIDE_ROW),
    shellOf = (wing: string) => shellIn(stationWingRow(plan, wing));
  const pads = padRooms(station);
  const padWalls = new Map<number, { full: Built; light: Built }>();
  function padIn(row: number) {
    let pair = padWalls.get(row);
    if (!pair) {
      shellIn(row);
      pair = {
        full: createStationGeometry(row),
        light: createStationGeometry(row),
      };
      padWalls.set(row, pair);
    }
    return pair;
  }
  // Bays keep a roof of their own, so a ship flying in can look inside.
  const bayRoofs = new Map<string, StationGeometry>();
  const items = stationRoofItems(plan),
    batteries = stationRoofBatteries(plan),
    things = Object.entries(station.furnish?.roofs ?? {});
  for (const { room, rect } of stationRoofs(station)) {
    const own = bayUnderRoof(station, room);
    if (own && !bayRoofs.has(own))
      bayRoofs.set(own, createStationGeometry(stationWingRow(plan, room.wing)));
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
      ],
      lying = things
        .filter(([id]) => isOnRoof(station, { room: id }, room))
        .flatMap(([, rects]) =>
          rects.map(([a, b, c, d]): StationRect => [
            a - x0,
            b - y0,
            c - x0,
            d - y0,
          ]),
        );
    if (room.roof === "glass") {
      pieces.roofGlass(place(shellOf(room.wing)), { ...size, part: "frame" });
      if (isOpen(room)) {
        const { glow, clear } = glassOf(room);
        pieces.roofGlass(place(glow), { ...size, part: "glow" });
        pieces.roofGlass(place(clear), { ...size, part: "clear" });
      } else
        pieces.roofGlass(place(shellOf(room.wing)), { ...size, part: "glow" });
    } else {
      // A shaft extends a metre past the bay. Keep those narrow strips
      // with the pad instead of splitting them into tiny shell draws.
      const rim =
        !own && pieces.front && pads.get(room.id) === "shaft"
          ? padIn(stationWingRow(plan, room.wing))
          : undefined;
      const roofs = rim
        ? [rim.full, rim.light]
        : [own ? bayRoofs.get(own)! : shellOf(room.wing)];
      for (const roof of roofs)
        pieces.roof(place(roof), {
          ...size,
          room: room.id,
          bay: !!own,
          clear: fields
            .filter((field) => isOnRoof(station, field, room))
            .map(rectOf),
          taken: [
            ...standing,
            ...batteriesOver(station, batteries, { room, rect }),
          ]
            .map(rectOf)
            .concat(own ? [] : lying),
          plain: own ? lying : [],
          busy: plan.detailedOutside,
        });
    }
    for (const { at, component, quarterTurns } of standing)
      pieces.roofItem?.(
        place(own ? bayRoofs.get(own)! : shellOf(room.wing)).at(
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
  const fullWalls: Mesh[] = [],
    lightWalls: Mesh[] = [];
  const drawFront =
    pieces.frontSteps ??
    function* (...args: Parameters<NonNullable<StationPieceSet["front"]>>) {
      pieces.front!(...args);
    };
  if (pieces.front)
    for (const front of yield* stationFrontSteps(
      station,
      sections,
      cargoRooms(station),
    )) {
      const { at, turn, elevationM, walls } = front,
        row = stationWingRow(plan, walls[0]!.wing),
        place = (geometry: StationGeometry) =>
          geometry.at(at[0], at[1], elevationM, turn),
        closed = (id: string | undefined) =>
          !isOpen(id === undefined ? id : station.rooms.get(id));
      for (const wall of walls) fronted.add(wall);
      let frameShell = shellIn(row);
      const frame = {
        part: "frame" as const,
        room: (id: string | undefined) => !bayRoofs.has(id ?? ""),
      };
      if (
        walls.every((wall) => wall.rooms.every((id) => !id || pads.has(id)))
      ) {
        const pair = padIn(row);
        frameShell = pair.full;
        const sink = place(pair.light);
        yield* drawFront(sink, {
          ...frame,
          front: approachFront(
            sink,
            front,
            walls.every((w) =>
              w.rooms.every((id) => !id || pads.get(id) === "shaft"),
            ),
          ),
        });
      }
      yield* drawFront(place(frameShell), { front, ...frame });
      yield* drawFront(place(shellIn(row)), {
        front,
        part: "glow",
        room: (id) => closed(id) && !bayRoofs.has(id ?? ""),
      });
      // What shows in the mouth of a bay goes with its roof, and so does the beam
      // over it: guns and dishes on a ship stand higher (#931).
      for (const [id, roof] of bayRoofs)
        for (const part of ["glow", "beam"] as const)
          yield* drawFront(place(roof), {
            front,
            part,
            room: (other) => other === id,
          });
      for (const id of new Set(
        front.facade.parts.flatMap(({ room }) => (closed(room) ? [] : [room!])),
      )) {
        const { glow, clear } = glassOf(station.rooms.get(id)!),
          room = (other: string | undefined) => other === id;
        yield* drawFront(place(glow), { front, part: "glow", room });
        yield* drawFront(place(clear), { front, part: "clear", room });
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
        shell = shellOf(wall.wing),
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
  // Its lamps shine on the walls and roofs too, but it is a mesh of its own: no
  // front is cut into parts by a stone.
  const scenery = createStationGeometry(STATION_OUTSIDE_ROW);
  drawScenery(scenery, pieces, station.furnish, false, (x, y, z) => {
    for (const [id, roof] of bayRoofs) {
      const bay = station.rooms.get(id)!,
        { origin, angle } = turn(bay.wing),
        [dx, dy] = [x - origin[0], y - origin[1]],
        [u, v] = [
          dx * Math.cos(angle) + dy * Math.sin(angle),
          dy * Math.cos(angle) - dx * Math.sin(angle),
        ],
        [x0, y0, x1, y1] = bay.rect;
      if (
        u > x0 &&
        u < x1 &&
        v > y0 &&
        v < y1 &&
        z > station.decks.get(bay.deck)!.elevationM + top
      )
        return roof;
    }
  });
  yield;
  for (const part of shells.values()) part.aside();
  for (const { kind, at, mount } of plan.outside ?? [])
    if (mount && (kind === "shield-pylon" || kind === "turret")) {
      const [dx, dy] = [mount[0] - at[0], mount[1] - at[1]],
        guns = kind === "turret";
      pieces[guns ? "gunPlatform" : "pylon"]?.(
        shell.at(
          at[0],
          at[1],
          guns ? STATION_ARM_TOP_M : 0,
          Math.atan2(-dx, dy),
        ),
        { armM: Math.hypot(dx, dy) },
      );
    }
  for (const [room, geometry] of bayRoofs) {
    const mesh = yield* finish(geometry, `roof:${room}`, near);
    if (mesh) roofs.set(room, mesh);
    yield;
  }
  const panes = new Map<string, { glow?: Mesh; clear?: Mesh }>();
  for (const [room, parts] of glass) {
    const clear = yield* finish(
      parts.clear,
      `clear:${room}`,
      near,
      materials.clear,
    );
    clear?.setEnabled(false);
    panes.set(room, {
      glow: yield* finish(parts.glow, `glow:${room}`, near),
      clear,
    });
    yield;
  }
  for (const [row, part] of shells) {
    const pad = padWalls.get(row);
    // Both versions share the shell's lamps. Only the original contributes
    // glow cards and the roof samples used for the whole-station far view.
    if (pad) {
      const lamps = [...part.lamps, ...pad.full.lamps, ...scenery.lamps];
      for (const geometry of [part, pad.full, pad.light])
        yield* lit(geometry, lamps);
      for (const make of yield* pad.full.partSteps(
        "station-exterior:pad-front",
        ...outsideParts,
      )) {
        const mesh = make();
        yield* put(mesh, near, materials.solid);
        if (pad.light.triangles) fullWalls.push(mesh);
        yield;
      }
      if (pad.full.triangles && pad.light.triangles) {
        const make = yield* pad.light.packSteps();
        const mesh = make("station-exterior:pad-approach", scene)!;
        yield* put(mesh, near, materials.solid);
        mesh.setEnabled(false);
        lightWalls.push(mesh);
      }
      yield;
    } else yield* lit(part, [...part.lamps, ...scenery.lamps]);
    yield;
    const name = row === STATION_OUTSIDE_ROW ? "shell" : `shell:${row}`;
    for (const make of yield* part.partSteps(
      `station-exterior:${name}`,
      ...outsideParts,
    )) {
      yield* put(make(), near, materials.solid);
      yield;
    }
  }
  yield* lit(scenery);
  for (const make of scenery.triangles
    ? yield* scenery.partSteps("station-exterior:scenery", ...outsideParts)
    : []) {
    yield* put(make(), near, materials.solid);
    yield;
  }
  const drift = createStationDrift(scene, near, station.furnish),
    rock = createStationRock(scene, parent, plan, drift, resources);
  const glow = createStationGlow(scene, parent, glowOn);
  resources.push(glow);
  const cards = (geometry: StationGeometry) =>
      stationGlowCards(geometry.glows, materials.lampColor),
    roomCards = (room: StationRoomView) => [
      room.glow,
      ...room.sides.map(({ fullGlow }) => fullGlow),
    ],
    shellCards = [
      ...shells.values(),
      ...[...padWalls.values()].map((pad) => pad.full),
      scenery,
    ].map(cards),
    roofCards = [...bayRoofs].map(([id, roof]) => [id, cards(roof)] as const),
    halls: StationRoomView[] = [];
  // A cargo bay is open to space, so its room belongs to the outside too.
  for (const id of cargoRooms(station)) {
    // The exterior stays hidden until complete. Share its deadline with the
    // room instead of finishing every floor, lamp and wall in a single step.
    const room = yield* stationRoomSteps(
      scene,
      near,
      station,
      id,
      pieces,
      materials,
      true,
    );
    if (room) {
      halls.push(room);
      shellCards.push(...roomCards(room));
      yield* tiltRoom(tilt, room, materials);
    }
    yield;
  }
  /** The lamps on the roof of a bay go with that roof, and those inside come. */
  const light = (open?: ReadonlySet<string>, alone?: StationRoomView) =>
    glow.set(
      alone
        ? roomCards(alone)
        : [
            ...shellCards,
            ...roofCards
              .filter(([id]) => !open?.has(id))
              .map(([, roof]) => roof),
            ...[...bays].flatMap(([id, bay]) =>
              open?.has(id) ? roomCards(bay) : [],
            ),
          ],
    );
  light();
  const print = createStationRoofPrint(
    scene,
    near,
    plan,
    (deck) => station.decks.get(deck)!.elevationM,
    worn,
  );
  resources.push(print);
  yield;
  // The far version is measured from what stands here now, and comes later.
  const far = stationFarView(
    {
      station,
      // The staging root stays disabled through the entire build.
      meshes: near
        .getChildMeshes(false)
        .flatMap((mesh) =>
          mesh instanceof Mesh &&
          mesh.material === materials.solid &&
          isShown(mesh, near)
            ? [{ mesh, at: mesh.computeWorldMatrix(true).clone() }]
            : [],
        ),
      roofs: stationRoofs(station).map(({ room, rect }) => ({
        ...turn(room.wing),
        rect,
        z: station.decks.get(room.deck)!.elevationM + top,
      })),
      paint: materials.paint,
    },
    (sink, plan) => {
      farParts?.(sink, plan);
      drawScenery(sink, pieces, station.furnish, true);
      finishSteps(lit(sink));
    },
  );
  const all = [...station.rooms.values()].flatMap(({ polygon }) => polygon),
    xs = all.map((p) => p[0]),
    ys = all.map((p) => p[1]);
  /** What stays apart to open near by: hangar roofs, window light, the cargo hall. */
  const apart = [
    ...roofs.values(),
    ...[...panes.values()].flatMap(({ glow }) => glow ?? []),
    ...lightWalls,
    ...halls.flatMap(({ node }) =>
      node
        .getChildMeshes(false)
        .filter(
          (mesh): mesh is Mesh =>
            mesh instanceof Mesh &&
            mesh.material === materials.solid &&
            !mesh.hasThinInstances &&
            isShown(mesh, node),
        ),
    ),
  ];
  /** Each one with the layers it is drawn in while it is on its own. */
  let hiddenApart: { mesh: Mesh; layers: number }[] | undefined;
  // The parent is visible by now. Keep a new mesh hidden and attached to its
  // owner until the final index buffer is ready, even if building is abandoned.
  function* hidden(mesh: Mesh | undefined, owner: TransformNode) {
    if (!mesh) return;
    mesh.setEnabled(false);
    yield* put(mesh, owner, materials.solid);
    return mesh;
  }
  function* distant() {
    const geometry = yield* far;
    if (!geometry) return;
    const make = yield* geometry.packSteps();
    // The benchmark and kit viewer use the far mesh's name as a ready signal.
    const name = "station-exterior:far";
    const mesh = yield* hidden(make(name + ":building", scene), parent);
    if (mesh) mesh.id = mesh.name = name;
    return mesh;
  }
  function* joinParts() {
    const mesh = yield* joinedMesh("station-exterior:joined", apart, near);
    return yield* hidden(mesh, near);
  }
  const measuring = distant(),
    joining = apart.length > 1 ? joinParts() : undefined;
  let joined: Mesh | undefined;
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
    drift,
    rock,
    far: undefined as Mesh | undefined,
    /** Works on the far version for a while; true once it is there. */
    measureFar(sliceMs: number) {
      const done = stepUntil(measuring, performance.now() + sliceMs);
      if (!done) return false;
      this.far = done.value;
      if (this.far) print.showFar(this.far);
      return true;
    },
    /** Works on the joined mesh for a while; true once there is nothing left to do. */
    join(sliceMs: number) {
      if (!joining || joined) return true;
      const done = stepUntil(joining, performance.now() + sliceMs);
      if (!done) return false;
      joined = done.value;
      return true;
    },
    /** From far above all that is `apart` is one draw. Its parts keep their own state meanwhile. */
    together(pixelsPerMetre: number, shut: boolean) {
      if (!joined) return false;
      const next = shut && pixelsPerMetre < (hiddenApart ? 8 : 7);
      if (next === !!hiddenApart) return false;
      if (next)
        hiddenApart = apart.map((mesh) => {
          const { layerMask: layers } = mesh;
          mesh.layerMask = 0;
          return { mesh, layers };
        });
      else {
        for (const { mesh, layers } of hiddenApart!) mesh.layerMask = layers;
        hiddenApart = undefined;
      }
      joined.setEnabled(next);
      return true;
    },
    detail(pixelsPerMetre: number, entering: boolean) {
      if (!lightWalls.length) return false;
      const light = lightWalls[0]!.isEnabled(false);
      const next = !entering && pixelsPerMetre < (light ? 8 : 7);
      if (next === light) return false;
      for (const mesh of fullWalls) mesh.setEnabled(!next);
      for (const mesh of lightWalls) mesh.setEnabled(next);
      return true;
    },
    roofs,
    panes,
    rooms,
    bays,
    /** Rooms under landing pads, and whether one is all there is to see. */
    hangars,
    dark: undefined as boolean | undefined,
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

/** What shows of the hangar under a landing pad. */
export interface StationHangarSeen {
  room: string;
  /** How far the station has risen round the viewer's ship (m). */
  liftM: number;
  /** The hatch is shut over the viewer: nothing else of the station is drawn. */
  alone: boolean;
  /** It shuts: the soft light of all the other lamps is out. */
  dark: boolean;
}
/** The part of `createRemoteCrew` that is used here. */
export type StationCrew = Pick<
  ReturnType<typeof createRemoteCrew>,
  "sync" | "frame" | "meshes" | "dispose" | "body"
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
    /** Whether the files with what stands in and round a station are here; asks for them when not. */
    ready?: (station: CompiledStation) => boolean;
    failed?: (station: CompiledStation) => boolean;
    /** Simple stand-ins in the far version for what stands on the outside as a
     * mesh of its own: guns, pylons. All of them are one draw with it. */
    farParts?: (sink: StationSink, plan: StationPlan) => void;
    /** Where letters stand on the roofs, which stay clear of machines there. */
    roofFields?: (plan: StationPlan) => readonly StationRoofField[];
    paintSets?: readonly StationKitPaint[];
    onError?: (error: unknown, kit?: boolean) => void;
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
  let kitFailed = false;
  let asked = false,
    disposed = false;
  function ask() {
    if (asked || typeof given !== "function") return;
    kitFailed = false;
    asked = true;
    given()
      .catch((error: unknown) => {
        kitFailed = true;
        if (!pieces) arriving.clear();
        options.onError?.(error, true);
        return {};
      })
      .then((set) => {
        if (disposed || kitFailed) return;
        if (pieces) failures.clear();
        // Stations with the pieces from before are built again.
        for (const old of entries.values()) old.dispose();
        entries.clear();
        for (const { own } of left.splice(0)) own.dispose();
        pieces = createStationPieces(set);
      });
  }
  interface Entry {
    key: string;
    root: TransformNode;
    built?: BuiltExterior;
    dock?: ReturnType<typeof dockRooms>;
    /** What is left to build, for a station the player is inside of. */
    work?: ReturnType<typeof buildExterior>;
    releaseParts?(): void;
    fade?: ReturnType<typeof createFadeIn>;
    shown?: boolean;
    /** Where it was drawn last. */
    at?: { x: number; y: number };
    /** The shaders of its near and far version were asked for. */
    warmed?: boolean;
    shadersReady?: boolean;
    /** WebGPU pipelines were enqueued and settled before fade-in begins. */
    pipelinesEnqueued?: boolean;
    pipelinesReady?: boolean;
    pipelineWaitFrames?: number;
    materials?: StationMaterials;
    structure?: CompiledStation;
    /** The lamps of a station that nobody maintains sag outside too. */
    failing?: ReturnType<typeof createStationFailingLights>;
    crew?: StationCrew;
    /** The halls whose glass is changing, and the bays whose roof is. */
    glass: ReturnType<typeof createGlassFade>;
    roofs: ReturnType<typeof createGlassFade>;
    /** Bays whose roof is off or on its way off. */
    opened: Set<string>;
    dispose(): void;
  }
  // A late arrival keeps its time slice even if the jump ends before the last mesh.
  const arriving = new Set<string>();
  const entries = new Map<string, Entry>(),
    openRoofs = new Map<string, ReadonlySet<string>>(),
    /** The hangar under a landing pad that a ship goes down into. */
    hangars = new Map<string, StationHangarSeen>(),
    left: { own: Entry; at: number }[] = [],
    /** No longer there for the player: they go out of the picture (#1841). */
    going = new Map<
      string,
      { own: Entry; fade: ReturnType<typeof createFadeOut> }
    >();
  const compiling = new Map<
    string,
    { plan: StationPlan; work?: ReturnType<typeof prepareStationPlan> }
  >();
  // A live row may overtake a preview, even while the kit is downloading.
  // Finish its existing iterator before hostedStation can compile synchronously.
  function planReady(pose: StationPose, until: number) {
    const plan = pinnedStationPlan(pose.planId, pose.planRevision)?.plan;
    if (!plan) {
      compiling.delete(pose.id);
      return true;
    }
    let current = compiling.get(pose.id);
    if (current?.plan !== plan) {
      current = {
        plan,
        work: prepareStationPlan({ ...pose, stationId: pose.id }),
      };
      compiling.set(pose.id, current);
    }
    // File readiness can take many ticks after the plan was cached.
    if (!current.work) return true;
    if (performance.now() >= until || !stepUntil(current.work, until))
      return false;
    current.work = undefined;
    return performance.now() < until;
  }
  /** Whether the outside is needed next, or only for later. */
  let rank: ShaderPriority = "background";
  const retiring: {
    own: Entry;
    children: ReturnType<TransformNode["getChildMeshes"]>;
  }[] = [];
  function retire(own: Entry) {
    own.root.setEnabled(false);
    if (own.work) own.releaseParts?.();
    retiring.push({ own, children: own.root.getChildMeshes() });
  }
  function release(until: number) {
    while (retiring.length && performance.now() < until) {
      const { own, children } = retiring[0]!;
      const child = children.pop();
      if (child) child.dispose();
      else {
        retiring.shift();
        own.dispose();
      }
    }
  }
  /** The gates at both ends of a jump have the same halves. Those left behind become those ahead: to put
   * them together again stopped the picture for most of a second (#1637). */
  function leave(id: string, own: Entry, jumping: boolean) {
    if (!own.built || (jumping && own.opened.size)) return retire(own);
    if (!jumping) {
      if (
        !options.fadeInMs ||
        appearFades(scene)?.still ||
        !own.at ||
        !own.root.isEnabled(false)
      )
        return own.dispose();
      own.crew?.dispose();
      own.crew = undefined;
      going.get(id)?.own.dispose();
      const fade = createFadeOut(own.root.getChildMeshes(), options.fadeInMs);
      return void going.set(id, { own, fade });
    }
    own.crew?.dispose();
    own.crew = undefined;
    own.root.setEnabled(false);
    left.push({ own, at: performance.now() });
  }
  /** True while one of them is still in the picture. */
  function go(origin: { x: number; y: number }, hidden: boolean) {
    for (const [id, { own, fade }] of going) {
      const share = hidden ? 0 : fade(performance.now());
      if (share) {
        own.root.position.x = own.at!.x - origin.x;
        own.root.position.z = origin.y - own.at!.y;
        own.built!.glow.power(share);
        continue;
      }
      own.dispose();
      going.delete(id);
      return true;
    }
    return !!going.size;
  }
  function twin(id: string, key: string) {
    const turned = going.get(id);
    if (turned?.own.key === key) {
      going.delete(id);
      turned.fade.back();
      turned.own.built!.glow.power(1);
      entries.set(id, turned.own);
      return turned.own;
    }
    const i = left.findIndex(({ own }) => own.key === key);
    if (i < 0) return;
    const [{ own }] = left.splice(i, 1) as [(typeof left)[number]];
    own.root.name = `station-exterior:${id}`;
    entries.set(id, own);
    return own;
  }
  function entryKey(pose: StationPose) {
    return `${pose.planId}@${pose.planRevision}:${pose.factionId ?? ""}:${homeStationName(pose.id) ?? ""}`;
  }
  function entry(pose: StationPose, pieces: StationPieceSet, until = Infinity) {
    const key = entryKey(pose);
    let found = entries.get(pose.id);
    if (found?.key === key) return found;
    const same = !found && twin(pose.id, key);
    if (same) return same;
    if (until !== Infinity && !planReady(pose, until)) return found;
    const structure = hostedStation({ ...pose, stationId: pose.id });
    if (!structure) {
      // Published revisions (>= 1_000_000) are fetched once on demand; keep the
      // previous exterior visible (or wait quietly) instead of caching a broken
      // entry or reporting an error while the plan is in flight.
      if (pose.planRevision >= 1_000_000) return found;
      found?.dispose();
      const root = new TransformNode(`station-exterior:${pose.id}`, scene);
      opensForShip(root);
      found = {
        key,
        root,
        glass: createGlassFade(options.glassFadeMs ?? GLASS_FADE_MS),
        roofs: createGlassFade(options.glassFadeMs ?? GLASS_FADE_MS),
        opened: new Set(),
        dispose() {
          root.dispose();
        },
      };
      options.onError?.(new Error(`Station plan ${key} cannot be drawn`));
      entries.set(pose.id, found);
      return found;
    }
    // The one from before stays in the picture until then.
    const ready = options.ready?.(structure) ?? true;
    if (options.failed?.(structure)) {
      failed(pose);
      return;
    }
    if (!ready) return found;
    found?.dispose();
    const root = new TransformNode(`station-exterior:${pose.id}`, scene);
    opensForShip(root);
    answersPing(root, "station");
    const materials = createStationMaterials(
      scene,
      structure.plan,
      options.paintSets,
      pose.factionId,
    );
    const dock = dockRooms(scene, root, structure, pieces, materials);
    const resources: { dispose(): void }[] = [];
    found = {
      key,
      dock,
      root,
      structure,
      materials,
      glass: createGlassFade(options.glassFadeMs ?? GLASS_FADE_MS),
      roofs: createGlassFade(options.glassFadeMs ?? GLASS_FADE_MS),
      opened: new Set(),
      work: buildExterior(
        scene,
        root,
        structure,
        pieces,
        materials,
        dock,
        resources,
        (options.roofFields ?? stationRoofFields)(structure.plan),
        options.glow,
        options.farParts,
      ),
      releaseParts() {
        for (const part of resources.splice(0)) part.dispose();
      },
      dispose() {
        this.crew?.dispose();
        this.releaseParts?.();
        root.dispose();
        materials.dispose();
      },
    };
    fadeableMaterial(materials.solid);
    const own = found;
    own.failing = createStationFailingLights(structure.plan, {
      sag(shares, main, shown) {
        materials.sag(shares, main, shown, main);
        own.built?.rock?.lamps(main);
        own.built?.glow.power(main);
      },
    });
    entries.set(pose.id, found);
    return found;
  }
  // A generator that threw is closed. Drop it, including any work already
  // sent for the rock. Give a failed covered attempt one fresh start on
  // opening, and back off if the same fault persists in flight.
  const failures = new Map<string, { key: string; retryAt: number }>();
  function failed(pose: StationPose, error?: unknown) {
    entries.get(pose.id)?.dispose();
    entries.delete(pose.id);
    arriving.delete(pose.id);
    failures.set(pose.id, {
      key: entryKey(pose),
      retryAt: loading.length ? 0 : performance.now() + 10000,
    });
    if (error) options.onError?.(error);
  }
  function blocked(pose: StationPose) {
    const failure = failures.get(pose.id);
    if (!failure) return false;
    if (
      failure.key === entryKey(pose) &&
      (loading.length || performance.now() < failure.retryAt)
    )
      return true;
    failures.delete(pose.id);
    return false;
  }
  /** Builds for a while, or to the end. */
  function build(pose: StationPose, own: Entry, until: number) {
    try {
      while (own.work) {
        const { done, value } = own.work.next();
        if (done) {
          own.work = undefined;
          own.built = value;
          own.fade = createFadeIn(
            () => own.root.getChildMeshes(),
            options.fadeInMs,
          );
        } else if (performance.now() > until) return true;
      }
      return true;
    } catch (error) {
      failed(pose, error);
      return false;
    }
  }
  /** Swaps the glow for clear glass and the real room, by the server's rule. */
  function lookIn(
    { root, structure, materials, built, glass, dock }: Entry,
    at: StationPoint,
  ) {
    if (!structure || !materials || !built || !pieces) return false;
    const next = roomsSeenFromSpace(structure, at),
      { seen, rooms, panes } = built;
    if (next.size === seen.size && [...next].every((id) => seen.has(id)))
      return false;
    built.seen = next;
    for (const id of next) dock!.ready("glass", id);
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
  /** The room below a pad is no part of the outside: it stays when everything above it is hidden. */
  function showHangar(
    stationId: string,
    own: Entry,
    built: BuiltExterior,
    hangar: StationHangarSeen | undefined,
  ) {
    const { hangars: rooms } = built;
    if (hangar) own.dock!.ready("hangar", hangar.room);
    let changed = false;
    for (const [id, { node }] of rooms)
      if (node.isEnabled(false) !== (id === hangar?.room)) {
        node.setEnabled(id === hangar?.room);
        changed = true;
      }
    if (built.dark !== hangar?.dark) {
      built.dark = hangar?.dark;
      built.light(
        openRoofs.get(stationId),
        hangar?.dark ? rooms.get(hangar.room) : undefined,
      );
      changed = true;
    }
    return changed;
  }
  // A slow shader compile can leave seconds between covered draws. Let the
  // same iterators advance between them. Only update() may show the result.
  let loading: readonly StationPose[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  function stopLoading() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    loading = [];
  }
  function loadSlice() {
    timer = undefined;
    if (disposed || scene.isDisposed || kitFailed) return;
    const until = performance.now() + ENTRY_SLICE_MS;
    let waiting = false;
    for (const pose of loading) {
      if (blocked(pose)) continue;
      if (performance.now() >= until) {
        waiting = true;
        break;
      }
      try {
        if (!pieces) {
          if (options.ready && planReady(pose, until)) {
            const station = hostedStation({ ...pose, stationId: pose.id });
            if (station) {
              options.ready(station);
              if (options.failed?.(station)) {
                failed(pose);
                continue;
              }
            }
          }
          waiting = true;
          continue;
        }
        const own = entry(pose, pieces, until);
        if (!own || own.key !== entryKey(pose)) {
          if (!blocked(pose)) waiting = true;
          continue;
        }
        if (!own.work) continue;
        own.root.setEnabled(false);
        if (performance.now() < until && !build(pose, own, until)) continue;
        if (own.work) waiting = true;
      } catch (error) {
        failed(pose, error);
      }
    }
    // Back off when only a download can make progress.
    if (waiting)
      timer = setTimeout(loadSlice, performance.now() < until ? 32 : 0);
  }
  return {
    /** Start with the live rows. Never wait for distant scenery or the shell
     * around a player walking inside a station. */
    prepareEntry(
      poses: readonly StationPose[],
      viewer: { x: number; y: number },
      dockId?: string,
    ) {
      loading = poses.filter(
        (pose) =>
          !UNDRAWN_PLANS.has(pose.planId) &&
          (pose.id === dockId ||
            Math.hypot(pose.x - viewer.x, pose.y - viewer.y) <= FAR_AWAY_M),
      );
      if (!loading.length) return stopLoading();
      ask();
      if (
        !kitFailed &&
        timer === undefined &&
        loading.some((pose) => {
          if (blocked(pose)) return false;
          const own = entries.get(pose.id);
          return !own || own.key !== entryKey(pose) || own.work;
        })
      )
        timer = setTimeout(loadSlice, 0);
    },
    readyForEntry(enteredAtMs: number | undefined, nowMs: number) {
      return (
        kitFailed ||
        (enteredAtMs !== undefined && nowMs - enteredAtMs >= 4000) ||
        loading.every((pose) => {
          if (blocked(pose)) return true;
          const own = entries.get(pose.id);
          return (
            own?.key === entryKey(pose) &&
            !own.work &&
            (!own.built || own.shown)
          );
        })
      );
    },
    stopLoading,
    /** The same entries become visible only when normal station rows arrive. */
    prepare(poses: readonly StationPose[], until: number) {
      if (!poses.length) return true;
      ask();
      for (const pose of poses) {
        if (UNDRAWN_PLANS.has(pose.planId)) continue;
        if (blocked(pose)) continue;
        const cached = entries.get(pose.id);
        if (cached?.shown) continue;
        if (performance.now() >= until) return false;
        const key = pose.id;
        arriving.add(key);
        if (!pieces) {
          if (!planReady(pose, until)) return false;
          continue;
        }
        const own = entry(pose, pieces, until);
        if (!own) continue;
        own.root.setEnabled(false);
        if (own.work && performance.now() < until && !build(pose, own, until))
          continue;
        if (!own.built) return false;
        if (!own.warmed) {
          own.warmed = true;
          void buildShadersAhead(
            own.root.getChildMeshes(),
            () => framePassed(scene),
            () => entries.get(key) === own,
            false,
            true,
          ).then(() => {
            if (entries.get(key) !== own) return;
            const prewarm = getWebGPUPipelinePrewarm(scene);
            if (prewarm?.supported) {
              const meshes = own.root.getChildMeshes();
              prewarm.enqueue(meshes, "planet-arrival");
              prewarm.enqueueShadowCasters(meshes, "planet-arrival");
              own.pipelinesEnqueued = true;
            } else {
              enqueueWebGPUPipelinePrewarmRoot(scene, own.root, "scene");
            }
            own.shadersReady = true;
          });
        }
        if (own.shadersReady && !own.pipelinesReady) {
          const prewarm = getWebGPUPipelinePrewarm(scene);
          if (!prewarm?.supported) {
            own.pipelinesReady = true;
          } else {
            own.pipelineWaitFrames = (own.pipelineWaitFrames ?? 0) + 1;
            if (
              prewarm.ensureMeshReady(
                own.root.getChildMeshes(),
                "planet-arrival",
              ) ||
              own.pipelineWaitFrames >= 90
            ) {
              own.pipelinesReady = true;
            }
          }
        }
        if (performance.now() >= until) return false;
      }
      return poses.every(
        (p) =>
          UNDRAWN_PLANS.has(p.planId) ||
          entries.get(p.id)?.shown ||
          (entries.get(p.id)?.shadersReady &&
            (!getWebGPUPipelinePrewarm(scene)?.supported ||
              entries.get(p.id)?.pipelinesReady)),
      );
    },
    /** Under a landing pad: `undefined` when no ship goes down or up in view. */
    setHangar(stationId: string, hangar: StationHangarSeen | undefined) {
      if (hangar) hangars.set(stationId, hangar);
      else hangars.delete(stationId);
    },
    /** How far the station stands above its place (m). */
    liftM: (stationId: string) => hangars.get(stationId)?.liftM ?? 0,
    /** The outside while a hatch is shut over the viewer and none of it is drawn. */
    outsideHidden(stationId: string): TransformNode | undefined {
      const built = entries.get(stationId)?.built;
      return hangars.get(stationId)?.alone
        ? (built?.far ?? built?.near)
        : undefined;
    },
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
      /** Before opening, only present what prepareEntry has assembled. */
      opened = true,
      /** During a jump nothing of ordinary space is in the picture. */
      hidden = false,
      /** There is time for what is not in the picture yet: "next" when the player is about to see it. */
      quiet: ShaderPriority | false = false,
      /** The shared clock, for lamps that sag, and whether they shall burn steady. */
      nowMs = Date.now(),
      still = false,
      travelling = hidden,
      preview?: readonly StationPose[],
    ) {
      let changed = false;
      if (quiet) rank = quiet;
      const lean = viewLean(camera, scene.getEngine().getAspectRatio(camera));
      if (stations.length && opened) ask();
      const kept = new Set(stations.map(({ id }) => id));
      if (preview)
        for (const pose of preview) {
          if (kept.has(pose.id)) continue;
          kept.add(pose.id);
          // A departure may retain the same station as its destination. Revoking
          // the ordinary row still hides the shell and removes its old crew.
          const old = entries.get(pose.id);
          if (old?.root.isEnabled(false)) {
            old.root.setEnabled(false);
            old.crew?.dispose();
            old.crew = undefined;
            changed = true;
          }
        }
      for (const id of failures.keys()) if (!kept.has(id)) failures.delete(id);
      for (const id of compiling.keys())
        if (!kept.has(id)) compiling.delete(id);
      for (const id of arriving) if (!kept.has(id)) arriving.delete(id);
      const slice = Math.min(
        8,
        Math.max(BUILD_SLICE_MS, scene.getEngine().getDeltaTime() / 10),
      );
      const until =
        travelling || arriving.size || options.fadeInMs
          ? performance.now() + slice
          : Infinity;
      // Together with the walls, not after them.
      if (opened && asked && !kitFailed && !pieces && options.ready)
        for (const pose of stations) {
          if (UNDRAWN_PLANS.has(pose.planId)) continue;
          if (until !== Infinity && !planReady(pose, until)) break;
          const structure = hostedStation({ ...pose, stationId: pose.id });
          if (structure) options.ready(structure);
        }
      for (const [id, old] of entries)
        if (!kept.has(id)) {
          if (!old.shown && (old.warmed || old.work)) retire(old);
          else leave(id, old, hidden);
          entries.delete(id);
          changed = true;
        }
      if (go(origin, hidden)) changed = true;
      while (left[0] && performance.now() - left[0].at > TWIN_MS)
        retire(left.shift()!.own);
      if (retiring.length) release(Math.min(until, performance.now() + 1));
      // An ordinary visibility row can arrive after the jump clock clears,
      // or just before charge. A live exterior still has to share the frame.
      if (!kitFailed && (travelling || options.fadeInMs))
        for (const pose of stations)
          if (!entries.get(pose.id)?.built && !UNDRAWN_PLANS.has(pose.planId))
            arriving.add(pose.id);
      for (const pose of pieces ? stations : []) {
        // The generators of a wild gate are drawn by the gate itself.
        if (UNDRAWN_PLANS.has(pose.planId)) continue;
        if (blocked(pose) || kitFailed) {
          arriving.delete(pose.id);
          continue;
        }
        if (entries.get(pose.id)?.built?.rock?.failed) {
          failed(pose, new Error("Station rock unavailable"));
          changed = true;
          continue;
        }
        const inside = pose.id === insideId;
        // A closed hangar is the player's room. As before, finish that
        // room here rather than in one long frame after opening.
        if (!opened && !hangars.get(pose.id)?.alone) {
          const own = entries.get(pose.id);
          if (
            !own ||
            own.work ||
            own.key !== entryKey(pose) ||
            (own.built?.rock && !own.built.rock.ready)
          )
            continue;
        }
        const sliced =
          arriving.has(pose.id) && !inside && !hangars.has(pose.id);
        if (sliced && performance.now() >= until) continue;
        const own = entry(pose, pieces!, sliced ? until : Infinity);
        if (!own) continue;
        const known = !!own.built && !!own.shown;
        // Nobody sees it from inside or from afar, so there it may take its time.
        const slow =
          inside ||
          Math.hypot(pose.x - viewer.x, pose.y - viewer.y) > FAR_AWAY_M;
        if (
          own.work &&
          (!sliced || performance.now() < until) &&
          !build(
            pose,
            own,
            sliced ? until : slow ? performance.now() + slice : Infinity,
          )
        )
          continue;
        if (own.built) arriving.delete(pose.id);
        const { root, built } = own;
        const prewarm = getWebGPUPipelinePrewarm(scene);
        // On WebGPU after the loading cover opens, enqueue the finished exterior's shaders
        // and pipelines before enabling the root and starting its fade-in so large stations
        // never hitch on arrival. Under the cover (!opened), #2978 enables the exterior and
        // first-view prewarm compiles it directly; once shown, never hide it again.
        const rockReady = !built?.rock || built.rock.ready;
        const needsArrivalPipelines =
          !!built &&
          !own.shown &&
          !inside &&
          opened &&
          !!prewarm?.supported &&
          !own.pipelinesReady;
        if (needsArrivalPipelines && rockReady) {
          if (!own.warmed) {
            own.warmed = true;
            void buildShadersAhead(
              root.getChildMeshes(),
              () => framePassed(scene),
              () => !root.isDisposed(),
              false,
              false,
              () => "next",
            ).then(() => {
              if (root.isDisposed()) return;
              const meshes = root.getChildMeshes();
              prewarm.enqueue(meshes, "planet-arrival");
              prewarm.enqueueShadowCasters(meshes, "planet-arrival");
              own.pipelinesEnqueued = true;
              own.shadersReady = true;
            });
          } else if (own.shadersReady) {
            if (!own.pipelinesEnqueued) {
              const meshes = root.getChildMeshes();
              prewarm.enqueue(meshes, "planet-arrival");
              prewarm.enqueueShadowCasters(meshes, "planet-arrival");
              own.pipelinesEnqueued = true;
            }
            own.pipelineWaitFrames = (own.pipelineWaitFrames ?? 0) + 1;
            if (
              prewarm.ensureMeshReady(
                root.getChildMeshes(),
                "planet-arrival",
              ) ||
              own.pipelineWaitFrames >= 90
            ) {
              own.pipelinesReady = true;
            }
          }
        }
        const waitingPipelines = needsArrivalPipelines && !own.pipelinesReady;
        const away = inside || hidden || !built || waitingPipelines;
        if (root.isEnabled(false) === away) {
          root.setEnabled(!away);
          changed = true;
        }
        if (inside || !opened) own.fade?.(Infinity);
        if (inside || !built || waitingPipelines) continue;
        if (!known && !hidden) changed = own.shown = true;
        if (quiet && !own.warmed) {
          // Else the picture stops when a far station comes near enough for its near version (#1694).
          own.warmed = true;
          void buildShadersAhead(
            root.getChildMeshes(),
            () => framePassed(scene),
            () => !root.isDisposed(),
            false,
            false,
            () => rank,
          ).then(() => {
            own.shadersReady = true;
          });
        }
        if (hidden) continue;
        const hangar = hangars.get(pose.id);
        root.position.set(
          pose.x - origin.x,
          hangar?.liftM ?? 0,
          -(pose.y - origin.y),
        );
        root.rotation.y = pose.heading;
        (own.at ??= { x: 0, y: 0 }).x = pose.x;
        own.at.y = pose.y;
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
          far =
            !!built.far && px < (built.far.isEnabled(false) ? NEAR_PX : FAR_PX);
        if (showHangar(pose.id, own, built, hangar)) changed = true;
        const alone = !!hangar?.alone;
        // Each by itself: a hatch shuts over the viewer while either of them is drawn.
        for (const [version, drawn] of [
          [built.near, !far && !alone],
          [built.far, far && !alone],
        ] as const)
          if (version && (version.isEnabled(false) !== drawn || !known)) {
            version.setEnabled(drawn);
            changed = true;
          }
        if (built.rock?.show({ far, hidden: alone })) changed = true;
        if (alone) continue;
        if (own.failing?.update(nowMs, still)) changed = true;
        if (!far) built.drift?.frame(performance.now() / 1000);
        const vx = viewer.x - pose.x,
          vy = viewer.y - pose.y;
        if (!far && lookIn(own, [vx * c + vy * s, vy * c - vx * s]))
          changed = true;
        // A station that has just come into view starts as it is.
        let changing = own.glass.step(known ? performance.now() : Infinity);
        if (changing) changed = true;
        if (built.glow.sync()) changed = true;
        const open = openRoofs.get(pose.id),
          { bays, print } = built;
        const pixelsPerMetre = projectedRadiusPx(
            1,
            Math.abs(camera.globalPosition.y - root.position.y),
            camera.fov,
            heightPx,
          ),
          entering = !!hangar || !!open?.size || !!own.opened.size;
        if (!far && built.detail(pixelsPerMetre, entering)) changed = true;
        let turned = false;
        for (const [room, roof] of built.roofs) {
          const off = !!open?.has(room);
          if (own.opened.has(room) === off) continue;
          if (off) own.opened.add(room);
          else own.opened.delete(room);
          if (off && !cargoRooms(own.structure!).has(room))
            own.dock!.ready("bay", room);
          // The roof dissolves over the room, and its number with it.
          own.roofs.show(
            room,
            {
              far: {
                set visibility(left: number) {
                  roof.visibility = left;
                  print.show(room, left);
                },
                setEnabled(shown: boolean) {
                  roof.setEnabled(shown);
                  print.show(room, shown ? roof.visibility : 0);
                },
              },
              near: (shown) => bays.get(room)?.node.setEnabled(shown),
            },
            off,
            // Only now: building the room may have taken a while.
            performance.now(),
          );
          root.computeWorldMatrix(true);
          changed = turned = true;
        }
        if (own.roofs.step(known ? performance.now() : Infinity))
          changed = changing = true;
        if (
          !far &&
          built.together(
            pixelsPerMetre,
            !entering && !changing && !built.seen.size,
          )
        )
          changed = true;
        // Round a ship under its hatch only the lamps of the hangar burn.
        if (turned && !built.dark) built.light(open);
        if (built.print.sync()) changed = true;
        if (built.tilt.update(lean, performance.now())) changed = true;
        if (own.fade?.(performance.now())) changed = true;
        else if (!travelling && !arriving.size) {
          if (built.far) built.join(BUILD_SLICE_MS);
          else built.measureFar(BUILD_SLICE_MS);
        }
      }
      return changed;
    },
    /** Bays whose roof is taken off, for a ship that is flying in. */
    setOpenRoofs(
      stationId: string,
      rooms: ReadonlySet<string>,
      approach?: string,
    ) {
      if (approach) entries.get(stationId)?.dock?.prepare(approach);
      openRoofs.set(stationId, rooms);
    },
    /** Everyone the server shows behind glass; nobody else may be passed in. */
    person(stationId: string, id: string) {
      return entries.get(stationId)?.crew?.body(id)?.crew.root;
    },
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
    /** Is the floor of a room drawn, through glass or under an open roof? */
    floorSeen(stationId: string, room: string) {
      const built = entries.get(stationId)?.built;
      return [built?.rooms, built?.bays].some((of) =>
        of?.get(room)?.node.isEnabled(false),
      );
    },
    /** Gear has a separate root. Keep it out of the picture until the shell is complete. */
    assembling: (id: string) =>
      kitFailed || failures.has(id) || arriving.has(id),
    /** For parts on the outside: station frame, metres. */
    root: (stationId: string) => entries.get(stationId)?.root,
    /** Pieces that were missing are here: asks for all of them again. */
    askAgain() {
      if (!pieces && !kitFailed) return;
      asked = false;
      ask();
    },
    dispose() {
      disposed = true;
      stopLoading();
      for (const old of entries.values()) old.dispose();
      for (const { own } of left) own.dispose();
      for (const { own } of retiring) own.dispose();
      compiling.clear();
      for (const { own } of going.values()) own.dispose();
      entries.clear();
      going.clear();
    },
  };
}
