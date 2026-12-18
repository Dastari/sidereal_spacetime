import { SPRINT_SPEED_MPS, WALK_SPEED_MPS } from "@sidereal/sim";

/** Measure the presented body's travel, never input or a target still across a wall.
 * The 20 Hz snapshots arrive in bursts. Filter metres/sec before normalizing so
 * changing walk/run clips preserves the body's current momentum. */
export function createCrewLocomotion() {
  let pace = 0;
  return (
    speedMps: number,
    dt: number,
    sprinting: boolean,
    blocked = false,
  ) => {
    const nominal = sprinting ? SPRINT_SPEED_MPS : WALK_SPEED_MPS;
    if (blocked || !Number.isFinite(speedMps) || !Number.isFinite(dt)) pace = 0;
    else if (dt > 0) {
      const speed = Math.min(nominal * 1.65, Math.max(0, speedMps));
      const decay = speed < 0.25 ? 38 : 16;
      pace += (speed - pace) * -Math.expm1(-Math.min(0.1, dt) * decay);
    }
    const ratio = pace / nominal;
    return {
      moving: pace > 0.3,
      speed: Math.abs(ratio - 1) < 0.12 ? 1 : Math.min(1.12, ratio),
    };
  };
}
