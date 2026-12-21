import type { MachinePort } from "@sidereal/content/factory";

/** All placements use the centre of the footprint. Match directly or to a
 * conveyor/pipe endpoint. No diagonal snapping or across-deck shortcuts. */
export function placedPort(
  port: MachinePort,
  x: number,
  y: number,
  z: number,
  turns: number,
): MachinePort {
  if (![x, y, z].every(Number.isFinite) || !Number.isInteger(turns))
    throw Error("Invalid placement");
  function rotate([a, b, c]: MachinePort["position"]): MachinePort["position"] {
    switch (((turns % 4) + 4) % 4) {
      case 1:
        return [-b, a, c];
      case 2:
        return [-a, -b, c];
      case 3:
        return [b, -a, c];
      default:
        return [a, b, c];
    }
  }
  const [u, v, h] = rotate(port.position);
  return {
    ...port,
    position: [x + u, y + v, z + h],
    normal: rotate(port.normal),
  };
}
export function canSnapProduct(a: MachinePort, b: MachinePort) {
  return (
    (a.kind === "solid" || a.kind === "fluid") &&
    a.kind === b.kind &&
    a.direction !== b.direction &&
    a.normal.every((v, i) => v === -b.normal[i]) &&
    a.position.every((v, i) => Math.abs(v - b.position[i]) < 1e-6)
  );
}
