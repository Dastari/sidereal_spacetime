import { Vector3 } from "@babylonjs/core/Maths/math.vector";

// Offsets are fractions of each authored glTF bounding box. The face sockets
// point along +Z and roof sockets along -Z. Keep the atlas auto-fit independent
// of pulse position, and leave the inspected geometry and materials untouched.
export function orbitalSockets(id: string, min: Vector3, max: Vector3) {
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
    case "plasma-turret":
      return n === 2 ? [point(0, 0.69)] : pair(0.215, 0.62);
    case "point-defense":
      return n === 1 ? [point(0, 0.644)] : pair(0.173, 0.65);
    case "autocannon":
      return n === 1
        ? [point(0, 0.62)]
        : n === 2
          ? pair(0.165, 0.64)
          : [...pair(0.205, 0.57), point(0, 0.73)];
    case "flak-cannon":
      return n === 1
        ? pair(0.117, 0.633)
        : n === 2
          ? [...pair(0.114, 0.59), point(0, 0.78)]
          : [...pair(0.137, 0.55), ...pair(0.137, 0.74)];
    case "railgun":
      return n === 2
        ? pair(0.114, 0.64)
        : [...pair(0.134, 0.56), ...pair(0.134, 0.74)];
    case "laser-cannon":
      return n === 1
        ? [point(0, 0.62)]
        : n === 2
          ? [point(0, 0.574), point(0, 0.782)]
          : pair(0.2, 0.63);
    case "mining-laser":
      return [point(0, 0.703)];
    case "tractor-projector":
      return [point(0, 0.68, -0.16 * w)];
    default:
      return [point(0, 0.73, 0)];
  }
}
