import type { gameAudio } from "./game-audio";

export type HeardLamp = {
  readonly id: string;
  readonly ship: { readonly id: string; readonly own?: boolean };
  readonly place: { readonly spec: { readonly kind: "front" | "spot" } };
  readonly lit: boolean;
  readonly angle: number;
};
/** Measure actual head movement in ship space, including the turn across ±π.
 * One contactor for a whole bank. A first sight or unmount has no switch. */
export function createLampSound(play: typeof gameAudio.play) {
  let last = new Map<string, HeardLamp>(),
    travel = 0,
    linger = 0,
    turning = false;
  function moment(
    lamps: readonly HeardLamp[],
    shipId: string | undefined,
    dt: number,
  ) {
    const current = new Map<string, HeardLamp>();
    let front: boolean | undefined,
      spot: boolean | undefined,
      arc = 0,
      lit = false;
    for (const lamp of lamps) {
      if (!lamp.ship.own || lamp.ship.id !== shipId) continue;
      current.set(lamp.id, lamp);
      const old = last.get(lamp.id);
      if (!old || old.ship.id !== shipId) continue;
      const isSpot = lamp.place.spec.kind === "spot";
      if (old.lit !== lamp.lit) {
        if (isSpot) spot = lamp.lit;
        else front = lamp.lit;
      }
      if (isSpot && lamp.lit && old.lit) {
        lit = true;
        const d = lamp.angle - old.angle;
        arc = Math.max(arc, Math.abs(Math.atan2(Math.sin(d), Math.cos(d))));
      }
    }
    const changed = (last.size === 0) !== (current.size === 0);
    last = current;
    if (front !== undefined)
      play(front ? "front-on" : "front-off", front ? 0.56 : 0.47);
    if (spot !== undefined)
      play(spot ? "spot-on" : "spot-off", spot ? 0.52 : 0.48, 0.07);
    if (lit && dt > 0 && dt < 0.25 && arc > 0.25 * dt) {
      travel += arc;
      linger = 0.07;
    } else if (!lit || (linger -= dt) <= 0) travel = 0;
    const next = travel > 0.18;
    if (turning === next) return changed;
    turning = next;
    return true;
  }
  return { moment, installed: () => last.size > 0, turning: () => turning };
}
