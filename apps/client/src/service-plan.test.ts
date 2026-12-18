import { expect, test, vi } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { HULL_ACCESS_SOURCE } from "@sidereal/content/hull-access-profile";
import { buildSystemsDesign } from "@sidereal/sim/ship-systems-design";
import { servicePlan } from "./service-plan";
const owner = { actorId: "ada", shipId: "sloop" };
const model = () =>
  buildSystemsDesign(HULL_ACCESS_SOURCE, "ship-components-v1@4");
function memory() {
  const entries = new Map<string, string>();
  return {
    entries,
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, v: string) => entries.set(key, v),
    removeItem: (key: string) => entries.delete(key),
  };
}
test.each(["fed.s.wren", "fed.m.wayfarer", "fed.m.crest"])(
  "preserves %s connections and exits through rerouting, undo and reset",
  (id) => {
    const d = buildSystemsDesign(
      id === "fed.m.wayfarer" ? HULL_ACCESS_SOURCE : prefabById(id)!,
      "ship-components-v1@4",
    );
    const redraw = vi.fn(),
      plan = servicePlan(d, owner, redraw);
    for (const route of d.routes) {
      const original = structuredClone(route);
      const state = plan.read(route.id);
      expect(state.canMore || state.canLess).toBe(true);
      plan.edit(route.id, state.canMore ? "more" : "less");
      const moved = structuredClone(route.points);
      expect(moved[0]).toEqual(original.points[0]);
      expect(moved.at(-1)).toEqual(original.points.at(-1));
      expect(moved.length).toBeLessThanOrEqual(32);
      expect(
        moved.every((p, i) => !i || p.some((c, j) => c !== moved[i - 1][j])),
      ).toBe(true);
      if (plan.read(route.id).canFlip) {
        plan.edit(route.id, "flip");
        plan.edit(route.id, "undo");
        expect(route.points).toEqual(moved);
      }
      plan.edit(route.id, "reset");
      expect(route).toEqual(original);
    }
    expect(redraw).toHaveBeenCalled();
  },
);
test("retains only scoped bend choices, never user-supplied endpoints, and rejects malformed data atomically", () => {
  const storage = memory(),
    d = model(),
    route = d.routes[0],
    original = structuredClone(route.points);
  const plan = servicePlan(d, owner, vi.fn(), storage);
  plan.edit(route.id, "more");
  expect(route.points).not.toEqual(original);
  const reopen = (scope = owner, hash = d.sourceHash) => {
    const copy = model();
    copy.sourceHash = hash;
    servicePlan(copy, scope, vi.fn(), storage);
    return copy.routes[0].points;
  };
  expect(reopen()).toEqual(route.points);
  expect(reopen({ ...owner, shipId: "other" })).toEqual(original);
  expect(reopen({ ...owner, actorId: "other" })).toEqual(original);
  expect(reopen(owner, "other")).toEqual(original);
  const k = [...storage.entries.keys()][0];
  storage.setItem(
    k,
    JSON.stringify([
      [route.id, 0, 2],
      ["forged", 0, 1],
    ]),
  );
  expect(reopen()).toEqual(original);
  storage.setItem(k, JSON.stringify([[route.id, 0, 2000]]));
  expect(reopen()).toEqual(original);
  plan.edit(route.id, "reset");
  expect(storage.entries.size).toBe(0);
});
test("private sessions keep edits in memory and report failed writes", () => {
  const d = model(),
    storage = memory();
  storage.setItem = () => {
    throw Error("quota");
  };
  const plan = servicePlan(d, owner, vi.fn(), storage);
  plan.edit(d.routes[0].id, "less");
  expect(plan.read(d.routes[0].id).changed).toBe(true);
  expect(plan.notice()).toContain("Session only");
});
