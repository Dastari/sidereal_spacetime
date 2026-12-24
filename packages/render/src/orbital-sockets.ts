import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { MountSizeId } from "@sidereal/content/construction-grammar";
import { sideGunAxisM } from "@sidereal/content/ship-mount-tiles";
import { gunKitPiece, gunMuzzles, SHIP_GUN_FOOT_M } from "./gun-kit/pieces";

/** Muzzles of a ship gun from the middle of its mount, in the order of its barrels.
 * A part for the side of a hull points along +Z, one for the roof along -Z. */
export function shipGunMuzzles(component: string) {
  const side = gunKitPiece(component)?.side;
  return gunMuzzles(component).map(([x, y, z]) =>
    side ? new Vector3(-x, y, -z) : new Vector3(x, y + SHIP_GUN_FOOT_M, z),
  );
}

/** Muzzles of a side gun from the axis that it turns on, seen along its barrels. */
export function sideGunMuzzles(component: string) {
  const gun = gunKitPiece(component);
  if (!gun?.side) return [];
  const size = component.split(".").at(-1)!.toUpperCase() as MountSizeId;
  return gunMuzzles(component).map(
    ([x, y, z]) => new Vector3(x, y, z + sideGunAxisM(size)),
  );
}

// Offsets are fractions of each authored glTF bounding box. Keep the atlas auto-fit independent
// of pulse position, and leave the inspected geometry and materials untouched.
export function orbitalSockets(id: string, min: Vector3, max: Vector3) {
  const guns = id.startsWith("module.") ? shipGunMuzzles(id.slice(7)) : [];
  if (guns.length) return guns;
  const [, family] = id.split(".");
  const w = max.x - min.x,
    h = max.y - min.y;
  const point = (x: number, y: number, z = min.z) =>
    new Vector3(x * w, min.y + y * h, z);
  switch (family) {
    case "tractor-projector":
      return [point(0, 0.68, -0.16 * w)];
    default:
      return [point(0, 0.73, 0)];
  }
}
