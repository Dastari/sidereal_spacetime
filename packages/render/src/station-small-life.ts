/**
 * Small things that live in a neglected station: a pipe that drips into a bucket, and a floor cleaner
 * that lost its way. Looks only. Nothing is made before a room with one of them is seen, all drops are
 * one draw and the cleaner is another.
 */
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { StationPoint } from "@sidereal/content/station-plan";
import { stationPieceRows } from "@sidereal/content/station-things";
import { wingToStation } from "@sidereal/sim/station-structure";
import { stationFurnishRow } from "./station-furnish/furnish";
import { stationFurnishPiece } from "./station-furnish/game-furnish";
import { createStationKit } from "./station-kit/kit-file";
import { dress } from "./station-shops/bake";
import { createStationGeometry } from "./station/geometry";
import { stationRoomRow } from "./station/materials";
import type { StationView } from "./station/station-view";
import {
  createFeelBatch,
  packDirection,
  Shape,
  type FeelBatch,
} from "./weapon-feel/batch";

const LEAK = "den.pipe.leak",
  SWEEPER = "den.sweeper";
/** On the piece, metres: where a drop lets go, and the water of the bucket under it. From their
 * drawings (scripts/art_library/station_furnish/den.py). */
const JOINT = [0.3, -0.27, 1.71] as const,
  WATER_M = 0.21;
/** A drop swells, falls and rings, seconds; two of them take turns. */
const DROP_S = 2.3,
  SWELL_S = 1.5,
  RINGS_S = 0.7,
  GRAVITY = 9.81;
const FALL_S = Math.sqrt((2 * (JOINT[2] - WATER_M)) / GRAVITY);
/** Old water in bad light. */
const DROP = [0.5, 0.66, 0.62] as const;
const DOWN = packDirection({ x: 0, y: -1, z: 0 });

/** The way of the lost cleaner, in the frame of its room from its lower corner: place, where it looks
 * (0 is -Y, counter-clockwise, degrees), and the seconds it takes to get there. The bucket is in its way. */
type Step = readonly [x: number, y: number, faceDeg: number, seconds: number];
export const SWEEPERS: Readonly<
  Record<string, { room: string; way: readonly Step[] }>
> = {
  nelcynda: {
    room: "wash",
    way: [
      [18.1, 5.9, 90, 3.2],
      [18.1, 5.9, 90, 1.2],
      [18.1, 5.9, 163, 1.4],
      [18.5, 7.25, 163, 3.6],
      [18.5, 7.25, 99, 1.3],
      // Into the bucket, back, and once more, beside it: from the camera a tank stands before it.
      [19.79, 7.45, 99, 2.9],
      [19.45, 7.4, 99, 1],
      [19.45, 7.4, 90, 0.7],
      [19.79, 7.42, 90, 0.8],
      [19.3, 7.4, 90, 1.4],
      // Did it get wet there? It thinks about it.
      [19.3, 7.4, 90, 2.6],
      [19.3, 7.4, 37, 1.8],
      [20.7, 5.55, 37, 4.6],
      [20.7, 5.55, -78, 2.4],
      [18.6, 5.1, -78, 5.2],
      // Out from behind the tanks into the open, for no reason, and back.
      [14, 4.4, -81, 11.5],
      [14, 4.4, -81, 1.5],
      [14, 4.4, -250, 3.4],
      [18.1, 5.9, -250, 10.9],
      [18.1, 5.9, -270, 1],
    ],
  },
};
const ease = (t: number) => t * t * (3 - 2 * t);
/** Where it is after this many seconds. It begins at its last step. */
export function sweeperAt(way: readonly Step[], seconds: number) {
  const all = way.reduce((sum, [, , , s]) => sum + s, 0);
  let left = ((seconds % all) + all) % all,
    from = way.at(-1)!;
  for (const to of way) {
    if (left <= to[3]) {
      const t = ease(left / to[3]),
        turn = ((((to[2] - from[2]) % 360) + 540) % 360) - 180;
      return {
        x: from[0] + (to[0] - from[0]) * t,
        y: from[1] + (to[1] - from[1]) * t,
        faceDeg: from[2] + turn * t,
      };
    }
    left -= to[3];
    from = to;
  }
  return { x: from[0], y: from[1], faceDeg: from[2] };
}
/** It stops for feet that are this near, metres. */
const FEET_M = 0.85;

export function createStationSmallLife(
  scene: Scene,
  parent: TransformNode,
  view: Pick<StationView, "station" | "rooms" | "materials">,
  read = stationFurnishPiece,
) {
  const { plan, furnish } = view.station;
  const wingOf = (room: string) => {
    const of = plan.rooms.find(({ id }) => id === room);
    return of && plan.wings.find(({ id }) => id === of.wing);
  };
  const leaks = plan.rooms.flatMap(({ id, deck }) => {
    const wing = wingOf(id)!,
      floor = view.station.decks.get(deck)?.elevationM ?? 0;
    return stationPieceRows(furnish, id).flatMap(({ row }) => {
      if (row[0] !== LEAK) return [];
      const [, x, y, z = 0, deg = 0] = row,
        a = (deg * Math.PI) / 180,
        at = wingToStation(wing, [
          x + Math.cos(a) * JOINT[0] - Math.sin(a) * JOINT[1],
          y + Math.sin(a) * JOINT[0] + Math.cos(a) * JOINT[1],
        ]);
      const front = a + (wing.angleDeg * Math.PI) / 180;
      return [
        {
          room: id,
          at,
          up: floor + z,
          front: [Math.sin(front), -Math.cos(front)] as const,
          /** Its wall is cut low, and the pipe is gone with it. */
          cut: false,
        },
      ];
    });
  });
  const lost = SWEEPERS[plan.id],
    home = lost && plan.rooms.find(({ id }) => id === lost.room),
    wing = home && wingOf(home.id);
  let batch: FeelBatch | undefined,
    root: TransformNode | undefined,
    wet = false,
    cleaner: Mesh | undefined,
    asked = false,
    disposed = false,
    time = 0,
    driven = 0;

  const stop = view.rooms.onCut((room, normal, low) => {
    for (const leak of leaks)
      if (
        leak.room === room &&
        leak.front[0] * normal[0] + leak.front[1] * normal[1] > 0.99
      )
        leak.cut = low;
  });

  async function fetchCleaner() {
    asked = true;
    const piece = await read(SWEEPER);
    if (!piece || disposed || !home) return;
    const geometry = createStationGeometry(stationRoomRow(plan, home)),
      kit = createStationKit([piece], stationFurnishRow);
    kit.stamp(geometry, SWEEPER, 0, 0, 0, 0, {});
    geometry.light([], 0.7);
    const mesh = geometry.build("station-lost-cleaner", scene);
    if (!mesh) return;
    mesh.material = view.materials.solid;
    dress(mesh);
    mesh.setEnabled(false);
    cleaner = mesh;
  }

  function drip({ at: [x, y], up }: (typeof leaks)[number], n: number) {
    for (let k = 0; k < 2; k++) {
      const age = (time + n * 0.7 + k * DROP_S * 0.62) % (DROP_S * 1.24),
        fall = age - SWELL_S,
        ring = fall - FALL_S;
      if (fall < 0) {
        const r = 0.006 + 0.012 * (age / SWELL_S);
        batch!.soft(
          Shape.Mote,
          0.7,
          ...([x, up + JOINT[2] - r, -y, 0, 0, 0, 0] as const),
          ...DROP,
          0.85,
          ...([r, r * 1.35, 0, 0.3] as const),
        );
      } else if (ring < 0) {
        const z = up + JOINT[2] - 0.5 * GRAVITY * fall * fall,
          long = Math.min(0.14, 0.02 + 0.02 * GRAVITY * fall);
        batch!.soft(
          Shape.Ribbon,
          0.5,
          ...([x, z + long, -y, 0, -long, 0, 0.5] as const),
          ...DROP,
          0.9,
          ...([0.014, 0.006, DOWN, DOWN] as const),
        );
      } else if (ring < RINGS_S) {
        const t = ring / RINGS_S,
          r = 0.04 + 0.12 * t;
        batch!.soft(
          Shape.Pool,
          0,
          ...([x, up + WATER_M + 0.008, -y, 0, 1, 0, 0] as const),
          ...DROP,
          0.8 * (1 - t),
          ...([r, r, 0, 0.2] as const),
        );
      }
    }
  }

  return {
    /** True when something was drawn anew. `still`: players who want less motion see nothing move. */
    update(frame: {
      dt: number;
      /** Everybody on the deck. */
      people: readonly StationPoint[];
      still?: boolean;
    }): boolean {
      const { visible } = view.rooms,
        dt = Math.min(0.1, Math.max(0, frame.dt || 0)),
        near = leaks.filter(({ room, cut }) => !cut && visible.has(room));
      let changed = false;
      time += dt;
      if (near.length && !frame.still) {
        if (!root) {
          root = new TransformNode("station-leaks", scene);
          root.parent = parent;
        }
        batch ??= createFeelBatch(scene, root, { soft: 8, solid: 1 });
        near.forEach(drip);
      }
      if (batch) {
        const drawn = !!batch.flush(time).soft;
        changed = drawn || wet;
        wet = drawn;
      }
      if (!lost || !wing) return changed;
      const node = visible.has(lost.room)
        ? view.rooms.node(lost.room)
        : undefined;
      if (!node) {
        if (cleaner?.isEnabled(false)) cleaner.setEnabled(false);
        return changed;
      }
      if (!asked) void fetchCleaner();
      if (!cleaner || cleaner.isDisposed()) {
        // It went with its room; the next one is made for the new room.
        if (cleaner) {
          cleaner = undefined;
          asked = false;
        }
        return changed;
      }
      const now = sweeperAt(lost.way, driven),
        [x, y] = wingToStation(wing, [now.x, now.y]),
        inWay = frame.people.some(
          (p) => Math.hypot(p[0] - x, p[1] - y) < FEET_M,
        );
      if (cleaner.parent !== node) cleaner.parent = node;
      cleaner.setEnabled(true);
      cleaner.position.set(x, 0, -y);
      cleaner.rotation.y = ((wing.angleDeg + now.faceDeg) * Math.PI) / 180;
      if (!inWay && !frame.still) {
        driven += dt;
        changed = true;
      }
      return changed;
    },
    dispose() {
      disposed = true;
      stop();
      batch?.dispose();
      root?.dispose();
      cleaner?.dispose();
    },
  };
}
