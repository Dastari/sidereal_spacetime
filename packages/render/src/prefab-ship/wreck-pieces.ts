/**
 * What breaks off a ship and drifts away: a shot-off turret, a plate, the large pieces of a hull whose core
 * went. Only a picture: nobody can hit or pick one up, and the server knows nothing of them. They turn
 * slowly, burn for a while and go out of view in dots.
 */
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { Scene } from "@babylonjs/core/scene";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { appearFades } from "../appear-fade";
import type { MeshRole } from "../mesh-roles";
import type { shipFx } from "../ship-breaks";
import { cutting, prismCut, type Cut } from "./cut-piece";

/** A piece of hull seen from above: no two sides alike, one metre from the middle at the most. */
export const TORN_OUTLINE = [
  [1, 0.12],
  [0.7, 0.78],
  [0.04, 1],
  [-0.74, 0.7],
  [-1, -0.1],
  [-0.66, -0.86],
  [0.2, -0.96],
  [0.86, -0.6],
] as const;
/** The frames under the armour of a hull piece. */
export const FRAMES_M = 0.42;

export interface Drift {
  /** Metres a second in the frame of the ship. */
  speed: Vector3;
  /** Radians a second. */
  spin: Vector3;
  lastsMs: number;
}
interface Flying extends Drift {
  node: TransformNode;
  from: Vector3;
  since: number;
  leaves?: boolean;
}
/** Not more at a time on one ship. */
const MOST = 30;

/** Milliseconds of cutting in one picture, for all ships together. */
const CUTTING_MS = 1.2;
const spent = new WeakMap<Scene, { frame: number; ms: number }>();
/** Goes on with the work until it is done or this picture has had its share. True when it is done. */
function cutOn(scene: Scene, work: Iterator<void>) {
  const frame = scene.getFrameId();
  let used = spent.get(scene);
  if (used?.frame !== frame) spent.set(scene, (used = { frame, ms: 0 }));
  while (used.ms < CUTTING_MS) {
    const begun = performance.now(),
      { done } = work.next();
    used.ms += performance.now() - begun;
    if (done) return true;
  }
  return false;
}

export function createWreckPieces(
  root: TransformNode,
  node: TransformNode,
  fx: ReturnType<typeof shipFx>,
  role: MeshRole,
  /** The frames of a hull piece, `TORN_OUTLINE` wide and one metre high. */
  frames: () => InstancedMesh,
) {
  const flying: Flying[] = [],
    /** A few steps in each picture, or a salvo would hold it up. */
    cuts: Generator<void, void>[] = [],
    ready: { when: number; free(now: number): void }[] = [];
  const turn = new Quaternion();
  /** When the ship was drawn last. */
  let time = 0;
  const gone = (one: Flying) => {
    fx.end(one.node);
    one.node.dispose();
    const i = flying.indexOf(one);
    if (i >= 0) flying.splice(i, 1);
  };
  const add = (
    piece: TransformNode,
    drift: Drift,
    since: number,
    burns = 0,
  ) => {
    while (flying.length >= MOST) gone(flying[0]!);
    piece.rotationQuaternion ??= Quaternion.Identity();
    flying.push({
      ...{ node: piece, ...drift, since },
      from: piece.position.clone(),
    });
    if (burns)
      fx.smoulder(piece, burns, since, drift.lastsMs * 0.8, drift.speed);
  };
  return {
    add,
    /** Takes a part along as it stands on the ship. Call before the ship leaves it out. */
    part(cut: Cut, drift: Drift, burns: number) {
      const work = cutting(root, node, cut, role);
      // What stands there now is taken down at once, the rest may take a few pictures.
      const first = work.next();
      if (first.done) return;
      cuts.unshift(
        (function* () {
          const piece = yield* work;
          if (piece) add(piece, drift, time, burns);
        })(),
      );
    },
    /** A piece of the hull with the frames under it, `at` on its roof. It comes off at `when`. */
    hull(
      ...[at, halfX, halfZ, angle, drift, when, burns, off]: [
        at: Vector3,
        halfX: number,
        halfZ: number,
        angle: number,
        drift: Drift,
        when: number,
        burns: number,
        off?: (now: number) => void,
      ]
    ) {
      const c = Math.cos(angle),
        s = Math.sin(angle),
        outline = TORN_OUTLINE.map(([x, z]) => [
          x * halfX * c - z * halfZ * s,
          x * halfX * s + z * halfZ * c,
        ]);
      const cutOut = function* () {
        // The armour bends down over the edge of the hull, and nothing that stands on it comes along.
        const cut = {
          ...prismCut(at, outline, at.y - 1.3, at.y + 1.15),
          covered: 1.7 * halfX * halfZ,
        };
        const piece = yield* cutting(root, node, cut, role);
        if (!piece) return;
        const under = frames();
        under.parent = piece;
        under.position.set(0, -0.04, 0);
        under.rotationQuaternion = Quaternion.RotationAxis(
          Vector3.Up(),
          -angle,
        );
        under.scaling.set(halfX, Math.min(FRAMES_M, 0.45 * halfZ), halfZ);
        piece.setEnabled(false);
        ready.push({
          when,
          free(now) {
            if (piece.isDisposed()) return;
            piece.setEnabled(true);
            add(piece, drift, now, burns);
            off?.(now);
          },
        });
      };
      cuts.push(cutOut());
    },
    /** Says whether anything moved. */
    step(now: number) {
      const busy = flying.length + cuts.length > 0,
        scene = root.getScene();
      time = now;
      while (cuts.length && cutOn(scene, cuts[0]!)) cuts.shift();
      for (let i = ready.length - 1; i >= 0; i--)
        if (now >= ready[i]!.when) ready.splice(i, 1)[0]!.free(now);
      const fades = appearFades(scene);
      for (const one of [...flying]) {
        const ms = now - one.since,
          t = ms / 1000;
        one.from.addToRef(one.speed.scale(t), one.node.position);
        Quaternion.RotationYawPitchRollToRef(
          ...([one.spin.y * t, one.spin.x * t, one.spin.z * t] as const),
          turn,
        );
        one.node.rotationQuaternion!.copyFrom(turn);
        if (ms < one.lastsMs || one.leaves) continue;
        one.leaves = true;
        if (fades) fades.leave(one.node, () => gone(one));
        else gone(one);
      }
      return busy;
    },
    clear() {
      for (const work of cuts) work.return();
      cuts.length = ready.length = 0;
      for (const one of [...flying]) gone(one);
    },
  };
}
