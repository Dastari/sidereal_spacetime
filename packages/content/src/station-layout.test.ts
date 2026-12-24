import { stationWalkGrid } from "./station-space";
import { expect, it } from "vitest";
import {
  BAY,
  stationLayout,
  stationPrograms,
  type StationLayout,
  type StationProgram,
} from "./station-layout";
import { every } from "./test-every";

const programs = Object.keys(stationPrograms) as StationProgram[];
// Spread seeds across the full u32 interval. Consecutive small seeds give
// nearly identical widths in the first draw of the station generator.
const seeds = [
  0xffffffff,
  ...Array.from({ length: 48 }, (_, i) => Math.imul(i, 0x9e3779b9) >>> 0),
];
const axes = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];
const point = (x: number, y: number) => x + "," + y;

it("reproduces a layout independently of intervening calls and rejects out-of-range seeds", () => {
  const a = stationLayout("research", 0xffffffff);
  stationLayout("gateway", 0);
  expect(stationLayout("research", 0xffffffff)).toEqual(a);
  for (const seed of [-1, 1.25, NaN, Infinity, 2 ** 32])
    expect(() => stationLayout("cargo", seed)).toThrow(/seed/);
});

// Socket dimensions in scripts/art_library/orbital_station.py. Each straight
// edge stops 0.2 m short at each end. Curves need the same 0.4 m post there,
// even when the next segment is a portal rather than another wall.
function inspectShell(
  {
    coreWidth: width,
    wing,
    forecourt,
    depth,
    pieces,
    stairs,
    landing,
    freightWidth,
    portals,
  }: StationLayout,
  layer: "ground" | "gallery",
) {
  const rows = pieces.filter((p) => p.layer === layer);
  const posts = rows.filter((p) => p.part === "post" || p.part === "newel");
  const joints = new Map(posts.map((p) => [point(p.x, p.y), p.part]));
  expect(joints.size).toBe(posts.length);
  const edges = new Map<string, string>();
  const mismatches: string[] = [];
  for (const { x, y, part, turn } of rows) {
    if (!["arc", "window", "wall", "rail", "door"].includes(part)) continue;
    const [u, v] = axes[turn];
    const arc = part === "arc";
    const end1 = point(x + (arc ? 8 : 4) * u, y + (arc ? 8 : 4) * v);
    const end2 = arc ? point(x - 8 * v, y + 8 * u) : point(x, y);
    for (const end of [end1, end2]) {
      const joint = joints.get(end);
      if (!joint || (part !== "rail" && joint !== "post"))
        mismatches.push(part + " missing post " + end);
    }
    if (!arc) {
      const key = point(x + 2 * u, y + 2 * v);
      if (edges.has(key)) mismatches.push("duplicate span " + key);
      edges.set(key, part);
    }
  }
  // Match actual perimeter gaps to the declared entrances, including both
  // bays of the freight portal. The layer above must close every gap.
  const openings = new Set<string>();
  if (layer === "ground")
    for (const { name, x, y } of portals) {
      if (name === "FREIGHT") {
        openings.add(point(x, y - 2));
        openings.add(point(x, y + 2));
      } else openings.add(point(x, y));
    }
  function boundary(key: string) {
    if (openings.delete(key) === edges.has(key))
      mismatches.push("shell " + key);
  }
  for (let y = 2; y < depth; y += 4) {
    if (edges.get(point(freightWidth, y)) !== "wall")
      mismatches.push("freight gap at " + y);
    if (y < 8 || y > depth - 8) continue;
    boundary(point(0, y));
    const onPier = wing.width > 0 && y >= wing.y && y < wing.y + wing.depth;
    boundary(point(onPier ? width + wing.width : width, y));
    if (onPier) {
      const open = layer === "ground" && y === wing.y + wing.depth - 2;
      if (open === edges.has(point(width, y)))
        mismatches.push("pier connection at " + y);
    }
  }
  for (let x = 10; x < width - 8; x += 4) {
    const recessed = x > forecourt.x && x < forecourt.x + forecourt.width;
    boundary(point(x, recessed ? forecourt.depth : 0));
    boundary(point(x, depth));
  }
  for (let x = width + 2; x < width + wing.width; x += 4) {
    boundary(point(x, wing.y));
    boundary(point(x, wing.y + wing.depth));
  }
  for (let y = 2; y < forecourt.depth; y += 4) {
    boundary(point(forecourt.x, y));
    boundary(point(forecourt.x + forecourt.width, y));
  }
  expect(openings.size).toBe(0);
  const corners = rows
    .filter((p) => p.part === "arc")
    .map((p) => [p.x, p.y, p.turn])
    .sort();
  expect(corners).toEqual(
    [
      [width - 8, depth - 8, 0],
      [8, depth - 8, 1],
      [8, 8, 2],
      [width - 8, 8, 3],
    ].sort(),
  );
  if (layer === "gallery") {
    const cells = new Set(
      rows.filter((p) => p.part === "floor").map((p) => point(p.x, p.y)),
    );
    // Include the matching curved slab when checking the two radial joins.
    for (const q of rows.filter((p) => p.part === "quadrant")) {
      expect([q.x, q.y, q.turn]).toEqual([width - 8, depth - 8, 0]);
      for (const x of [q.x, q.x + 4])
        for (const y of [q.y, q.y + 4]) cells.add(point(x, y));
    }
    for (const { x, y, part } of rows) {
      if (part !== "floor") continue;
      for (const [dx, dy] of axes) {
        const key = point(x + 2 + 2 * dx, y + 2 + 2 * dy);
        const open =
          cells.has(point(x + 4 * dx, y + 4 * dy)) ||
          (dy === -1 && y === landing && stairs.includes(x));
        if (open ? edges.get(key) === "rail" : !edges.has(key))
          mismatches.push("gallery edge " + key);
      }
    }
  }
  expect(mismatches).toEqual([]);
}

it("closes corner sockets, gallery edges and freight partitions once in every program", () =>
  every(programs, (program) => {
    expect(BAY).toBe(4);
    const widths = new Set<number>(),
      depths = new Set<number>();
    for (const seed of seeds) {
      const l = stationLayout(program, seed);
      widths.add(l.width);
      depths.add(l.depth);
      expect(
        l.pieces.filter((p) => p.part === "floor" && p.layer === "ground"),
      ).toHaveLength(
        (l.coreWidth * l.depth +
          l.wing.width * l.wing.depth -
          l.forecourt.width * l.forecourt.depth) /
          16 -
          16,
      );
      expect(
        l.pieces
          .filter((p) => p.part === "quadrant")
          .map((p) => p.layer)
          .sort(),
      ).toEqual([
        "gallery",
        ...Array(4).fill("ground"),
        ...Array(4).fill("roof"),
      ]);
      inspectShell(l, "ground");
      inspectShell(l, "gallery");
    }
    expect(widths).toEqual(
      new Set([0, 2, 4, 6].map((n) => 4 * (stationPrograms[program].bays + n))),
    );
    expect(depths).toEqual(new Set([44, 48, 52, 56]));
  }));

// Conservative 1 m cell graph from the actual placements, independent of
// generator hints. Exclude the rounded corners. Travel between cell centres
// leaves .3 m clearance beside a wall or post. Never cross a barrier edge.
function circulation(l: StationLayout, layer: "ground" | "gallery") {
  const stride = l.width + 2;
  const index = (x: number, y: number) => (y + 1) * stride + x + 1;
  const floor = new Uint8Array(stride * (l.depth + 2));
  const barriers = new Uint8Array(floor.length);
  const rows = l.pieces.filter((p) => p.layer === layer);
  const rect = (
    x: number,
    y: number,
    w: number,
    h: number,
    visit: (i: number) => void,
  ) => {
    for (let a = x; a < x + w; a++)
      for (let b = y; b < y + h; b++) visit(index(a, b));
  };
  for (const p of rows)
    if (p.part === "floor")
      rect(p.x, p.y, 4, 4, (i) => {
        floor[i]++;
      });
  const conflicts: string[] = [];
  const depths = { shop: 3, bench: 1, belt: 2, rack: 2, stair: 8, check: 4 };
  for (const { part, x, y, turn } of rows) {
    if (part === "wall" || part === "window" || part === "rail") {
      const [u, v] = axes[turn];
      rect(
        x + Math.min(4 * u, 0),
        y + Math.min(4 * v, 0),
        u ? 4 : 1,
        v ? 4 : 1,
        (i) => {
          barriers[i] |= u ? 1 : 2;
        },
      );
    }
    if (part === "dais") {
      rect(x - 4, y - 4, 8, 8, (i) => {
        if (floor[i] !== 1) conflicts.push("blocked atrium");
        floor[i] = 0;
      });
    }
    if (!(part in depths)) continue;
    const h = depths[part as keyof typeof depths];
    const a = turn === 2 ? x - 4 : x,
      b = turn === 2 ? y - h : y;
    rect(a, b, 4, h, (i) => {
      if (floor[i] !== 1)
        conflicts.push(part + " overlaps or lacks support at " + point(x, y));
      // Two one-metre strips between the scanner pylons, 3.034 m clear above.
      if (
        part !== "check" ||
        (i % stride) - 1 === a ||
        (i % stride) - 1 === a + 3
      )
        floor[i] = 0;
    });
  }
  expect(conflicts).toEqual([]);
  function flood(x: number, y: number) {
    const reached = new Uint8Array(floor.length);
    const queue: number[] = [];
    const enter = (i: number) => {
      if (floor[i] && !reached[i]) {
        reached[i] = 1;
        queue.push(i);
      }
    };
    enter(index(x, y));
    for (let n = 0; n < queue.length; n++) {
      const i = queue[n];
      if (!(barriers[i] & 1)) enter(i - stride);
      if (!(barriers[i + stride] & 1)) enter(i + stride);
      if (!(barriers[i] & 2)) enter(i - 1);
      if (!(barriers[i + 1] & 2)) enter(i + 1);
    }
    return (x: number, y: number) => !!reached[index(x, y)];
  }
  return { floor, barriers, index, flood, rows };
}

it("keeps stairs, security and freight aisles connected without shortcuts in every program", () =>
  every(programs, (program) => {
    for (const seed of seeds) {
      const l = stationLayout(program, seed);
      const { floor, barriers, index, flood, rows } = circulation(l, "ground");
      const gallery = circulation(l, "gallery");
      const port = (name: string) => l.portals.find((p) => p.name === name)!;
      const arrivals = port("ARRIVALS"),
        gate = port("GATE 01"),
        freight = port("FREIGHT");
      const publicRoute = flood(arrivals.x, arrivals.y);
      const goods = flood(freight.x, freight.y);
      expect(publicRoute(gate.x - 1, gate.y)).toBe(true);
      for (const p of l.portals.filter((p) => p.turn === 0))
        expect(publicRoute(p.x, p.y - 1)).toBe(true);
      expect(goods(arrivals.x, arrivals.y)).toBe(false);
      const stairs = rows.filter((p) => p.part === "stair");
      expect(stairs).toHaveLength(2);
      const upper = gallery.flood(stairs[0].x + 2, l.landing);
      for (const { x, y, turn, z } of stairs) {
        expect([turn, z, y + 8]).toEqual([0, 0, l.landing]);
        expect(publicRoute(x + 2, y - 1)).toBe(true);
        expect(upper(x + 2, y + 8)).toBe(true);
        // Neither floor may have a transverse barrier across the stair.
        for (let j = 0; j < 8; j++) {
          const i = index(x + 2, y + j);
          expect(gallery.floor[i] | barriers[i] | gallery.barriers[i]).toBe(0);
        }
      }
      expect(
        gallery.rows
          .filter((p) => p.part === "floor")
          .every(({ x, y }) => upper(x + 2, y + 3)),
      ).toBe(true);
      const racks = rows.filter((p) => p.part === "rack");
      expect(racks.length).toBeGreaterThan(0);
      expect(racks.every(({ x, y }) => goods(x + 2, y - 1))).toBe(true);
      const belts = rows.filter((p) => p.part === "belt");
      const feeds = new Set(belts.map((p) => p.y));
      expect(feeds.size).toBe(program === "cargo" ? 2 : 1);
      for (const y of feeds) {
        const run = belts
          .filter((p) => p.y === y)
          .map((p) => p.x)
          .sort((a, b) => a - b);
        expect(run).toEqual(
          Array.from({ length: l.freightWidth / 4 - 1 }, (_, i) => i * 4),
        );
        expect(goods(l.freightWidth - 2, y + 1)).toBe(true);
      }
      for (const [pieces, path] of [
        [rows, publicRoute],
        [gallery.rows, upper],
      ] as const) {
        expect(
          pieces
            .filter((p) => p.part === "shop")
            .every(({ x, y, turn }) =>
              turn === 2 ? path(x - 2, y) : path(x + 2, y - 1),
            ),
        ).toBe(true);
      }
      const checks = rows.filter((p) => p.part === "check");
      expect(checks.map((p) => p.x)).toEqual(l.lanes);
      expect(checks).toHaveLength(stationPrograms[program].lanes);
      // Adjacent scanners leave 2 × 0.385 m between their pylons. A person
      // can fit in that sub-cell gap unless a shared divider closes it.
      const dividers = new Set(
        rows
          .filter((p) => p.part === "post" || p.part === "newel")
          .map((p) => point(p.x, p.y)),
      );
      for (const { x, y } of checks) {
        for (const end of [x, x + 4])
          expect(dividers.has(point(end, y + 2))).toBe(true);
        expect(publicRoute(x + 2, y + 2)).toBe(true);
        for (let i = 0; i < 4; i++) floor[index(x + i, y + 2)] = 0;
      }
      expect(flood(arrivals.x, arrivals.y)(gate.x - 1, gate.y)).toBe(false);
    }
  }));
it("keeps roof fittings, shop entrances and jetways snapped to their sockets in every program", () =>
  every(programs, (program) => {
    for (const seed of seeds) {
      const plan = stationLayout(program, seed);
      const roof = new Set<string>();
      const duplicates: string[] = [];
      for (const p of plan.pieces) {
        if (
          p.layer !== "roof" ||
          ["floor", "quadrant", "railCap", "vaultEnd", "soffit"].includes(
            p.part,
          )
        )
          continue;
        const [u, v] = axes[p.turn];
        const origin = point(p.x + 2 * (u - v), p.y + 2 * (u + v));
        if (roof.has(origin)) duplicates.push(p.part + " at " + origin);
        roof.add(origin);
        if (p.part === "vault") roof.add(point(p.x + 2, p.y + 6));
      }
      expect(duplicates).toEqual([]);
      const doors = plan.pieces.filter((p) => p.part === "shutter");
      expect(doors.length).toBe(2 * (plan.portals.length + 1));
      const receiving = plan.pieces.filter(
        (p) => p.part === "jetway" && p.turn === 1,
      );
      expect(receiving.map((p) => p.y)).toEqual([8, 12]);
      expect(
        plan.pieces.filter((p) => p.part === "array" && p.x < 0 && p.y < 20),
      ).toEqual([]);
      // Each 8 x 4 m solar socket remains beyond the actual pier skin,
      // including the protruding posts along its southern edge.
      for (const panel of plan.pieces.filter(
        (p) => p.part === "array" && p.turn === 0,
      )) {
        if (
          plan.wing.width &&
          panel.y + BAY > plan.wing.y - 0.2 &&
          panel.y < plan.wing.y + plan.wing.depth + 0.2
        )
          expect(panel.x).toBeGreaterThanOrEqual(plan.width + 0.2);
        else expect(panel.x).toBeGreaterThanOrEqual(plan.coreWidth + 0.2);
      }
      const ceiling = plan.pieces.filter((p) => p.part === "soffit");
      expect(ceiling.length).toEqual(8);
      const slab = new Set(
        plan.pieces
          .filter((p) => p.part === "floor" && p.layer === "roof")
          .map((p) => point(p.x, p.y)),
      );
      expect(ceiling.filter((p) => !slab.has(point(p.x, p.y)))).toEqual([]);
      for (const p of plan.portals.filter((p) => p.name !== "FREIGHT")) {
        const [u, v] = axes[p.turn];
        expect(
          plan.pieces.some(
            (k) =>
              k.part === "jetway" &&
              k.x + u * 2 === p.x &&
              k.y + v * 2 === p.y &&
              k.turn === p.turn,
          ),
        ).toBe(true);
      }
      expect(plan.boutiques).toHaveLength(2);
      expect(plan.boutiques.every((s) => s.y - plan.landing >= 4)).toBe(true);
    }
  }));

it("backs every armour socket with two solid walls and follows the four curved windows", () => {
  for (const program of programs)
    for (const seed of seeds) {
      const { pieces } = stationLayout(program, seed);
      const key = (p: StationLayout["pieces"][number]) =>
        [p.x, p.y, p.turn].join("/");
      const straight = pieces
        .filter((p) => ["facade", "intake", "plating"].includes(p.part))
        .map(key);
      expect(new Set(straight).size).toBe(straight.length);
      const curved = pieces
        .filter((p) => p.part === "bumper")
        .map(key)
        .sort();
      expect(curved.length).toBe(4);
      for (const layer of ["ground", "gallery"]) {
        const walls = new Set(
          pieces.filter((p) => p.layer === layer && p.part === "wall").map(key),
        );
        expect(straight.filter((k) => !walls.has(k))).toEqual([]);
        expect(
          pieces
            .filter((p) => p.layer === layer && p.part === "arc")
            .map(key)
            .sort(),
        ).toEqual(curved);
      }
    }
});

it("serves every office from its own circulation network through one working threshold in every program", () =>
  every(programs, (program) => {
    const projections = new Set<number>();
    const courts = new Set<number>();
    for (const seed of [...seeds, 713]) {
      const plan = stationLayout(program, seed);
      const { ground, width, depth } = stationWalkGrid(plan);
      const at = (x: number, y: number) =>
        Math.floor(y * 2) * width + Math.floor(x * 2);
      expect([width, depth]).toEqual([2 * plan.width, 2 * plan.depth]);
      projections.add(plan.wing.width);
      courts.add(plan.forecourt.depth);
      const floodFrom = (x: number, y: number) => {
        const queue = [at(x, y)];
        const reached = new Uint8Array(ground.length);
        for (let i = 0; i < queue.length; i++) {
          const k = queue[i];
          if (reached[k] || ground[k] !== 1) continue;
          reached[k] = 1;
          if (k % width) queue.push(k - 1);
          if (k % width < width - 1) queue.push(k + 1);
          queue.push(k - width, k + width);
        }
        return (x: number, y: number) => !!reached[at(x, y)];
      };
      const entry = plan.portals.find((p) => p.name === "ARRIVALS")!;
      const gate = plan.portals.find((p) => p.name === "GATE 01")!;
      const visitors = floodFrom(entry.x, entry.y + 0.5);
      const bonded = floodFrom(1, 11.5);
      expect(visitors(gate.x - 1, gate.y)).toBe(true);
      expect(plan.rooms).toHaveLength(3);
      for (const room of plan.rooms) {
        const { x, y, turn } = room.door;
        const direction = turn === 2 ? -1 : 1;
        const inside = y + direction * 1.25;
        const leaves = plan.pieces.filter(
          (p) => p.part === "doorLeaf" && p.label === room.id,
        );
        expect(leaves.map((p) => p.z)).toEqual([0, 1.325]);
        expect([visitors(x, inside), bonded(x, inside)]).toEqual(
          room.id === "dispatch" ? [false, true] : [true, false],
        );
        for (let dx = -0.75; dx < 1; dx += 0.5) {
          for (let dy = -1.25; dy < 1.5; dy += 0.5)
            if (ground[at(x + dx, y + dy)] !== 1)
              throw Error("blocked threshold " + room.id + " at seed " + seed);
        }
        // Closing just this threshold must isolate the room. Preserve every
        // other opening so a second way in through a missing wall is caught.
        const sealed = ground.slice();
        for (let dx = -1.75; dx < 2; dx += 0.5) ground[at(x + dx, y)] = 0;
        expect(floodFrom(x, y - direction * 1.25)(x, inside)).toBe(false);
        ground.set(sealed);
      }
    }
    expect(projections.has(0)).toBe(true);
    expect(projections.size).toBeGreaterThan(1);
    expect(courts).toEqual(new Set([4, 8]));
  }));
