import { expect, it } from "vitest";
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import {
  freeWall,
  ROOF_CAP_M,
  stationRoofPrints,
  stationWallPrints,
} from "./station-wall-signs";
import { stationFixtureSize } from "./station-structure";

const rooms = new Map(plan.rooms.map((r) => [r.id, r]));
const prints = stationWallPrints(plan, KEYSTONE_FURNISH);

it("prints on free wall only: clear of doors, corners and each other", () => {
  expect(prints.length).toBeGreaterThan(100);
  for (const p of prints) {
    const axis = p.facing % 2 ? 1 : 0;
    const { rect } = rooms.get(p.room)!;
    const [lo, hi] = [p.at[axis] - p.width / 2, p.at[axis] + p.width / 2];
    expect(lo, p.id).toBeGreaterThan(rect[axis]);
    expect(hi, p.id).toBeLessThan(rect[axis + 2]);
    for (const d of plan.doors) {
      if (d.a !== p.room && d.b !== p.room) continue;
      if ((d.axis === "x") !== (axis === 0)) continue;
      if (Math.abs(d.at[1 - axis] - p.at[1 - axis]) > 0.01) continue;
      const [a, b] = [d.at[axis] - d.width / 2, d.at[axis] + d.width / 2];
      expect(hi < a || lo > b, `${p.id} on ${d.id}`).toBe(true);
    }
    for (const q of prints)
      if (q !== p && q.room === p.room && q.facing === p.facing)
        expect(
          Math.abs(q.at[axis] - p.at[axis]),
          `${p.id} on ${q.id}`,
        ).toBeGreaterThan((q.width + p.width) / 2);
  }
});

it("numbers every hangar roof and names the station once", () => {
  const roof = stationRoofPrints(plan);
  const bays = plan.berths.filter((b) => b.kind === "bay").map((b) => b.id);
  expect(roof.filter((p) => p.kind === "berth").map((p) => p.text)).toEqual(
    bays,
  );
  expect(roof.filter((p) => p.kind === "name").map((p) => p.text)).toEqual([
    plan.name.toUpperCase(),
  ]);
  for (const p of roof) {
    expect(p.cap).toBeGreaterThanOrEqual(ROOF_CAP_M.least);
    const [x0, y0, x1, y1] = rooms.get(p.room)!.rect;
    expect(p.at[0] - p.width / 2).toBeGreaterThan(x0);
    expect(p.at[0] + p.width / 2).toBeLessThan(x1);
    expect(p.at[1] - p.depth / 2).toBeGreaterThan(y0);
    expect(p.at[1] + p.depth / 2).toBeLessThan(y1);
    // Nothing above covers it.
    for (const over of plan.rooms) {
      if (over.kind === "void") continue;
      if (over.deck + over.storeys <= p.deck + p.storeys) continue;
      const [a0, b0, a1, b1] = over.rect;
      const apart =
        a0 >= p.at[0] + p.width / 2 ||
        a1 <= p.at[0] - p.width / 2 ||
        b0 >= p.at[1] + p.depth / 2 ||
        b1 <= p.at[1] - p.depth / 2;
      expect(apart, `${p.id} under ${over.id}`).toBe(true);
    }
  }
});

it("keeps the standing boards clear of doors, stairs and other things", () => {
  const boxOf = (f: (typeof plan.fixtures)[number]) => {
    const [w, d] = stationFixtureSize(f)!;
    return [f.at[0] - w / 2, f.at[1] - d / 2, f.at[0] + w / 2, f.at[1] + d / 2];
  };
  const near = (a: readonly number[], b: readonly number[], gap: number) =>
    a[0] < b[2] + gap &&
    b[0] < a[2] + gap &&
    a[1] < b[3] + gap &&
    b[1] < a[3] + gap;
  const boards = plan.fixtures.filter(({ kind }) =>
    ["berth-board", "route-map"].includes(kind),
  );
  expect(boards.length).toBeGreaterThan(3);
  for (const board of boards) {
    const box = boxOf(board);
    const inWay = [
      ...plan.fixtures
        .filter((f) => f !== board && f.deck === board.deck)
        .flatMap((f) => [
          ...(stationFixtureSize(f) ? [{ id: f.id, box: boxOf(f) }] : []),
          ...(f.posts ?? []).map(([x, y]) => ({ id: f.id, box: [x, y, x, y] })),
        ]),
      ...plan.links
        .filter(({ stops }) => stops.some(({ deck }) => deck === board.deck))
        .map(({ id, rect }) => ({ id, box: [...rect] })),
      ...plan.doors
        .filter(({ deck }) => deck === board.deck)
        .map(({ a, b, at: [x, y] }) => ({
          id: `${a}--${b}`,
          box: [x, y, x, y],
        })),
    ].filter((o) => near(box, o.box, 1));
    expect([board.id, inWay.map(({ id }) => id)]).toEqual([board.id, []]);
  }
});

it("puts a room's code where no lift, kiosk or shelf hides it from above", () => {
  const covered = prints
    .filter((p) => p.kind === "room")
    .filter(({ room, facing, at, width, high, bare }) => {
      const { axis, spans } = freeWall(
        plan,
        rooms.get(room)!,
        facing,
        bare ? 2.6 : high ? 2.05 : 1.4,
        KEYSTONE_FURNISH,
      );
      return !spans.some(
        ([a, b]) => a <= at[axis] - width / 2 && b >= at[axis] + width / 2,
      );
    });
  expect(covered.map(({ id }) => id)).toEqual([]);
});

it("leaves the small name out where a shelf would hide it", () => {
  const bare = prints.filter((p) => p.bare);
  expect(bare.length).toBeGreaterThan(0);
  expect(bare.every((p) => p.high && p.code)).toBe(true);
  // The Armoury: its racks are open, but their tops stand before the name.
  expect(prints.find((p) => p.id === "room/armoury/0")?.bare).toBe(true);
  // The weapon shop: its cases reach 2.4 m, over the name.
  expect(prints.find((p) => p.id === "room/guns/0")).toMatchObject({
    high: true,
    bare: true,
  });
});

it("moves the station's name off the codes on its roof", () => {
  const nameOf = (taken?: Parameters<typeof stationRoofPrints>[1]) =>
      stationRoofPrints(plan, taken).find((p) => p.kind === "name")!,
    free = nameOf(),
    [x, y] = free.at,
    rect: [number, number, number, number] = [
      x + free.width / 2 - 4,
      y - 3,
      x + free.width / 2 + 2,
      y + 3,
    ],
    moved = nameOf([{ room: free.room, rect }]);
  if (moved.room === free.room)
    expect(
      moved.at[0] + moved.width / 2 < rect[0] ||
        moved.at[0] - moved.width / 2 > rect[2] ||
        moved.at[1] + moved.depth / 2 < rect[1] ||
        moved.at[1] - moved.depth / 2 > rect[3],
    ).toBe(true);
  expect(moved.cap).toBeLessThanOrEqual(free.cap);
  // Codes on another roof change nothing.
  expect(nameOf([{ room: "h1", rect }])).toEqual(free);
});
