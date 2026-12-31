/**
 * (#3338) Screens that were shot: where each was hit, by its id. The rows of the server say it, whoever draws a glass
 * asks for its own. The first hit leaves a star on a picture that goes on; with the next one it tears, flickers and is
 * gone within a second. Behind the cracks is the dark inside of the device, never the page.
 */
import type { Scene } from "@babylonjs/core/scene";

export interface ScreenHurt {
  /** 1 starred, 2 cracked, 3 broken. */
  stage: 1 | 2 | 3;
  /** Where it was hit, 0..1 from the top left of the whole glass. */
  u: number;
  v: number;
  atMs: number;
}
/** So long its picture takes to go out, seconds. */
export const DYING_S = 0.95;
/** Before a screen that was broken long ago nobody has seen it go. */
const LONG_AGO_S = 600;

const known = new WeakMap<Scene, ReadonlyMap<string, ScreenHurt>>();
export function showScreenHurts(
  scene: Scene,
  hurts: ReadonlyMap<string, ScreenHurt>,
) {
  if (hurts.size) known.set(scene, hurts);
  else known.delete(scene);
}
export function screenHurt(scene: Scene, id: string): ScreenHurt | undefined {
  const hurts = known.get(scene);
  // The power desk of a ship has one glass with two names.
  return (
    hurts &&
    (hurts.get(id) ??
      (id.endsWith("/side")
        ? hurts.get(id.startsWith("page:") ? id.slice(5) : `page:${id}`)
        : undefined))
  );
}
export const hurtAgeS = (hurt: ScreenHurt | undefined, ms = Date.now()) =>
  hurt
    ? Math.min(LONG_AGO_S, Math.max(0, (ms - hurt.atMs) / 1000))
    : LONG_AGO_S;
export const isDying = (hurt: ScreenHurt | undefined, ms = Date.now()) =>
  hurt?.stage === 3 && hurtAgeS(hurt, ms) < DYING_S;
/** The dice of the shader, for small numbers. */
function hash(x: number, y: number) {
  const part = (n: number) => n - Math.floor(n),
    [a, b, c] = [part(x * 0.1031), part(y * 0.1031), part(x * 0.1031)],
    more = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
  return part((a + more + b + more) * (c + more));
}
/** How bright a dying screen still is: a flash, and then in fits and starts, as in its shader (screen-cracks.ts). */
export function dyingLight(ageS: number) {
  if (ageS >= DYING_S) return 0;
  if (ageS < 0.07) return 1.8;
  return hash(Math.floor(ageS * 22), 3) >= 0.3 + 0.55 * ageS ? 1.2 - ageS : 0;
}
