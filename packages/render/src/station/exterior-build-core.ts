/**
 * Pure, dependency-free station exterior builder for `exterior-worker.ts`.
 * Imports ZERO `@babylonjs/core` modules and ZERO station/furnish/service/arsenal JSONs:
 * the main thread sends the active `plan`, exterior-only `furnish` (`outside`, `roofs`),
 * and precomputed `roofFields` / `roofBatteries` / `roofItems` in `ExteriorWorkerRequest`.
 */
import {
  STATION_NAME,
  type StationPlan,
  type StationPoint,
  type StationRect,
} from "@sidereal/content/station-plan-rules";
import type { StationFurnish } from "@sidereal/content/station-furnish";
import {
  compileStationShell,
  rectsWithout,
  type CompiledStation,
  type CompiledStationRoom,
  type StationWall,
} from "@sidereal/sim/station-structure-core";
import type { StationKitPaint } from "../station-kit/paints";
import { finishSteps } from "../steps";
import {
  createStationGeometryCore as createStationGeometry,
  joinPackedMeshes,
  OUTSIDE_PART_M,
  type PackedStationMesh,
  type StationGeometryCore as StationGeometry,
  type StationSink,
} from "./geometry-core";
import {
  buildQuickStationFar,
  stationFarView,
  type PackedFarMesh,
} from "./far-view";
import { stationFronts } from "./facades";
import { stationGlowCards } from "./glow-cards-core";
import { ROOF_DROP_M, stationRoomStyle, stationSeed } from "./layout";
import { approachFront, padRooms } from "./pad-fronts";
import {
  buildStationPaintTables,
  STATION_OUTSIDE_ROW,
  stationWingRow,
} from "./paint-tables-core";
import type { StationPieceSet } from "./pieces";
import { drawScenery, WORN_LIGHT } from "./scenery-draw";

/** Top of an outside strut platform (`STATION_ARM_TOP_M` in `@sidereal/content/station-services`). */
const ARM_TOP_M = 1.9;

export interface StationRoof {
  room: CompiledStationRoom;
  /** Wing frame. A room partly under another one has several. */
  rect: StationRect;
}

/** A name painted on a roof: its middle in the wing frame, metres. */
export interface StationRoofField {
  room: string;
  at: StationPoint;
  width: number;
  depth: number;
}

export interface StationRoofItem extends StationRoofField {
  /** Ship component catalogue id. */
  component: string;
  quarterTurns: number;
}

/** Exterior-only subset of `StationFurnish` needed to build a station's outside. */
export type StationExteriorFurnish = Pick<StationFurnish, "outside" | "roofs">;

/** Only the exact joint polygon can sit flush with both wing decks. */
export function drawJointRoofs(
  station: CompiledStation,
  shell: StationSink,
  top: number,
) {
  for (const { id, deck, polygon } of station.rooms.values()) {
    if (!id.startsWith("joint:")) continue;
    const [x, y] = [0, 1].map(
        (i) => polygon.reduce((sum, p) => sum + p[i]!, 0) / polygon.length,
      ) as [number, number],
      z = station.decks.get(deck)!.elevationM + top;
    shell.plate("metal", polygon, z, 0.3);
    // The wider flashing closes the little gaps under angled cornices. Keep
    // it below even the recessed seams of the neighbouring roof sheets.
    shell.plate(
      "metal",
      polygon.map(([px, py]) => {
        const far = 1 + 0.3 / Math.max(0.3, Math.hypot(px - x, py - y));
        return [x + (px - x) * far, y + (py - y) * far];
      }),
      z - 0.06,
      0.3,
    );
  }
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
export const cargoRooms = ({ plan }: CompiledStation) =>
  new Set(
    (plan.cargoBays ?? []).flatMap(({ berth }) =>
      plan.berths.filter(({ id }) => id === berth).map(({ room }) => room),
    ),
  );

export interface ExteriorMeshDescriptor {
  name: string;
  material: "solid" | "clear";
  enabled: boolean;
  /** Role in `BuiltExterior` collections. */
  tag:
    | "shell"
    | "scenery"
    | "pad-full"
    | "pad-light"
    | "roof"
    | "glass-glow"
    | "glass-clear";
  roomId?: string;
  /** True when `pad-full` has a matching `pad-light` mesh to swap with. */
  swapsWithLight?: boolean;
  packed: PackedStationMesh;
}

export interface ExteriorQuickFarResult {
  quickFar?: PackedStationMesh;
  center: { x: number; y: number };
  radius: number;
  worn: boolean;
}

export interface ExteriorNearResult {
  meshes: ExteriorMeshDescriptor[];
  shellCards: Float32Array[];
  roofCards: [string, Float32Array][];
  center: { x: number; y: number };
  radius: number;
  worn: boolean;
  hasCargoRooms: boolean;
  /** Outside furnish GLB URLs that failed to load (e.g. transient 503) so `askAgain` can retry. */
  missingFurnish?: string[];
}

export interface ExteriorFarResult {
  far?: PackedStationMesh;
  joined?: PackedStationMesh;
}

export interface ExteriorWorkerRequest {
  id: number;
  stationId: string;
  planId: string;
  planRevision: number;
  factionId?: string;
  homeName?: string;
  paintSets?: readonly StationKitPaint[];
  /** Plan sent directly from the main thread so the worker bundles zero station JSONs. */
  plan: StationPlan;
  /** Exterior-only subset (`outside`, `roofs`) of station furnishing. */
  furnish?: StationExteriorFurnish;
  /** Precomputed roof sign fields, batteries, and roof service items (including `baseRevision` inheritance). */
  roofFields: readonly StationRoofField[];
  roofBatteries: readonly StationRoofField[];
  roofItems: readonly StationRoofItem[];
}

export type ExteriorWorkerMessage =
  | { kind: "progress"; id: number }
  | { kind: "quickFar"; id: number; data: ExteriorQuickFarResult }
  | { kind: "near"; id: number; data: ExteriorNearResult }
  | { kind: "far"; id: number; data: ExteriorFarResult }
  | {
      kind: "assetError";
      id: number;
      urls: readonly string[];
      message: string;
      kit?: boolean;
    }
  | { kind: "error"; id: number; message: string };

/** Compiles a station shell in the worker directly from the request payload (zero bundled plans). */
export function compileForWorkerCore(
  req: Pick<ExteriorWorkerRequest, "plan" | "furnish" | "homeName">,
): CompiledStation {
  const furnish = req.furnish
    ? ({
        schema: "sidereal.station-furnish/1",
        plan: req.plan.id,
        revision: req.plan.revision,
        rooms: {},
        ...req.furnish,
      } as StationFurnish)
    : undefined;
  let station = compileStationShell(req.plan, furnish, false);
  if (station.plan.home && req.homeName) {
    const name = req.homeName;
    station = {
      ...station,
      plan: {
        ...station.plan,
        name,
        fixtures: station.plan.fixtures.map((f) =>
          f.text === STATION_NAME ? { ...f, text: name } : f,
        ),
      },
    };
  }
  return station;
}

export function stationCenterAndRadius(station: CompiledStation) {
  const all = [...station.rooms.values()].flatMap(({ polygon }) => polygon),
    xs = all.map((p) => p[0]),
    ys = all.map((p) => p[1]);
  const center = {
    x: (Math.min(...xs) + Math.max(...xs)) / 2,
    y: (Math.min(...ys) + Math.max(...ys)) / 2,
  };
  const radius = Math.max(
    ...all.map(([x, y]) => Math.hypot(x - center.x, y - center.y)),
  );
  return { center, radius };
}

/** Stage 1: fast plan-derived far silhouette (< 2 ms). */
export function buildExteriorQuickFar(
  station: CompiledStation,
): ExteriorQuickFarResult {
  const { plan } = station;
  const worn = !!station.furnish?.outside;
  const top = plan.deckPitchM - ROOF_DROP_M;
  const roofs = stationRoofs(station).map(({ room, rect }) => ({
    wing: room.wing,
    rect,
    z: station.decks.get(room.deck)!.elevationM + top,
    glass: room.roof === "glass",
    bay: !!bayUnderRoof(station, room),
  }));
  const quickFar = buildQuickStationFar(
    station,
    roofs,
    worn ? WORN_LIGHT : 1,
    worn,
  );
  return {
    quickFar,
    ...stationCenterAndRadius(station),
    worn,
  };
}

/**
 * Stage 2 & Stage 3: stamps, lights, packs, tilt-sorts every exterior mesh,
 * computes glow cards, and (when there are no open cargo bays) also computes
 * the exact measured far mesh and joined mesh off the main thread.
 */
export function buildExteriorPackedCore(
  station: CompiledStation,
  pieces: StationPieceSet,
  options: {
    paintSets?: readonly StationKitPaint[];
    factionId?: string;
    roofFields: readonly StationRoofField[];
    roofBatteries: readonly StationRoofField[];
    roofItems: readonly StationRoofItem[];
    farParts?: (sink: StationSink, plan: StationPlan) => void;
    onNear?: (near: ExteriorNearResult) => void;
    onProgress?: () => void;
  },
): { near: ExteriorNearResult; far: ExteriorFarResult } {
  const { plan } = station;
  const tables = buildStationPaintTables(
    plan,
    options.paintSets,
    options.factionId,
  );
  const fields = options.roofFields;
  const worn = !!station.furnish?.outside;
  const lit = (geometry: StationGeometry, lamps = geometry.lamps) => {
    if (lamps.length || worn)
      geometry.light(
        lamps.map(({ at, watts, slot, row }) => ({
          at,
          watts,
          color: tables.lampColor(slot, row),
        })),
        worn ? WORN_LIGHT : 1,
        false,
        worn,
      );
  };
  const turn = (wing: string) => {
    const { origin, angleDeg } = plan.wings.find(({ id }) => id === wing)!;
    return { origin, angle: (angleDeg * Math.PI) / 180 };
  };
  const top = plan.deckPitchM - ROOF_DROP_M;
  const isOpen = (room: CompiledStationRoom | undefined) =>
    room?.glassMode === "open";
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
  const shells = new Map<number, StationGeometry>();
  const shellIn = (row: number) => {
    let shell = shells.get(row);
    if (!shell) shells.set(row, (shell = createStationGeometry(row)));
    return shell;
  };
  const shell = shellIn(STATION_OUTSIDE_ROW),
    shellOf = (wing: string) => shellIn(stationWingRow(plan, wing));
  const pads = padRooms(station);
  const padWalls = new Map<
    number,
    { full: StationGeometry; light: StationGeometry }
  >();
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
  const bayRoofs = new Map<string, StationGeometry>();
  const items = options.roofItems,
    batteries = options.roofBatteries,
    things = Object.entries(station.furnish?.roofs ?? {}),
    roofList = stationRoofs(station);
  for (const { room, rect } of roofList) {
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
      const rim =
        !own && pieces.front && pads.get(room.id) === "shaft"
          ? padIn(stationWingRow(plan, room.wing))
          : undefined;
      const targets = rim
        ? [rim.full, rim.light]
        : [own ? bayRoofs.get(own)! : shellOf(room.wing)];
      for (const roof of targets)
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
  }
  drawJointRoofs(station, shell, top);
  const sections = stationSections(station),
    isPublic = (room: CompiledStationRoom) =>
      room.access === "public" &&
      ["public", "medical", "garden"].includes(stationRoomStyle(room));
  const fronted = new Set<StationWall>();
  const cargo = cargoRooms(station);
  if (pieces.front)
    for (const front of stationFronts(station, sections, cargo)) {
      const { at, turn: frontTurn, elevationM, walls } = front,
        row = stationWingRow(plan, walls[0]!.wing),
        place = (geometry: StationGeometry) =>
          geometry.at(at[0], at[1], elevationM, frontTurn),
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
        pieces.front(sink, {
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
      pieces.front(place(frameShell), { front, ...frame });
      pieces.front(place(shellIn(row)), {
        front,
        part: "glow",
        room: (id) => closed(id) && !bayRoofs.has(id ?? ""),
      });
      for (const [id, roof] of bayRoofs)
        for (const part of ["glow", "beam"] as const)
          pieces.front(place(roof), {
            front,
            part,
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
    }
  for (const deck of station.decks.values())
    for (const wall of deck.walls) {
      if (wall.kind !== "hull" && wall.kind !== "curtain") continue;
      if (fronted.has(wall)) continue;
      const outsideLeft = wall.rooms[0] === undefined,
        [from, to] = outsideLeft ? [wall.b, wall.a] : [wall.a, wall.b],
        targetShell = shellOf(wall.wing),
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
        pieces.hullGlass(place(targetShell), {
          length,
          height,
          seed,
          part: "frame",
        });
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
          pieces.hullGlass(place(targetShell), {
            length,
            height,
            seed,
            part: "glow",
          });
      } else if (wall.kind === "hull")
        pieces.hull(place(targetShell), {
          length,
          height,
          seed,
          style: stationRoomStyle(room),
          section: sections.get(wall),
          glass: isPublic(room),
          stripe: room.deck === 2,
        });
      pieces.roofEdge(place(targetShell).at(0, 0, top), { length });
    }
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
  for (const part of shells.values()) part.aside();
  for (const { kind, at, mount } of plan.outside ?? [])
    if (mount && (kind === "shield-pylon" || kind === "turret")) {
      const [dx, dy] = [mount[0] - at[0], mount[1] - at[1]],
        guns = kind === "turret";
      pieces[guns ? "gunPlatform" : "pylon"]?.(
        shell.at(at[0], at[1], guns ? ARM_TOP_M : 0, Math.atan2(-dx, dy)),
        { armM: Math.hypot(dx, dy) },
      );
    }

  const meshes: ExteriorMeshDescriptor[] = [];
  const farInputs: PackedFarMesh[] = [];
  const apartParts: PackedStationMesh[] = [];
  const pushFar = (packed: PackedStationMesh) =>
    farInputs.push({
      positions: packed.positions,
      uvs2: packed.uvs2,
      packedLight: packed.packedLight,
      indices: packed.indices,
    });

  for (const [room, geometry] of bayRoofs) {
    lit(geometry);
    const packed = geometry.packCompact(true);
    if (packed) {
      meshes.push({
        name: `station-exterior:roof:${room}`,
        material: "solid",
        enabled: true,
        tag: "roof",
        roomId: room,
        packed,
      });
      pushFar(packed);
      apartParts.push(packed);
    }
  }
  for (const [room, parts] of glass) {
    const clearPacked = parts.clear.packCompact(false);
    if (clearPacked)
      meshes.push({
        name: `station-exterior:clear:${room}`,
        material: "clear",
        enabled: false,
        tag: "glass-clear",
        roomId: room,
        packed: clearPacked,
      });
    lit(parts.glow);
    const glowPacked = parts.glow.packCompact(true);
    if (glowPacked) {
      meshes.push({
        name: `station-exterior:glow:${room}`,
        material: "solid",
        enabled: true,
        tag: "glass-glow",
        roomId: room,
        packed: glowPacked,
      });
      pushFar(glowPacked);
      apartParts.push(glowPacked);
    }
  }
  for (const [row, part] of shells) {
    options.onProgress?.();
    const pad = padWalls.get(row);
    if (pad) {
      const lamps = [...part.lamps, ...pad.full.lamps, ...scenery.lamps];
      for (const geometry of [part, pad.full, pad.light]) lit(geometry, lamps);
      const hasLight = pad.light.triangles > 0;
      const fullParts = pad.full.packPartsCompact(0, OUTSIDE_PART_M, true);
      fullParts.forEach((packed, i) => {
        meshes.push({
          name: i
            ? `station-exterior:pad-front#${i}`
            : "station-exterior:pad-front",
          material: "solid",
          enabled: true,
          tag: "pad-full",
          swapsWithLight: hasLight,
          packed,
        });
        pushFar(packed);
      });
      if (pad.full.triangles && pad.light.triangles) {
        const lightPacked = pad.light.packCompact(true);
        if (lightPacked) {
          meshes.push({
            name: "station-exterior:pad-approach",
            material: "solid",
            enabled: false,
            tag: "pad-light",
            packed: lightPacked,
          });
          apartParts.push(lightPacked);
        }
      }
    } else lit(part, [...part.lamps, ...scenery.lamps]);
    const name = row === STATION_OUTSIDE_ROW ? "shell" : `shell:${row}`;
    const shellParts = part.packPartsCompact(0, OUTSIDE_PART_M, true);
    shellParts.forEach((packed, i) => {
      meshes.push({
        name: i ? `station-exterior:${name}#${i}` : `station-exterior:${name}`,
        material: "solid",
        enabled: true,
        tag: "shell",
        packed,
      });
      pushFar(packed);
    });
  }
  options.onProgress?.();
  lit(scenery);
  if (scenery.triangles) {
    scenery.packPartsCompact(0, OUTSIDE_PART_M, true).forEach((packed, i) => {
      meshes.push({
        name: i ? `station-exterior:scenery#${i}` : "station-exterior:scenery",
        material: "solid",
        enabled: true,
        tag: "scenery",
        packed,
      });
      pushFar(packed);
    });
  }

  const cards = (geometry: StationGeometry) =>
    stationGlowCards(geometry.glows, tables.lampColor);
  const shellCards = [
    ...shells.values(),
    ...[...padWalls.values()].map((pad) => pad.full),
    scenery,
  ].map(cards);
  const roofCards: [string, Float32Array][] = [...bayRoofs].map(
    ([id, roof]) => [id, cards(roof)],
  );

  const hasCargoRooms = cargo.size > 0;
  const near: ExteriorNearResult = {
    meshes,
    shellCards,
    roofCards,
    ...stationCenterAndRadius(station),
    worn,
    hasCargoRooms,
  };

  // Clone buffers only if Stage 3 will still read them after `onNear` transfers them!
  const clonedFarInputs =
    !hasCargoRooms && options.onNear
      ? farInputs.map((m) => ({
          positions: m.positions.slice(),
          uvs2: m.uvs2.slice(),
          packedLight: m.packedLight.slice(),
          indices: m.indices.slice(),
        }))
      : farInputs;
  const clonedApart =
    !hasCargoRooms && apartParts.length > 1 && options.onNear
      ? apartParts.map((p) => ({
          ...p,
          positions: p.positions.slice(),
          normals: p.normals.slice(),
          uvs2: p.uvs2.slice(),
          packedLight: p.packedLight.slice(),
          indices: p.indices.slice(),
        }))
      : apartParts;

  options.onNear?.(near);

  let far: PackedStationMesh | undefined;
  let joined: PackedStationMesh | undefined;
  if (!hasCargoRooms) {
    const farGen = stationFarView(
      {
        station,
        meshes: [],
        packed: clonedFarInputs,
        roofs: roofList.map(({ room, rect }) => ({
          ...turn(room.wing),
          rect,
          z: station.decks.get(room.deck)!.elevationM + top,
        })),
        paint: tables.paint,
      },
      (sink, p) => {
        options.farParts?.(sink, p);
        drawScenery(sink, pieces, station.furnish, true);
        lit(sink);
      },
    );
    let step = farGen.next();
    while (!step.done) {
      options.onProgress?.();
      step = farGen.next();
    }
    const farGeom = step.value;
    options.onProgress?.();
    far = farGeom?.packCompact(true);
    options.onProgress?.();
    if (clonedApart.length > 1) joined = joinPackedMeshes(clonedApart, true);
  }
  return { near, far: { far, joined } };
}

/** Collects all unique ArrayBuffers owned by packed meshes and glow cards for zero-copy postMessage transfer. */
export function collectPackedTransfers(
  meshes: readonly (PackedStationMesh | undefined)[],
  cards: readonly Float32Array[] = [],
): Transferable[] {
  const seen = new Set<ArrayBufferLike>();
  const add = (buf: ArrayBufferLike | undefined) => {
    if (buf && !seen.has(buf)) seen.add(buf);
  };
  for (const m of meshes) {
    if (!m) continue;
    add(m.positions.buffer);
    add(m.normals.buffer);
    add(m.uvs2.buffer);
    add(m.packedLight.buffer);
    add(m.indices.buffer);
    add(m.tiltEnds?.buffer);
  }
  for (const c of cards) add(c.buffer);
  return [...seen] as Transferable[];
}
