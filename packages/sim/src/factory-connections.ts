import {
  machineLayout,
  type MachinePort,
  type MachineSize,
} from "@sidereal/content/factory";
import type { Facility } from "@sidereal/content/industry-core";

export type Point3 = [number, number, number];
export type MachinePlacement = {
  x: number;
  y: number;
  z: number;
  turns: number;
};
export type UnderfloorServiceStatus = {
  power: boolean;
  coolant: boolean;
  fuel: boolean;
  missing: string[];
};

const EPS = 1e-6;
const clean = (n: number) => (n === 0 ? 0 : n);
const isFinitePoint = (p: readonly number[]): p is Point3 =>
  p.length === 3 && p.every(Number.isFinite);
const samePoint = (a: Point3, b: Point3) =>
  Math.abs(a[0] - b[0]) < EPS &&
  Math.abs(a[1] - b[1]) < EPS &&
  Math.abs(a[2] - b[2]) < EPS;
const isHorizontalCardinal = (n: Point3) =>
  isFinitePoint(n) &&
  Math.abs(n[2]) < EPS &&
  ((Math.abs(Math.abs(n[0]) - 1) < EPS && Math.abs(n[1]) < EPS) ||
    (Math.abs(n[0]) < EPS && Math.abs(Math.abs(n[1]) - 1) < EPS));
const isVerticalCardinal = (n: Point3) =>
  isFinitePoint(n) &&
  Math.abs(n[0]) < EPS &&
  Math.abs(n[1]) < EPS &&
  Math.abs(Math.abs(n[2]) - 1) < EPS;

/** All placements use the centre of the footprint. Match directly or to a
 * conveyor/pipe endpoint. No diagonal snapping or across-deck shortcuts. */
export function placedPort(
  port: MachinePort,
  x: number,
  y: number,
  z: number,
  turns: number,
): MachinePort {
  if (
    ![x, y, z].every(Number.isFinite) ||
    !Number.isInteger(turns) ||
    !isFinitePoint(port.position) ||
    !isFinitePoint(port.normal)
  )
    throw Error("Invalid placement");
  function rotate([a, b, c]: Point3): Point3 {
    switch (((turns % 4) + 4) % 4) {
      case 1:
        return [clean(-b), clean(a), clean(c)];
      case 2:
        return [clean(-a), clean(-b), clean(c)];
      case 3:
        return [clean(b), clean(-a), clean(c)];
      default:
        return [clean(a), clean(b), clean(c)];
    }
  }
  const [u, v, h] = rotate(port.position);
  return {
    ...port,
    position: [clean(x + u), clean(y + v), clean(z + h)],
    normal: rotate(port.normal),
  };
}

export function placedMachinePorts(
  facility: Facility,
  size: MachineSize,
  placement: MachinePlacement,
): MachinePort[] {
  return machineLayout(facility, size).ports.map((port) =>
    placedPort(port, placement.x, placement.y, placement.z, placement.turns),
  );
}

export function canSnapProduct(a: MachinePort, b: MachinePort) {
  return (
    (a.kind === "solid" || a.kind === "fluid") &&
    a.kind === b.kind &&
    a.direction !== b.direction &&
    isHorizontalCardinal(a.normal) &&
    isHorizontalCardinal(b.normal) &&
    a.normal.every((v, i) => Math.abs(v + b.normal[i]) < EPS) &&
    isFinitePoint(a.position) &&
    isFinitePoint(b.position) &&
    samePoint(a.position, b.position)
  );
}

/** Validate a directed MD+ product connection: direct face-to-face snap when
 * `path` is omitted, or an orthogonal same-deck conveyor/pipe run snapped at
 * both endpoints when `path` is provided. */
export function canConnectProductRun(
  from: MachinePort,
  to: MachinePort,
  path?: readonly Point3[],
) {
  if (
    (from.kind !== "solid" && from.kind !== "fluid") ||
    from.kind !== to.kind ||
    from.direction !== "out" ||
    to.direction !== "in" ||
    !isHorizontalCardinal(from.normal) ||
    !isHorizontalCardinal(to.normal) ||
    !isFinitePoint(from.position) ||
    !isFinitePoint(to.position)
  )
    return false;
  if (path === undefined) return canSnapProduct(from, to);
  if (path.length < 2) return false;
  const z = from.position[2];
  if (Math.abs(to.position[2] - z) >= EPS) return false;
  for (const point of path) {
    if (!isFinitePoint(point) || Math.abs(point[2] - z) >= EPS) return false;
  }
  if (!samePoint(path[0], from.position)) return false;
  if (!samePoint(path[path.length - 1], to.position)) return false;
  const outDir: [number, number] = [
    Math.round(from.normal[0]),
    Math.round(from.normal[1]),
  ];
  const inDir: [number, number] = [
    -Math.round(to.normal[0]),
    -Math.round(to.normal[1]),
  ];
  let prevDir: [number, number] | null = null;
  for (let i = 1; i < path.length; i++) {
    const dx = path[i][0] - path[i - 1][0];
    const dy = path[i][1] - path[i - 1][1];
    const moveX = Math.abs(dx) >= EPS;
    const moveY = Math.abs(dy) >= EPS;
    if (moveX === moveY) return false;
    const dir: [number, number] = moveX
      ? [Math.sign(dx), 0]
      : [0, Math.sign(dy)];
    if (i === 1 && (dir[0] !== outDir[0] || dir[1] !== outDir[1])) return false;
    if (prevDir && dir[0] === -prevDir[0] && dir[1] === -prevDir[1])
      return false;
    if (i === path.length - 1 && (dir[0] !== inDir[0] || dir[1] !== inDir[1]))
      return false;
    prevDir = dir;
  }
  return true;
}

/** Match an underside machine utility tap (normal [0,0,-1]) to an underfloor
 * service riser (normal [0,0,1]) of the same service kind and opposite flow. */
export function canSnapService(a: MachinePort, b: MachinePort) {
  return (
    (a.kind === "power" || a.kind === "coolant" || a.kind === "fuel") &&
    a.kind === b.kind &&
    a.direction !== b.direction &&
    isVerticalCardinal(a.normal) &&
    isVerticalCardinal(b.normal) &&
    a.normal.every((v, i) => Math.abs(v + b.normal[i]) < EPS) &&
    isFinitePoint(a.position) &&
    isFinitePoint(b.position) &&
    samePoint(a.position, b.position)
  );
}

/** Check whether every underfloor power, coolant (supply + return loop) and
 * fuel tap on a placed machine is snapped to a matching riser. */
export function underfloorServiceStatus(
  facility: Facility,
  size: MachineSize,
  placement: MachinePlacement,
  risers: readonly MachinePort[],
): UnderfloorServiceStatus {
  const ports = placedMachinePorts(facility, size, placement);
  const missing: string[] = [];
  let power = true;
  let coolant = true;
  let fuel = true;
  for (const port of ports) {
    if (
      port.kind !== "power" &&
      port.kind !== "coolant" &&
      port.kind !== "fuel"
    )
      continue;
    if (!risers.some((riser) => canSnapService(port, riser))) {
      missing.push(port.name);
      if (port.kind === "power") power = false;
      else if (port.kind === "coolant") coolant = false;
      else fuel = false;
    }
  }
  return { power, coolant, fuel, missing };
}
