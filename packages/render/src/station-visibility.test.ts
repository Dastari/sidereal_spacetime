import { expect, it } from "vitest";
import { stationLayout } from "@sidereal/content/station-layout";
import { visitorPlan } from "./station-visibility";

it.each(["gateway", "cargo", "research", "resort"] as const)(
  "blocks closed offices and keeps an operable threshold in %s",
  (program) => {
    for (const seed of [0, 1, 48, 713, 1001, 19472, 0xffffffff]) {
      const plan = stationLayout(program, seed),
        walk = visitorPlan(plan);
      for (const room of plan.rooms) {
        walk.start(room.id);
        const side = room.door.turn === 2 ? -1 : 1;
        const target = { x: room.door.x, y: room.door.y + side * 1.5 };
        expect(walk.nearby()?.id, program + seed + room.id).toBe(room.id);
        expect(walk.canSee(target)).toBe(false);
        expect(walk.toggle(false)).toBe(false);
        expect(walk.toggle(true)).toBe(true);
        walk.tick(0.2, true);
        expect(walk.canSee(target)).toBe(false);
        walk.tick(0.4, true);
        expect(walk.canSee(target)).toBe(true);
        for (let n = 0; n < 6; n++)
          expect(walk.move(0, side), program + seed + room.id + n).toBe(true);
        expect(walk.location()).toBe(room.label);
        walk.tick(1, false);
        expect(walk.canSee({ x: target.x, y: room.door.y - side })).toBe(false);
        for (let n = 0; n < 6; n++) walk.move(0, -side);
        expect(walk.location()).toBe(room.label);
      }
    }
  },
);
it("does not interrupt a crossing or let a visitor step through a solid barrier", () => {
  const plan = stationLayout("gateway", 713),
    walk = visitorPlan(plan);
  walk.start();
  expect(walk.move(1, 1)).toBe(false);
  expect(walk.toggle(true)).toBe(true);
  walk.tick(1, true);
  for (let i = 0; i < 3; i++) expect(walk.move(0, -1)).toBe(true);
  walk.tick(1, false);
  expect(walk.lifts.get("operations")).toBe(1);
  expect(walk.move(0, -1)).toBe(true);
  expect(walk.canSee({ x: 1, y: walk.observer.y })).toBe(false);
});
