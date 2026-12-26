/**
 * Lightning that goes for a ship: the thin leader that feels its way for a moment, then the bolt. The server
 * says when and where, and the bolt ends at that very place of the hull, or at the rock that caught it.
 */
import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { STRIKE_S, strikeGlow, strikeLight } from "@sidereal/sim/ambience";
import { BOLT_TIP, createAreaBolt } from "./area-bolt";
import type { FogBody } from "./area-wisps";

export interface ShipStrike {
  readonly shipId: string;
  readonly seed: number;
  /** By the clock of this computer, milliseconds: the leader begins, and the strike hits. */
  readonly startMs: number;
  readonly hitMs: number;
  /** The same by the clock of the server: once it has hit, also the `activatedMicros` of its shield impact. */
  readonly hitMicros: bigint;
  /** Where it hits: metres of the ship, x to starboard and y ahead. */
  readonly localX: number;
  readonly localY: number;
  /** A rock beside the ship catches it, here in the system. */
  readonly caught: boolean;
  readonly x: number;
  readonly y: number;
  /** What it hit: "shield", "hull", "rock" or "none", and nothing before that. The server says it. */
  readonly result: string;
}
/** A strike of now, for its light and its sound. */
export interface ShipStrikeNow {
  readonly shipId: string;
  readonly seed: number;
  readonly caught: boolean;
  readonly result: string;
  /** Seconds until it hits; below 0 it has. */
  readonly inS: number;
  /** 0 to 1. The leader is weak and even. */
  readonly light: number;
  /** 0 to 1: what it leaves in the fog. */
  readonly glow: number;
  /** Where it ends, in the scene. */
  readonly at: Vector3;
  readonly from: Vector3;
}
/** It comes from this far beside and above the place that it hits. */
const SIDE_M = 105,
  RISE_M = 42,
  /** The top of a hull, where a strike is seen to end. */
  HULL_TOP_M = 4,
  /** Its glow stays in the fog beside the ship. */
  HIT_LASTS_S = 5;
/** How far the leader has come and how bright it is; it goes on in small steps, without flashes. */
export function strikeMoment(
  { startMs, hitMs, seed }: Pick<ShipStrike, "startMs" | "hitMs" | "seed">,
  nowMs: number,
  calm = false,
) {
  const inS = (hitMs - nowMs) / 1000;
  if (nowMs < startMs || inS < -HIT_LASTS_S) return;
  if (inS <= 0)
    return {
      ...{ inS, run: 1, wide: 1 },
      // It hits with its whole light, whatever the flicker after it is like.
      light:
        inS < -STRIKE_S
          ? 0
          : Math.max(
              calm ? 0 : Math.exp(inS / 0.09),
              strikeLight({ seed, age: -inS }, calm),
            ),
      glow: strikeGlow({ seed, age: -inS, lastsS: HIT_LASTS_S }, calm).light,
    };
  const share = (nowMs - startMs) / Math.max(1, hitMs - startMs),
    step = 14,
    done = Math.floor(share * step),
    part = Math.min(1, (share * step - done) * 3);
  return {
    ...{ inS, wide: 0.42, glow: 0 },
    run: Math.min(0.97, (done + part) / step),
    light: 0.1 + 0.16 * share,
  };
}
export function createAreaStrike(
  scene: Scene,
  parent: TransformNode,
  noise: BaseTexture,
) {
  const bolt = createAreaBolt(scene, parent, noise, "area-strike"),
    at = new Vector3(),
    from = new Vector3(),
    along = new Vector3(),
    across = new Vector3(),
    center = new Vector3(),
    away = new Vector3();
  return {
    mesh: bolt.mesh,
    ready: bolt.ready,
    /** `rootOf` is the drawn ship; `x` and `y` are where the middle of the scene is in the system. */
    update(
      camera: Camera | null,
      f: {
        readonly strikes: readonly ShipStrike[];
        readonly rootOf: (shipId: string) => TransformNode | undefined;
        readonly rocks?: readonly FogBody[];
        readonly x: number;
        readonly y: number;
        readonly nowMs: number;
        readonly calm: boolean;
        readonly hue: readonly [number, number, number];
      },
    ): ShipStrikeNow | undefined {
      let s: ShipStrike | undefined, now: ReturnType<typeof strikeMoment>;
      // One at a time: the newest. Two ships are hardly ever struck in the same second.
      for (const row of f.strikes) {
        const moment = strikeMoment(row, f.nowMs, f.calm);
        if (moment && (!s || row.startMs > s.startMs))
          ((s = row), (now = moment));
      }
      const root = s && !s.caught ? f.rootOf(s.shipId) : undefined;
      if (!s || !now || !camera || (!s.caught && !root))
        return void bolt.update(camera, undefined);
      const turn = s.seed % 6.283,
        side = { x: Math.cos(turn), z: Math.sin(turn) };
      if (root)
        Vector3.TransformCoordinatesFromFloatsToRef(
          ...([s.localX, HULL_TOP_M, -s.localY] as const),
          root.computeWorldMatrix(true),
          at,
        );
      else {
        at.set(s.x - f.x, 0, f.y - s.y);
        const rock = f.rocks?.find(
          (r) => Math.hypot(r.x - at.x, r.z - at.z) < 4,
        );
        const out = (rock?.radius ?? 12) * 0.62;
        at.addInPlaceFromFloats(side.x * out, out, side.z * out);
      }
      from.set(at.x + side.x * SIDE_M, at.y + RISE_M, at.z + side.z * SIDE_M);
      at.subtractToRef(from, along).scaleInPlace(1 / (1 + BOLT_TIP));
      from.addToRef(along, center);
      const size = along.length();
      center.subtractToRef(camera.globalPosition, away);
      Vector3.CrossToRef(away, along, across);
      // Looked at from its end there is no sheet to see.
      if (across.lengthSquared() < 1) across.set(0, 1, 0);
      across.normalize().scaleInPlace(size * 0.5);
      bolt.update(camera, {
        ...{ center, size, along, across, seed: s.seed, hue: f.hue },
        ...{ run: now.run, light: now.light, wide: now.wide, tip: true },
      });
      return {
        ...{ shipId: s.shipId, seed: s.seed, caught: s.caught },
        result: s.result,
        ...{ inS: now.inS, light: now.light, glow: now.glow, at, from },
      };
    },
    dispose: bolt.dispose,
  };
}
