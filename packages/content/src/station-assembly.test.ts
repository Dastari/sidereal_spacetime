import { expect, it } from "vitest";
import {
  stationAssembly,
  stationAssemblyFamilies,
  stationAssemblyOutline,
  stationAssemblySocket,
  stationTerminalLayout,
  stationTerminalAt,
  type StationAssembly,
  type StationAssemblyModule,
  type StationAssemblyPort,
} from "./station-assembly";
import { every } from "./test-every";

type Point = { x: number; y: number };
const eps = 1e-7;
const seeds = [
  0,
  1,
  0xffffffff,
  ...Array.from({ length: 48 }, (_, i) => Math.imul(i + 2, 0x9e3779b9) >>> 0),
];

function polygons(m: StationAssemblyModule) {
  const p = stationAssemblyOutline(m);
  if (!m.arc) return [p];
  // Check each curved section separately so empty space inside a bend
  // never counts as occupied.
  return Array.from({ length: p.length / 2 - 1 }, (_, i) => [
    p[i],
    p[i + 1],
    p[p.length - i - 2],
    p[p.length - i - 1],
  ]);
}

function overlaps(a: Point[], b: Point[]) {
  // Every convex piece has counterclockwise edges. A common boundary
  // is allowed, positive area on the inside of every axis is not.
  const separated = (p: Point[], q: Point[]) =>
    p.some(({ x, y }, i) => {
      const next = p[(i + 1) % p.length];
      return q.every(
        (c) => (next.x - x) * (c.y - y) - (next.y - y) * (c.x - x) <= eps,
      );
    });
  return !separated(a, b) && !separated(b, a);
}
function onWall(p: StationAssemblyPort, poly: Point[]) {
  return poly.some(({ x, y }, i) => {
    const next = poly[(i + 1) % poly.length],
      dx = next.x - x,
      dy = next.y - y;
    const span = Math.hypot(dx, dy);
    const t = ((p.x - x) * dx + (p.y - y) * dy) / span;
    return (
      Math.abs((p.x - x) * dy - (p.y - y) * dx) < eps &&
      t >= p.width / 2 - eps &&
      t <= span - p.width / 2 + eps &&
      Math.abs(Math.cos(p.angle) * dy - Math.sin(p.angle) * dx - span) < eps
    );
  });
}

function inspect({ modules, bounds, scale }: StationAssembly) {
  const byId = new Map(modules.map((m) => [m.id, m]));
  const found = new Set<string>();
  const rooms = new Set<string>();
  const problems: string[] = [];
  const cells = modules.map(polygons);
  if (modules.length !== byId.size) problems.push("duplicate identifiers");
  const core = modules.filter((m) => m.kind === "hub");
  if (core.length !== 1) problems.push("missing or duplicate hub");
  function visit(m: StationAssemblyModule, walk: boolean, seen: Set<string>) {
    if (seen.has(m.id) || (walk && !m.walkable)) return;
    seen.add(m.id);
    for (const p of m.ports) visit(byId.get(p.peerId)!, walk, seen);
  }
  visit(core[0], false, found);
  visit(core[0], true, rooms);
  for (const [i, m] of modules.entries()) {
    if (!found.has(m.id) || m.walkable !== rooms.has(m.id))
      problems.push("disconnected " + m.id);
    const poly = stationAssemblyOutline(m);
    if (
      poly.some(
        (p) =>
          !(
            p.x >= bounds.minX &&
            p.x <= bounds.maxX &&
            p.y >= bounds.minY &&
            p.y <= bounds.maxY
          ),
      )
    )
      problems.push("out of bounds " + m.id);
    if (m.kind === "corridor") {
      if (
        !m.walkable ||
        m.width !== scale * 4 ||
        m.ports.length !== 2 ||
        m.ports.some((p) => p.width !== scale * 4)
      )
        problems.push("broken passage " + m.id);
    } else if (m.walkable) {
      if (
        !m.room ||
        m.room.length < 10 ||
        m.room.width < 10 ||
        m.room.width > m.width ||
        m.room.length > m.length ||
        !m.ports.some((p) => byId.get(p.peerId)?.kind === "corridor")
      )
        problems.push("unusable room " + m.id);
    }
    for (const [j, p] of m.ports.entries()) {
      const other = byId.get(p.peerId)!;
      const q = other.ports.find((r) => r.peerId === m.id);
      if (
        !q ||
        Math.hypot(q.x - p.x, q.y - p.y) > eps ||
        Math.cos(p.angle - q.angle) > -1 + eps ||
        q.width !== p.width ||
        p.width !== scale * (m.walkable && other.walkable ? 4 : 2) ||
        !onWall(p, poly)
      )
        problems.push("bad join " + m.id + " to " + p.peerId);
      if (
        m.ports
          .slice(j + 1)
          .some(
            (r) =>
              Math.hypot(r.x - p.x, r.y - p.y) < (p.width + r.width) / 2 - eps,
          )
      )
        problems.push("shared socket " + m.id);
    }
    for (let j = 0; j < i; j++) {
      if (cells[i].some((a) => cells[j].some((b) => overlaps(a, b))))
        problems.push(m.id + " overlaps " + modules[j].id);
    }
  }
  return problems;
}

it("builds reproducible, connected layouts of every family with exact opposed sockets and disjoint floors", () =>
  every(stationAssemblyFamilies, (family) => {
    const plans = new Set<string>();
    for (const seed of seeds) {
      const a = stationAssembly(family, seed);
      const description = JSON.stringify(a.modules);
      plans.add(description);
      expect(JSON.stringify(stationAssembly(family, seed).modules)).toBe(
        description,
      );
      expect(inspect(a), "seed " + seed).toEqual([]);
      const kinds = new Set<string>(a.modules.map((m) => m.kind));
      expect(
        ["solar", "service", "dock", "habitat", "operations", "freight"].filter(
          (k) => !kinds.has(k),
        ),
      ).toEqual([]);
    }
    expect(plans.size).toBeGreaterThan(8);
  }));

it("uses true arc tangents for opposing quarter, eighth and twelfth turns", () => {
  for (const [family, count, angle] of [
    ["ring", 3, Math.PI / 2],
    ["crown", 4, Math.PI / 4],
    ["tristar", 2, Math.PI / 6],
  ] as const) {
    const arcs = stationAssembly(family, 5).modules.filter((m) => m.arc);
    expect(arcs).toHaveLength(count);
    for (const m of arcs) {
      expect(Math.abs(m.arc!.sweep)).toBeCloseTo(angle);
      expect(m.length).toBeCloseTo(m.arc!.radius * angle);
      for (const s of [0, 2] as const) {
        const p = stationAssemblySocket(m, s);
        const dx = p.x - m.arc!.x,
          dy = p.y - m.arc!.y;
        expect(Math.hypot(dx, dy)).toBeCloseTo(m.arc!.radius);
        expect(dx * Math.cos(p.angle) + dy * Math.sin(p.angle)).toBeCloseTo(0);
      }
      expect(() => stationAssemblySocket(m, 1)).toThrow(/ends/);
    }
  }
});

it("snaps offsets to each local side and rejects points beyond its edge", () => {
  const hub = stationAssembly("spine", 42).modules[0];
  expect(stationAssemblySocket(hub, 0, 8)).toEqual({ x: 14, y: 8, angle: 0 });
  expect(stationAssemblySocket(hub, 1, 8).x).toBeCloseTo(-8);
  expect(stationAssemblySocket(hub, 2, 8).y).toBeCloseTo(-8);
  for (const offset of [NaN, Infinity, 13, -13])
    expect(() => stationAssemblySocket(hub, 0, offset)).toThrow(/offset/);
});

it("refuses unknown layouts and invalid seeds", () => {
  for (const seed of [NaN, Infinity, -1, 0.5, 2 ** 32])
    expect(() => stationAssembly("ladder", seed)).toThrow(/seed/);
  expect(() => stationAssembly("other" as "spine", 0)).toThrow(/family/);
});

it("fits complete human-scale terminals and service aisles in every family", () =>
  every(stationAssemblyFamilies, (family) => {
    for (const seed of [0, 713, 0xffffffff])
      for (const scale of [12, 16] as const) {
        const a = stationAssembly(family, seed, scale);
        expect(inspect(a)).toEqual([]);
        expect(a.terminals.length).toBeGreaterThan(0);
        expect(new Set(a.terminals.map((t) => t.id)).size).toBe(
          a.terminals.length,
        );
        for (const m of a.modules) {
          if (!m.room) continue;
          const floors = a.terminals
            .filter((t) => t.district === m.id)
            .map((t) => {
              const dx = t.x - m.x,
                dy = t.y - m.y;
              const x = dx * Math.cos(m.angle) + dy * Math.sin(m.angle),
                y = dy * Math.cos(m.angle) - dx * Math.sin(m.angle);
              expect(t.angle).toBe(m.angle);
              const axis = t.width / 2 - 0.1;
              expect(
                stationTerminalAt(
                  a,
                  t.x + axis * Math.cos(t.angle),
                  t.y + axis * Math.sin(t.angle),
                )?.id,
              ).toBe(t.id);
              expect(
                stationTerminalAt(
                  a,
                  t.x + (axis + 1) * Math.cos(t.angle),
                  t.y + (axis + 1) * Math.sin(t.angle),
                ),
              ).toBeUndefined();
              const w = t.width / 2 + 10,
                h = t.depth / 2 + 10;
              expect(Math.abs(x) + w).toBeLessThanOrEqual(
                m.room!.length / 2 + eps,
              );
              expect(Math.abs(y) + h).toBeLessThanOrEqual(
                m.room!.width / 2 + eps,
              );
              return { x, y, w, h };
            });
          expect(floors.length).toBeGreaterThan(0);
          for (const [i, f] of floors.entries())
            for (const g of floors.slice(i + 1)) {
              expect(
                Math.abs(f.x - g.x) + eps >= f.w + g.w ||
                  Math.abs(f.y - g.y) + eps >= f.h + g.h,
              ).toBe(true);
            }
        }
        const t = a.terminals.at(-1)!;
        const p = stationTerminalLayout(t);
        expect([p.width, p.depth, p.program, p.seed]).toEqual([
          t.width,
          t.depth,
          t.program,
          t.seed,
        ]);
        expect(p.pieces.some((m) => m.part === "array")).toBe(false);
        expect(p.pieces.some((m) => m.layer === "gallery")).toBe(true);
      }
  }));
