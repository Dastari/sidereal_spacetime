import { expect, it } from "vitest";
import {
  boxAt,
  boxGapM,
  ownSeatObject,
  readObjectTip,
  type TipInput,
  type TipObject,
} from "./object-tip";

const thing = (
  id: string,
  x: number,
  more: Partial<TipObject> = {},
  offer: Partial<TipObject["offers"][number]> = {},
): TipObject => ({
  id,
  name: id,
  box: boxAt(x, 0),
  offers: [
    {
      id: "use",
      verb: "screen",
      label: `Use ${id}`,
      distanceM: Math.abs(x),
      reachM: 1.6,
      run: { kind: "panel", panel: id },
      ...offer,
    },
  ],
  ...more,
});
const read = (near: TipObject[], more: Partial<TipInput> = {}) =>
  readObjectTip({
    near,
    object: () => undefined,
    actor: { pose: "standing" },
    at: { x: 0, y: 0 },
    facing: Math.PI / 2,
    ...more,
  });

it("measures to the edge of a thing", () => {
  expect(boxGapM(boxAt(2, 0, 0.5), 0, 0)).toBeCloseTo(1.5);
  expect(boxGapM(boxAt(0.2, 0, 0.5), 0, 0)).toBe(0);
});
it("shows the default action of the nearest usable thing by itself", () => {
  const tip = read([thing("far", 1.4), thing("near", 0.8)])!;
  expect([tip.object.id, tip.by]).toEqual(["near", "near"]);
  expect(tip.rows).toEqual([
    { id: "use", label: "Use near", allowed: true, key: "E" },
  ]);
  expect(tip.commands.get("use")).toEqual({ kind: "panel", panel: "near" });
});
it("says nothing by itself where nothing can be done", () => {
  expect(read([])).toBeUndefined();
  expect(read([thing("a", 3)])).toBeUndefined();
  expect(read([thing("a", 1, {}, { refusal: "Taken" })])).toBeUndefined();
  expect(read([thing("a", 1, { quiet: true })])).toBeUndefined();
  expect(read([thing("a", 1, { offers: [] })])).toBeUndefined();
  expect(
    read([thing("a", 1)], { actor: { pose: "standing", dead: true } }),
  ).toBeUndefined();
});
it("lets a shut door speak, and only from close by", () => {
  const door = (x: number) =>
    read([thing("door", x, { speaks: true }, { refusal: "Staff only" })]);
  expect(door(1)?.rows[0]).toMatchObject({ allowed: false, why: "Staff only" });
  expect(door(1)?.commands.size).toBe(0);
  expect(door(3)).toBeUndefined();
});
it("answers for what was clicked first, then for what is under the pointer", () => {
  const near = [thing("near", 0.8), thing("other", 1.2)];
  expect(read(near, { pointer: "other" })).toMatchObject({ by: "pointer" });
  const object = (id: string) => (id === "away" ? thing(id, 9) : undefined),
    tip = read(near, { pointer: "other", selected: "away", object })!;
  expect([tip.object.id, tip.by]).toEqual(["away", "selected"]);
  expect(tip.rows[0]).toMatchObject({ allowed: false, why: "Too far away" });
  // The pointer passes over things across the hall without a word.
  expect(read([], { pointer: "away", object })).toBeUndefined();
});
it("stays with a thing until another one is clearly nearer", () => {
  const near = [thing("a", 0.9), thing("b", 0.8)];
  expect(read(near)?.object.id).toBe("b");
  expect(read(near, { previous: "a" })?.object.id).toBe("a");
  expect(
    read([thing("a", 1.4), thing("b", 0.5)], { previous: "a" })?.object.id,
  ).toBe("b");
});
it("gives the own seat the first word, and its way up to every other list", () => {
  const seat = ownSeatObject("seated", { x: 0, y: 0 }),
    actor = { pose: "seated" } as const,
    near = [thing("map", 0.9), seat];
  expect(read(near, { actor })?.object.own).toBe(true);
  const map = read(near, { actor, pointer: "map" })!;
  expect(map.rows.map(({ key }) => key)).toEqual(["E", "X"]);
  expect(map.commands.get("stand")).toEqual({ kind: "stand" });
});
