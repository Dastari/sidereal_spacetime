/**
 * No two walls, posts or door frames of a room may share a plane where one sees it (#3014).
 * This looks at what the game draws, from the kit, with the walls whole, cut low and mixed.
 */
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import {
  compileStation,
  PINNED_STATION_PLANS,
} from "@sidereal/sim/station-structure";
import { afterAll, expect, it } from "vitest";
import {
  readRuntimeKit,
  stationFurnishTestKit,
} from "../station-furnish/furnish-test-kit";
import { stationWornPieces } from "../station-furnish/worn";
import { STATION_KIT_URLS } from "../station-kit/game-kit";
import { createStationKit } from "../station-kit/kit-file";
import { stationKitPieces } from "../station-kit/kit-pieces";
import { finishSteps } from "../steps";
import { flatOverlaps, meshFaces, type FlatFaces } from "./flat-overlaps";
import { stationRoomLayout } from "./layout";
import { createStationMaterials } from "./materials";
import { createStationPieces } from "./pieces";
import {
  roomBatchSteps,
  type DrawnPiece,
  type RoomPiece,
} from "./room-batches";
import { createRoomStore, roomJobSteps } from "./room-job";
import { createStationRoom, type StationRoomView } from "./room-mesh";

const scene = new Scene(new NullEngine());
scene.useRightHandedSystem = true;
afterAll(() => scene.getEngine().dispose());
const pieces = createStationPieces({
  ...stationKitPieces(
    createStationKit(STATION_KIT_URLS.flatMap(readRuntimeKit)),
  ),
  worn: stationWornPieces(stationFurnishTestKit()),
});
/** Towards the camera on foot, which can be turned all the way round. */
const CAMERA = Array.from({ length: 8 }, (_, i) => {
  const [turn, down] = [(i * Math.PI) / 4, 0.95];
  return [
    Math.sin(turn) * Math.sin(down),
    Math.cos(down),
    Math.cos(turn) * Math.sin(down),
  ] as const;
});
const STATES: Record<string, (side: number) => boolean> = {
  whole: () => false,
  low: () => true,
  "every other one low": (side) => side % 2 === 0,
  "the others low": (side) => side % 2 === 1,
};
const facesOfPieces = new WeakMap<RoomPiece, FlatFaces[]>();
/** What the game draws of a wall or a post, without its glass. */
const facesIn = (node: TransformNode) => (piece: RoomPiece) => {
  const { name, part, clear } = piece as DrawnPiece;
  if (clear) return [];
  let faces = facesOfPieces.get(piece);
  if (!faces) {
    const { groups } = finishSteps(
        roomJobSteps(
          {
            lighting: {
              ...{ id: 0, lamps: new Float64Array(), walls: [] },
              ...{ ambient: 1, dirty: false },
            },
            ...{ turn: 0, tileM: 0, parts: [part] },
            groups: [{ parts: [{ part: 0, shown: true }] }],
          },
          createRoomStore(),
        ),
      ),
      { meshes, dispose } = finishSteps(
        roomBatchSteps(
          node,
          name,
          [
            {
              meshes: groups[0]!,
              material: scene.defaultMaterial,
              role: "wall",
            },
          ],
          [piece as DrawnPiece],
          () => true,
        ),
      );
    facesOfPieces.set(piece, (faces = meshes.flatMap(meshFaces)));
    dispose();
  }
  return faces;
};
function shared({ sides, corners, node }: StationRoomView) {
  const things = [
    ...sides.map((side, i) => ({ ...side, name: `wall ${i}`, on: [i] })),
    ...corners.map((post, i) => ({
      ...post,
      name: `post ${i}`,
      on: post.sides,
    })),
  ];
  return Object.entries(STATES).flatMap(([state, low]) =>
    flatOverlaps(
      things.flatMap(({ name, on, ...thing }) =>
        (on.every(low) ? thing.low : thing.full)
          .flatMap(facesIn(node))
          // One paint is no excuse: their patterns do not match.
          .map((faces) => ({ ...faces, name, paint: () => name })),
      ),
      { gapM: 0.0005, leastM2: 5e-4, towards: CAMERA },
    )
      .filter(({ a, b }) => a !== b)
      .map(
        ({ a, b, at, areaM2 }) =>
          `${state}: ${a} and ${b}, ${(areaM2 * 1e4).toFixed(0)} cm2 at ${at.map((v) => v.toFixed(2)).join()}`,
      ),
  );
}
/** Gaps in the backs of low walls, posts and door frames, through which one looks inside. */
function holes({ sides, corners, node }: StationRoomView) {
  const drawn = [...sides, ...corners].flatMap(({ low }) =>
      low.flatMap(facesIn(node)),
    ),
    floor = node.getAbsolutePosition().y;
  return sides.flatMap(({ side: { normal, turn, walls } }, i) => {
    const [ux, uy] = [Math.cos(turn), Math.sin(turn)],
      [first] = walls,
      line = first ? first.from[0] * normal[0] + first.from[1] * normal[1] : 0;
    return [0.3, 0.7].flatMap((up) => {
      /** Where something at the back of this side is as high as that. */
      const closed: [number, number][] = [];
      for (const { positions, indices } of drawn)
        for (let t = 0; t < indices.length; t += 3) {
          const corner = [0, 1, 2].map((k) => {
            const at = indices[t + k]! * 3,
              [x, y] = [positions[at]!, -positions[at + 2]!];
            return {
              along: x * ux + y * uy,
              up: positions[at + 1]! - floor - up,
              deep: x * normal[0] + y * normal[1] - line,
            };
          });
          if (corner.some(({ deep }) => deep < -0.01 || deep > 0.06)) continue;
          const cuts = corner.flatMap((p, k) => {
            const q = corner[(k + 1) % 3]!;
            return p.up * q.up > 0 || p.up === q.up
              ? []
              : [p.along + ((q.along - p.along) * p.up) / (p.up - q.up)];
          });
          if (cuts.length) closed.push([Math.min(...cuts), Math.max(...cuts)]);
        }
      closed.sort((a, b) => a[0] - b[0]);
      return walls
        .filter(({ wall }) => wall.kind === "wall" || wall.kind === "hull")
        .flatMap(({ from, length }) => {
          const start = from[0] * ux + from[1] * uy,
            open: string[] = [];
          let reached = start;
          for (const [a, b] of [...closed, [start + length, Infinity]]) {
            if (a! > start + length + 1e-6) break;
            if (a! - reached > 0.03)
              open.push(
                `side ${i}: ${(a! - reached).toFixed(2)} m open behind, ${up} m up, ${(reached - start).toFixed(2)} of ${length.toFixed(1)} m along`,
              );
            reached = Math.max(reached, b!);
          }
          return open;
        });
    });
  });
}

it.each(PINNED_STATION_PLANS.map(({ plan }) => [plan.id, plan] as const))(
  "share no plane and have no hole at any kind of joint: %s",
  { timeout: 120_000 },
  (_, plan) => {
    const station = compileStation(plan),
      materials = createStationMaterials(scene, plan),
      seen = new Set<string>(),
      found: string[] = [];
    for (const id of station.rooms.keys()) {
      const layout = stationRoomLayout(station, id)!;
      // What meets in each corner and beside each door. One room of each kind is enough.
      const kinds = layout.sides.flatMap(({ walls, openings }, i) => {
        const angle = (at: readonly number[]) =>
          layout.corners.find((c) => c.at[0] === at[0] && c.at[1] === at[1])
            ?.angle;
        return [
          ...walls.map(
            ({ from, length, wall }) =>
              `${wall.kind} ${!!wall.glass} ${layout.room.mood?.wall} ${Math.min(3, length)} ${angle(from)?.toFixed(1)}`,
          ),
          ...openings.map(({ opening, under }) => `${opening.kind} ${!!under}`),
          ...layout.frameCorners
            .filter(({ side }) => side === i)
            .map(({ kind, starts }) => `frame ${kind} ${starts}`),
        ];
      });
      if (kinds.every((kind) => seen.has(kind))) continue;
      for (const kind of kinds) seen.add(kind);
      const root = new TransformNode(id, scene),
        view = createStationRoom(
          scene,
          root,
          { ...station, furnish: undefined },
          id,
          pieces,
          materials,
        )!;
      found.push(
        ...[...shared(view), ...holes(view)].map((text) => `${id}, ${text}`),
      );
      root.dispose();
    }
    expect(found).toEqual([]);
  },
);
