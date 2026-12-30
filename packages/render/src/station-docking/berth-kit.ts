/**
 * What the berths of a station are made of (issue #776): porches, walkways, clamps and outer doors
 * from the pieces of the station kit, one shared mesh for each part, so a further berth costs an
 * instance. Sizes come from the docking rules; pieces are stretched to them.
 *
 * Frame of a berth: the wall at Y=0, the way out to -Y as the kit has it, the floor at 0.
 */
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import "@babylonjs/core/Meshes/instancedMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { StationPlan } from "@sidereal/content/station-plan";
import {
  STATION_DOCKING,
  type BerthFrame,
} from "@sidereal/sim/station-docking";
import { setMeshRole } from "../mesh-roles";
import { alwaysOpens } from "../see-player";
import {
  createStationGeometry,
  finishSteps,
  type StationSink,
} from "../station/geometry";
import {
  createStationMaterials,
  STATION_OUTSIDE_ROW,
} from "../station/materials";
import { createAtRest } from "../station/at-rest";
import {
  stampSteps,
  type StampOptions,
  type StationKit,
} from "../station-kit/kit-file";
import { fadeableMaterial } from "../station/fade";

const { porchDepthM: PORCH_M, porchHalfM: PORCH_HALF_M } = STATION_DOCKING;
/** Half the frame that stands at the mouth of a porch. */
const MOUTH_HALF_M = 1.98;
/** The moving part of the walkway slides inside of the fixed one. */
const SLEEVE = { across: 0.93, up: 0.97, floorM: 0.02 };
/** From the head's frame to the tip of its seal. */
const HEAD_M = 0.66;
/** Middle of the walkway to a clamp, and from the clamp's hand to its pads. */
const CLAMP_SIDE_M = 3,
  HAND_M = 0.92,
  /** The pads stop this far before the ship's door. */
  CLAMP_GAP_M = 0.4;
/** The leaf of an outer door as the kit has it. */
const LEAF = { id: "leaf.airlock.2", widthM: 2, heightM: 2.85, upM: 0.02 };

/** The outer door in the end of the fixed walkway. */
export const TUBE_DOOR = {
  halfM: STATION_DOCKING.tubeHalfM + 0.1,
  heightM: 2.4,
} as const;

/**
 * Frames over the way. Somebody inside sees them without their tops, as without the roofs: two
 * posts with a cap. Half the way between the posts, half the width of the frame, its front and
 * back, and the height of the posts.
 */
const FRAMES: Record<
  string,
  readonly [number, number, number, number, number]
> = {
  "dock.porch.mouth": [1.6, 2, -0.38, 0.16, 2.64],
  "dock.tube.ring": [1.38, 1.74, -0.12, 0.12, 2.48],
  "dock.tube.head": [1.34, 1.88, -0.44, 0.02, 2.52],
};
const CAP_M = 0.24;
function withoutTop(
  sink: StationSink,
  [inner, outer, front, back, top]: (typeof FRAMES)[string],
  caps: boolean,
): StationSink {
  return {
    ...sink,
    at(...place) {
      const to = sink.at(...place);
      for (const [from, end] of caps
        ? ([
            [-outer, -inner],
            [inner, outer],
          ] as const)
        : [])
        to.box("secondary", [from, front, top - CAP_M], [end, back, top]);
      return {
        ...to,
        mesh(part, steps) {
          const z = (i: number) => part.positions[part.indices[i]! * 3 + 2]!,
            indices: number[] = [];
          for (let i = 0; i < part.indices.length; i += 3)
            if (z(i) + z(i + 1) + z(i + 2) < 3 * (top - CAP_M / 2))
              for (const k of [i, i + 1, i + 2]) indices.push(part.indices[k]!);
          if (indices.length) to.mesh({ ...part, indices }, steps);
        },
      };
    },
  };
}

export type Put = (
  id: string,
  x: number,
  y: number,
  z?: number,
  stretch?: readonly [number, number, number],
  turn?: number,
  slot?: StampOptions["slot"],
) => void;
/** `sink` for shapes that are no pieces of the kit; there is none for the glass. */
export type Draw = (put: Put, sink?: StationSink) => void;
/** `near` for people on foot, `far` as the hull is drawn from space. */
export type BerthDetail = "near" | "far";

/** Equal lengths of about one metre that fill a way. */
function lengths(metres: number) {
  const n = Math.max(1, Math.round(metres));
  return Array.from({ length: n }, (_, i) => ({
    at: (i * metres) / n,
    size: metres / n,
  }));
}
/** Where the walls of a porch stand that also covers a shifted walkway. */
const porchEnds = (shift: number) =>
  [
    Math.min(0, shift) - PORCH_HALF_M,
    Math.max(0, shift) + PORCH_HALF_M,
  ] as const;

export const porch =
  (shift: number): Draw =>
  (put) => {
    const [lo, hi] = porchEnds(shift);
    for (const { at, size } of lengths(hi - lo))
      put("dock.porch.floor.1", lo + at, 0, 0, [size, 1, 1]);
    for (const x of [lo, hi]) put("dock.porch.side", x, 0);
    for (const [a, b] of [
      [lo, shift - MOUTH_HALF_M],
      [shift + MOUTH_HALF_M, hi],
    ] as const)
      if (b - a > 0.1) {
        const piece = b - a > 1.5 ? 2 : 1,
          id = `dock.porch.front.${piece}`,
          stretch = [(b - a) / piece, 1, 1] as const;
        put(id, a, -PORCH_M, 0, stretch);
        // The same panels for those who stand in the porch.
        put(id, b, -PORCH_M, 0, stretch, Math.PI);
      }
    put("dock.porch.mouth", shift, -PORCH_M);
  };
export const porchLid =
  (shift: number): Draw =>
  (put) => {
    const [lo, hi] = porchEnds(shift);
    for (const { at, size } of lengths(hi - lo))
      put("dock.porch.lid.1", lo + at, 0, 0, [size, 1, 1]);
  };
const walkway =
  (id: string, shift: number, metres: number, sleeve: boolean): Draw =>
  (put) => {
    const { across, up, floorM } = SLEEVE;
    for (const { at, size } of lengths(metres))
      put(
        id,
        shift,
        -PORCH_M - at,
        sleeve ? floorM : 0,
        sleeve ? [across, size, up] : [1, size, 1],
      );
  };
/** Half the way from the porch to the ship: the length of each part. */
export const walkwayPartM = (collarM: number) => (collarM - PORCH_M) / 2;
const fixedWalkway =
  (shift: number, metres: number): Draw =>
  (put) => {
    walkway("dock.tube.1", shift, metres, false)(put);
    put("dock.tube.ring", shift, -PORCH_M - metres + 0.1);
  };
/** Drawn as it lies in the fixed part; its tip then ends where that does. */
const sleeve =
  (shift: number, metres: number): Draw =>
  (put) => {
    walkway("dock.tube.1", shift, metres, true)(put);
    put("dock.tube.head", shift, -PORCH_M - metres + HEAD_M);
  };
/** Where the hands are with the arms out. */
const handM = (collarM: number) => collarM - CLAMP_GAP_M - HAND_M;
/** An arm that would stand in the porch begins in front of it. */
function clampPlaces(shift: number) {
  const [lo, hi] = porchEnds(shift);
  return [shift - CLAMP_SIDE_M, shift + CLAMP_SIDE_M].map((x) => ({
    x,
    from: x > lo - 0.5 && x < hi + 0.5 ? PORCH_M : 0,
  }));
}
const clampArm =
  (metres: number): Draw =>
  (put) => {
    for (const { at, size } of lengths(metres))
      put("dock.clamp.arm.1", 0, -at, 0, [1, size, 1]);
  };
/** A clamp's head. Another one carries each lamp beside a berth. */
export const clampHand: Draw = (put) => put("dock.clamp.hand", 0, 0);
/** The shut outer door, `half` its clear half width. */
export const doorLeaf =
  (half: number, height: number, x: number, y: number): Draw =>
  (put) =>
    put(LEAF.id, x - half, y, -LEAF.upM / 2, [
      (half * 2) / LEAF.widthM,
      1.4,
      height / LEAF.heightM,
    ]);

export interface BerthPart {
  readonly node: TransformNode;
  /** 1 whole, 0 gone; for every copy of this part. */
  fade(left: number): void;
  dispose(): void;
}
export interface BerthRow {
  /** Places in the berth's frame, 16 numbers each, and with `paints` the colour of
   * each, 4 numbers. */
  set(matrices: Float32Array, paints?: Float32Array): void;
  dispose(): void;
}
export function createBerthKit(
  scene: Scene,
  parent: TransformNode,
  kit: StationKit,
  plan: StationPlan,
  factionId?: string,
) {
  const materials = createStationMaterials(scene, plan, [], factionId);
  fadeableMaterial(materials.solid);
  /** Every part that is there now, and the draw they share while nothing moves. */
  const drawn = new Set<InstancedMesh>(),
    rest = createAtRest("station-berths", parent);
  interface Source {
    meshes: Mesh[];
    uses: number;
  }
  const sources = new Map<string, Source>();
  /** The most work of a berth is here: it can be done over some pictures (#1904). */
  function* sourceSteps(
    key: string,
    detail: BerthDetail,
    draw: Draw,
  ): Generator<void, Source> {
    const known = sources.get(key);
    if (known) return known;
    const found: Source = { meshes: [], uses: 0 };
    const lod = detail === "near" ? 0 : 1;
    for (const clear of [false, true]) {
      const geometry = createStationGeometry(STATION_OUTSIDE_ROW);
      yield* stampSteps(kit, (pieces) =>
        draw(
          (id, x, y, z = 0, stretch, turn = 0, slot) => {
            const layers = kit.piece(id)?.lods[lod];
            for (const layer of clear
              ? (["clear"] as const)
              : (["solid", "signal"] as const))
              if (layers && layer in layers)
                pieces.stamp(
                  detail === "near" && FRAMES[id]
                    ? withoutTop(geometry, FRAMES[id], layer === "solid")
                    : geometry,
                  id,
                  x,
                  y,
                  z,
                  turn,
                  { lod, layer, stretch, slot },
                );
          },
          clear ? undefined : geometry,
        ),
      );
      yield;
      if (!clear)
        yield* geometry.lightSteps(
          geometry.lamps.map(({ at, watts, slot, row }) => ({
            at,
            watts,
            color: materials.lampColor(slot, row),
          })),
          1,
        );
      yield;
      const make = yield* geometry.packSteps();
      yield;
      const mesh = make(`berth-source:${key}${clear ? ":glass" : ""}`, scene);
      if (!mesh) continue;
      mesh.material = clear ? materials.clear : materials.solid;
      mesh.parent = parent;
      mesh.isVisible = false;
      setMeshRole(mesh, "environment");
      if (!clear) alwaysOpens(mesh);
      found.meshes.push(mesh);
    }
    // Somebody needed it at once in the meantime.
    const first = sources.get(key);
    if (first) {
      for (const mesh of found.meshes) mesh.dispose();
      return first;
    }
    sources.set(key, found);
    return found;
  }
  const source = (...asked: Parameters<typeof sourceSteps>) =>
    finishSteps(sourceSteps(...asked));
  return {
    /** What `part` will copy for this key, a little with each step. */
    *ahead(key: string, detail: BerthDetail, draw: Draw) {
      yield* sourceSteps(`${key}:${detail}`, detail, draw);
    },
    *aheadRow(key: string, detail: BerthDetail, draw: Draw) {
      yield* sourceSteps(`row:${key}:${detail}`, detail, draw);
    },
    /** One part of a berth. The same key always draws the same. */
    part(
      name: string,
      berth: TransformNode,
      key: string,
      detail: BerthDetail,
      draw: Draw,
    ): BerthPart {
      const id = `${key}:${detail}`,
        from = source(id, detail, draw),
        node = new TransformNode(name, scene);
      node.parent = berth;
      from.uses++;
      const copies: InstancedMesh[] = from.meshes.map((mesh) => {
        const copy = mesh.createInstance(`${name}:${mesh.name}`);
        copy.parent = node;
        copy.isVisible = true;
        copy.isPickable = false;
        // As its source: solid parts open up over a spacewalker, glass does not.
        copy.metadata = { ...mesh.metadata };
        drawn.add(copy);
        return copy;
      });
      return {
        node,
        fade(left) {
          for (const mesh of from.meshes) mesh.visibility = left;
        },
        dispose() {
          for (const copy of copies) {
            drawn.delete(copy);
            copy.dispose();
          }
          node.dispose();
          if (--from.uses) return;
          sources.delete(id);
          for (const mesh of from.meshes) mesh.dispose();
        },
      };
    },
    /** Many copies of one part that move by themselves, in one draw. */
    row(
      berth: TransformNode,
      key: string,
      detail: BerthDetail,
      draw: Draw,
    ): BerthRow {
      const id = `row:${key}:${detail}`,
        { meshes } = source(id, detail, draw);
      for (const mesh of meshes) {
        mesh.parent = berth;
        mesh.isPickable = false;
      }
      return {
        set(matrices, paints) {
          for (const mesh of meshes) {
            mesh.isVisible = matrices.length > 0;
            if (!mesh.isVisible) continue;
            mesh.thinInstanceSetBuffer("matrix", matrices, 16, false);
            if (paints) mesh.thinInstanceSetBuffer("color", paints, 4, false);
          }
        },
        dispose() {
          sources.delete(id);
          for (const mesh of meshes) mesh.dispose();
        },
      };
    },
    /** After all parts were put in place. `outside`: seen as a whole, from space. True when
     * draws were added or removed. */
    settle: (outside: boolean) => rest.update(outside ? drawn : []),
    dispose() {
      rest.dispose();
      for (const { meshes } of sources.values())
        for (const mesh of meshes) mesh.dispose();
      sources.clear();
      materials.dispose();
    },
  };
}
export type BerthKit = ReturnType<typeof createBerthKit>;

/** A node at a berth, in the berth's frame. */
export function berthNode(
  name: string,
  scene: Scene,
  parent: TransformNode,
  { at, along }: BerthFrame,
) {
  const node = new TransformNode(name, scene);
  node.parent = parent;
  node.position.set(at[0], 0, -at[1]);
  node.rotation.y = Math.atan2(along[1], along[0]) + Math.PI;
  return node;
}

/** A collar or gate at its wall: a fixed porch, a walkway that comes out, and two clamps. */
export function createCollar(
  scene: Scene,
  parent: TransformNode,
  kit: BerthKit,
  frame: BerthFrame,
  berthId: string,
) {
  const node = berthNode(`collar-${berthId}`, scene, parent, frame);
  let parts:
    | (Record<"base" | "lid" | "sleeve" | "sleeveLid", BerthPart> & {
        clamps: { from: number; arm: BerthPart; hand: BerthPart }[];
      })
    | undefined;
  let key = "",
    length: number = STATION_DOCKING.collarMinM;
  type Ship = { collarM: number; shiftM: number } | undefined;
  const shape = (ship: Ship, used: boolean, detail: BerthDetail) =>
    `${ship ? `${ship.collarM}:${ship.shiftM}` : used ? "used" : "shut"}:${detail}`;
  function* prepare(ship: Ship, used: boolean, detail: BerthDetail) {
    const collarM = ship?.collarM ?? STATION_DOCKING.collarMinM,
      shut = !ship && !used,
      shiftM = ship?.shiftM ?? 0;
    drop();
    length = collarM;
    const shift = -shiftM || 0,
      metres = walkwayPartM(collarM),
      size = `${collarM}:${shift}`,
      made = function* (name: string, what: string, draw: Draw) {
        yield* kit.ahead(what, detail, draw);
        yield;
        return kit.part(`collar-${berthId}-${name}`, node, what, detail, draw);
      };
    const base = yield* made("base", `base:${size}:${shut}`, (put) => {
      porch(shift)(put);
      fixedWalkway(shift, metres)(put);
      if (shut)
        doorLeaf(
          TUBE_DOOR.halfM,
          TUBE_DOOR.heightM,
          shift,
          -PORCH_M - metres + 0.1,
        )(put);
    });
    const clamps: { from: number; arm: BerthPart; hand: BerthPart }[] = [];
    parts = {
      base,
      lid: yield* made("lid", `lid:${size}`, (put) => {
        porchLid(shift)(put);
        walkway("dock.tube.lid.1", shift, metres, false)(put);
      }),
      sleeve: yield* made("sleeve", `sleeve:${size}`, sleeve(shift, metres)),
      sleeveLid: yield* made(
        "sleeve-lid",
        `sleeve-lid:${size}`,
        walkway("dock.tube.lid.1", shift, metres, true),
      ),
      clamps,
    };
    for (const [i, { x, from }] of clampPlaces(shift).entries()) {
      const metres = handM(collarM) - from,
        arm = yield* made(`arm-${i}`, `arm:${metres}`, clampArm(metres)),
        hand = yield* made(`hand-${i}`, "hand", clampHand);
      arm.node.position.set(x, 0, from);
      hand.node.position.x = x;
      clamps.push({ from, arm, hand });
    }
    key = shape(ship, used, detail);
    parts.sleeveLid.node.parent = parts.sleeve.node;
  }
  function drop() {
    if (!parts) return;
    const { clamps, sleeveLid, sleeve, lid, base } = parts;
    for (const { arm, hand } of clamps)
      for (const p of [arm, hand]) p.dispose();
    for (const part of [sleeveLid, sleeve, lid, base]) part.dispose();
    parts = undefined;
  }
  return {
    prepare,
    /** `reach`: clamps, `out`: walkway, both 0 to 1. True when draws were added or removed. */
    set(
      ship: Ship,
      reach: number,
      out: number,
      roofs: boolean,
      /** People use it as an airlock: its outer door moves by itself. */
      used: boolean,
      detail: BerthDetail,
      visible = true,
    ): boolean {
      let changed = node.isEnabled(false) !== visible;
      if (changed) node.setEnabled(visible);
      if (!visible) return changed;
      if (shape(ship, used, detail) !== key) {
        finishSteps(prepare(ship, used, detail));
        changed = true;
      }
      const { lid, sleeve, sleeveLid, clamps } = parts!;
      // Away from the wall is +Z in the scene.
      sleeve.node.position.z = out * walkwayPartM(length);
      for (const { from, arm, hand } of clamps) {
        arm.node.scaling.z = Math.max(0.02, reach);
        hand.node.position.z = from + reach * (handM(length) - from);
      }
      // An idle collar is only its porch, so that a quiet dock costs little.
      for (const [part, on] of [
        [sleeve, out > 0],
        [lid, roofs],
        [sleeveLid, roofs],
        ...clamps.flatMap(
          ({ arm, hand }) =>
            [
              [arm, reach > 0],
              [hand, reach > 0],
            ] as const,
        ),
      ] as const)
        if (part.node.isEnabled(false) !== on) {
          part.node.setEnabled(on);
          changed = true;
        }
      return changed;
    },
    dispose() {
      drop();
      node.dispose();
    },
  };
}
