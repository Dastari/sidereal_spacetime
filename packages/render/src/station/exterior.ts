/**
 * Hosted stations as seen from space: outer walls and roofs from the plan, and
 * a flat far version (`far-view.ts`). Hidden for the station the player is inside.
 */
import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { Material } from "@babylonjs/core/Materials/material";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Node } from "@babylonjs/core/node";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import {
  STATION_NAME,
  type StationPlan,
  type StationPoint,
  type StationRect,
} from "@sidereal/content/station-plan";
import { UNDRAWN_PLANS } from "@sidereal/content/jump-gates";
import { STATION_ARM_TOP_M } from "@sidereal/content/station-services";
import {
  homeStationName,
  hostedStation,
  pinnedStationPlan,
  prepareStationPlan,
  stationDeckElevation,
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
import { lateFiles } from "../late-files";
import { opensForShip } from "../see-player";
import { projectedRadiusPx } from "../presentation-lod";
import { berthFrame } from "@sidereal/sim/station-docking";
import { roomsSeenFromSpace } from "@sidereal/sim/station-visibility";
import {
  createPrepackedStationMesh,
  createStationGeometry,
  finishSteps,
  OUTSIDE_PART_M,
  type StationGeometry,
  type StationSink,
} from "./geometry";
import { setStationBuildingCount } from "./build-budget";
import {
  bayUnderRoof,
  batteriesOver,
  cargoRooms,
  isOnRoof,
  stationRoofItems,
  stationRoofs,
  stationSections,
  type ExteriorFarResult,
  type ExteriorNearResult,
  type ExteriorQuickFarResult,
  type StationRoof,
  type StationRoofField,
  type StationRoofItem,
} from "./exterior-build";
import { createExteriorWorkerClient } from "./exterior-worker-client";
import { stepUntil } from "../steps";
import { stationFarView } from "./far-view";
import { joinedMesh } from "./joined";
import { approachFront, padRooms } from "./pad-fronts";
import { stationFrontSteps } from "./facades";
import { ROOF_DROP_M, stationRoomStyle, stationSeed } from "./layout";
import {
  createStationDrift,
  drawScenery,
  WORN_LIGHT,
  type StationDrift,
} from "./scenery";
import { createStationRock, type StationRockView } from "./rock-view";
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

export {
  bayUnderRoof,
  batteriesOver,
  isOnRoof,
  stationRoofItems,
  stationRoofs,
  stationSections,
  type StationRoof,
  type StationRoofField,
  type StationRoofItem,
};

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
/** Below this size on screen a station is drawn as its far version; it has to be
 * a good deal larger again before the near one comes back. */
const FAR_PX = 150,
  NEAR_PX = FAR_PX * 1.15;
/** Of a frame, for the outside of the station the player is in, and for the far
 * version of others. */
const BUILD_SLICE_MS = 3;
/** Per-frame upload cap on the main thread when installing pre-packed worker meshes after entry. */
const UPLOAD_SLICE_MS = 1.5;
const ENTRY_SLICE_MS = 50;
/** A station so far away is built like that too, when the player comes into its star system. */
const FAR_AWAY_M = 10_000;
/** Upper bound spent waiting for WebGPU pipelines before revealing a live-arriving exterior. */
const PIPELINE_WAIT_MS = 1500;
const PIPELINE_WAIT_FRAMES = 90;
/** What a jump left behind waits so long for its twin at the other end. */
const TWIN_MS = 5000;

/** Drawn as soon as `root` is, which may still wait for the rest of the station. */
function isShown(mesh: Mesh, root: TransformNode) {
  for (let node: Node | null = mesh; node && node !== root; node = node.parent)
    if (!node.isEnabled(false)) return false;
  return true;
}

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
  near = new TransformNode("station-near", scene),
  tilt = createStationTilt(),
  maps?: {
    rooms: Map<string, StationRoomView>;
    bays: Map<string, StationRoomView>;
    hangars: Map<string, StationRoomView>;
  },
) {
  if (near.parent !== parent) near.parent = parent;
  const rooms = maps?.rooms ?? new Map<string, StationRoomView>(),
    bays = maps?.bays ?? new Map<string, StationRoomView>(),
    hangars = maps?.hangars ?? new Map<string, StationRoomView>();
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
  skipRock = false,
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
    rock = skipRock
      ? undefined
      : createStationRock(scene, parent, plan, drift, resources);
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
    createStationGeometry,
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
    /** Installs a worker-built joined mesh without running the main-thread join generator. */
    setJoined(mesh: Mesh | undefined) {
      joined = mesh;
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
    /** Build station exteriors off the main thread in a dedicated module worker when available. */
    worker?: boolean;
    /** Optional preconfigured worker client (used in tests). */
    workerClient?: ReturnType<typeof createExteriorWorkerClient>;
  } = {},
) {
  const { pieces: given } = options;
  let pieces =
    typeof given === "function" ? undefined : createStationPieces(given);
  let kitFailed = false;
  let asked = false,
    disposed = false;
  const workerClient =
    options.workerClient ??
    (options.worker && !options.farParts && !options.roofFields
      ? createExteriorWorkerClient()
      : undefined);
  /** Keys whose worker build failed; they fall back to the main thread instead of retrying the worker. */
  const workerFallbacks = new Set<string>();
  const rockRetried = new Set<string>();
  const rockSkipped = new Set<string>();
  const entryKey = (pose: StationPose) =>
    `${pose.planId}@${pose.planRevision}:${pose.factionId ?? ""}:${homeStationName(pose.id) ?? ""}`;
  function ask() {
    if (asked || typeof given !== "function") return;
    kitFailed = false;
    asked = true;
    given()
      .catch((error: unknown) => {
        kitFailed = true;
        if (!pieces) arriving.clear();
        for (const [id, old] of entries) {
          if (!old.fromWorker || !old.upload?.data.hasCargoRooms) continue;
          old.dispose();
          entries.delete(id);
          failures.set(id, { key: old.key, retryAt: Infinity });
        }
        options.onError?.(error, true);
        wakeLoading();
        return {};
      })
      .then((set) => {
        if (disposed || kitFailed) return;
        if (pieces) failures.clear();
        // Stations built by the worker do not depend on main-thread pieces unless scenery failed to load.
        for (const [id, old] of entries) {
          if (old.fromWorker && !old.missingAssets) continue;
          old.dispose();
          entries.delete(id);
        }
        for (let i = left.length - 1; i >= 0; i--) {
          if (left[i]!.own.fromWorker && !left[i]!.own.missingAssets) continue;
          left.splice(i, 1)[0]!.own.dispose();
        }
        pieces = createStationPieces(set);
        wakeLoading();
      });
  }
  interface WorkerUpload {
    near: TransformNode;
    tilt: StationTilt;
    plan: StationPlan;
    furnish?: CompiledStation["furnish"];
    drift?: StationDrift;
    rock?: StationRockView;
    roofs: Map<string, Mesh>;
    panes: Map<string, { glow?: Mesh; clear?: Mesh }>;
    fullWalls: Mesh[];
    lightWalls: Mesh[];
    apart: Mesh[];
    halls: StationRoomView[];
    cargoQueued?: boolean;
    cargoQueue?: string[];
    cargoWork?: ReturnType<typeof stationRoomSteps>;
    cargoTilt?: Generator<void, void>;
    glow?: ReturnType<typeof createStationGlow>;
    light?: (open?: ReadonlySet<string>, alone?: StationRoomView) => void;
    bays?: Map<string, StationRoomView>;
    rooms?: Map<string, StationRoomView>;
    hangars?: Map<string, StationRoomView>;
    index: number;
    data: ExteriorNearResult;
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
    /** Built off-thread via `exterior-worker.ts`. */
    fromWorker?: boolean;
    /** Cancel callback for an in-flight worker request. */
    cancelWorker?: () => void;
    /** True while the worker has not yet delivered its `near` result. */
    workerPending?: boolean;
    /** Fallback requested after a worker error. */
    workerFallback?: boolean;
    /** True when the worker completed with missing exterior furnish GLBs (e.g. transient 503). */
    missingAssets?: boolean;
    /** True when the plan/assets failed permanently so `readyForEntry` never blocks on it. */
    failed?: boolean;
    /** Owned in-flight resources (rock builder, glow, roof print) released on early cancel/retire. */
    resources?: { dispose(): void }[];
    /** Stage 1 quick far mesh shown immediately on post-entry arrivals. */
    quickFar?: Mesh;
    quickCenter?: { x: number; y: number };
    quickRadius?: number;
    quickFade?: ReturnType<typeof createFadeIn>;
    quickRock?: StationRockView;
    quickRockStarted?: boolean;
    quickDrift?: StationDrift;
    quickNear?: TransformNode;
    quickTilt?: StationTilt;
    quickPlan?: StationPlan;
    quickFurnish?: CompiledStation["furnish"];
    /** Shared dock room maps so closed hangars can build before the worker finishes the shell. */
    rooms?: Map<string, StationRoomView>;
    bays?: Map<string, StationRoomView>;
    hangars?: Map<string, StationRoomView>;
    /** Pending Stage 1/2/3 worker payloads waiting for budgeted main-thread upload. */
    pendingQuickFar?: ExteriorQuickFarResult;
    pendingNear?: ExteriorNearResult;
    pendingFar?: ExteriorFarResult;
    upload?: WorkerUpload;
    /** True when built under the loading cover (no post-entry fade-in). */
    builtUnderCover?: boolean;
    /** Frame count spent waiting for post-entry shader warm-up before revealing `near`. */
    warmWaitFrames?: number;
    /** Where it was drawn last. */
    at?: { x: number; y: number };
    /** The shaders of its near and far version were asked for. */
    warmed?: boolean;
    shadersReady?: boolean;
    /** WebGPU pipelines were enqueued and settled before fade-in begins. */
    pipelinesEnqueued?: boolean;
    pipelinesReady?: boolean;
    pipelineWaitFrames?: number;
    pipelineWaitAt?: number;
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
    if (own.work || own.workerPending || own.upload) own.releaseParts?.();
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
  function warmEntry(key: string, own: Entry, atOnce: boolean) {
    if (own.warmed) return;
    own.warmed = true;
    void buildShadersAhead(
      own.root.getChildMeshes(),
      () => framePassed(scene),
      () => entries.get(key) === own && !own.root.isDisposed(),
      false,
      atOnce,
      atOnce ? () => "next" : () => rank,
    ).then(() => {
      if (entries.get(key) !== own || own.root.isDisposed()) return;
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
  function stepEntryPipelines(own: Entry): boolean {
    if (own.pipelinesReady) return true;
    const prewarm = getWebGPUPipelinePrewarm(scene);
    if (!prewarm?.supported) {
      own.pipelinesReady = true;
      return true;
    }
    const now = performance.now();
    own.pipelineWaitAt ??= now;
    own.pipelineWaitFrames = (own.pipelineWaitFrames ?? 0) + 1;
    const expired =
      own.pipelineWaitFrames >= PIPELINE_WAIT_FRAMES ||
      now - own.pipelineWaitAt >= PIPELINE_WAIT_MS;
    if (!own.shadersReady) {
      if (expired) {
        own.pipelinesReady = true;
        return true;
      }
      return false;
    }
    const meshes = own.root.getChildMeshes();
    if (!own.pipelinesEnqueued) {
      prewarm.enqueue(meshes, "planet-arrival");
      prewarm.enqueueShadowCasters(meshes, "planet-arrival");
      own.pipelinesEnqueued = true;
    }
    if (prewarm.ensureMeshReady(meshes, "planet-arrival") || expired) {
      own.pipelinesReady = true;
      return true;
    }
    return false;
  }
  function makeNamedPlan(plan: StationPlan, stationId: string): StationPlan {
    if (!plan.home) return plan;
    const name = homeStationName(stationId) ?? plan.name;
    return {
      ...plan,
      name,
      fixtures: plan.fixtures.map((f) =>
        f.text === STATION_NAME ? { ...f, text: name } : f,
      ),
    };
  }
  function workerEntry(pose: StationPose): Entry | undefined {
    const key = entryKey(pose);
    let found = entries.get(pose.id);
    if (found?.key === key) return found;
    const same = !found && twin(pose.id, key);
    if (same) return same;
    const doc = pinnedStationPlan(pose.planId, pose.planRevision);
    if (!doc) {
      if (pose.planRevision >= 1_000_000) return found;
      found?.dispose();
      const root = new TransformNode(`station-exterior:${pose.id}`, scene);
      opensForShip(root);
      found = {
        key,
        root,
        failed: true,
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
    found?.dispose();
    const plan = makeNamedPlan(doc.plan, pose.id);
    const root = new TransformNode(`station-exterior:${pose.id}`, scene);
    root.setEnabled(false);
    opensForShip(root);
    answersPing(root, "station");
    const near = new TransformNode("station-near", scene);
    near.parent = root;
    near.setEnabled(false);
    const tilt = createStationTilt();
    const resources: { dispose(): void }[] = [];
    const own: Entry = {
      key,
      root,
      fromWorker: true,
      workerPending: true,
      resources,
      quickNear: near,
      quickTilt: tilt,
      quickPlan: plan,
      quickFurnish: doc.furnish,
      rooms: new Map(),
      bays: new Map(),
      hangars: new Map(),
      glass: createGlassFade(options.glassFadeMs ?? GLASS_FADE_MS),
      roofs: createGlassFade(options.glassFadeMs ?? GLASS_FADE_MS),
      opened: new Set(),
      releaseParts() {
        this.cancelWorker?.();
        this.cancelWorker = undefined;
        for (const part of resources.splice(0)) part.dispose();
      },
      dispose() {
        this.crew?.dispose();
        this.releaseParts?.();
        this.built?.glow.dispose();
        if (!this.built) this.upload?.glow?.dispose();
        this.built?.print.dispose();
        this.quickFar?.dispose();
        this.quickFar = undefined;
        root.dispose();
        this.materials?.dispose();
      },
    };
    const exteriorFurnish = doc.furnish
      ? { outside: doc.furnish.outside, roofs: doc.furnish.roofs }
      : undefined;
    // Register entry before `start()` so synchronous callbacks (e.g. immediate onError) see `entries.get(pose.id) === own`.
    entries.set(pose.id, own);
    const cancel = workerClient!.start(
      {
        stationId: pose.id,
        planId: pose.planId,
        planRevision: pose.planRevision,
        factionId: pose.factionId,
        homeName: homeStationName(pose.id),
        paintSets: options.paintSets,
        plan,
        furnish: exteriorFurnish,
        roofFields: (options.roofFields ?? stationRoofFields)(plan),
        roofBatteries: stationRoofBatteries(plan),
        roofItems: stationRoofItems(plan),
      },
      {
        onQuickFar(data) {
          if (entries.get(pose.id) !== own || disposed) return;
          own.pendingQuickFar = data;
          wakeLoading();
        },
        onNear(data) {
          if (entries.get(pose.id) !== own || disposed) return;
          own.workerPending = false;
          if (data.missingFurnish?.length) {
            failedAsset(
              pose,
              data.missingFurnish,
              new Error(`Missing exterior furnish: ${data.missingFurnish[0]}`),
              false,
            );
            wakeLoading();
            return;
          }
          own.pendingNear = data;
          wakeLoading();
        },
        onFar(data) {
          if (entries.get(pose.id) !== own || disposed) return;
          own.pendingFar = { ...data };
          wakeLoading();
        },
        onAssetError(urls, message, kit) {
          if (entries.get(pose.id) !== own || disposed) return;
          own.workerPending = false;
          failedAsset(pose, urls, new Error(message), kit);
          wakeLoading();
        },
        onError(message) {
          if (entries.get(pose.id) !== own || disposed) return;
          console.warn("station exterior worker fallback", message);
          workerFallbacks.add(key);
          own.workerPending = false;
          own.workerFallback = true;
          ask();
          wakeLoading();
        },
      },
    );
    if (!cancel || own.workerFallback) {
      workerFallbacks.add(key);
      if (entries.get(pose.id) === own) entries.delete(pose.id);
      own.dispose();
      ask();
      return undefined;
    }
    own.cancelWorker = cancel;
    return own;
  }
  /** Lazily prepares `structure` and `dockRooms` for a worker-built exterior when a ship approaches glass, an open pad, or spawns inside a closed hangar. */
  function ensureDock(
    own: Entry,
    pose: StationPose,
    until = Infinity,
  ): ReturnType<typeof dockRooms> | undefined {
    if (own.dock) return own.dock;
    const near = own.built?.near ?? own.quickNear;
    const tilt = own.built?.tilt ?? own.quickTilt;
    const rooms = own.built?.rooms ?? own.rooms;
    const bays = own.built?.bays ?? own.bays;
    const hangarsMap = own.built?.hangars ?? own.hangars;
    if (!own.materials || !near || !tilt || !rooms || !bays || !hangarsMap)
      return undefined;
    ask();
    if (kitFailed || !pieces) return undefined;
    if (until !== Infinity && !planReady(pose, until)) return undefined;
    const structure = hostedStation({ ...pose, stationId: pose.id });
    if (!structure) return undefined;
    const ready = options.ready?.(structure) ?? true;
    if (options.failed?.(structure)) return undefined;
    if (!ready) return undefined;
    own.structure = structure;
    const dock = dockRooms(
      scene,
      own.root,
      structure,
      pieces,
      own.materials,
      near,
      tilt,
      {
        rooms,
        bays,
        hangars: hangarsMap,
      },
    );
    own.dock = dock;
    return dock;
  }
  /** Uploads Stage 0 (materials/rock), Stage 1 (quick far), Stage 2 (pre-packed near), and Stage 3 (exact far + joined) in small steps. */
  function stepWorkerUpload(
    pose: StationPose,
    own: Entry,
    until: number,
    cover: boolean,
    frameBudget?: { uploads: number },
  ): boolean {
    let changed = false;
    if (
      !cover &&
      until !== Infinity &&
      frameBudget &&
      (frameBudget.uploads >= 3 || performance.now() >= until)
    )
      return false;
    // Stage 0a: defer material/texture creation off Frame 0 onto its own budgeted step.
    if (!own.materials && (own.pendingQuickFar || own.pendingNear || cover)) {
      if (
        !cover &&
        until !== Infinity &&
        frameBudget &&
        frameBudget.uploads > 0
      )
        return false;
      const plan = own.quickPlan!;
      const mats = createStationMaterials(
        scene,
        plan,
        options.paintSets,
        pose.factionId,
      );
      fadeableMaterial(mats.solid);
      own.materials = mats;
      own.failing = createStationFailingLights(plan, {
        sag(shares, main, shown) {
          mats.sag(shares, main, shown, main);
          (own.built?.rock ?? own.quickRock)?.lamps(main);
          own.built?.glow.power(main);
        },
      });
      if (frameBudget) frameBudget.uploads = 3;
      if (!cover && until !== Infinity) return changed;
    }
    const materials = own.materials;
    if (!materials) return false;
    // Stage 0b: defer drift + rock worker startup off Frame 0 onto its own budgeted step.
    if (
      !own.quickRockStarted &&
      (own.pendingQuickFar || own.pendingNear || cover)
    ) {
      if (
        !cover &&
        until !== Infinity &&
        frameBudget &&
        frameBudget.uploads > 0
      )
        return false;
      own.quickRockStarted = true;
      own.quickDrift = createStationDrift(
        scene,
        own.quickNear!,
        own.quickFurnish,
      );
      own.quickRock = rockSkipped.has(own.key)
        ? undefined
        : createStationRock(
            scene,
            own.root,
            own.quickPlan!,
            own.quickDrift,
            own.resources!,
          );
      if (own.quickRock) {
        if (frameBudget) frameBudget.uploads = 3;
        if (!cover && until !== Infinity) return changed;
      }
    }
    // Stage 1: lightweight far silhouette so post-entry arrivals show something immediately.
    if (own.pendingQuickFar && !own.built) {
      const data = own.pendingQuickFar;
      own.pendingQuickFar = undefined;
      own.quickCenter = data.center;
      own.quickRadius = data.radius;
      if (data.worn) {
        materials.solid.specularIntensity = 0.35;
        materials.solid.metallicF0Factor = 0.4;
      }
      if (data.quickFar && !cover) {
        const mesh = createPrepackedStationMesh(
          "station-exterior:far:quick",
          scene,
          data.quickFar,
        );
        mesh.parent = own.root;
        mesh.material = materials.solid;
        setMeshRole(mesh, "remote");
        own.quickTilt!.addPrecomputed(mesh, data.quickFar.tiltEnds);
        mesh.setEnabled(true);
        own.quickFar = mesh;
        if (!cover && options.fadeInMs)
          own.quickFade = createFadeIn(() => [mesh], options.fadeInMs);
        if (frameBudget) frameBudget.uploads++;
        changed = true;
      }
      if (!cover && until !== Infinity) return changed;
    }
    // Stage 2: pre-packed near meshes uploaded in budgeted slices.
    if (own.pendingNear && !own.built) {
      if (!own.upload) {
        const data = own.pendingNear;
        if (data.worn) {
          materials.solid.specularIntensity = 0.35;
          materials.solid.metallicF0Factor = 0.4;
        }
        own.upload = {
          near: own.quickNear!,
          tilt: own.quickTilt!,
          plan: own.quickPlan!,
          furnish: own.quickFurnish,
          drift: own.quickDrift,
          rock: own.quickRock,
          roofs: new Map(),
          panes: new Map(),
          fullWalls: [],
          lightWalls: [],
          apart: [],
          halls: [],
          index: 0,
          data,
        };
      }
      const u = own.upload;
      let uploaded = 0;
      while (u.index < u.data.meshes.length) {
        const desc = u.data.meshes[u.index++]!;
        const mesh = createPrepackedStationMesh(desc.name, scene, desc.packed);
        mesh.parent = u.near;
        mesh.material =
          desc.material === "solid" ? materials.solid : materials.clear;
        setMeshRole(mesh, "remote");
        if (!desc.enabled) mesh.setEnabled(false);
        if (desc.material === "solid")
          u.tilt.addPrecomputed(mesh, desc.packed.tiltEnds);
        if (desc.tag === "roof" && desc.roomId) {
          u.roofs.set(desc.roomId, mesh);
          u.apart.push(mesh);
        } else if (desc.tag === "glass-clear" && desc.roomId) {
          const entryPane = u.panes.get(desc.roomId) ?? {};
          entryPane.clear = mesh;
          u.panes.set(desc.roomId, entryPane);
        } else if (desc.tag === "glass-glow" && desc.roomId) {
          const entryPane = u.panes.get(desc.roomId) ?? {};
          entryPane.glow = mesh;
          u.panes.set(desc.roomId, entryPane);
          u.apart.push(mesh);
        } else if (desc.tag === "pad-full") {
          if (desc.swapsWithLight) u.fullWalls.push(mesh);
        } else if (desc.tag === "pad-light") {
          u.lightWalls.push(mesh);
          u.apart.push(mesh);
        }
        uploaded++;
        const weight = desc.packed.indices.length > 30_000 ? 3 : 1;
        if (frameBudget) frameBudget.uploads += weight;
        if (
          !cover &&
          until !== Infinity &&
          ((frameBudget ? frameBudget.uploads : uploaded) >= 2 ||
            weight >= 3 ||
            performance.now() >= until)
        )
          return changed;
      }
      // After uploading the last mesh post-entry, let glow + roof-print run on the next frame.
      if (!cover && until !== Infinity && uploaded > 0) return changed;
      // Open cargo bays (only present on stations with `cargoBays`) build incrementally.
      if (u.data.hasCargoRooms) {
        if (kitFailed) {
          failedAsset(pose, [], undefined);
          return true;
        }
        ask();
        if (!pieces) return changed;
        if (!own.structure) {
          if (!cover && until !== Infinity && !planReady(pose, until))
            return changed;
          const structure = hostedStation({ ...pose, stationId: pose.id });
          if (!structure) return changed;
          const ready = options.ready?.(structure) ?? true;
          if (options.failed?.(structure)) {
            failedAsset(pose, [], undefined);
            return true;
          }
          if (!ready) return changed;
          own.structure = structure;
        }
        if (options.failed?.(own.structure)) {
          failedAsset(pose, [], undefined);
          return true;
        }
        if (!u.cargoQueued) {
          u.cargoQueued = true;
          u.cargoQueue = [...cargoRooms(own.structure)];
        }
        while (u.cargoWork || u.cargoTilt || u.cargoQueue?.length) {
          if (u.cargoTilt) {
            if (!stepUntil(u.cargoTilt, cover ? Infinity : until))
              return changed;
            u.cargoTilt = undefined;
          } else if (u.cargoWork) {
            const done = stepUntil(u.cargoWork, cover ? Infinity : until);
            if (!done) return changed;
            u.cargoWork = undefined;
            const room = done.value;
            if (room) {
              u.halls.push(room);
              u.cargoTilt = tiltRoom(u.tilt, room, materials);
            }
          } else if (u.cargoQueue?.length) {
            const id = u.cargoQueue.shift()!;
            u.cargoWork = stationRoomSteps(
              scene,
              u.near,
              own.structure!,
              id,
              pieces,
              materials,
              true,
            );
          }
          if (!cover && until !== Infinity && performance.now() >= until)
            return changed;
        }
      }
      // Finalize step A: create glow cards on their own frame post-entry so glow + roof print never share one frame.
      if (!u.glow) {
        if (
          !cover &&
          until !== Infinity &&
          frameBudget &&
          frameBudget.uploads > 0
        )
          return changed;
        const glow = createStationGlow(scene, own.root, options.glow);
        const roomCards = (room: StationRoomView) => [
          room.glow,
          ...room.sides.map(({ fullGlow }) => fullGlow),
        ];
        const shellCards = [
          ...u.data.shellCards,
          ...u.halls.flatMap(roomCards),
        ];
        const roofCards = u.data.roofCards;
        const bays = own.bays ?? new Map<string, StationRoomView>();
        const rooms = own.rooms ?? new Map<string, StationRoomView>();
        const hangars = own.hangars ?? new Map<string, StationRoomView>();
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
        u.glow = glow;
        u.light = light;
        u.bays = bays;
        u.rooms = rooms;
        u.hangars = hangars;
        if (frameBudget) frameBudget.uploads = 3;
        changed = true;
        if (!cover && until !== Infinity) return changed;
      }
      const glow = u.glow;
      const light = u.light!;
      const bays = u.bays!;
      const rooms = u.rooms!;
      const hangars = u.hangars!;
      // Finalize step B: create roof print and assemble BuiltExterior.
      if (
        !cover &&
        until !== Infinity &&
        frameBudget &&
        frameBudget.uploads > 0
      )
        return changed;
      const print = createStationRoofPrint(
        scene,
        u.near,
        u.plan,
        (deck) => stationDeckElevation(u.plan, deck),
        u.data.worn,
      );
      const apart = [
        ...u.apart,
        ...u.halls.flatMap(({ node }) =>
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
      let hiddenApart: { mesh: Mesh; layers: number }[] | undefined;
      let joined: Mesh | undefined;
      let measuring: Generator<unknown, Mesh | undefined> | undefined;
      let joining: Generator<unknown, Mesh | undefined> | undefined;
      if (u.data.hasCargoRooms && own.structure && pieces) {
        const structure = own.structure;
        const top = u.plan.deckPitchM - ROOF_DROP_M;
        const turn = (wing: string) => {
          const { origin, angleDeg } = u.plan.wings.find(
            ({ id }) => id === wing,
          )!;
          return { origin, angle: (angleDeg * Math.PI) / 180 };
        };
        // Measure child transforms in exact station-local space (zero root translation/rotation drift)
        // by temporarily detaching `u.near` from `own.root` while reading local-to-near matrices.
        const savedNearParent = u.near.parent;
        u.near.parent = null;
        let farMeshes: { mesh: Mesh; at: Matrix }[];
        try {
          u.near.computeWorldMatrix(true);
          farMeshes = u.near.getChildMeshes(false).flatMap((mesh) =>
            mesh instanceof Mesh &&
            mesh.material === materials.solid &&
            isShown(mesh, u.near)
              ? [
                  {
                    mesh,
                    at: mesh.computeWorldMatrix(true).clone(),
                  },
                ]
              : [],
          );
        } finally {
          u.near.parent = savedNearParent;
          u.near.computeWorldMatrix(true);
        }
        const farGen = stationFarView(
          {
            station: structure,
            meshes: farMeshes,
            roofs: stationRoofs(structure).map(({ room, rect }) => ({
              ...turn(room.wing),
              rect,
              z: structure.decks.get(room.deck)!.elevationM + top,
            })),
            paint: materials.paint,
          },
          function* (sink) {
            drawScenery(sink, pieces!, structure.furnish, true);
            yield;
            if (sink.lamps.length || u.data.worn)
              yield* sink.lightSteps(
                sink.lamps.map(({ at, watts, slot, row }) => ({
                  at,
                  watts,
                  color: materials.lampColor(slot, row),
                })),
                u.data.worn ? WORN_LIGHT : 1,
                false,
                u.data.worn,
              );
          },
          createStationGeometry,
        );
        measuring = (function* () {
          const geom = yield* farGen;
          if (!geom) return;
          const make = yield* geom.packSteps();
          const name = "station-exterior:far";
          const mesh = make(name + ":building", scene);
          if (!mesh) return;
          mesh.setEnabled(false);
          mesh.parent = own.root;
          mesh.material = materials.solid;
          setMeshRole(mesh, "remote");
          yield* u.tilt.addSteps(mesh);
          mesh.id = mesh.name = name;
          return mesh;
        })();
        if (apart.length > 1)
          joining = (function* () {
            const mesh = yield* joinedMesh(
              "station-exterior:joined",
              apart,
              u.near,
            );
            if (!mesh) return;
            mesh.setEnabled(false);
            mesh.parent = u.near;
            mesh.material = materials.solid;
            setMeshRole(mesh, "remote");
            yield* u.tilt.addSteps(mesh);
            return mesh;
          })();
      }
      const built: BuiltExterior = {
        near: u.near,
        print,
        glow,
        light,
        tilt: u.tilt,
        drift: u.drift,
        rock: u.rock,
        far: undefined as Mesh | undefined,
        measureFar(sliceMs: number) {
          if (this.far || !measuring) return !!this.far;
          const done = stepUntil(measuring, performance.now() + sliceMs);
          if (!done) return false;
          this.far = done.value;
          if (this.far) print.showFar(this.far);
          return true;
        },
        join(sliceMs: number) {
          if (!joining || joined) return true;
          const done = stepUntil(joining, performance.now() + sliceMs);
          if (!done) return false;
          joined = done.value;
          return true;
        },
        setJoined(mesh: Mesh | undefined) {
          joined = mesh;
        },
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
            for (const { mesh, layers } of hiddenApart!)
              mesh.layerMask = layers;
            hiddenApart = undefined;
          }
          joined.setEnabled(next);
          return true;
        },
        detail(pixelsPerMetre: number, entering: boolean) {
          if (!u.lightWalls.length) return false;
          const isLight = u.lightWalls[0]!.isEnabled(false);
          const next = !entering && pixelsPerMetre < (isLight ? 8 : 7);
          if (next === isLight) return false;
          for (const mesh of u.fullWalls) mesh.setEnabled(!next);
          for (const mesh of u.lightWalls) mesh.setEnabled(next);
          return true;
        },
        roofs: u.roofs,
        panes: u.panes,
        rooms,
        bays,
        hangars,
        dark: undefined,
        seen: new Set(),
        center: u.data.center,
        radius: u.data.radius,
      };
      own.built = built;
      own.builtUnderCover = cover;
      own.pendingNear = undefined;
      own.upload = undefined;
      if (cover) {
        if (own.quickFar) {
          u.tilt.remove(own.quickFar);
          own.quickFar.dispose();
        }
        own.quickFar = undefined;
        own.quickFade = undefined;
      } else {
        own.fade = createFadeIn(
          () => [
            ...u.near.getChildMeshes(),
            ...(own.built?.far ? [own.built.far] : []),
          ],
          options.fadeInMs,
        );
      }
      warmEntry(pose.id, own, cover);
      if (frameBudget) frameBudget.uploads = 3;
      changed = true;
      if (!cover && until !== Infinity) return changed;
    }
    // Stage 3: pre-packed exact far and joined meshes from the worker.
    if (own.built && own.pendingFar) {
      if (own.pendingFar.far && !own.built.far) {
        const packed = own.pendingFar.far;
        own.pendingFar.far = undefined;
        const mesh = createPrepackedStationMesh(
          "station-exterior:far",
          scene,
          packed,
        );
        mesh.setEnabled(false);
        mesh.parent = own.root;
        mesh.material = materials.solid;
        setMeshRole(mesh, "remote");
        own.built.tilt.addPrecomputed(mesh, packed.tiltEnds);
        own.built.far = mesh;
        own.built.print.showFar(mesh);
        if (frameBudget) frameBudget.uploads = 3;
        changed = true;
        if (!cover && until !== Infinity) return changed;
      }
      if (own.pendingFar.joined) {
        const packed = own.pendingFar.joined;
        own.pendingFar.joined = undefined;
        const mesh = createPrepackedStationMesh(
          "station-exterior:joined",
          scene,
          packed,
        );
        mesh.setEnabled(false);
        mesh.parent = own.built.near;
        mesh.material = materials.solid;
        setMeshRole(mesh, "remote");
        own.built.tilt.addPrecomputed(mesh, packed.tiltEnds);
        own.built.setJoined(mesh);
        if (frameBudget) frameBudget.uploads = 3;
        changed = true;
      }
      if (!own.pendingFar.far && !own.pendingFar.joined)
        own.pendingFar = undefined;
    }
    return changed;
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
        failed: true,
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
        rockSkipped.has(key),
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
  function handleRockFailure(
    pose: StationPose,
    rock: NonNullable<StationRockView>,
  ): boolean {
    const key = entryKey(pose);
    if (!rockRetried.has(key)) {
      rockRetried.add(key);
      failed(pose, new Error("Station rock unavailable"));
      return true;
    }
    rockSkipped.add(key);
    rock.giveUp();
    return false;
  }
  /** A required kit or furnish asset failed to download: never show a partial station and never block entry; retry once lateFiles recovers via `askAgain`. */
  function failedAsset(
    pose: StationPose,
    urls: readonly string[],
    error?: unknown,
    kit?: boolean,
  ) {
    entries.get(pose.id)?.dispose();
    entries.delete(pose.id);
    arriving.delete(pose.id);
    failures.set(pose.id, { key: entryKey(pose), retryAt: Infinity });
    for (const url of urls) lateFiles.ask(url, () => api.askAgain());
    if (kit && error) options.onError?.(error, true);
  }
  function dockReadyForEntry(pose: StationPose, own: Entry): boolean {
    const hangar = hangars.get(pose.id);
    const open = openRoofs.get(pose.id);
    if (!hangar && !open?.size) return true;
    if (kitFailed) return true;
    const structure =
      own.structure ?? hostedStation({ ...pose, stationId: pose.id });
    if (structure && options.failed?.(structure)) return true;
    if (hangar) {
      return !!own.built?.hangars.get(hangar.room)?.node.isEnabled(false);
    }
    if (open?.size) {
      if (!own.built) return false;
      for (const room of open) {
        if (own.built.roofs.has(room) && !own.opened.has(room)) return false;
      }
    }
    return true;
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
    own: Entry,
    pose: StationPose,
    at: StationPoint,
    until = Infinity,
  ) {
    const { root, materials, built, glass } = own;
    if (!materials || !built) return false;
    if (!built.panes.size) return false;
    const dock = own.dock ?? ensureDock(own, pose, until);
    const structure = own.structure;
    if (!structure || !dock) return false;
    const next = roomsSeenFromSpace(structure, at),
      { seen, rooms, panes } = built;
    if (next.size === seen.size && [...next].every((id) => seen.has(id)))
      return false;
    for (const id of next) if (!dock.ready("glass", id, until)) return false;
    built.seen = next;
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
    pose: StationPose,
    built: BuiltExterior,
    hangar: StationHangarSeen | undefined,
  ) {
    const { hangars: rooms } = built;
    if (hangar)
      (own.dock ?? ensureDock(own, pose))?.ready("hangar", hangar.room);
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
  const useWorkerFor = (pose: StationPose) =>
    !!workerClient?.available &&
    !workerFallbacks.has(entryKey(pose)) &&
    !entries.get(pose.id)?.workerFallback;
  // A slow shader compile can leave seconds between covered draws. Let the
  // worker uploads and fallback iterators advance between them. Only update() may show the result.
  let loading: readonly StationPose[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  function stopLoading() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    loading = [];
  }
  function wakeLoading() {
    if (!loading.length || disposed || scene.isDisposed) return;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(loadSlice, 0);
  }
  function loadSlice() {
    timer = undefined;
    if (disposed || scene.isDisposed) return;
    workerClient?.checkStalls();
    const until = performance.now() + ENTRY_SLICE_MS;
    let waiting = false;
    for (const pose of loading) {
      if (blocked(pose)) continue;
      if (performance.now() >= until) {
        waiting = true;
        break;
      }
      try {
        const existing = entries.get(pose.id);
        if (existing?.workerFallback) {
          workerFallbacks.add(existing.key);
          existing.dispose();
          entries.delete(pose.id);
          ask();
        }
        if (useWorkerFor(pose)) {
          const own = workerEntry(pose);
          if (own) {
            if (own.failed) continue;
            if (!hangars.get(pose.id)?.alone) own.root.setEnabled(false);
            stepWorkerUpload(pose, own, Infinity, true);
            if (entries.get(pose.id) !== own) continue;
            const failedRock = own.built?.rock ?? own.quickRock;
            if (failedRock?.failed && handleRockFailure(pose, failedRock)) {
              continue;
            }
            if (own.built && !own.warmed) warmEntry(pose.id, own, true);
            const hangar = hangars.get(pose.id);
            const open = openRoofs.get(pose.id);
            if ((hangar || open?.size) && !kitFailed) {
              ask();
              if (pieces) {
                const dock = own.dock ?? ensureDock(own, pose);
                if (dock && hangar) dock.ready("hangar", hangar.room);
                if (dock && own.built && open?.size) {
                  for (const room of open) {
                    if (
                      own.built.roofs.has(room) &&
                      !cargoRooms(own.structure!).has(room)
                    )
                      dock.ready("bay", room);
                  }
                }
              }
            }
            if (
              own.workerPending ||
              own.pendingNear ||
              own.upload ||
              own.pendingFar ||
              !own.built ||
              (own.built.rock && !own.built.rock.ready) ||
              !dockReadyForEntry(pose, own)
            )
              waiting = true;
            continue;
          }
          if (useWorkerFor(pose)) {
            if (!entries.get(pose.id)?.failed) waiting = true;
            continue;
          }
        }
        if (kitFailed) continue;
        ask();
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
        if (!own.work) {
          if (
            own.built?.rock?.failed &&
            handleRockFailure(pose, own.built.rock)
          ) {
            continue;
          }
          if (own.built?.rock && !own.built.rock.ready) waiting = true;
          continue;
        }
        own.root.setEnabled(false);
        if (performance.now() < until && !build(pose, own, until)) continue;
        if (own.work || (own.built?.rock && !own.built.rock.ready))
          waiting = true;
      } catch (error) {
        failed(pose, error);
      }
    }
    // Back off when only a download or worker reply can make progress.
    if (waiting)
      timer = setTimeout(loadSlice, performance.now() < until ? 32 : 0);
  }
  const api = {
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
      if (
        loading.some(
          (pose) =>
            !useWorkerFor(pose) ||
            hangars.has(pose.id) ||
            !!openRoofs.get(pose.id)?.size,
        )
      )
        ask();
      if (
        timer === undefined &&
        loading.some((pose) => {
          if (blocked(pose)) return false;
          if (!useWorkerFor(pose) && kitFailed) return false;
          const own = entries.get(pose.id);
          return (
            !own ||
            own.key !== entryKey(pose) ||
            !!own.work ||
            !!own.workerPending ||
            !!own.pendingNear ||
            !!own.upload ||
            !!own.pendingFar ||
            (!!own.built?.rock && !own.built.rock.ready) ||
            !dockReadyForEntry(pose, own)
          );
        })
      )
        timer = setTimeout(loadSlice, 0);
    },
    readyForEntry(enteredAtMs: number | undefined, nowMs: number) {
      workerClient?.checkStalls();
      return (
        (enteredAtMs !== undefined && nowMs - enteredAtMs >= 4000) ||
        loading.every((pose) => {
          if (blocked(pose)) return true;
          if (!useWorkerFor(pose) && kitFailed) return true;
          const own = entries.get(pose.id);
          return (
            own?.key === entryKey(pose) &&
            !own.work &&
            !own.workerPending &&
            !own.pendingNear &&
            !own.upload &&
            !own.pendingFar &&
            (!own.built?.rock || own.built.rock.ready) &&
            (!own.built || own.shown) &&
            dockReadyForEntry(pose, own)
          );
        })
      );
    },
    stopLoading,
    /** The same entries become visible only when normal station rows arrive. */
    prepare(poses: readonly StationPose[], until: number) {
      workerClient?.checkStalls();
      if (!poses.length) return true;
      for (const pose of poses) {
        if (UNDRAWN_PLANS.has(pose.planId)) continue;
        if (blocked(pose)) continue;
        const cached = entries.get(pose.id);
        if (cached?.shown) continue;
        if (performance.now() >= until) return false;
        const key = pose.id;
        arriving.add(key);
        if (useWorkerFor(pose)) {
          const own = workerEntry(pose);
          if (!own || own.failed) continue;
          own.root.setEnabled(false);
          stepWorkerUpload(pose, own, until, false);
          if (!own.built) return false;
          warmEntry(key, own, true);
          stepEntryPipelines(own);
          if (performance.now() >= until) return false;
          continue;
        }
        ask();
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
        warmEntry(key, own, true);
        stepEntryPipelines(own);
        if (performance.now() >= until) return false;
      }
      return poses.every(
        (p) =>
          UNDRAWN_PLANS.has(p.planId) ||
          entries.get(p.id)?.failed ||
          entries.get(p.id)?.shown ||
          (entries.get(p.id)?.shadersReady &&
            (!getWebGPUPipelinePrewarm(scene)?.supported ||
              entries.get(p.id)?.pipelinesReady)),
      );
    },
    /** Under a landing pad: `undefined` when no ship goes down or up in view. */
    setHangar(stationId: string, hangar: StationHangarSeen | undefined) {
      if (hangar) {
        hangars.set(stationId, hangar);
        ask();
        wakeLoading();
      } else hangars.delete(stationId);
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
      if (
        stations.length &&
        opened &&
        (!workerClient?.available || stations.some((p) => !useWorkerFor(p)))
      )
        ask();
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
      const uploadUntil = opened
        ? performance.now() + UPLOAD_SLICE_MS
        : Infinity;
      // Together with the walls, not after them (non-worker path only).
      if (
        opened &&
        asked &&
        !kitFailed &&
        !pieces &&
        options.ready &&
        !workerClient?.available
      )
        for (const pose of stations) {
          if (UNDRAWN_PLANS.has(pose.planId)) continue;
          if (until !== Infinity && !planReady(pose, until)) break;
          const structure = hostedStation({ ...pose, stationId: pose.id });
          if (structure) options.ready(structure);
        }
      for (const [id, old] of entries)
        if (!kept.has(id)) {
          if (!old.shown && (old.warmed || old.work || old.workerPending))
            retire(old);
          else leave(id, old, hidden);
          entries.delete(id);
          changed = true;
        }
      if (go(origin, hidden)) changed = true;
      while (left[0] && performance.now() - left[0].at > TWIN_MS)
        retire(left.shift()!.own);
      if (retiring.length) release(Math.min(until, performance.now() + 1));
      workerClient?.checkStalls();
      // An ordinary visibility row can arrive after the jump clock clears,
      // or just before charge. A live exterior still has to share the frame.
      if (opened && !kitFailed && (travelling || options.fadeInMs))
        for (const pose of stations)
          if (!entries.get(pose.id)?.built && !UNDRAWN_PLANS.has(pose.planId))
            arriving.add(pose.id);
      let activePostEntryBuilds = 0;
      const frameBudget = { uploads: 0 };
      for (const pose of stations) {
        // The generators of a wild gate are drawn by the gate itself.
        if (UNDRAWN_PLANS.has(pose.planId)) continue;
        if (blocked(pose) || (!useWorkerFor(pose) && kitFailed)) {
          arriving.delete(pose.id);
          continue;
        }
        const currentEntry = entries.get(pose.id);
        const currentRock =
          currentEntry?.built?.rock ?? currentEntry?.quickRock;
        if (currentRock?.failed) {
          changed = true;
          if (handleRockFailure(pose, currentRock)) continue;
        }
        const inside = pose.id === insideId;
        // If a worker entry requested fallback, clear it so the main-thread path builds it.
        if (currentEntry?.workerFallback) {
          workerFallbacks.add(currentEntry.key);
          currentEntry.dispose();
          entries.delete(pose.id);
          ask();
        }
        // A closed hangar is the player's room. As before, finish that
        // room here rather than in one long frame after opening.
        if (!opened && !hangars.get(pose.id)?.alone) {
          const own = entries.get(pose.id);
          if (!own || own.key !== entryKey(pose)) continue;
          if (own.fromWorker) {
            try {
              if (stepWorkerUpload(pose, own, Infinity, true)) changed = true;
            } catch (error) {
              failed(pose, error);
              continue;
            }
            if (entries.get(pose.id) !== own) continue;
            const activeRock = own.built?.rock ?? own.quickRock;
            if (activeRock?.failed) {
              changed = true;
              if (handleRockFailure(pose, activeRock)) continue;
            }
            if (
              own.workerPending ||
              own.pendingNear ||
              own.upload ||
              own.pendingFar ||
              !own.built ||
              (own.built.rock && !own.built.rock.ready)
            )
              continue;
          } else if (own.work || (own.built?.rock && !own.built.rock.ready)) {
            continue;
          }
        }
        let own: Entry | undefined;
        if (useWorkerFor(pose)) {
          own = workerEntry(pose);
          if (own) {
            try {
              if (
                stepWorkerUpload(pose, own, uploadUntil, !opened, frameBudget)
              )
                changed = true;
            } catch (error) {
              failed(pose, error);
              continue;
            }
            if (entries.get(pose.id) !== own) continue;
            const activeRock = own.built?.rock ?? own.quickRock;
            if (activeRock?.failed) {
              changed = true;
              if (handleRockFailure(pose, activeRock)) continue;
            }
          } else if (useWorkerFor(pose)) {
            continue;
          }
        }
        if (!own) {
          if (kitFailed) {
            arriving.delete(pose.id);
            continue;
          }
          if (!pieces) {
            ask();
            continue;
          }
          const sliced =
            opened && arriving.has(pose.id) && !inside && !hangars.has(pose.id);
          if (sliced && performance.now() >= until) continue;
          own = entry(pose, pieces, sliced ? until : Infinity);
          if (!own) continue;
          // Nobody sees it from inside or from afar, so there it may take its time.
          const slow =
            opened &&
            (inside ||
              Math.hypot(pose.x - viewer.x, pose.y - viewer.y) > FAR_AWAY_M);
          if (
            own.work &&
            (!sliced || performance.now() < until) &&
            !build(
              pose,
              own,
              !opened
                ? Infinity
                : sliced
                  ? until
                  : slow
                    ? performance.now() + slice
                    : Infinity,
            )
          )
            continue;
        }
        if (own.built) arriving.delete(pose.id);
        if (
          opened &&
          !hidden &&
          !inside &&
          (own.work || own.workerPending || own.pendingNear || own.upload)
        )
          activePostEntryBuilds++;
        const { root, built } = own;
        // Post-entry: while `quickFar` holds the view and shaders are warming, wait briefly unless a bay is opening.
        const waitingShaders =
          opened &&
          !own.builtUnderCover &&
          !!options.fadeInMs &&
          !!own.quickFar &&
          !openRoofs.get(pose.id)?.size &&
          !!built &&
          !own.shown &&
          own.fromWorker &&
          !own.shadersReady &&
          (own.warmWaitFrames ?? 0) < 20;
        if (waitingShaders) own.warmWaitFrames = (own.warmWaitFrames ?? 0) + 1;
        // On WebGPU after the loading cover opens, when a visible stand-in
        // (`quickFar` or a visible `quickRock`) already holds the view, wait
        // briefly for the finished exterior's shaders and pipelines before
        // revealing `near` / starting fade-in (bounded by 1.5 s and 90 frames).
        // Without a visible stand-in, enqueue prewarm asynchronously but reveal
        // immediately so the station is never empty. Under the cover (!opened),
        // #2972/#2978 entry readiness and first-view prewarm handle it directly;
        // once shown, never hide again.
        const prewarm = getWebGPUPipelinePrewarm(scene);
        const rockReady = !built?.rock || built.rock.ready;
        const hasStandIn =
          (!!own.quickFar &&
            !own.quickFar.isDisposed() &&
            own.quickFar.isEnabled(false)) ||
          !!own.quickRock?.visible;
        const needsArrivalPipelines =
          !!built &&
          !own.shown &&
          !own.builtUnderCover &&
          !inside &&
          !hidden &&
          opened &&
          !openRoofs.get(pose.id)?.size &&
          !hangars.get(pose.id)?.alone &&
          !!prewarm?.supported &&
          !own.pipelinesReady;
        if (needsArrivalPipelines && rockReady) {
          if (!own.warmed) warmEntry(pose.id, own, false);
          if (hasStandIn) stepEntryPipelines(own);
        }
        const waitingPipelines =
          needsArrivalPipelines && hasStandIn && !own.pipelinesReady;
        if (!built || waitingShaders || waitingPipelines) {
          const hangar = hangars.get(pose.id);
          if (hangar?.alone && !inside && !hidden && own.fromWorker) {
            const x = pose.x - origin.x,
              y = hangar.liftM,
              z = -(pose.y - origin.y);
            if (!root.position.equalsToFloats(x, y, z))
              root.position.set(x, y, z);
            if (root.rotation.y !== pose.heading)
              root.rotation.y = pose.heading;
            (own.at ??= { x: 0, y: 0 }).x = pose.x;
            own.at.y = pose.y;
            if (!own.materials) {
              try {
                if (stepWorkerUpload(pose, own, Infinity, true)) changed = true;
              } catch (error) {
                failed(pose, error);
                continue;
              }
              if (entries.get(pose.id) !== own) continue;
            }
            const dock = own.dock ?? ensureDock(own, pose);
            dock?.ready("hangar", hangar.room);
            const hangarRoom = own.hangars?.get(hangar.room);
            if (hangarRoom) {
              if (!root.isEnabled(false)) {
                root.setEnabled(true);
                changed = true;
              }
              if (own.quickNear?.isEnabled(false)) {
                own.quickNear.setEnabled(false);
                changed = true;
              }
              if (own.quickFar?.isEnabled(false)) {
                own.quickFar.setEnabled(false);
                changed = true;
              }
              if (own.quickRock?.show({ far: false, hidden: true }))
                changed = true;
              for (const [id, { node }] of own.hangars!)
                if (node.isEnabled(false) !== (id === hangar.room)) {
                  node.setEnabled(id === hangar.room);
                  changed = true;
                }
            }
            continue;
          }
          const hasQuick =
            opened && !inside && !hidden && (!!own.quickFar || !!own.quickRock);
          if (root.isEnabled(false) !== hasQuick) {
            root.setEnabled(hasQuick);
            changed = true;
          }
          if (hasQuick) {
            const x = pose.x - origin.x,
              y = hangar?.liftM ?? 0,
              z = -(pose.y - origin.y);
            if (!root.position.equalsToFloats(x, y, z))
              root.position.set(x, y, z);
            if (root.rotation.y !== pose.heading)
              root.rotation.y = pose.heading;
            (own.at ??= { x: 0, y: 0 }).x = pose.x;
            own.at.y = pose.y;
            if (own.quickFade?.(performance.now())) changed = true;
            if (own.quickRock?.show({ far: true, hidden: false }))
              changed = true;
            if (own.quickTilt?.update(lean, performance.now())) changed = true;
            if (own.failing?.update(nowMs, still)) changed = true;
          }
          continue;
        }
        const known = !!own.shown;
        const away = inside || hidden;
        if (root.isEnabled(false) === away) {
          root.setEnabled(!away);
          changed = true;
        }
        if (inside || !opened) own.fade?.(Infinity);
        if (inside) continue;
        if (!known && !hidden) changed = own.shown = true;
        if ((quiet || !opened) && !own.warmed) warmEntry(pose.id, own, !opened);
        if (hidden) continue;
        const hangar = hangars.get(pose.id);
        const x = pose.x - origin.x,
          y = hangar?.liftM ?? 0,
          z = -(pose.y - origin.y);
        if (!root.position.equalsToFloats(x, y, z)) root.position.set(x, y, z);
        if (root.rotation.y !== pose.heading) root.rotation.y = pose.heading;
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
        if (showHangar(pose.id, own, pose, built, hangar)) changed = true;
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
        const lookUntil =
          own.fromWorker && opened && options.fadeInMs
            ? performance.now() + 2
            : Infinity;
        if (
          !far &&
          lookIn(own, pose, [vx * c + vy * s, vy * c - vx * s], lookUntil)
        )
          changed = true;
        // A station that has just come into view (or is still under the loading cover) starts as it is.
        let changing = own.glass.step(
          known && opened ? performance.now() : Infinity,
        );
        if (changing) changed = true;
        if (built.glow.sync()) changed = true;
        const open = openRoofs.get(pose.id),
          { print } = built;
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
          if (off) {
            const dock = own.dock ?? ensureDock(own, pose);
            if (!dock) continue;
            if (!cargoRooms(own.structure!).has(room)) dock.ready("bay", room);
          }
          if (off) own.opened.add(room);
          else own.opened.delete(room);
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
              near: (shown) => built.bays.get(room)?.node.setEnabled(shown),
            },
            off,
            // Only now: building the room may have taken a while.
            performance.now(),
          );
          root.computeWorldMatrix(true);
          changed = turned = true;
        }
        if (own.roofs.step(known && opened ? performance.now() : Infinity))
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
        const fading = !!own.fade?.(performance.now());
        if (fading) changed = true;
        const fadeDone =
          !fading ||
          (built.far?.isEnabled(false)
            ? built.far.visibility >= 0.996
            : (built.near.getChildMeshes()[0]?.visibility ?? 1) >= 0.996);
        if (!fadeDone) {
          // Keep the Stage 1 backdrop solid until the near/far stipple finishes so shared pixels never go blank.
          if (own.quickFar) own.quickFar.visibility = 1;
        } else {
          if (own.quickFar) {
            built.tilt.remove(own.quickFar);
            own.quickFar.dispose();
            own.quickFar = undefined;
            own.quickFade = undefined;
            changed = true;
          }
          if (!fading && !travelling && !arriving.size && !own.pendingFar) {
            const slice = own.fromWorker ? UPLOAD_SLICE_MS : BUILD_SLICE_MS;
            if (built.far) built.join(slice);
            else built.measureFar(slice);
          }
        }
      }
      setStationBuildingCount(
        scene,
        !opened || hidden ? 0 : activePostEntryBuilds,
      );
      return changed;
    },
    /** Bays whose roof is taken off, for a ship that is flying in. */
    setOpenRoofs(
      stationId: string,
      rooms: ReadonlySet<string>,
      approach?: string,
    ) {
      if (approach) entries.get(stationId)?.dock?.prepare(approach);
      if (rooms.size || approach) {
        ask();
        wakeLoading();
      }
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
    assembling: (id: string) => {
      const own = entries.get(id);
      return (
        (kitFailed && !own?.fromWorker) ||
        failures.has(id) ||
        arriving.has(id) ||
        (!!own &&
          !own.failed &&
          (!own.built ||
            !!own.pendingFar ||
            (!!own.fromWorker && !own.builtUnderCover && !own.shown)))
      );
    },
    /** For parts on the outside: station frame, metres. */
    root: (stationId: string) => entries.get(stationId)?.root,
    /** Pieces that were missing are here: asks for all of them again. */
    askAgain() {
      workerFallbacks.clear();
      failures.clear();
      // Rebuild any worker entry that previously completed with missing exterior furnish GLBs.
      for (const [id, old] of entries) {
        if (!old.fromWorker || !old.missingAssets) continue;
        old.dispose();
        entries.delete(id);
      }
      for (let i = left.length - 1; i >= 0; i--) {
        if (!left[i]!.own.fromWorker || !left[i]!.own.missingAssets) continue;
        left.splice(i, 1)[0]!.own.dispose();
      }
      if (!pieces && !kitFailed) return;
      asked = false;
      ask();
    },
    dispose() {
      disposed = true;
      stopLoading();
      workerFallbacks.clear();
      rockRetried.clear();
      rockSkipped.clear();
      setStationBuildingCount(scene, 0);
      workerClient?.dispose();
      for (const old of entries.values()) old.dispose();
      for (const { own } of left) own.dispose();
      for (const { own } of retiring) own.dispose();
      compiling.clear();
      for (const { own } of going.values()) own.dispose();
      entries.clear();
      going.clear();
    },
  };
  return api;
}
