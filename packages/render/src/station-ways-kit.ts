/** Doors, stairs, lifts and scanner gates in the pieces of the station kit.
 *
 * What stands still is merged into one mesh for each deck. What moves is stamped:
 * one mesh for each kind of piece, one matrix for each place, so a moving door
 * writes a few numbers and never makes a mesh. Lamps that tell a state are apart,
 * or each door that opens would build its deck again. Kit pieces look to -Y. */
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { Material } from "@babylonjs/core/Materials/material";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import type { Scene } from "@babylonjs/core/scene";
import type {
  StationPlan,
  StationPoint,
  StationRect,
  StationSide,
} from "@sidereal/content/station-plan";
import { type CompiledStation } from "@sidereal/sim/station-structure";
import type { StationGateState } from "@sidereal/sim/station-checkpoint";
import {
  STEP,
  bareAlong,
  stairMargins,
  stairCount,
  compileStationWays,
  type StationDoorway,
  type StationGate,
  type StationShaft,
  type StationStair,
  type StationWays,
} from "@sidereal/sim/station-ways";
import { stationWaysOf } from "@sidereal/sim/station-ways-passages";
import { setMeshRole } from "./mesh-roles";
import { readsPackedLight } from "./packed-light";
import { alwaysOpens, staysSolid } from "./see-player";
import {
  createPrepackedStationMesh,
  createStationGeometry,
  type PackedStationMesh,
  type StationGlow,
  type StationLight,
  type StationSink,
  type StationSlot,
} from "./station/geometry";
import { movedStationGlows, stationGlowCards } from "./station/glow-cards";
import { stationRoomRow, type StationMaterials } from "./station/materials";
import type { StationPieceSet } from "./station/pieces";
import type { StationKit, StationKitLayer } from "./station-kit/kit-file";
import { stationKitPieces } from "./station-kit/kit-pieces";
import { leafPanels, plainRun, portalFor } from "./station-kit/runs";
import {
  faces,
  pitSides,
  sidesOf,
  stairWellRuns,
  type DoorLamp,
  type TowardsCamera,
} from "./station-ways-pieces";
import { stepUntil } from "./steps";
import type { StationDeckLook, StationWaysPainters } from "./station-ways-view";

/** What a lamp says. */
export type StationSignal = "calm" | "go" | "stop" | "scan";
const SIGNALS: Record<StationSignal, string> = {
  calm: "#ffb45a",
  go: "#4fe08a",
  stop: "#ff4a3d",
  scan: "#66d9ff",
};
/** Staging and the working door lights share exactly the same material. */
export function stationSignalMaterial(scene: Scene, signal: StationSignal) {
  const made = readsPackedLight(
    new PBRMaterial(`station signal ${signal}`, scene),
  );
  made.albedoColor = Color3.Black();
  made.emissiveColor = Color3.FromHexString(SIGNALS[signal]).toLinearSpace();
  made.emissiveIntensity = 1.8;
  made.metallic = 0;
  made.roughness = 0.5;
  made.metadata = { ...made.metadata, rests: true };
  return made;
}

/** Linear, its strongest part 1, like `lampColor` of the station's paints. */
const signalColor = (signal: StationSignal) => {
  const { r, g, b } = Color3.FromHexString(SIGNALS[signal]).toLinearSpace(),
    top = Math.max(r, g, b);
  return [r / top, g / top, b / top];
};
const LAMP: Record<DoorLamp, StationSignal> = {
  ready: "calm",
  open: "go",
  refused: "stop",
  locked: "stop",
};
/** Lit by the deck's own light, not by the sun (cabin-lighting). */
const COVERED = 0x10000000;
/** Even light of the deck on what stands and on what moves. Rooms keep 0.42 to
 * 0.62 beside their lamps (room-mesh); moving pieces have no lamp near them. */
const AMBIENT = { still: 0.62, moving: 0.7 };
/** In a station that nobody looks after they are as dirty as its walls, with little even light, and with
 * the lamps of the room: so high over the floor and so far before a face they are felt (m). */
const NEGLECTED = {
  ...{ ambient: 0.18, highM: 2.4, beforeM: 1.4 },
  ...{ leafWatts: 4, stillWatts: 8 },
} as const;
/** Handrails have a lamp for every step or two, close to white paint: together
 * they would wash the stair out. This much of each still counts. */
const RAIL_LAMP = { flight: 0.15, well: 0.3 };
/** Ends of the sides of a stair, a little larger than the sides themselves:
 * half their width, how far they go below and above the line of the steps. */
const STAIR_END_M = { half: 0.088, under: 0.43, over: 0.106, thick: 0.016 };
/** The post at the head of a stair: how far before its end, and stretched so
 * that it ends over the handrail. */
const HEAD_POST = { inM: 0.104, tall: 1.12 };
/** Height of a storey of the shaft pieces, and of the walls on the top deck. */
const STOREY_M = 5,
  WALL_M = 4;
/** From the middle of a wall to a button post in front of it. */
const BUTTON_OUT_M = 0.42;
/** How far a kit wall stands out from its line. */
const WALL_DEEP_M = 0.17;
/** Of a lamp of the light line round a pit; one for every 2 m. */
const PIT_WATTS = 1.2;

/** Light left at this height of a pit `deep` metres deep: all of it at the top,
 * little at the bottom, so it reads as depth and not as a hole. */
const pitLight = (deep: number) => (z: number) => {
  const up = Math.min(1, Math.max(0, z / deep));
  return 0.22 + 0.78 * up ** 1.2;
};
/** A cut door panel ends a little under the cut wall beside it, or both tops
 * lie in one plane and flicker (station-ways-planes.test). */
const LEAF_CUT = 0.99;
/** The bands of a whole pane, how thick they are, and the top of the door heads. */
const PANE_BANDS_M = [
    [3.3, 3.75],
    [4.72, 5],
  ] as const,
  PANE_HALF_M = 0.09,
  LIFT_HEAD_M = { glass: 3.37, goods: 3.67 };
/** The sign on a lift: how large, and how high its middle. In the glass between
 * the two bands, over the heads of all who ride; a wall ends below that. */
const MARK_M = { size: 0.92, pane: 4.235, wall: 3.4 } as const;
/** Lines of light on a whole post, metres of a full storey. */
const POST_LINE_M = { from: 1.13, to: 3.32, half: 0.02, out: 0.136 } as const;
/** A post ends a little over the panes beside it. */
const POST_OVER = 1.004;
/** From the edge of a hoist to the middle of its posts, 0.1 m to each side: in
 * the corner of a room their backs end inside the walls. A millimetre more or
 * less puts a face or a bevel in the plane of a wall (station-ways-planes). */
const HOIST_IN_M = 0.1049;
/** A rail round a well may end in a cut wall of its own height, or in a rail of
 * the room (room-mesh: 4 and 7 mm), or cross one of its own at a corner. */
const WELL_OVER_M = [0.0055, 0.0085] as const;
/** A pane in a cut wall stands this much further in, for that wall may be glass
 * too, and ends this much lower: there the floor above goes on over it. */
const PANE_IN_M = 0.02,
  PANE_UNDER = 0.998;
/** The floor of a room goes on below a cabin at its lowest stop. */
const CABIN_OVER_M = 0.008;

/** Turn that makes a piece look along `normal`. */
const turnTo = ([x, y]: StationPoint) => Math.atan2(x, -y);
const nearest = (sizes: readonly number[], length: number) =>
  sizes.reduce((best, n) =>
    Math.abs(n - length) < Math.abs(best - length) ? n : best,
  );

/** A place for a piece: metres in the wing, turn about the vertical, stretch. */
export interface StationStamp {
  id: string;
  x: number;
  y: number;
  z: number;
  turn: number;
  stretch: readonly [number, number, number];
}
/** `from`..`to` along a side whose outside is `normal`, as the piece sees it: it
 * starts at 0 and runs along +X. */
export function sideStart(
  axis: 0 | 1,
  line: number,
  from: number,
  to: number,
  normal: StationPoint,
) {
  const turn = turnTo(normal),
    ahead = axis === 0 ? Math.cos(turn) : Math.sin(turn),
    start = ahead > 0 ? from : to;
  return axis === 0 ? { x: start, y: line, turn } : { x: line, y: start, turn };
}
/** The panels of a door, each where it stands when `open` 0 to 1. */
export function doorPanelStamps(
  kit: StationKit,
  way: StationDoorway,
  open: number,
  low = false,
): StationStamp[] {
  const { axis, a, b } = way,
    width = b[axis] - a[axis],
    middle: StationPoint = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
    along = axis === 0 ? 0 : Math.PI / 2;
  return leafPanels(kit, way.door.kind, width).flatMap((panel) => {
    const own = kit.piece(panel.id)!.cells[0],
      cut = nearest([1, 1.5, 2], own),
      id = low ? `leaf.low.${cut}` : panel.id,
      from = panel.from + open * panel.travel;
    return [along, along + Math.PI].map((turn) => ({
      id,
      x: middle[0] + from * Math.cos(turn) - panel.y * Math.sin(turn),
      y: middle[1] + from * Math.sin(turn) + panel.y * Math.cos(turn),
      z: 0,
      turn,
      stretch: [
        panel.width / (low ? cut : own),
        1,
        low ? LEAF_CUT : 1,
      ] as const,
    }));
  });
}
const glazing = (shaft: StationShaft) =>
  shaft.link.kind === "goods-lift" ? "goods" : "glass";
/* What one can see through stays whole from every side: panes, glass doors with
 * their frames and posts, the sides of a stair and of a hoist. Cut low towards the
 * camera is what hides: the solid panels of a goods lift, the rail of a cabin, and
 * the sides of an airlock with a solid metre over their glass. The bands and posts
 * that are left open in the circle round the player (see-player), like walls. */
/** Both panels of a lift's landing door. */
export function liftPanelStamps(
  kit: StationKit,
  shaft: StationShaft,
  deck: number,
  open: number,
  camera: TowardsCamera,
): StationStamp[] {
  const door = shaft.doors.get(deck);
  if (!door || shaft.link.kind === "hoist" || open >= 1) return [];
  const [, axis, line, , , normal] = sidesOf(shaft.link.rect).find(
      ([side]) => side === door.side,
    )!,
    from = door.a[axis],
    to = door.b[axis],
    half = (to - from) / 2,
    low = shaft.link.kind === "goods-lift" && faces(normal, camera),
    id = low ? "leaf.low.1" : `leaf.lift.${glazing(shaft)}`,
    turn = turnTo(normal);
  return [turn, turn + Math.PI].map((way) => {
    const at = (from + to) / 2,
      slide = open * half;
    return {
      id,
      x: (axis === 0 ? at : line) + slide * Math.cos(way),
      y: (axis === 0 ? line : at) + slide * Math.sin(way),
      z: 0,
      turn: way,
      stretch: [half / kit.piece(id)!.cells[0], 1, low ? LEAF_CUT : 1] as const,
    };
  });
}
/** Floor and sides of a cabin. The side with the open door stays free. */
export function cabinStamps(
  shaft: StationShaft,
  deck: number,
  moving: boolean,
  floorZ: number,
  camera: TowardsCamera,
): StationStamp[] {
  const z = floorZ + CABIN_OVER_M;
  const [x0, y0, x1, y1] = shaft.link.rect,
    pad = 0.16,
    rect: StationRect = [x0 + pad, y0 + pad, x1 - pad, y1 - pad],
    w = rect[2] - rect[0],
    d = rect[3] - rect[1],
    size = nearest([2, 4, 6], Math.max(w, d));
  const stamps: StationStamp[] = [
    {
      id: `cab.floor.${size}`,
      x: (x0 + x1) / 2,
      y: (y0 + y1) / 2,
      z,
      turn: 0,
      stretch: [w / size, d / size, 1],
    },
  ];
  if (shaft.link.kind === "hoist") return stamps;
  const open = moving ? undefined : shaft.doors.get(deck)?.side;
  for (const [side, axis, line, from, to, normal] of sidesOf(rect)) {
    if (side === open) continue;
    const { x, y, turn } = sideStart(axis, line, from, to, normal),
      name = faces(normal, camera) ? "cab.side.low" : "cab.side";
    for (const run of plainRun(name, to - from))
      stamps.push({
        id: run.id,
        x: x + run.at * Math.cos(turn),
        y: y + run.at * Math.sin(turn),
        z,
        turn,
        stretch: [run.stretch, 1, 1],
      });
  }
  return stamps;
}

/** People see the colour of the faction's lines, goods the warm one. */
const liftLight = (shaft: StationShaft) =>
  shaft.link.kind === "goods-lift" ? "emit_b" : "emit_a";
/** The sign for lifts on a dark board that looks to -Y: a frame with an arrow up
 * and one down, as on the signs of the station. */
function liftMark(
  sink: StationSink,
  size: number,
  z: number,
  out: number,
  slot: "emit_a" | "emit_b",
) {
  const half = size / 2,
    face = -out - 0.03;
  sink.box("dark", [-half, face, z - half], [half, -out, z + half], {
    skip: "b",
  });
  // Shares of the board, as in the picture of the sign (station-signs/atlas).
  const flat = (points: readonly (readonly [number, number])[]) =>
    sink.mesh({
      slot,
      positions: points.flatMap(([u, v]) => [
        (u - 0.5) * size,
        face - 0.004,
        z + (v - 0.5) * size,
      ]),
      normals: points.flatMap(() => [0, -1, 0]),
      indices: points.length === 3 ? [0, 1, 2] : [0, 1, 2, 0, 2, 3],
    });
  const box = (u0: number, v0: number, u1: number, v1: number) =>
    flat([
      [u0, v0],
      [u1, v0],
      [u1, v1],
      [u0, v1],
    ]);
  box(0.06, 0.06, 0.94, 0.13);
  box(0.06, 0.87, 0.94, 0.94);
  box(0.06, 0.13, 0.13, 0.87);
  box(0.87, 0.13, 0.94, 0.87);
  flat([
    [0.24, 0.56],
    [0.76, 0.56],
    [0.5, 0.82],
  ]);
  flat([
    [0.24, 0.44],
    [0.5, 0.18],
    [0.76, 0.44],
  ]);
  // Only the frame shines, so that the board stays dark behind the arrows.
  const [long, thin, off] = [0.44 * size, 0.035 * size, 0.405 * size];
  for (const way of [-off, off]) {
    const light = { round: false, slot } as const,
      y = face - 0.004;
    sink.glow?.({
      ...light,
      at: [0, y, z + way],
      u: [long, 0, 0],
      v: [0, 0, thin],
    });
    sink.glow?.({
      ...light,
      at: [way, y, z],
      u: [thin, 0, 0],
      v: [0, 0, long],
    });
  }
}

/** Draws with the kit into a mesh of a room or a deck. */
function wayPieces(kit: StationKit) {
  const pieces = stationKitPieces(kit);
  const run = (
    sink: StationSink,
    prefix: string,
    length: number,
    layer: StationKitLayer,
  ) => {
    for (const { id, at, stretch } of plainRun(prefix, length))
      kit.stamp(sink, id, at, 0, 0, 0, { layer, stretch: [stretch, 1, 1] });
  };
  const side = (
    sink: StationSink,
    [axis, line, from, to]: readonly [0 | 1, number, number, number],
    normal: StationPoint,
  ) => {
    const { x, y, turn } = sideStart(axis, line, from, to, normal);
    return sink.at(x, y, 0, turn);
  };

  /** One half of a door's frame, seen from the room on side -1 or 1. */
  function portalHalf(
    sink: StationSink,
    way: StationDoorway,
    from: -1 | 1,
    layer: StationKitLayer,
  ) {
    const { axis, a, b } = way,
      width = b[axis] - a[axis],
      portal = portalFor(kit, way.door.kind, width);
    if (!portal) return;
    kit.stamp(
      side(
        sink,
        [axis, a[1 - axis]!, a[axis], b[axis]],
        axis === 0 ? [0, from] : [from, 0],
      ),
      portal.id,
      0,
      0,
      0,
      0,
      { layer, stretch: [portal.stretch, 1, 1] },
    );
  }
  function airlock(
    sink: StationSink,
    way: StationDoorway,
    camera: TowardsCamera,
    layer: StationKitLayer,
  ) {
    if (!way.chamber) return;
    for (const [, axis, line, from, to, normal] of sidesOf(way.chamber))
      if (axis !== way.axis)
        run(
          side(sink, [axis, line, from, to], normal),
          faces(normal, camera) ? "airlock.side.low" : "airlock.side",
          to - from,
          layer,
        );
  }
  /** A stair in its own frame: across along +X, climbing along +Y. */
  function* flightSteps(
    sink: StationSink,
    stair: StationStair,
    layer: StationKitLayer,
    station?: CompiledStation,
  ) {
    const [x0, y0, x1, y1] = stair.link.rect,
      up = stair.link.up!,
      [x, y, turn] = (
        {
          n: [x0, y0, 0],
          e: [x0, y1, -Math.PI / 2],
          s: [x1, y1, Math.PI],
          w: [x1, y0, Math.PI / 2],
        } as const
      )[up],
      upright = up === "n" || up === "s",
      full = upright ? x1 - x0 : y1 - y0,
      whole = upright ? y1 - y0 : x1 - x0,
      lane = dimmed(sink, RAIL_LAMP.flight).at(x, y, 0, turn);
    const [low, high] = stairMargins(station, stair.link, stair.lower);
    const near = up === "n" || up === "w" ? low : high,
      broad = full - low - high,
      own = lane.at(near, 0);
    const count = stairCount(stair.rise),
      tread = stair.run / count,
      riser = stair.rise / count,
      size = nearest([1, 2, 3, 4], broad);
    const stretch = [1, tread / STEP.tread, riser / STEP.riser] as const;
    for (let i = 1; i < count; i++) {
      kit.stamp(own, `stair.step.lit.${size}`, 0, i * tread, i * riser, 0, {
        layer,
        stretch: [broad / size, stretch[1], stretch[2]],
      });
      if (i % 4 === 0) yield;
    }
    for (const at of [0.1, broad - 0.1]) {
      for (let i = 0; i < count; i++) {
        kit.stamp(own, "stair.side", at, i * tread, i * riser, 0, {
          layer,
          stretch,
        });
        if (i % 4 === 2)
          kit.stamp(own, "stair.side.post", at, i * tread, i * riser, 0, {
            layer,
          });
        if (i && i % 8 === 0) yield;
      }
      yield;
      kit.stamp(own, "stair.newel", at, 0, 0, 0, { layer });
      // One at the head too, on the last step, for the handrail to end in.
      kit.stamp(
        own,
        "stair.newel",
        at,
        stair.run - HEAD_POST.inM,
        stair.rise - riser,
        0,
        { layer, stretch: [1, 1, HEAD_POST.tall] },
      );
      if (layer !== "solid") continue;
      // The pieces are open where the next one goes on: close both ends.
      own.box(
        "primary",
        [at - STAIR_END_M.half, -STAIR_END_M.thick, 0],
        [at + STAIR_END_M.half, 0.001, STAIR_END_M.over],
      );
      own.box(
        "primary",
        [
          at - STAIR_END_M.half,
          stair.run - 0.001,
          stair.rise - STAIR_END_M.under,
        ],
        [
          at + STAIR_END_M.half,
          stair.run + STAIR_END_M.thick,
          stair.rise + STAIR_END_M.over,
        ],
      );
    }
    // And the back of the last step, which has none of its own.
    if (layer === "solid")
      own.box(
        "metal",
        [
          0.1 + STAIR_END_M.half,
          stair.run - 0.001,
          stair.rise - STAIR_END_M.under,
        ],
        [
          broad - 0.1 - STAIR_END_M.half,
          stair.run + STAIR_END_M.thick,
          stair.rise - riser - 0.004,
        ],
        { shade: 0.5 },
      );
    const flat = whole - stair.run;
    if (flat > 0.01 && layer === "solid") {
      const top = lane.at(0, stair.run, stair.rise);
      pieces.floor(top, { w: full, d: flat, bay: false });
      top.box("metal", [0.02, 0, -0.3], [full - 0.02, flat, -0.06], {
        shade: 0.3,
        skip: "d",
      });
    }
  }
  function flight(
    sink: StationSink,
    stair: StationStair,
    layer: StationKitLayer,
    station?: CompiledStation,
  ) {
    for (const _ of flightSteps(sink, stair, layer, station)) {
      /* run to completion */
    }
  }
  function well(
    sink: StationSink,
    stair: StationStair,
    layer: StationKitLayer,
    station?: CompiledStation,
  ) {
    const [x0, y0, x1, y1] = stair.link.rect;
    for (const [axis, line, from, to] of stairWellRuns(stair).flatMap(
      ([axis, line, ...ends]) =>
        bareAlong(
          station,
          stair.link,
          stair.upper,
          [axis, line, ...ends],
          ["wall", "hull", "rail"],
        ).map((part) => [axis, line, ...part] as const),
    )) {
      const middle = axis === 0 ? (y0 + y1) / 2 : (x0 + x1) / 2,
        out = line < middle ? -1 : 1;
      run(
        side(
          dimmed(sink, RAIL_LAMP.well),
          [axis, line, from, to],
          axis === 0 ? [0, out] : [out, 0],
        ).at(0, 0, WELL_OVER_M[axis]),
        "rail",
        to - from,
        layer,
      );
    }
  }
  /** The walls of a pit, their light line under the floor above, and at the foot
   * of a stair the way out into the dark. */
  function pitWalls(
    sink: StationSink,
    link: StationShaft["link"],
    deep: number,
    camera: TowardsCamera,
    stair?: StationStair,
  ) {
    // Just under the floor of the deck above, which hides the backs.
    const top = deep - 0.04;
    for (const { axis, line, from, to, normal, wayOut } of pitSides(
      link,
      camera,
      stair,
    )) {
      const long = to - from,
        [nx, ny] = normal,
        own = side(
          sink,
          [axis, line + normal[axis ? 0 : 1]! * WALL_DEEP_M, from, to],
          [-nx, -ny],
        );
      if (wayOut) {
        const wide = nearest([2, 3, 4], long);
        kit.stamp(own, `face.portal.arch.${wide}`, 0, 0, 0, 0, {
          stretch: [long / wide, 0.5, 1],
          lod: 1,
        });
        own.box("secondary", [0, -WALL_DEEP_M, WALL_M], [long, 0, top], {
          skip: "bud",
        });
        // The floor goes on beyond it, a few steps into the dark.
        [1, 0.7, 0.42, 0.18].forEach((share, i) =>
          pieces.floor(sinking(own, () => share).at(0, i, 0), {
            w: long,
            d: 1,
            bay: false,
            far: true,
          }),
        );
      } else
        for (const { id, at, stretch } of plainRun("face.tall", long))
          kit.stamp(own, id, at, 0, 0, 0, {
            stretch: [stretch, 1, top / STOREY_M],
            lod: 1,
          });
      own.box(
        "emit_b_mid",
        [0.1, -WALL_DEEP_M - 0.05, top - 0.3],
        [long - 0.1, -WALL_DEEP_M, top - 0.24],
        { skip: "blr" },
      );
      for (let at = 1; at < long; at += 2)
        own.lamp?.([at, -WALL_DEEP_M - 0.3, top - 0.3], PIT_WATTS, "emit_b");
    }
  }
  /** A storey of a shaft below the deck one stands on. */
  function shaftPit(
    sink: StationSink,
    shaft: StationShaft,
    deck: number,
    deep: number,
    camera: TowardsCamera,
  ) {
    const falling = sinking(sink, pitLight(deep)),
      [x0, y0, x1, y1] = shaft.link.rect;
    pitWalls(falling, shaft.link, deep, camera);
    if (deck === shaft.spec.decks[0])
      falling.box("metal", [x0, y0, -0.1], [x1, y1, 0], { skip: "dfblr" });
  }
  /** The sign of a lift: with a wall behind the lift outside on the side towards the
   * camera, or the frame there would hide it. Without one somebody may stand there
   * and the sign would hide them: then inside, on the side across. */
  function liftMarks(
    sink: StationSink,
    shaft: StationShaft,
    [axis, line, from, to]: readonly [0 | 1, number, number, number],
    normal: StationPoint,
    on: "pane" | "door" | "wall",
    top: boolean,
  ) {
    const at = (from + to) / 2,
      // Before the head of a door.
      out = { pane: 0.11, door: 0.215, wall: WALL_DEEP_M + 0.01 }[on],
      z = top || on === "wall" ? MARK_M.wall : MARK_M.pane;
    liftMark(
      side(sink, [axis, line, at, at], normal),
      MARK_M.size,
      z,
      out,
      liftLight(shaft),
    );
  }
  function* landingBaseSteps(
    sink: StationSink,
    shaft: StationShaft,
    deck: number,
    layer: StationKitLayer,
    station?: CompiledStation,
    cut: readonly StationSide[] = [],
  ) {
    const [x0, y0, x1, y1] = shaft.link.rect,
      door = shaft.doors.get(deck),
      hoist = shaft.link.kind === "hoist",
      // The top storey ends with the walls: there is no deck above it.
      tall = deck === shaft.spec.decks.at(-1) ? WALL_M / STOREY_M : 1;
    if (hoist)
      for (const x of [x0 + HOIST_IN_M, x1 - HOIST_IN_M])
        for (const y of [y0 + HOIST_IN_M, y1 - HOIST_IN_M])
          kit.stamp(sink, "hoist.post", x, y, 0, 0, {
            layer,
            stretch: [1, 1, POST_OVER],
          });
    // In a wall of the room stands no pane, or its top would lie in the wall's.
    // While that wall is cut low the lift would be open there: then it stands.
    const sides = sidesOf(shaft.link.rect).filter(
      ([side, axis, line, from, to]) =>
        (!hoist && cut.includes(side)) ||
        bareAlong(
          station,
          shaft.link,
          deck,
          [axis, line, from, to],
          ["wall", "hull"],
        ).length,
    );
    if (!hoist)
      for (const [x, nx] of [
        [x0, -1],
        [x1, 1],
      ] as const)
        for (const [y, ny] of [
          [y0, -1],
          [y1, 1],
        ] as const) {
          if (!sides.some(([, , , , , [sx, sy]]) => sx === nx || sy === ny))
            continue;
          kit.stamp(sink, "lift.post", x, y, 0, 0, {
            layer,
            stretch: [1, 1, tall * POST_OVER],
          });
          // A line of light on each face of the post, between its collars.
          if (layer === "solid")
            for (const [w, d] of [
              [POST_LINE_M.half, POST_LINE_M.out],
              [POST_LINE_M.out, POST_LINE_M.half],
            ] as const)
              sink.box(
                liftLight(shaft),
                [x - w, y - d, POST_LINE_M.from * tall],
                [x + w, y + d, POST_LINE_M.to * tall],
                { skip: w < d ? "udlr" : "udfb" },
              );
        }
    yield;
    for (const [name, axis, line, from, to, normal] of sides) {
      if (hoist) {
        const prefix = door?.side === name ? "hoist.hatch" : "hoist.side";
        for (const { id, at, stretch } of plainRun(prefix, to - from, [2, 1]))
          kit.stamp(
            side(sink, [axis, line, from, to], normal),
            id,
            at,
            0,
            0,
            0,
            // Where two sides cross, one of them ends on top.
            { layer, stretch: [stretch, 1, axis ? 1.002 : 1] },
          );
        yield;
        continue;
      }
      const inM = cut.includes(name) ? PANE_IN_M * (normal[0] + normal[1]) : 0;
      const pane = (a: number, b: number) => {
        if (b - a < 0.05) return;
        const own = side(sink, [axis, line - inM, a, b], normal);
        for (const { id, at, stretch } of plainRun("lift.pane", b - a))
          kit.stamp(own, id, at, 0, 0, 0, {
            layer,
            stretch: [stretch, 1, inM ? tall * PANE_UNDER : tall],
          });
      };
      if (door?.side !== name) {
        pane(from, to);
        yield;
        continue;
      }
      pane(from, door.a[axis]);
      pane(door.b[axis], to);
      const id = `lift.door.${glazing(shaft)}`,
        middle = (door.a[axis] + door.b[axis]) / 2,
        width = door.b[axis] - door.a[axis];
      kit.stamp(
        sink,
        id,
        axis === 0 ? middle : line,
        axis === 0 ? line : middle,
        0,
        turnTo(normal),
        { layer, stretch: [width / kit.piece(id)!.cells[0], 1, 1] },
      );
      if (layer !== "solid") {
        yield;
        continue;
      }
      // The bands of the panes go on over the door, or their ends stand open.
      const head = LIFT_HEAD_M[glazing(shaft)];
      for (const [low, high] of PANE_BANDS_M)
        if (high * tall > head)
          sink.box(
            "secondary",
            axis === 0
              ? [
                  door.a[0],
                  line - PANE_HALF_M,
                  Math.max(low * tall, head - 0.1),
                ]
              : [
                  line - PANE_HALF_M,
                  door.a[1],
                  Math.max(low * tall, head - 0.1),
                ],
            axis === 0
              ? [door.b[0], line + PANE_HALF_M, high * tall]
              : [line + PANE_HALF_M, door.b[1], high * tall],
            { skip: axis === 0 ? "lr" : "fb" },
          );
      yield;
    }
  }
  const landingBase = (
    sink: StationSink,
    shaft: StationShaft,
    deck: number,
    layer: StationKitLayer,
    station?: CompiledStation,
    cut: readonly StationSide[] = [],
  ) => {
    for (const _ of landingBaseSteps(sink, shaft, deck, layer, station, cut)) {
      /* run to completion */
    }
  };
  /** Camera-dependent lift sign board(s) for one storey of a non-hoist shaft. */
  const landingMark = (
    sink: StationSink,
    shaft: StationShaft,
    deck: number,
    camera: TowardsCamera,
    station?: CompiledStation,
    cut: readonly StationSide[] = [],
  ) => {
    if (shaft.link.kind === "hoist") return;
    const door = shaft.doors.get(deck),
      tall = deck === shaft.spec.decks.at(-1) ? WALL_M / STOREY_M : 1,
      all = sidesOf(shaft.link.rect),
      sides = all.filter(
        ([side, axis, line, from, to]) =>
          cut.includes(side) ||
          bareAlong(
            station,
            shaft.link,
            deck,
            [axis, line, from, to],
            ["wall", "hull"],
          ).length,
      ),
      free = (name: StationSide) => sides.some(([open]) => open === name);
    for (const [name, axis, line, from, to, [nx, ny]] of all) {
      const near = faces([nx, ny], camera),
        across = all.find(([, , , , , [x, y]]) => x === -nx && y === -ny)!;
      if (near ? free(across[0]) : !faces([-nx, -ny], camera) || !free(name))
        continue;
      liftMarks(
        sink,
        shaft,
        [axis, line, from, to],
        near ? [nx, ny] : [-nx, -ny],
        door?.side === name ? "door" : free(name) ? "pane" : "wall",
        tall < 1,
      );
    }
  };
  /** One storey of a shaft. */
  function landing(
    sink: StationSink,
    shaft: StationShaft,
    deck: number,
    camera: TowardsCamera,
    layer: StationKitLayer,
    station?: CompiledStation,
    cut: readonly StationSide[] = [],
  ) {
    landingBase(sink, shaft, deck, layer, station, cut);
    if (layer === "solid") landingMark(sink, shaft, deck, camera, station, cut);
  }
  /** The call button on the landing, beside the lift door. */
  function callButton(
    sink: StationSink,
    shaft: StationShaft,
    deck: number,
    layer: StationKitLayer,
  ) {
    const door = shaft.doors.get(deck);
    if (!door || shaft.link.kind === "hoist") return;
    const [, axis, line, , to, normal] = sidesOf(shaft.link.rect).find(
        ([side]) => side === door.side,
      )!,
      at = Math.min(to - 0.2, door.b[axis] + 0.45),
      out = line + normal[axis ? 0 : 1]! * BUTTON_OUT_M;
    kit.stamp(
      sink,
      "button.post",
      axis === 0 ? at : out,
      axis === 0 ? out : at,
      0,
      turnTo(normal),
      { layer },
    );
  }
  function scanner(
    sink: StationSink,
    gate: StationGate,
    layer: StationKitLayer,
  ) {
    kit.stamp(
      sink,
      "gate.scan",
      (gate.a[0] + gate.b[0]) / 2,
      (gate.a[1] + gate.b[1]) / 2,
      0,
      gate.axis === 0 ? 0 : Math.PI / 2,
      { layer },
    );
  }
  return {
    portalHalf,
    airlock,
    flight,
    flightSteps,
    well,
    pitWalls,
    shaftPit,
    landing,
    landingBase,
    landingBaseSteps,
    landingMark,
    callButton,
    scanner,
  };
}
/** Stairs, lifts and hoists standing still, for views without their live state:
 * a station seen from outside. The origin of the sink is a corner of the shaft. */
export function stationKitLinks(
  kit: StationKit,
  // From outside one sees it from all sides, so none is cut low.
  camera: TowardsCamera = [0, 0],
): StationPieceSet["link"] {
  const pieces = wayPieces(kit),
    known = new WeakMap<StationPlan, StationWays>(),
    layer = "solid";
  const draw: StationPieceSet["link"]["lift"] = (sink, { of, from, at }) => {
    let ways = known.get(of.plan);
    if (!ways) known.set(of.plan, (ways = compileStationWays(of.plan)));
    const stair = ways.stairs.get(of.id),
      shaft = ways.shafts.get(of.id),
      rect = (stair ?? shaft)?.link.rect;
    if (!rect) return;
    const wing = sink.at(-rect[0], -rect[1]);
    // The floor has a hole here; below it may be a room that is not drawn.
    if (at > from && shaft?.home !== of.deck)
      wing.box(
        "dark",
        [rect[0], rect[1], 0.05 - STOREY_M],
        [rect[2], rect[3], 0.07 - STOREY_M],
        { skip: "d" },
      );
    if (stair) {
      if (of.deck === stair.lower)
        pieces.flight(wing, stair, layer, of.station);
      if (of.deck === stair.upper) pieces.well(wing, stair, layer, of.station);
    }
    if (!shaft) return;
    pieces.landing(wing, shaft, of.deck, camera, layer, of.station);
    for (const { id, x, y, z, turn, stretch } of [
      ...liftPanelStamps(kit, shaft, of.deck, 0, camera),
      ...(shaft.home === of.deck
        ? cabinStamps(shaft, of.deck, true, 0, camera)
        : []),
    ])
      kit.stamp(wing, id, x, y, z, turn, { layer, stretch });
  };
  return { stair: draw, lift: draw, "goods-lift": draw, hoist: draw };
}
export const gateSignal = (
  state: StationGateState | undefined,
): StationSignal =>
  state?.closed || state?.shows === "refused"
    ? "stop"
    : state?.shows === "scan"
      ? "scan"
      : "go";

/** The rooms on both sides of a door: at -1 the one with less x or y. */
export function roomsBeside(plan: StationPlan, way: StationDoorway) {
  const { axis, door } = way,
    line = way.a[1 - axis]!,
    beside: { id: string; from: -1 | 1 }[] = [];
  for (const id of new Set([door.a, door.b])) {
    const room = plan.rooms.find((r) => r.id === id);
    if (!room) continue;
    const offs = ([-1, 1] as const).map((from) => ({
        from,
        off: Math.abs(room.rect[from < 0 ? 3 - axis : 1 - axis]! - line),
      })),
      best = offs[0]!.off < offs[1]!.off ? offs[0]! : offs[1]!;
    beside.push({ id: id!, from: best.from });
  }
  return beside;
}

/** The painters of a station: give them to `createStationWaysView`. */
export function stationWaysKit(
  scene: Scene,
  station: CompiledStation,
  kit: StationKit,
  materials: Pick<StationMaterials, "solid" | "clear" | "lampColor">,
): StationWaysPainters {
  const { plan } = station,
    pieces = wayPieces(kit),
    lamps = new Map<StationSignal, Material>(),
    roomsById = new Map(plan.rooms.map((r) => [r.id, r])),
    rows = new Map(plan.rooms.map((r) => [r.id, stationRoomRow(plan, r)])),
    neglected = plan.rooms.some(({ mood }) => mood),
    besideCache = new Map<string, { id: string; from: -1 | 1 }[]>();
  const besideOf = (way: StationDoorway) => {
    let cached = besideCache.get(way.id);
    if (!cached) {
      const { axis, door } = way,
        line = way.a[1 - axis]!;
      cached = [];
      for (const id of door.a === door.b ? [door.a] : [door.a, door.b]) {
        const room = id ? roomsById.get(id) : undefined;
        if (!room) continue;
        const offNeg = Math.abs(room.rect[3 - axis]! - line),
          offPos = Math.abs(room.rect[1 - axis]! - line);
        cached.push({ id, from: offNeg < offPos ? -1 : 1 });
      }
      besideCache.set(way.id, cached);
    }
    return cached;
  };
  const lampAt = (at: StationLight["at"], watts: number, row: number) => ({
    at,
    watts,
    color: materials.lampColor("emit_b", row),
  });
  /** The rows of the rooms before and behind the panels of a door, as its two halves see them. */
  const sides = new Map<string, readonly [less: number, more: number]>();
  const facing = (way: StationDoorway, turn: number) => {
    if (!neglected) return;
    let both = sides.get(way.id);
    if (!both) {
      const beside = besideOf(way),
        row = (side: 1 | -1) =>
          rowOf((beside.find(({ from }) => from === side) ?? beside[0])?.id);
      sides.set(way.id, (both = [row(-1), row(1)]));
    }
    const [less, more] = both;
    return turn < Math.PI === (way.axis === 0) ? ([more, less] as const) : both;
  };
  const rowOf = (room: string | undefined) => rows.get(room ?? "") ?? 0;
  const lampOf = (signal: StationSignal) => {
    let lamp = lamps.get(signal);
    if (!lamp) {
      lamp = stationSignalMaterial(scene, signal);
      lamps.set(signal, lamp);
    }
    return lamp;
  };
  const finish = (
    mesh: Mesh,
    node: TransformNode,
    material: Material,
    glows: boolean,
  ) => {
    mesh.parent = node;
    mesh.material = material;
    mesh.isPickable = false;
    mesh.receiveShadows = !glows;
    mesh.layerMask |= COVERED;
    setMeshRole(mesh, glows ? "effect" : "wall");
    // Tinted panes hide a person too: a lift has four of them, one behind the other.
    if (material === materials.clear && mesh.metadata.seePlayer === undefined)
      alwaysOpens(mesh);
    mesh.computeWorldMatrix(true);
    mesh.freezeWorldMatrix();
    return mesh;
  };
  const LAYERS = ["solid", "clear"] as const;
  const SOLID_ONLY = ["solid"] as const;
  const stampScale = new Vector3();
  const stampRot = new Quaternion();
  const stampPos = new Vector3();
  const stampMat = new Matrix();
  const ways = stationWaysOf(station);
  const camMask = (camera: TowardsCamera) =>
    (faces([1, 0], camera) ? 1 : 0) |
    (faces([-1, 0], camera) ? 2 : 0) |
    (faces([0, 1], camera) ? 4 : 0) |
    (faces([0, -1], camera) ? 8 : 0);
  const PREWARM_MS = 0.22;

  /** Moving (or repeated static) pieces: one mesh for each kind, one matrix for each place. */
  function stamps(
    node: TransformNode,
    name: string,
    options: {
      cullDownward?: boolean;
      still?: boolean;
      layers?: readonly ("solid" | "clear")[];
    } = {},
  ) {
    const layers = options.layers ?? LAYERS;
    const kinds = new Map<
      string,
      { meshes: Mesh[]; room: number; count: number; matrices?: Float32Array }
    >();
    type Placed = StationStamp & {
      row: number;
      /** Rows of the rooms before and behind it, where it takes their light. */
      between?: readonly [before: number, behind: number];
    };
    const keyOf = (stamp: Pick<Placed, "id" | "row" | "between">) =>
      `${stamp.id}|${stamp.row}|${stamp.between ?? ""}`;
    const ensureKind = (sample: Pick<Placed, "id" | "row" | "between">) => {
      const key = keyOf(sample);
      let kind = kinds.get(key);
      if (kind) return kind;
      const piece = kit.piece(sample.id);
      const meshes = layers.flatMap((layer) => {
        if (!piece?.lods[0]?.[layer]) return [];
        const geometry = createStationGeometry(
          sample.row,
          options.cullDownward && layer === "solid"
            ? { cullDownward: true }
            : {},
        );
        kit.stamp(geometry, sample.id, 0, 0, 0, 0, { layer });
        const { id, row, between = [row, row] } = sample,
          middle = (kit.piece(id)?.cells[0] ?? 1) / 2,
          { ambient, highM, beforeM, leafWatts } = NEGLECTED;
        if (options.still)
          geometry.light(
            [],
            neglected ? ambient : AMBIENT.still,
            true,
            neglected,
          );
        else if (neglected)
          geometry.light(
            [-beforeM, beforeM].map((z, i) =>
              lampAt([middle, highM, z], leafWatts, between[i]!),
            ),
            ambient,
            false,
            true,
          );
        else geometry.light([], AMBIENT.moving);
        const mesh = geometry.build(`${name} ${sample.id} ${layer}`, scene);
        if (mesh && /^leaf\.(?!lift)/.test(sample.id)) staysSolid(mesh);
        if (!mesh) return [];
        const done = finish(mesh, node, materials[layer], layer === "clear");
        done.setEnabled(false);
        return [done];
      });
      kinds.set(key, (kind = { meshes, room: 0, count: 0 }));
      return kind;
    };
    const apply = (list: readonly Placed[]) => {
      const placed = new Map<string, Placed[]>();
      for (const stamp of list) {
        const key = keyOf(stamp);
        const mine = placed.get(key);
        if (mine) mine.push(stamp);
        else placed.set(key, [stamp]);
      }
      for (const [key, entry] of kinds) {
        if (!placed.has(key) && entry.count !== 0) {
          entry.count = 0;
          for (const mesh of entry.meshes) mesh.setEnabled(false);
        }
      }
      for (const [key, mine] of placed) {
        let kind = kinds.get(key);
        let dirty = false;
        if (!kind) {
          kind = ensureKind(mine[0]!);
          dirty = true;
        }
        if (mine.length > kind.room || !kind.matrices) {
          kind.room = Math.max(8, Math.ceil(mine.length / 8) * 8);
          kind.matrices = new Float32Array(kind.room * 16);
          dirty = true;
        }
        if (mine.length !== kind.count) dirty = true;
        const matrices = kind.matrices;
        const m = stampMat.m;
        for (let i = 0; i < mine.length; i++) {
          const { x, y, z, turn, stretch } = mine[i]!;
          stampScale.set(stretch[0], stretch[2], stretch[1]);
          Quaternion.RotationAxisToRef(Vector3.UpReadOnly, turn, stampRot);
          stampPos.set(x, z, -y);
          Matrix.ComposeToRef(stampScale, stampRot, stampPos, stampMat);
          const off = i * 16;
          if (!dirty) {
            for (let k = 0; k < 16; k++) {
              if (matrices[off + k] !== m[k]) {
                dirty = true;
                break;
              }
            }
          }
          if (dirty) stampMat.copyToArray(matrices, off);
        }
        if (!dirty) continue;
        kind.count = mine.length;
        for (const mesh of kind.meshes) {
          mesh.thinInstanceSetBuffer("matrix", matrices, 16, false);
          mesh.thinInstanceCount = mine.length;
          mesh.thinInstanceRefreshBoundingInfo(true);
          mesh.setEnabled(true);
        }
      }
    };
    return Object.assign(apply, {
      has: (sample: Pick<Placed, "id" | "row" | "between">) =>
        kinds.has(keyOf(sample)),
      prepare: (sample: Pick<Placed, "id" | "row" | "between">) => {
        ensureKind(sample);
      },
    });
  }

  const signalGeometryCache = new Map<
    string,
    { raw?: PackedStationMesh; glows: readonly StationGlow[] }
  >();
  const getSignalGeometry = (id: string) => {
    let cached = signalGeometryCache.get(id);
    if (cached) return cached;
    const geometry = createStationGeometry(0);
    if (id === "__bar__")
      geometry.box("emit_b", [-0.5, -0.5, 0], [0.5, 0.5, 1]);
    else kit.stamp(geometry, id, 0, 0, 0, 0, { layer: "signal" });
    const raw = geometry.packCompact();
    cached = { raw, glows: geometry.glows };
    signalGeometryCache.set(id, cached);
    return cached;
  };

  /** Thin-instanced signal lamps for one signal color on a deck; avoids rebuilding
   * merged signal geometry on every door toggle, wall cut or room boundary crossing. */
  function signalStamps(
    node: TransformNode,
    deck: number,
    signal: StationSignal,
  ) {
    const kinds = new Map<
      string,
      {
        mesh?: Mesh;
        glows: readonly StationGlow[];
        room: number;
        count: number;
        matrices?: Float32Array;
      }
    >();
    const ensure = (id: string) => {
      let kind = kinds.get(id);
      if (kind) return kind;
      const { raw, glows } = getSignalGeometry(id);
      const mesh = raw
        ? finish(
            createPrepackedStationMesh(
              `station signal ${deck} ${signal}`,
              scene,
              raw,
            ),
            node,
            lampOf(signal),
            true,
          )
        : undefined;
      mesh?.setEnabled(false);
      kinds.set(id, (kind = { mesh, glows, room: 0, count: 0 }));
      return kind;
    };
    const transformGlow = (
      g: StationGlow,
      { x: ox, y: oy, z: oz, turn, stretch }: StationStamp,
    ): StationGlow => {
      const c = Math.cos(turn),
        s = Math.sin(turn),
        [sx, sy, sz] = stretch;
      const lx = g.at[0] * sx,
        ly = -g.at[2] * sy,
        lz = g.at[1] * sz;
      const arrow = ([vx, vz, nvy]: readonly [number, number, number]): [
        number,
        number,
        number,
      ] => {
        const ax = vx * sx,
          ay = -nvy * sy,
          az = vz * sz;
        return [ax * c - ay * s, az, -(ax * s + ay * c)];
      };
      return {
        ...g,
        at: [ox + lx * c - ly * s, oz + lz, -(oy + lx * s + ly * c)],
        u: arrow(g.u),
        v: arrow(g.v),
      };
    };
    const apply = (list: readonly StationStamp[]): StationGlow[] => {
      const placed = new Map<string, StationStamp[]>();
      for (const stamp of list) {
        const mine = placed.get(stamp.id);
        if (mine) mine.push(stamp);
        else placed.set(stamp.id, [stamp]);
      }
      for (const [id, entry] of kinds) {
        if (!placed.has(id) && entry.count !== 0) {
          entry.count = 0;
          entry.mesh?.setEnabled(false);
        }
      }
      const outGlows: StationGlow[] = [];
      for (const [id, mine] of placed) {
        const kind = ensure(id);
        if (kind.glows.length)
          for (let i = 0; i < mine.length; i++) {
            const st = mine[i]!;
            for (let j = 0; j < kind.glows.length; j++)
              outGlows.push(transformGlow(kind.glows[j]!, st));
          }
        if (!kind.mesh) continue;
        let dirty = mine.length !== kind.count;
        if (mine.length > kind.room || !kind.matrices) {
          kind.room = Math.max(8, Math.ceil(mine.length / 8) * 8);
          kind.matrices = new Float32Array(kind.room * 16);
          dirty = true;
        }
        const matrices = kind.matrices;
        const m = stampMat.m;
        for (let i = 0; i < mine.length; i++) {
          const { x, y, z, turn, stretch } = mine[i]!;
          stampScale.set(stretch[0], stretch[2], stretch[1]);
          Quaternion.RotationAxisToRef(Vector3.UpReadOnly, turn, stampRot);
          stampPos.set(x, z, -y);
          Matrix.ComposeToRef(stampScale, stampRot, stampPos, stampMat);
          const off = i * 16;
          if (!dirty) {
            for (let k = 0; k < 16; k++) {
              if (matrices[off + k] !== m[k]) {
                dirty = true;
                break;
              }
            }
          }
          if (dirty) stampMat.copyToArray(matrices, off);
        }
        if (!dirty) continue;
        kind.count = mine.length;
        kind.mesh.thinInstanceSetBuffer("matrix", matrices, 16, false);
        kind.mesh.thinInstanceCount = mine.length;
        kind.mesh.thinInstanceRefreshBoundingInfo(true);
        kind.mesh.setEnabled(true);
      }
      return outGlows;
    };
    return Object.assign(apply, {
      dispose() {
        for (const kind of kinds.values()) kind.mesh?.dispose();
        kinds.clear();
      },
    });
  }

  return {
    deck(node, deck) {
      const ALL_SIGNALS: readonly StationSignal[] = [
        "calm",
        "go",
        "stop",
        "scan",
      ];
      interface BuiltItem {
        meshes: Mesh[];
        glow: readonly StationGlow[];
      }
      interface ItemSlot {
        variants: Map<string, BuiltItem>;
        shownKey?: string;
        wantedKey?: string;
        build?: () => Generator<void, BuiltItem>;
      }
      const slots = new Map<string, ItemSlot>();
      const pending = new Set<string>();
      const meshSeq = { solid: 0, clear: 0 };
      const signalPools = new Map<
          StationSignal,
          ReturnType<typeof signalStamps>
        >(
          ALL_SIGNALS.map((signal) => [
            signal,
            signalStamps(node, deck, signal),
          ]),
        ),
        signalKeys = new Map<StationSignal, string>(),
        signalGlows = new Map<StationSignal, readonly StationGlow[]>(),
        signalCardCache = new Map<StationSignal, Float32Array>(),
        landingDoorBare = new Map<string, boolean>();
      let solidCardCache: Float32Array | undefined,
        solidGlowsDirty = true,
        cachedGlowPlace: Matrix | undefined;
      /** Soft light round the lamps, in the frame of the wing's deck. */
      const glows = {
        solid: [] as readonly StationGlow[],
        signal: [] as [StationSignal, readonly StationGlow[]][],
      };
      const move = stamps(node, "station ways");
      const buttonMove = stamps(node, `station ways ${deck} solid`, {
        cullDownward: true,
        still: true,
        layers: SOLID_ONLY,
      });
      let buttonKey = "";
      const stop = (shaft: { link: StationShaft["link"] }) =>
        rowOf(shaft.link.stops.find((s) => s.deck === deck)?.room);
      const getSlot = (id: string): ItemSlot => {
        let slot = slots.get(id);
        if (!slot) slots.set(id, (slot = { variants: new Map() }));
        return slot;
      };
      const setEnabled = (built: BuiltItem | undefined, on: boolean) => {
        if (!built) return;
        for (const mesh of built.meshes) mesh.setEnabled(on);
      };
      const rebuildSolidGlows = () => {
        if (!solidGlowsDirty) return;
        solidGlowsDirty = false;
        const all: StationGlow[] = [];
        for (const slot of slots.values()) {
          if (slot.shownKey === undefined) continue;
          const built = slot.variants.get(slot.shownKey);
          if (built?.glow.length) for (const g of built.glow) all.push(g);
        }
        glows.solid = all;
        solidCardCache = undefined;
      };
      /** Builds one static item (solid + optional clear) incrementally, hidden until swapped in. */
      function* buildItemSteps(
        slotId: string,
        layers: readonly ("solid" | "clear")[],
        draw: (
          layer: "solid" | "clear",
          painted: (row: number) => StationSink,
          feel: (at: StationPoint, z: number, row: number) => void,
        ) => Generator<void, void> | void,
      ): Generator<void, BuiltItem> {
        const made: Mesh[] = [];
        let complete = false;
        let glow: readonly StationGlow[] = [];
        try {
          for (const layer of layers) {
            const geometry = createStationGeometry(
                0,
                layer === "solid" ? { cullDownward: true } : {},
              ),
              painted = (row: number) => withRow(geometry, row),
              felt: StationLight[] = [];
            const feel = ([x, y]: StationPoint, z: number, row: number) => {
              if (neglected)
                felt.push(lampAt([x, z, -y], NEGLECTED.stillWatts, row));
            };
            const gen = draw(layer, painted, feel);
            if (gen) yield* gen;
            else yield;
            if (geometry.triangles > 0) {
              yield* geometry.lightSteps(
                [
                  ...geometry.lamps.map(({ at, watts, slot, row }) => ({
                    at,
                    watts,
                    color: materials.lampColor(slot, row),
                  })),
                  ...felt,
                ],
                neglected ? NEGLECTED.ambient : AMBIENT.still,
                true,
                neglected,
              );
              if (layer === "solid") glow = geometry.glows;
              const make = yield* geometry.packSteps();
              yield;
              const idx = meshSeq[layer]++;
              const mesh = make(
                idx
                  ? `station ways ${deck} ${layer}#${idx}`
                  : `station ways ${deck} ${layer}`,
                scene,
              );
              if (mesh) {
                mesh.setEnabled(false);
                made.push(
                  finish(mesh, node, materials[layer], layer === "clear"),
                );
              }
              yield;
            }
          }
          complete = true;
          return { meshes: made, glow };
        } finally {
          if (!complete) for (const mesh of made) mesh.dispose();
        }
      }
      const besideLamps = (
        { id, rect: [x0, y0, x1, y1] }: StationShaft["link"],
        own: "flight" | "well" | "landing",
        painted: (row: number) => StationSink,
      ) => {
        const near = ({ rect: r }: StationShaft["link"]) =>
          r[0] < x1 + 8 && r[2] > x0 - 8 && r[1] < y1 + 8 && r[3] > y0 - 8;
        for (const s of ways.stairs.values()) {
          if (!near(s.link)) continue;
          const sink = lampsOnly(painted(stop(s)));
          if (s.lower === deck && (s.link.id !== id || own !== "flight"))
            pieces.flight(sink, s, "solid", station);
          if (s.upper === deck && (s.link.id !== id || own !== "well"))
            pieces.well(sink, s, "solid", station);
        }
        for (const s of ways.shafts.values())
          if (s.doors.has(deck) && s.link.id !== id && near(s.link))
            pieces.landingBase(
              lampsOnly(painted(stop(s))),
              s,
              deck,
              "solid",
              station,
            );
      };
      const makeFlight = (stair: StationStair) => () =>
        buildItemSteps(
          `flight:${stair.link.id}`,
          LAYERS,
          function* (layer, painted, feel) {
            yield* pieces.flightSteps(
              painted(stop(stair)),
              stair,
              layer,
              station,
            );
            if (layer === "solid") besideLamps(stair.link, "flight", painted);
            const [x0, y0, x1, y1] = stair.link.rect,
              up = stair.link.up!;
            for (const share of [0, 0.5]) {
              const t = up === "n" || up === "e" ? share : 1 - share;
              feel(
                up === "n" || up === "s"
                  ? [(x0 + x1) / 2, y0 + (y1 - y0) * t]
                  : [x0 + (x1 - x0) * t, (y0 + y1) / 2],
                NEGLECTED.highM + stair.rise * share,
                stop(stair),
              );
            }
            yield;
          },
        );
      const makeWell = (stair: StationStair) => () =>
        buildItemSteps(`well:${stair.link.id}`, LAYERS, (layer, painted) => {
          pieces.well(painted(stop(stair)), stair, layer, station);
          if (layer === "solid") besideLamps(stair.link, "well", painted);
        });
      /** Camera-independent steps of a stair pit; built once per stair. */
      const makeStairPitFlight = (stair: StationStair) => () =>
        buildItemSteps(
          `stairPitFlight:${stair.link.id}`,
          LAYERS,
          function* (layer, painted) {
            const falling = sinking(painted(stop(stair)), pitLight(stair.rise));
            yield* pieces.flightSteps(falling, stair, layer, station);
            yield;
          },
        );
      /** Camera-dependent pit walls of a stair pit (solid lod-1 only). */
      const makeStairPitWalls =
        (stair: StationStair, camera: TowardsCamera) => () =>
          buildItemSteps(
            `stairPitWalls:${stair.link.id}`,
            SOLID_ONLY,
            (_, painted) => {
              const falling = sinking(
                painted(stop(stair)),
                pitLight(stair.rise),
              );
              pieces.pitWalls(falling, stair.link, stair.rise, camera, stair);
              pieces.flight(lampsOnly(falling), stair, "solid", station);
            },
          );
      const makeShaftPit = (shaft: StationShaft, camera: TowardsCamera) => () =>
        buildItemSteps(
          `shaftPit:${shaft.link.id}`,
          SOLID_ONLY,
          (_, painted) => {
            pieces.shaftPit(
              painted(stop(shaft)),
              shaft,
              deck,
              plan.deckPitchM,
              camera,
            );
          },
        );
      /** Camera-independent landing structure (posts, panes, doors, call button). */
      const makeLandingBase =
        (shaft: StationShaft, cut: readonly StationSide[]) => () =>
          buildItemSteps(
            `landing:${shaft.link.id}`,
            LAYERS,
            function* (layer, painted, feel) {
              const sink = painted(stop(shaft)),
                door = shaft.doors.get(deck);
              if (door) feel(door.a, NEGLECTED.highM, stop(shaft));
              yield* pieces.landingBaseSteps(
                sink,
                shaft,
                deck,
                layer,
                station,
                cut,
              );
              pieces.callButton(sink, shaft, deck, layer);
              if (layer === "solid")
                besideLamps(shaft.link, "landing", painted);
              yield;
            },
          );
      /** Tiny camera-dependent lift sign board(s), built in ~0.02 ms. */
      const makeLandingMark =
        (
          shaft: StationShaft,
          camera: TowardsCamera,
          cut: readonly StationSide[],
        ) =>
        () =>
          buildItemSteps(
            `landingMark:${shaft.link.id}`,
            SOLID_ONLY,
            (_, painted) => {
              pieces.landingMark(
                painted(stop(shaft)),
                shaft,
                deck,
                camera,
                station,
                cut,
              );
            },
          );
      const makeAirlock =
        (way: StationDoorway, low: boolean, camera: TowardsCamera) => () =>
          buildItemSteps(
            `airlock:${way.id}`,
            LAYERS,
            (layer, painted, feel) => {
              const sink = painted(rowOf(way.door.a));
              for (const { id, from } of besideOf(way)) {
                const at: [number, number] = [
                  (way.a[0] + way.b[0]) / 2,
                  (way.a[1] + way.b[1]) / 2,
                ];
                at[1 - way.axis]! += from * NEGLECTED.beforeM;
                feel(at, NEGLECTED.highM, rowOf(id));
              }
              if (!low)
                for (const from of [-1, 1] as const)
                  pieces.portalHalf(sink, way, from, layer);
              if (way.id === way.door.id)
                pieces.airlock(sink, way, camera, layer);
            },
          );
      const makeGate = (gate: StationGate) => () =>
        buildItemSteps(`gate:${gate.id}`, LAYERS, (layer, painted) => {
          pieces.scanner(
            painted(rowOf(plan.fixtures.find((f) => f.id === gate.id)?.room)),
            gate,
            layer,
          );
        });

      /** Static items on this deck that never depend on camera or wall cuts; prepared ahead in tiny slices. */
      const prewarmDefs: {
        slotId: string;
        variantKey: string;
        build: () => Generator<void, BuiltItem>;
      }[] = [];
      for (const stair of ways.stairs.values()) {
        if (stair.lower === deck) {
          prewarmDefs.push({
            slotId: `flight:${stair.link.id}`,
            variantKey: "",
            build: makeFlight(stair),
          });
        }
        if (stair.upper === deck)
          prewarmDefs.push({
            slotId: `well:${stair.link.id}`,
            variantKey: "",
            build: makeWell(stair),
          });
      }
      for (const shaft of ways.shafts.values()) {
        if (shaft.doors.has(deck))
          prewarmDefs.push({
            slotId: `landing:${shaft.link.id}`,
            variantKey: "",
            build: makeLandingBase(shaft, []),
          });
      }
      for (const gate of ways.gates.values()) {
        if (gate.deck === deck)
          prewarmDefs.push({
            slotId: `gate:${gate.id}`,
            variantKey: "",
            build: makeGate(gate),
          });
      }
      /** Unique door/lift leaf kinds on this deck; prepared 1 per slice ahead of room entry. */
      const prewarmLeafs: {
        id: string;
        row: number;
        between?: readonly [number, number];
      }[] = [];
      const seenLeafs = new Set<string>();
      const pushLeaf = (
        id: string,
        row: number,
        between?: readonly [number, number],
      ) => {
        const key = `${id}|${row}|${between ?? ""}`;
        if (seenLeafs.has(key)) return;
        seenLeafs.add(key);
        prewarmLeafs.push({ id, row, between });
      };
      for (const way of ways.doorways.values()) {
        if (way.door.deck !== deck) continue;
        const row = rowOf(way.door.a);
        for (const low of [false, true]) {
          for (const st of doorPanelStamps(kit, way, 0, low))
            pushLeaf(st.id, row, facing(way, st.turn));
        }
      }
      for (const shaft of ways.shafts.values()) {
        if (!shaft.doors.has(deck) || shaft.link.kind === "hoist") continue;
        const row = stop(shaft);
        pushLeaf(`leaf.lift.${glazing(shaft)}`, row);
        if (shaft.link.kind === "goods-lift") pushLeaf("leaf.low.1", row);
      }
      let prewarmLeafIdx = 0;
      let prewarmIdx = 0;

      /** Active incremental build: either for a visible slot, or a background pre-warm item. */
      let activeWork:
        | {
            slotId: string;
            variantKey: string;
            gen: Generator<void, BuiltItem>;
            prewarm: boolean;
          }
        | undefined;
      let met = false,
        sawVisible = false,
        wantedCount = 0;
      const complete = () => {
        for (const id of pending) {
          const slot = slots.get(id);
          if (
            slot &&
            slot.wantedKey !== undefined &&
            slot.shownKey === undefined
          )
            return false;
        }
        return true;
      };
      const hasVisibleWork = () =>
        (!!activeWork && !activeWork.prewarm) || pending.size > 0;
      const cancelWork = () => {
        if (!activeWork) return;
        activeWork.gen.return({ meshes: [], glow: [] });
        // The item of a broken off warm-up has its turn again.
        if (activeWork.prewarm) prewarmIdx--;
        activeWork = undefined;
      };
      const pickNextPending = () => {
        // Prioritize items that are not shown yet over camera-turn variant swaps.
        let fallback: string | undefined;
        for (const id of pending) {
          const slot = slots.get(id);
          if (
            !slot ||
            slot.wantedKey === undefined ||
            slot.variants.has(slot.wantedKey)
          ) {
            pending.delete(id);
            continue;
          }
          if (slot.shownKey === undefined) return id;
          if (!fallback) fallback = id;
        }
        return fallback;
      };
      const stepSolids = (until: number) => {
        // Behind a hatch nobody misses what is still being built. Whoever comes in sees every
        // door and stair at once; from then on only a new look of them takes its time.
        if (!met && node.isEnabled()) {
          met = true;
          if (!complete()) until = Infinity;
        }
        let changed = false;
        const start = performance.now();
        // If visible work arrived while a background pre-warm was running, preempt pre-warm.
        if (activeWork?.prewarm && pending.size > 0) cancelWork();
        while (true) {
          if (!activeWork) {
            const nextId = pickNextPending();
            if (!nextId) break;
            const slot = slots.get(nextId)!;
            if (!slot.build || slot.wantedKey === undefined) {
              pending.delete(nextId);
              continue;
            }
            activeWork = {
              slotId: nextId,
              variantKey: slot.wantedKey,
              gen: slot.build(),
              prewarm: false,
            };
          }
          if (activeWork.prewarm) break;
          const done = stepUntil(activeWork.gen, until);
          if (!done) break;
          const { slotId, variantKey } = activeWork;
          const built = done.value;
          activeWork = undefined;
          const slot = getSlot(slotId);
          slot.variants.set(variantKey, built);
          if (slot.wantedKey === variantKey) {
            if (slot.shownKey !== variantKey) {
              setEnabled(
                slot.shownKey !== undefined
                  ? slot.variants.get(slot.shownKey)
                  : undefined,
                false,
              );
              setEnabled(built, true);
              slot.shownKey = variantKey;
              solidGlowsDirty = true;
              changed = true;
            }
            pending.delete(slotId);
          }
          if (until !== Infinity && performance.now() >= until) break;
        }
        // When visible items on this active deck are all ready, prepare remaining leaf kinds
        // and static items ahead of time in tiny portions so walking into a new room never stalls.
        if (
          !changed &&
          met &&
          sawVisible &&
          wantedCount > 0 &&
          node.isEnabled() &&
          until !== Infinity &&
          pending.size === 0 &&
          (activeWork?.prewarm ||
            prewarmLeafIdx < prewarmLeafs.length ||
            prewarmIdx < prewarmDefs.length)
        ) {
          const prewarmUntil = Math.min(until, start + PREWARM_MS);
          if (performance.now() < prewarmUntil) {
            if (!activeWork && prewarmLeafIdx < prewarmLeafs.length) {
              while (prewarmLeafIdx < prewarmLeafs.length) {
                const sample = prewarmLeafs[prewarmLeafIdx++]!;
                if (!move.has(sample)) {
                  move.prepare(sample);
                  break;
                }
              }
            } else {
              if (!activeWork) {
                while (prewarmIdx < prewarmDefs.length) {
                  const def = prewarmDefs[prewarmIdx++]!;
                  const slot = getSlot(def.slotId);
                  if (!slot.variants.has(def.variantKey)) {
                    activeWork = {
                      slotId: def.slotId,
                      variantKey: def.variantKey,
                      gen: def.build(),
                      prewarm: true,
                    };
                    break;
                  }
                }
              }
              if (activeWork?.prewarm) {
                const done = stepUntil(activeWork.gen, prewarmUntil);
                if (done) {
                  const { slotId, variantKey } = activeWork;
                  activeWork = undefined;
                  getSlot(slotId).variants.set(variantKey, done.value);
                }
              }
            }
          }
        }
        if (changed) rebuildSolidGlows();
        return changed;
      };
      return {
        still(look) {
          const {
              doors,
              landings,
              flights,
              wells,
              pits,
              gates,
              camera,
              rooms,
            } = look,
            cm = camMask(camera);
          // Thin-instanced button posts: zero deck rebuilds when rooms enter/leave view.
          const buttons = doors.filter(
            ({ way }) => way.timing.mode === "button",
          );
          const nextButtonKey = buttons.map(({ way }) => way.id).join();
          if (nextButtonKey !== buttonKey) {
            buttonKey = nextButtonKey;
            const list: (StationStamp & { row: number })[] = [];
            for (const { way } of buttons) {
              const { axis, a, b } = way,
                along = b[axis] + 0.95,
                line = a[1 - axis]!,
                row = rowOf(way.door.a);
              for (const out of [-1, 1] as const) {
                list.push({
                  id: "button.post",
                  x: axis === 0 ? along : line + out * BUTTON_OUT_M,
                  y: axis === 0 ? line + out * BUTTON_OUT_M : along,
                  z: 0,
                  turn: turnTo(axis === 0 ? [0, out] : [out, 0]),
                  stretch: [1, 1, 1],
                  row,
                });
              }
            }
            buttonMove(list);
          }

          // Per-item static cache: each flight, well, landing, pit, airlock, and gate is
          // built once per unique variant and toggled via setEnabled.
          const wanted = new Map<
            string,
            { variantKey: string; build: () => Generator<void, BuiltItem> }
          >();
          for (const { way, low } of doors) {
            if (way.door.kind !== "airlock") continue;
            let sideBits = 0;
            if (way.id === way.door.id && way.chamber) {
              let bit = 1;
              for (const [, axis, , , , normal] of sidesOf(way.chamber)) {
                if (axis !== way.axis) {
                  if (faces(normal, camera)) sideBits |= bit;
                  bit <<= 1;
                }
              }
            }
            wanted.set(`airlock:${way.id}`, {
              variantKey: `${low ? 1 : 0}:${sideBits}`,
              build: makeAirlock(way, low, camera),
            });
          }
          for (const { shaft, cut } of landings) {
            const hoist = shaft.link.kind === "hoist";
            const cutKey = hoist ? "" : cut.join("");
            wanted.set(`landing:${shaft.link.id}`, {
              variantKey: cutKey,
              build: makeLandingBase(shaft, cut),
            });
            if (!hoist)
              wanted.set(`landingMark:${shaft.link.id}`, {
                variantKey: `${cutKey}:${cm}`,
                build: makeLandingMark(shaft, camera, cut),
              });
          }
          for (const stair of flights) {
            wanted.set(`flight:${stair.link.id}`, {
              variantKey: "",
              build: makeFlight(stair),
            });
          }
          for (const stair of wells) {
            wanted.set(`well:${stair.link.id}`, {
              variantKey: "",
              build: makeWell(stair),
            });
          }
          for (const stair of pits.stairs) {
            wanted.set(`stairPitFlight:${stair.link.id}`, {
              variantKey: "",
              build: makeStairPitFlight(stair),
            });
            wanted.set(`stairPitWalls:${stair.link.id}`, {
              variantKey: String(cm),
              build: makeStairPitWalls(stair, camera),
            });
          }
          for (const shaft of pits.shafts) {
            wanted.set(`shaftPit:${shaft.link.id}`, {
              variantKey: String(cm),
              build: makeShaftPit(shaft, camera),
            });
          }
          for (const { gate } of gates) {
            wanted.set(`gate:${gate.id}`, {
              variantKey: "",
              build: makeGate(gate),
            });
          }
          wantedCount = wanted.size;
          if (
            doors.length ||
            flights.length ||
            wells.length ||
            landings.length ||
            gates.length
          )
            sawVisible = true;

          // Hide items that left view; cancel active work if it targeted a hidden/stale variant.
          for (const [slotId, slot] of slots) {
            const req = wanted.get(slotId);
            if (!req) {
              slot.wantedKey = undefined;
              slot.build = undefined;
              pending.delete(slotId);
              if (slot.shownKey !== undefined) {
                setEnabled(slot.variants.get(slot.shownKey), false);
                slot.shownKey = undefined;
                solidGlowsDirty = true;
              }
              if (
                activeWork &&
                !activeWork.prewarm &&
                activeWork.slotId === slotId
              )
                cancelWork();
            }
          }
          // Activate cached variants immediately; queue only missing variants.
          for (const [slotId, { variantKey, build }] of wanted) {
            const slot = getSlot(slotId);
            slot.wantedKey = variantKey;
            const cached = slot.variants.get(variantKey);
            if (cached) {
              slot.build = undefined;
              pending.delete(slotId);
              if (slot.shownKey !== variantKey) {
                setEnabled(
                  slot.shownKey !== undefined
                    ? slot.variants.get(slot.shownKey)
                    : undefined,
                  false,
                );
                setEnabled(cached, true);
                slot.shownKey = variantKey;
                solidGlowsDirty = true;
              }
              if (
                activeWork &&
                !activeWork.prewarm &&
                activeWork.slotId === slotId &&
                activeWork.variantKey !== variantKey
              )
                cancelWork();
            } else {
              slot.build = build;
              pending.add(slotId);
              if (
                activeWork &&
                !activeWork.prewarm &&
                activeWork.slotId === slotId &&
                activeWork.variantKey !== variantKey
              )
                cancelWork();
            }
          }
          if (solidGlowsDirty) rebuildSolidGlows();
          if (!met && node.isEnabled() && pending.size > 0) stepSolids(0);
          // Build deterministic per-signal keys so opening one door or adding a
          // stair/pit only rebuilds the affected signal color mesh(es).
          const bySignal: Record<
            StationSignal,
            {
              keys: string[];
              doors: {
                way: StationDoorway;
                low: boolean;
                sides: readonly (-1 | 1)[];
              }[];
              landings: { shaft: StationShaft; cut: readonly StationSide[] }[];
              callButtons: StationShaft[];
              gates: StationGate[];
            }
          > = {
            calm: {
              keys: [],
              doors: [],
              landings: [],
              callButtons: [],
              gates: [],
            },
            go: {
              keys: [],
              doors: [],
              landings: [],
              callButtons: [],
              gates: [],
            },
            stop: {
              keys: [],
              doors: [],
              landings: [],
              callButtons: [],
              gates: [],
            },
            scan: {
              keys: [],
              doors: [],
              landings: [],
              callButtons: [],
              gates: [],
            },
          };
          for (const { way, lamp: says, low } of doors) {
            const sig = LAMP[says];
            const bucket = bySignal[sig];
            const isBtn = way.timing.mode === "button";
            let sidesMask = 0;
            const visibleSides: (-1 | 1)[] = [];
            if (!low) {
              for (const { id, from } of besideOf(way)) {
                if (way.door.kind === "airlock") {
                  visibleSides.push(-1, 1);
                  sidesMask |= 3;
                } else if (!rooms || rooms.has(id)) {
                  visibleSides.push(from);
                  sidesMask |= from < 0 ? 1 : 2;
                }
              }
            }
            if (isBtn || visibleSides.length) {
              bucket.keys.push(`d:${way.id}:${isBtn ? 1 : 0}:${sidesMask}`);
              bucket.doors.push({ way, low, sides: visibleSides });
            }
          }
          for (const { shaft, called, cut } of landings) {
            const door = shaft.doors.get(deck);
            if (door && shaft.link.kind !== "hoist") {
              const calmBucket = bySignal.calm;
              calmBucket.keys.push(`l:${shaft.link.id}:${cut.join("")}`);
              calmBucket.landings.push({ shaft, cut });
              const btnBucket = bySignal[called ? "calm" : "go"];
              btnBucket.keys.push(`b:${shaft.link.id}`);
              btnBucket.callButtons.push(shaft);
            }
          }
          for (const { gate, state } of gates) {
            const says = gateSignal(state);
            const bucket = bySignal[says];
            bucket.keys.push(`g:${gate.id}`);
            bucket.gates.push(gate);
          }
          let signalsChanged = false;
          for (const signal of ALL_SIGNALS) {
            const bucket = bySignal[signal];
            const nextKey = bucket.keys.join("|");
            if (nextKey === (signalKeys.get(signal) ?? "")) continue;
            signalsChanged = true;
            signalKeys.set(signal, nextKey);
            signalGlows.delete(signal);
            signalCardCache.delete(signal);
            const pool = signalPools.get(signal)!;
            if (!nextKey) {
              pool([]);
              continue;
            }
            const list: StationStamp[] = [];
            for (const { way, sides } of bucket.doors) {
              if (way.timing.mode === "button") {
                const { axis, a, b } = way,
                  along = b[axis] + 0.95,
                  line = a[1 - axis]!;
                for (const out of [-1, 1] as const) {
                  list.push({
                    id: "button.post",
                    x: axis === 0 ? along : line + out * BUTTON_OUT_M,
                    y: axis === 0 ? line + out * BUTTON_OUT_M : along,
                    z: 0,
                    turn: turnTo(axis === 0 ? [0, out] : [out, 0]),
                    stretch: [1, 1, 1],
                  });
                }
              }
              if (sides.length) {
                const { axis, a, b } = way,
                  width = b[axis] - a[axis],
                  portal = portalFor(kit, way.door.kind, width);
                if (portal) {
                  for (const from of sides) {
                    const { x, y, turn } = sideStart(
                      axis,
                      a[1 - axis]!,
                      a[axis],
                      b[axis],
                      axis === 0 ? [0, from] : [from, 0],
                    );
                    list.push({
                      id: portal.id,
                      x,
                      y,
                      z: 0,
                      turn,
                      stretch: [portal.stretch, 1, 1],
                    });
                  }
                }
              }
            }
            for (const { shaft, cut } of bucket.landings) {
              const door = shaft.doors.get(deck);
              if (!door || shaft.link.kind === "hoist") continue;
              const sideEntry = sidesOf(shaft.link.rect).find(
                ([side]) => side === door.side,
              );
              if (!sideEntry) continue;
              const [name, axis, line, from, to, normal] = sideEntry;
              let bare = landingDoorBare.get(shaft.link.id);
              if (bare === undefined) {
                bare =
                  bareAlong(
                    station,
                    shaft.link,
                    deck,
                    [axis, line, from, to],
                    ["wall", "hull"],
                  ).length > 0;
                landingDoorBare.set(shaft.link.id, bare);
              }
              if (!bare && !cut.includes(name)) continue;
              const id = `lift.door.${glazing(shaft)}`,
                middle = (door.a[axis] + door.b[axis]) / 2,
                width = door.b[axis] - door.a[axis];
              list.push({
                id,
                x: axis === 0 ? middle : line,
                y: axis === 0 ? line : middle,
                z: 0,
                turn: turnTo(normal),
                stretch: [width / kit.piece(id)!.cells[0], 1, 1],
              });
            }
            for (const shaft of bucket.callButtons) {
              const door = shaft.doors.get(deck);
              if (!door || shaft.link.kind === "hoist") continue;
              const [, axis, line, , to, normal] = sidesOf(
                  shaft.link.rect,
                ).find(([side]) => side === door.side)!,
                at = Math.min(to - 0.2, door.b[axis] + 0.45),
                out = line + normal[axis ? 0 : 1]! * BUTTON_OUT_M;
              list.push({
                id: "button.post",
                x: axis === 0 ? at : out,
                y: axis === 0 ? out : at,
                z: 0,
                turn: turnTo(normal),
                stretch: [1, 1, 1],
              });
            }
            for (const gate of bucket.gates) {
              const { axis, a, b } = gate,
                midX = (a[0] + b[0]) / 2,
                midY = (a[1] + b[1]) / 2,
                length = b[axis] - a[axis],
                turn = axis === 0 ? 0 : Math.PI / 2;
              list.push({
                id: "gate.scan",
                x: midX,
                y: midY,
                z: 0,
                turn,
                stretch: [1, 1, 1],
              });
              // A bar across a closed way, and the light that runs over somebody.
              if (signal === "stop")
                list.push({
                  id: "__bar__",
                  x: midX,
                  y: midY,
                  z: 0.98,
                  turn,
                  stretch: [length, 0.08, 0.08],
                });
              if (signal === "scan")
                list.push({
                  id: "__bar__",
                  x: midX,
                  y: midY,
                  z: 1.04,
                  turn,
                  stretch: [length, 0.024, 0.03],
                });
            }
            const emitted = pool(list);
            if (emitted.length) signalGlows.set(signal, emitted);
          }
          if (signalsChanged) {
            glows.signal = [];
            for (const signal of ALL_SIGNALS) {
              const g = signalGlows.get(signal);
              if (g) glows.signal.push([signal, g]);
            }
          }
        },
        step: stepSolids,
        busy: hasVisibleWork,
        settled: complete,
        dispose: () => {
          cancelWork();
          for (const pool of signalPools.values()) pool.dispose();
          for (const slot of slots.values()) {
            for (const built of slot.variants.values())
              for (const mesh of built.meshes) mesh.dispose();
            slot.variants.clear();
          }
          slots.clear();
        },
        glow: (place) => {
          if (cachedGlowPlace !== place) {
            cachedGlowPlace = place;
            solidCardCache = undefined;
            signalCardCache.clear();
          }
          rebuildSolidGlows();
          if (!solidCardCache)
            solidCardCache = stationGlowCards(
              movedStationGlows(glows.solid, place),
              materials.lampColor,
            );
          const out: Float32Array[] = [solidCardCache];
          for (const [signal, lamps] of glows.signal) {
            let cards = signalCardCache.get(signal);
            if (!cards) {
              cards = stationGlowCards(movedStationGlows(lamps, place), () =>
                signalColor(signal),
              );
              signalCardCache.set(signal, cards);
            }
            out.push(cards);
          }
          return out;
        },
        moving({ doors, landings, camera }) {
          move([
            ...doors.flatMap(({ way, open, low }) =>
              // Open panels are inside the wall.
              open >= 1
                ? []
                : doorPanelStamps(kit, way, open, low).map((stamp) => ({
                    ...stamp,
                    row: rowOf(way.door.a),
                    between: facing(way, stamp.turn),
                  })),
            ),
            ...landings.flatMap(({ shaft, open }) =>
              liftPanelStamps(kit, shaft, deck, open, camera).map((stamp) => ({
                ...stamp,
                row: stop(shaft),
              })),
            ),
          ]);
        },
      };
    },
    cabins(node) {
      const move = stamps(node, "station cabin");
      return (cabins, camera) =>
        move(
          cabins.flatMap(({ shaft, deck, moving, z }) =>
            cabinStamps(shaft, deck, moving, z, camera).map((stamp) => ({
              ...stamp,
              row: rowOf(shaft.link.stops[0]?.room),
            })),
          ),
        );
    },
    dispose() {
      for (const lamp of lamps.values()) lamp.dispose();
    },
  };
}
/** The same sink with another row of the paint table. */
function withRow(sink: StationSink, row: number): StationSink {
  return {
    ...sink,
    mesh: (part) => sink.mesh({ ...part, palette: part.palette ?? row }),
    lamp: (at, watts, slot, palette = row) =>
      sink.lamp?.(at, watts, slot, palette),
    glow: (lamp, palette = row) => sink.glow?.(lamp, palette),
    at: (...place) => withRow(sink.at(...place), row),
  };
}
/** Only the lamps of what is drawn: its light on what stands beside it. */
const lampsOnly = (sink: StationSink): StationSink => ({
  ...sink,
  mesh: () => {},
  box: () => {},
  plate: () => {},
  glow: undefined,
  at: (...place) => lampsOnly(sink.at(...place)),
});
/** The same sink with weaker lamps, too many and too close for a glow each. */
function dimmed(sink: StationSink, share: number): StationSink {
  return {
    ...sink,
    lamp: (at, watts, ...paint) => sink.lamp?.(at, watts * share, ...paint),
    glow: undefined,
    at: (...place) => dimmed(sink.at(...place), share),
  };
}
/** The same sink with less light the lower a thing stands: `share` of a height in
 * the frame of the first sink. Glowing paint knows three strengths, then it is out. */
function sinking(
  sink: StationSink,
  share: (z: number) => number,
  up = 0,
): StationSink {
  const left = (z: number) => share(up + z);
  return {
    ...sink,
    box: (slot, from, to, { shade = 1, skip } = {}) => {
      const middle = left((from[2] + to[2]) / 2);
      sink.box(fainter(slot, middle), from, to, {
        shade: shade * middle,
        skip,
      });
    },
    plate: (slot, points, z, shade = 1) =>
      sink.plate(fainter(slot, left(z)), points, z, shade * left(z)),
    mesh: (part) => {
      const { positions } = part,
        count = positions.length / 3;
      let sum = 0;
      const shades = Array.from({ length: count }, (_, i) => {
        const z = positions[i * 3 + 2]!;
        sum += z;
        return (part.shades?.[i] ?? 1) * left(z);
      });
      sink.mesh({
        ...part,
        slot: fainter(part.slot, left(count ? sum / count : 0)),
        shades,
      });
    },
    lamp: (at, watts, ...paint) =>
      sink.lamp?.(at, watts * left(at[2]), ...paint),
    glow: undefined,
    at: (x, y, z = 0, turn) => sinking(sink.at(x, y, z, turn), share, up + z),
  };
}
/** Glowing paint with this share of its light. */
function fainter(slot: StationSlot, share: number): StationSlot {
  const lamp = /^emit_[ab]/.exec(slot)?.[0] as "emit_a" | "emit_b" | undefined;
  if (!lamp) return slot;
  const steps = [lamp, `${lamp}_mid`, `${lamp}_low`, "dark"] as const,
    fall = share > 0.7 ? 0 : share > 0.45 ? 1 : share > 0.15 ? 2 : 3;
  return steps[Math.max(fall, steps.indexOf(slot as (typeof steps)[number]))]!;
}
