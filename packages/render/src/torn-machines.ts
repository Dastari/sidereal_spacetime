/**
 * What comes out of a broken machine aboard: a burst when it breaks, then smoke, small flames for a while
 * and a shower of sparks now and then until somebody mends it. The tears themselves are models
 * (machine-damage.ts); this reads where they are and lends the pools of the weapon effects, so more broken
 * machines never mean more draws.
 */
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { WallQuery } from "./hit-surface";
import { Shape } from "./weapon-feel/batch";
import { Fade, type EffectKit } from "./weapon-feel/player";

export interface Tear {
  mesh: AbstractMesh;
  /** Middle of the tear in the frame of the mesh, and its radius, metres. */
  at: Vector3;
  radius: number;
  broken: boolean;
  /** It broke before one's eyes, and was not found like that. */
  fresh?: boolean;
}
const tears = new WeakMap<Scene, Set<Tear>>();
function tearsOf(scene: Scene) {
  let found = tears.get(scene);
  if (!found) tears.set(scene, (found = new Set()));
  return found;
}
export function noteTear(tear: Tear) {
  const all = tearsOf(tear.mesh.getScene());
  all.add(tear);
  tear.mesh.onDisposeObservable.addOnce(() => all.delete(tear));
}
export function freshTear(mesh: AbstractMesh) {
  for (const tear of tearsOf(mesh.getScene()))
    if (tear.mesh === mesh) tear.fresh = true;
}

/** No more than these, the nearest ones, and none further away than this. */
const MOST = 7,
  FAR_M = 13,
  /** Small flames last this long after a machine broke; it smokes until it is mended. */
  FLAMES_S = 14;
const FLAME = Color3.FromHexString("#ff8a2a"),
  ARC = Color3.FromHexString("#ffd06a"),
  SMOKE = Color3.FromHexString("#2f2d33"),
  SCRAP = Color3.FromHexString("#59606c");

interface Going {
  age: number;
  smoke: number;
  shower: number;
}

export function createTornMachines(
  scene: Scene,
  parent: TransformNode,
  kit: EffectKit,
  wall?: WallQuery,
) {
  const going = new WeakMap<Tear, Going>(),
    { add, random, spread, some } = kit;
  const at = new Vector3(),
    back = parent.getWorldMatrix().clone();
  let look = 0,
    near: { tear: Tear; far: number }[] = [];

  function shower(p: Vector3, r: number, strong: number) {
    add(Shape.Glow, ARC, {
      ...{ fade: Fade.Quick, hot: 0.8, bright: true },
      ...{ x: p.x, y: p.y + 0.05, z: p.z },
      ...{ size: 0.8 * strong + r, life: 0.16, power: 0.9 },
    });
    for (let i = some(17 * strong); i > 0; i--) {
      const a = random() * 6.283,
        v = 0.7 + random() * 1.9;
      add(Shape.Spark, ARC, {
        hot: 1,
        ...{ x: p.x + spread(r * 0.4), y: p.y, z: p.z + spread(r * 0.4) },
        ...{ vx: Math.cos(a) * v, vz: Math.sin(a) * v },
        vy: 1.3 + random() * 1.9,
        ...{ gravity: 8.5, drag: 0.5, floor: 0.03 },
        ...{ streak: 0.03, size: 0.012, life: 0.45 + random() * 0.45 },
      });
    }
  }
  function burst(p: Vector3, r: number) {
    const k = Math.min(1.5, 0.6 + r);
    for (let i = 0; i < 3; i++)
      add(Shape.Flame, FLAME, {
        ...{ fade: Fade.Burst, bright: true, hot: 1 },
        ...{ x: p.x + spread(0.12), y: p.y + 0.12 * i, z: p.z + spread(0.12) },
        ...{ size: (1.05 - 0.2 * i) * k, grow: 1.4, roll: random() * 6.28 },
        ...{ life: 0.09 + 0.04 * i, delay: 0.02 * i },
      });
    add(Shape.Pool, FLAME, {
      ...{ fade: Fade.Quick, bright: true, pool: 2, ay: 1 },
      ...{ x: p.x, y: 0.03, z: p.z, size: 2.6 * k, life: 0.45, power: 0.8 },
    });
    shower(p, r, 2);
    kit.pieces(some(9), p.x, p.y, p.z, Vector3.UpReadOnly, SCRAP, 0, 1.7, 1.6);
  }
  function smoke(p: Vector3, r: number, thick: number) {
    add(
      Shape.Smoke,
      SMOKE,
      {
        ...{ fade: Fade.Puff, hot: thick > 0.9 ? 0.25 : 0 },
        ...{ x: p.x + spread(r * 0.35), y: p.y, z: p.z + spread(r * 0.35) },
        ...{ vx: 0.09 + spread(0.06), vy: 0.55 + random() * 0.25 },
        vz: spread(0.08),
        ...{ size: 0.2 + 0.42 * r * thick, grow: 2.9 },
        ...{ life: 1.7 + random() * 0.9, power: 0.85 * thick },
        ...{ roll: random() * 6.28, spin: spread(0.5) },
      },
      true,
    );
  }
  function flames(p: Vector3, r: number, strong: number) {
    for (let i = kit.calm() ? 1 : 2; i > 0; i--)
      add(Shape.Plume, FLAME, {
        ...{ hot: 0.6, bright: true },
        ...{
          x: p.x + spread(r * 0.6),
          y: p.y - 0.04,
          z: p.z + spread(r * 0.6),
        },
        ...{ ax: spread(0.08), ay: (0.34 + random() * 0.42) * strong },
        az: spread(0.08),
        vy: 0.35,
        ...{ size: (0.11 + random() * 0.1) * strong },
        ...{ life: kit.calm() ? 0.4 : 0.2 + random() * 0.14, power: 0.85 },
      });
  }

  /** `eye` is where the player stands, in the frame of the ship. */
  return function step(dt: number, eye?: readonly [x: number, y: number]) {
    const all = tears.get(scene);
    if (!all?.size || !eye) return;
    parent.computeWorldMatrix().invertToRef(back);
    const place = (tear: Tear) => {
      Vector3.TransformCoordinatesToRef(
        tear.at,
        tear.mesh.getWorldMatrix(),
        at,
      );
      return Vector3.TransformCoordinatesToRef(at, back, at);
    };
    if ((look -= dt) <= 0) {
      look = 0.3;
      near = [];
      for (const tear of all) {
        if (tear.mesh.isDisposed() || !tear.mesh.isEnabled()) continue;
        const { x, z } = place(tear),
          dx = x - eye[0],
          dy = -z - eye[1],
          far = Math.hypot(dx, dy);
        if (far > FAR_M) continue;
        // Behind a wall nobody sees it burn.
        if (
          far > 1 &&
          wall &&
          wall(eye, [dx / far, dy / far], far) < far - tear.radius - 0.5
        )
          continue;
        near.push({ tear, far });
      }
      near.sort((a, b) => a.far - b.far);
      near.length = Math.min(near.length, MOST);
    }
    for (const { tear } of near) {
      if (tear.mesh.isDisposed()) continue;
      let one = going.get(tear);
      const p = place(tear),
        r = Math.min(0.9, tear.radius);
      if (!one) {
        going.set(
          tear,
          (one = {
            age: tear.fresh ? 0 : FLAMES_S,
            smoke: 0,
            shower: random() * 3,
          }),
        );
        if (tear.fresh && tear.broken) burst(p, r);
      }
      one.age += dt;
      if ((one.smoke -= dt) <= 0) {
        const hot = tear.broken ? Math.max(0, 1 - one.age / FLAMES_S) : 0;
        one.smoke = kit.reduced() ? 0.5 : tear.broken ? 0.17 : 0.42;
        smoke(p, r, tear.broken ? 0.75 + 0.35 * hot : 0.4);
        if (hot) flames(p, r, 0.55 + 0.45 * hot);
      }
      if ((one.shower -= dt) <= 0) {
        one.shower =
          (tear.broken ? 1.6 : 4) + random() * (tear.broken ? 2.6 : 5);
        if (kit.calm()) continue;
        shower(p, r, tear.broken ? 1 : 0.45);
        // They seldom come alone.
        if (tear.broken && random() < 0.5) one.shower = 0.16;
      }
    }
  };
}
