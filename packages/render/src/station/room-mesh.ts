/** Builds the meshes of one room from the pieces. */
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import type { StationPlan, StationPoint } from "@sidereal/content/station-plan";
import {
  stationDeckElevation,
  stationFixtureSize,
  wingToStation,
  type CompiledStation,
  type StationOpening,
} from "@sidereal/sim/station-structure";
import { setMeshRole, type MeshRole } from "../mesh-roles";
import {
  createStationGeometry,
  type StationGeometry,
  type StationLight,
} from "./geometry";
import {
  stationRoomLayout,
  stationRoomStyle,
  stationSeed,
  type StationRoomStyle,
  type StationSide,
} from "./layout";
import { stationPaletteRow, type StationMaterials } from "./materials";
import {
  STATION_CUT_M,
  STATION_OPENING_HEIGHT_M,
  type StationPieceSet,
} from "./pieces";

/** Same bit as cabin-lighting: lit by the deck's own light, not by the sun. */
const COVERED = 0x10000000;

/** Openings with leaves that slide. */
export const STATION_LEAF_KINDS = new Set<StationOpening["kind"]>([
  "sliding",
  "glass",
  "staff",
  "cargo",
  "blast",
  "airlock",
  "berth",
]);

/** How much of the deck's even light a room keeps beside its own lamps. */
const AMBIENT: Record<StationRoomStyle, number> = {
  public: 0.52,
  medical: 0.62,
  garden: 0.55,
  bay: 0.42,
  works: 0.34,
};

export interface StationRoomView {
  id: string;
  /** Station frame, at the floor of the room. Other parts hang on this. */
  node: TransformNode;
  sides: {
    side: StationSide;
    full: Mesh[];
    low: Mesh[];
  }[];
  triangles: number;
}

const wingOf = (plan: StationPlan, id: string) =>
  plan.wings.find((wing) => wing.id === id)!;

export function createStationRoom(
  scene: Scene,
  parent: TransformNode,
  station: CompiledStation,
  roomId: string,
  pieces: StationPieceSet,
  materials: StationMaterials,
  /** Seen from space through glass: lit from outside, its doors shut, whole
   * walls only. */
  fromSpace = false,
): StationRoomView | undefined {
  const layout = stationRoomLayout(station, roomId);
  if (!layout) return undefined;
  const { room } = layout,
    { plan } = station,
    deck = station.decks.get(room.deck)!,
    row = stationPaletteRow(plan, room.district),
    height = plan.clearHeightM,
    look = (at: StationPoint) => ({
      seed: stationSeed(roomId, Math.round(at[0]), Math.round(at[1])),
      style: stationRoomStyle(room),
    });
  const node = new TransformNode(`station-room:${roomId}`, scene);
  node.parent = parent;
  node.position.y = layout.elevationM;
  let triangles = 0;
  const lights: StationLight[] = [],
    lampsOf = (geometry: StationGeometry) => {
      for (const { at, watts, slot, row } of geometry.lamps)
        lights.push({ at, watts, color: materials.lampColor(slot, row) });
    };
  const finish = (
    geometry: ReturnType<typeof createStationGeometry>,
    name: string,
    role: MeshRole,
    material = materials.solid,
  ) => {
    // From space the sun lights a room as well.
    geometry.light(lights, fromSpace ? 1 : AMBIENT[stationRoomStyle(room)]);
    const mesh = geometry.build(`station:${roomId}:${name}`, scene);
    if (!mesh) return [];
    triangles += geometry.triangles;
    mesh.parent = node;
    mesh.material = material;
    if (!fromSpace) mesh.layerMask |= COVERED;
    mesh.receiveShadows = false;
    setMeshRole(mesh, role);
    return [mesh];
  };

  const base = createStationGeometry(row);
  const turnOf = (wing: string) =>
    ((plan.wings.find(({ id }) => id === wing)?.angleDeg ?? 0) * Math.PI) / 180;
  for (const floor of layout.room.floors) {
    // Floors are rectangles of the wing grid, or a joint's own small shape.
    const a = floor[0]!,
      b = floor[1]!,
      d = floor[floor.length - 1]!;
    if (floor.length !== 4 || roomId.startsWith("joint:")) {
      base.plate("metal", floor, 0, 0.7);
      continue;
    }
    pieces.floor(base.at(a[0], a[1], 0, Math.atan2(b[1] - a[1], b[0] - a[0])), {
      w: Math.hypot(b[0] - a[0], b[1] - a[1]),
      d: Math.hypot(d[0] - a[0], d[1] - a[1]),
      bay: room.kind === "bay",
      ...look(a),
    });
  }
  const curtains = createStationGeometry(row);
  for (const side of layout.sides)
    for (const { from, length, wall } of side.walls) {
      const sink = base.at(from[0], from[1], 0, side.turn);
      if (wall.kind === "rail" && room.kind !== "void") {
        pieces.railing(sink, { length });
        pieces.voidEdge(sink, { length });
      }
      if (wall.kind === "curtain") {
        pieces.bayMouth(sink, { length });
        pieces.curtain(curtains.at(from[0], from[1], 0, side.turn), {
          length,
          height,
        });
      }
    }
  for (const area of deck.links) {
    if (area.room !== roomId) continue;
    const spec = plan.links.find(({ id }) => id === area.id)!,
      floors = spec.stops.map((stop) => stationDeckElevation(plan, stop.deck)),
      origin = area.polygon[0]!;
    pieces.link[spec.kind](
      base.at(origin[0], origin[1], 0, turnOf(spec.wing)),
      {
        w: spec.rect[2] - spec.rect[0],
        d: spec.rect[3] - spec.rect[1],
        from: Math.min(...floors),
        to: Math.max(...floors),
        at: layout.elevationM,
      },
    );
  }
  for (const fixture of plan.fixtures) {
    if (fixture.room !== roomId) continue;
    const [x, y] = wingToStation(wingOf(plan, fixture.wing), fixture.at);
    const size = stationFixtureSize(fixture) ?? [1, 1, 1];
    (pieces.fixture[fixture.kind] ?? pieces.box)(
      base.at(
        x,
        y,
        0,
        turnOf(fixture.wing) + (fixture.rotationDeg * Math.PI) / 180,
      ),
      { id: fixture.id, kind: fixture.kind, size },
    );
  }
  const drawSide = (side: StationSide, low: boolean) => {
    const solid = createStationGeometry(row),
      clear = createStationGeometry(row);
    for (const { from, length, wall } of side.walls)
      if (wall.glass) {
        pieces.windowWall(solid.at(from[0], from[1], 0, side.turn), {
          length,
          height,
          low,
          outer: true,
          ...look(from),
        });
        if (!low && !fromSpace)
          pieces.pane(
            clear.at(from[0], from[1], 0, side.turn).at(length / 2, 0),
            { width: length, from: 0.95, to: height - 0.5 },
          );
      } else if (wall.kind === "wall" || wall.kind === "hull")
        pieces.wall(solid.at(from[0], from[1], 0, side.turn), {
          length,
          height,
          low,
          outer: wall.kind === "hull",
          ...look(from),
        });
    for (const { at, width, opening } of side.openings) {
      const sink = solid.at(at[0], at[1], 0, side.turn),
        top = STATION_OPENING_HEIGHT_M[opening.kind];
      pieces.opening(sink, {
        width,
        height: top,
        wallHeight: height,
        kind: opening.kind,
        low,
      });
      if (opening.kind === "counter") pieces.counter(sink, { width });
      if (fromSpace && STATION_LEAF_KINDS.has(opening.kind))
        for (const leaf of [
          sink.at(-width / 2, 0),
          sink.at(width / 2, 0, 0, Math.PI),
        ])
          pieces.doorLeaf(leaf, {
            width: width / 2,
            height: top,
            kind: opening.kind as "sliding",
          });
      if (!low && opening.kind === "window")
        pieces.pane(clear.at(at[0], at[1], 0, side.turn), {
          width,
          from: STATION_CUT_M,
          to: top,
        });
    }
    for (const corner of side.posts)
      pieces.wallPost(solid.at(corner[0], corner[1], 0, side.turn), {
        height,
        low,
      });
    if (!low) lampsOf(solid);
    const name = `${low ? "low" : "full"}:${Math.round((side.turn * 180) / Math.PI)}:${side.at.map((v) => v.toFixed(1)).join()}`;
    return () => [
      ...finish(solid, name, "wall"),
      ...finish(clear, `${name}:glass`, "effect", materials.clear),
    ];
  };
  // First everything is laid out, so that each mesh knows all lamps around it.
  const drawn = layout.sides
    .filter(
      (side) =>
        side.openings.length ||
        side.walls.some(
          ({ wall }) => wall.kind === "wall" || wall.kind === "hull",
        ),
    )
    .map((side) => ({
      side,
      full: drawSide(side, false),
      low: fromSpace ? undefined : drawSide(side, true),
    }));
  lampsOf(base);
  finish(base, "floor", "floor");
  finish(curtains, "curtain", "effect", materials.clear);
  return {
    id: roomId,
    node,
    sides: drawn.map(({ side, full, low }) => ({
      side,
      full: full(),
      low: low?.() ?? [],
    })),
    triangles,
  };
}
/** The middle of a room, station frame. */
export function stationRoomCenter(
  station: CompiledStation,
  roomId: string,
): StationPoint | undefined {
  const room = station.rooms.get(roomId);
  if (!room) return undefined;
  const n = room.polygon.length;
  return room.polygon.reduce<StationPoint>(
    ([x, y], p) => [x + p[0] / n, y + p[1] / n],
    [0, 0],
  );
}
