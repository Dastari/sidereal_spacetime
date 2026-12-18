import {
  stationEnvelope,
  stationLayout,
  type StationProgram,
} from "./station-layout";

/** Station massing in the authoring plane, metres, +Y north. All angles
 * are counterclockwise radians from +X. The seed never chooses a finish. */
export const stationAssemblyFamilies = [
  "spine",
  "cross",
  "crown",
  "ring",
  "tristar",
  "ladder",
] as const;
export type StationAssemblyFamily = (typeof stationAssemblyFamilies)[number];
type RoomKind = "hub" | "freight" | "habitat" | "dock" | "operations";
export type StationAssemblyKind = RoomKind | "corridor" | "service" | "solar";

interface Point {
  x: number;
  y: number;
}
interface Pose extends Point {
  angle: number;
}
interface Size {
  length: number;
  width: number;
}
export interface StationAssemblyPort extends Pose {
  /** World-space outward normal angle, shared edge centre and clear span. */
  width: number;
  peerId: string;
}
export interface StationAssemblyArc extends Point {
  /** Centre of the circle, radius of the centreline and signed turn. */
  radius: number;
  start: number;
  sweep: number;
}
export interface StationAssemblyModule extends Pose, Size {
  id: string;
  kind: StationAssemblyKind;
  /** Local +X runs along length. An arc uses the centreline midpoint and tangent. */
  arc?: StationAssemblyArc;
  ports: StationAssemblyPort[];
  walkable: boolean;
  /** Clear rectangle inside the wall and chamfered corner returns. */
  room?: Size;
}
/** Centre and orientation of a human-scale terminal inside a district. */
export interface StationTerminal extends Pose {
  id: string;
  district: string;
  program: StationProgram;
  seed: number;
  width: number;
  depth: number;
}
export interface StationAssembly {
  scale: 1 | 12 | 16;
  terminals: StationTerminal[];
  family: StationAssemblyFamily;
  seed: number;
  modules: StationAssemblyModule[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

const quarter = Math.PI / 2;
const bridgeWidth = 4;
const sides = [1, 3] as const;
type Side = 0 | 1 | 2 | 3;

function along(p: Point, angle: number, distance: number): Point {
  return {
    x: p.x + Math.cos(angle) * distance,
    y: p.y + Math.sin(angle) * distance,
  };
}
function arcPoint(arc: StationAssemblyArc, t: number): Pose {
  const a = arc.start + t * arc.sweep;
  return {
    ...along(arc, a, arc.radius),
    angle: a + Math.sign(arc.sweep) * quarter,
  };
}

/** Return an outward-facing snap pose. Sides are +X, +Y, -X, -Y in
 * module space, with positive offset to the left when facing outward. */
export function stationAssemblySocket(
  m: StationAssemblyModule,
  side: Side,
  offset = 0,
): Pose {
  if (m.arc) {
    if ((side !== 0 && side !== 2) || offset !== 0)
      throw Error("Curved passages connect at their ends");
    const p = arcPoint(m.arc, side === 0 ? 1 : 0);
    return { ...p, angle: p.angle + side * quarter };
  }
  const span = side % 2 ? m.length : m.width;
  if (!Number.isFinite(offset) || Math.abs(offset) > span / 2)
    throw Error("Socket offset exceeds the wall span");
  const angle = m.angle + side * quarter;
  const centre = along(m, angle, (side % 2 ? m.width : m.length) / 2);
  return { ...along(centre, angle + quarter, offset), angle };
}

/** Counterclockwise floor or equipment outline. Include the cardinal
 * extrema explicitly so layout bounds also cover the true circular edges. */
export function stationAssemblyOutline(m: StationAssemblyModule): Point[] {
  const { arc } = m;
  if (!arc) {
    const right = along(m, m.angle, m.length / 2),
      left = along(m, m.angle, -m.length / 2);
    const up = m.angle + quarter,
      half = m.width / 2;
    return [
      along(left, up, -half),
      along(right, up, -half),
      along(right, up, half),
      along(left, up, half),
    ];
  }
  const start = Math.min(arc.start, arc.start + arc.sweep);
  const end = Math.max(arc.start, arc.start + arc.sweep);
  const steps = Math.ceil(Math.abs(arc.sweep) / (quarter / 16));
  const angles = Array.from(
    { length: steps + 1 },
    (_, i) => start + (i * (end - start)) / steps,
  );
  for (let i = Math.ceil(start / quarter); i * quarter < end; i++) {
    if (!angles.some((a) => Math.abs(a - i * quarter) < 1e-9))
      angles.push(i * quarter);
  }
  angles.sort((a, b) => a - b);
  return [
    ...angles.map((a) => along(arc, a, arc.radius + m.width / 2)),
    ...angles.reverse().map((a) => along(arc, a, arc.radius - m.width / 2)),
  ];
}

export function stationAssembly(
  family: StationAssemblyFamily,
  seed: number,
  scale: StationAssembly["scale"] = 1,
): StationAssembly {
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff)
    throw Error("Expected a 32-bit station seed");
  if (!stationAssemblyFamilies.includes(family))
    throw Error("Unknown station assembly family");
  const modules: StationAssemblyModule[] = [];
  let state = Math.imul(seed ^ 0x85ebca6b, 0x9e3779b1) >>> 0;
  function pick(n: number) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 4294967296) * n);
  }
  function add(
    kind: StationAssemblyKind,
    pose: Pose,
    length: number,
    width: number,
    arc?: StationAssemblyArc,
  ) {
    const walkable = kind !== "service" && kind !== "solar";
    const m: StationAssemblyModule = {
      id: kind + "-" + modules.length,
      kind,
      ...pose,
      length,
      width,
      ports: [],
      walkable,
      ...(walkable && kind !== "corridor"
        ? { room: { length: length - 2, width: width - 2 } }
        : {}),
      ...(arc ? { arc } : {}),
    };
    modules.push(m);
    return m;
  }
  // Both sides own their port, including which way their face points. Closing
  // a cycle must use the exact opposite face, never stretch a room to fit.
  function join(
    a: StationAssemblyModule,
    pa: Pose,
    b: StationAssemblyModule,
    pb: Pose,
  ) {
    const width = a.walkable && b.walkable ? bridgeWidth : 2;
    if (
      Math.hypot(pa.x - pb.x, pa.y - pb.y) > 1e-7 ||
      Math.cos(pa.angle - pb.angle) > -1 + 1e-9
    )
      throw Error("Station sockets do not align");
    a.ports.push({ ...pa, width, peerId: b.id });
    b.ports.push({ ...pb, width, peerId: a.id });
  }
  function extend(
    parent: StationAssemblyModule,
    side: Side,
    kind: StationAssemblyKind,
    length: number,
    width: number,
    offset = 0,
  ) {
    const p = stationAssemblySocket(parent, side, offset);
    const child = add(
      kind,
      { ...along(p, p.angle, length / 2), angle: p.angle },
      length,
      width,
    );
    join(parent, p, child, stationAssemblySocket(child, 2));
    return child;
  }
  function bend(
    parent: StationAssemblyModule,
    side: Side,
    radius: number,
    sweep: number,
  ) {
    const p = stationAssemblySocket(parent, side);
    const start = p.angle - Math.sign(sweep) * quarter;
    const arc = { ...along(p, start, -radius), radius, start, sweep };
    const child = add(
      "corridor",
      arcPoint(arc, 0.5),
      radius * Math.abs(sweep),
      bridgeWidth,
      arc,
    );
    join(parent, p, child, stationAssemblySocket(child, 2));
    return child;
  }
  function wing(
    parent: StationAssemblyModule,
    side: Side,
    kind: RoomKind,
    length: number,
    width: number,
    span = 8,
    offset = 0,
  ) {
    const passage = extend(parent, side, "corridor", span, bridgeWidth, offset);
    return extend(passage, 0, kind, length, width);
  }
  function array(parent: StationAssemblyModule, side: Side, span = 8) {
    const arm = extend(parent, side, "service", span, 4);
    return extend(arm, 0, "solar", 16 + 4 * pick(3), 8);
  }
  function origin(length = 24, width = 24) {
    return add("hub", { x: 0, y: 0, angle: 0 }, length, width);
  }
  switch (family) {
    case "spine": {
      // A long rake of mirrored solar fins counterbalances a much denser
      // comb of receiving rooms. Their feeders leave a straight cargo lane.
      const hub = origin(28);
      let west = hub,
        east = hub;
      const bays = 2 + pick(3);
      for (let i = 0; i < bays; i++) {
        west = wing(west, i === 0 ? 2 : 0, "freight", 24, 12 + 4 * pick(2));
        const span = 20 + 4 * pick(3);
        for (const side of sides) {
          const arm = extend(west, side, "service", span, 4);
          for (const edge of sides) extend(arm, edge, "solar", 8, span - 4);
        }
      }
      extend(west, 0, "service", 12, 4);
      for (let i = 0, n = 2 + pick(2); i < n; i++) {
        east = wing(east, 0, i === 0 ? "operations" : "freight", 16, 12);
        for (const side of sides)
          wing(
            east,
            side,
            side === 1 ? "habitat" : "freight",
            12 + 4 * pick(2),
            16,
          );
      }
      wing(east, 0, "dock", 20, 16);
      for (const side of sides) {
        const head = wing(
          hub,
          side,
          side === 1 ? "operations" : "dock",
          20,
          28,
          12,
        );
        extend(head, 0, "service", 12 + 4 * pick(3), 4);
      }
      break;
    }
    case "cross": {
      const hub = origin(28, 28);
      const kinds = ["dock", "habitat", "operations", "freight"] as const;
      for (const side of [0, 1, 2, 3] as const) {
        const head = wing(
          hub,
          side,
          kinds[side],
          16 + 4 * pick(3),
          16,
          12 + 4 * pick(3),
        );
        if (side % 2) {
          const tip = wing(head, 0, side === 1 ? "operations" : "dock", 12, 12);
          extend(tip, 0, "service", 8 + 4 * pick(2), 4);
        } else {
          array(head, 0);
          for (const edge of sides)
            extend(head, edge, "service", 8 + 4 * pick(2), 4);
        }
      }
      break;
    }
    case "crown": {
      const hub = origin();
      const span = 28 + 4 * pick(3),
        radius = 20 + 4 * pick(3);
      for (const arm of [0, 2] as const) {
        const joint = wing(hub, arm, "operations", 16, 16, span);
        for (const side of sides) {
          const elbow = bend(
            joint,
            side,
            radius,
            side === 1 ? quarter / 2 : -quarter / 2,
          );
          extend(elbow, 0, arm === side - 1 ? "habitat" : "dock", 16, 12);
        }
        extend(joint, 0, "service", 12 + 4 * pick(3), 4);
      }
      const root = wing(hub, 3, "freight", 16, 28, 16);
      for (const offset of [-8, 8]) {
        const pier = wing(root, 0, "dock", 16, 12, 8, offset);
        array(pier, 0);
      }
      wing(hub, 1, "operations", 12, 16, 8);
      break;
    }
    case "ring": {
      // The arc centres are inset by half a portal width on both axes.
      // This makes their end tangents exactly normal to the straight walls.
      const hub = origin();
      const spoke = 24 + 4 * pick(4);
      const radius = hub.length / 2 + spoke;
      const kinds = ["dock", "habitat", "operations", "freight"] as const;
      const portals = ([0, 1, 2, 3] as const).map((side) =>
        wing(hub, side, kinds[side], 16, 16, spoke),
      );
      const gap = pick(4);
      for (const [i, portal] of portals.entries()) {
        if (i !== gap) {
          const arc = bend(portal, 1, radius, quarter);
          const next = portals[(i + 1) % 4];
          join(
            arc,
            stationAssemblySocket(arc, 0),
            next,
            stationAssemblySocket(next, 3),
          );
        }
        if (i % 2 === 0) array(portal, 0);
        else
          wing(portal, 0, i === 1 ? "habitat" : "dock", 16 + 4 * pick(2), 20);
      }
      break;
    }
    case "tristar": {
      const hub = origin();
      // Thirty-degree shoulders take the two lateral exits of a standard
      // square concourse onto the other two bearings of a three-way junction.
      const radius = 20 + 4 * pick(3);
      const arms = [
        extend(hub, 0, "corridor", 20, bridgeWidth),
        bend(hub, 1, radius, quarter / 3),
        bend(hub, 3, radius, -quarter / 3),
      ];
      const kinds = ["dock", "operations", "habitat"] as const;
      for (const [i, arm] of arms.entries()) {
        const root = extend(arm, 0, kinds[i], 20 + 4 * pick(2), 16);
        const tip = wing(root, 0, "freight", 16, 20, 12 + 4 * pick(3));
        wing(tip, 1, "dock", 12, 12);
        array(tip, 3, 8);
        extend(tip, 0, "service", 8 + 4 * pick(3), 4);
      }
      break;
    }
    case "ladder": {
      const rungs = 3 + pick(3),
        gap = 24 + 4 * pick(4);
      const step = 8 + 4 * pick(2);
      let lower = origin(24, 20);
      let upper = wing(lower, 1, "operations", 16, 24, gap);
      // The first upper node points north. All later ones point east, so
      // its east side and west solar boom are local -Y and +Y respectively.
      array(upper, 1);
      wing(lower, 2, "dock", 16, 16);
      for (let i = 1; i < rungs; i++) {
        lower = wing(lower, 0, "freight", 24, 20, step);
        upper = wing(
          upper,
          i === 1 ? 3 : 0,
          i % 2 ? "habitat" : "operations",
          24,
          16,
          step,
        );
        const passage = extend(lower, 1, "corridor", gap, bridgeWidth);
        join(
          passage,
          stationAssemblySocket(passage, 0),
          upper,
          stationAssemblySocket(upper, 3),
        );
        if (i % 2) array(upper, 1);
        else wing(lower, 3, "dock", 16, 16);
      }
      array(lower, 0);
      extend(upper, 0, "service", 12 + 4 * pick(2), 4);
      break;
    }
  }
  // The topology recipe uses small integer spans. Expand socket poses, arcs
  // and floor outlines together before packing. Each terminal retains its
  // authored four-metre bays, deck height, doorway and furniture dimensions.
  const terminals: StationTerminal[] = [];
  if (scale !== 1) {
    if (scale !== 12 && scale !== 16) throw Error("Unknown station scale");
    for (const m of modules) {
      m.x *= scale;
      m.y *= scale;
      m.length *= scale;
      m.width *= scale;
      if (m.arc) {
        m.arc.x *= scale;
        m.arc.y *= scale;
        m.arc.radius *= scale;
      }
      for (const p of m.ports) {
        p.x *= scale;
        p.y *= scale;
        p.width *= scale;
      }
      if (!m.room) continue;
      // Inset by half of the 13.3% corner cut on both axes. Allow 8m
      // jetways and a 4m through aisle between neighbouring terminals.
      const rim = Math.ceil((Math.min(m.length, m.width) * 0.133) / 2);
      const l = (m.room.length = m.length - 2 * rim);
      const w = (m.room.width = m.width - 2 * rim);
      const nx = Math.floor(l / 124),
        ny = Math.floor(w / 76);
      const program =
        m.kind === "freight"
          ? "cargo"
          : m.kind === "habitat"
            ? "resort"
            : m.kind === "operations"
              ? "research"
              : "gateway";
      for (let i = 0; i < nx; i++)
        for (let j = 0; j < ny; j++) {
          const id = "T" + String(terminals.length + 1).padStart(2, "0");
          const variant =
            (seed + Math.imul(terminals.length, 0x9e3779b9)) >>> 0;
          const plan = stationEnvelope(program, variant);
          if (plan.width + 20 > l / nx || plan.depth + 20 > w / ny)
            throw Error("Terminal exceeds district clearance");
          const mid = along(m, m.angle, ((i + 0.5) / nx - 0.5) * l);
          const center = along(
            mid,
            m.angle + quarter,
            ((j + 0.5) / ny - 0.5) * w,
          );
          terminals.push({
            ...center,
            angle: m.angle,
            id,
            district: m.id,
            seed: variant,
            program,
            width: plan.width,
            depth: plan.depth,
          });
        }
    }
  }
  const points = modules.flatMap(stationAssemblyOutline);
  const xs = points.map((p) => p.x),
    ys = points.map((p) => p.y);
  return {
    family,
    scale,
    terminals,
    seed,
    modules,
    bounds: {
      minX: Math.min(...xs),
      minY: Math.min(...ys),
      maxX: Math.max(...xs),
      maxY: Math.max(...ys),
    },
  };
}

// Only expand the terminal being inspected. Service arrays attach to the
// outside of the installation, never inside a passenger or freight aisle.
export function stationTerminalLayout(terminal: StationTerminal) {
  const plan = stationLayout(terminal.program, terminal.seed);
  return { ...plan, pieces: plan.pieces.filter((p) => p.part !== "array") };
}

// Pick on the installation deck, independent of which LOD meshes are resident.
export function stationTerminalAt(
  assembly: StationAssembly,
  x: number,
  y: number,
) {
  return assembly.terminals.find((t) => {
    const dx = x - t.x,
      dy = y - t.y,
      c = Math.cos(t.angle),
      s = Math.sin(t.angle);
    return (
      Math.abs(dx * c + dy * s) <= t.width / 2 &&
      Math.abs(dy * c - dx * s) <= t.depth / 2
    );
  });
}
