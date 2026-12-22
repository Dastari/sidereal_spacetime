import { expect, it } from "vitest";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import {
  ROOF_CAP_M,
  stationRoofPrints,
  stationWallPrints,
} from "./station-wall-signs";

const rooms = new Map(plan.rooms.map((r) => [r.id, r]));
const prints = stationWallPrints(plan);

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
