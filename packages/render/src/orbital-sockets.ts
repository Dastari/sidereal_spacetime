import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { gunMuzzles, SHIP_GUN_FOOT_M } from "./gun-kit/pieces";

/** Muzzles of a ship gun from the middle of its mount, in the order of its barrels. */
export const shipGunMuzzles = (component: string) =>
  gunMuzzles(component).map(
    ([x, y, z]) => new Vector3(x, y + SHIP_GUN_FOOT_M, z),
  );

// Offsets are fractions of each authored glTF bounding box. The face sockets
// point along +Z and roof sockets along -Z. Keep the atlas auto-fit independent
// of pulse position, and leave the inspected geometry and materials untouched.
export function orbitalSockets(id: string, min: Vector3, max: Vector3) {
  const guns = id.startsWith("module.") ? shipGunMuzzles(id.slice(7)) : [];
  if (guns.length) return guns;
  const [, family] = id.split(".");
  const size = id.split(".").at(-1);
  const n = size === "sm" ? 1 : size === "md" ? 2 : 3;
  const w = max.x - min.x,
    h = max.y - min.y;
  const face = family === "side-cannon";
  const point = (x: number, y: number, z = face ? max.z : min.z) =>
    new Vector3(x * w, min.y + y * h, z);
  const pair = (x: number, y: number) => [point(-x, y), point(x, y)];
  switch (family) {
    case "side-cannon":
      return n === 1
        ? [point(0, 0.5)]
        : n === 2
          ? pair(0.226, 0.5)
          : [...pair(0.302, 0.5), point(0, 0.6)];
    case "tractor-projector":
      return [point(0, 0.68, -0.16 * w)];
    default:
      return [point(0, 0.73, 0)];
  }
}
