import { expect, test } from "vitest";
import {
  boxAt,
  readObjectTip,
  shownAction,
  type TipInput,
  type TipObject,
} from "./object-tip";

const crate: TipObject = {
  id: "crate",
  name: "Crate",
  box: boxAt(0, 1),
  offers: [
    {
      id: "open",
      label: "Open",
      verb: "crate",
      distanceM: 1,
      reachM: 2,
      run: { kind: "container", id: "crate" },
    },
  ],
};
const here: TipInput = {
  near: [crate],
  object: () => undefined,
  at: { x: 0, y: 0 },
  facing: 0,
  actor: { pose: "standing" },
  mode: "pointer",
};

test("a mouse needs a hit or selection, switching to a stick restores the nearest offer", () => {
  expect(readObjectTip({ ...here, previous: crate.id })).toBeUndefined();
  expect(readObjectTip({ ...here, mode: "nearest" })?.object).toBe(crate);
  expect(readObjectTip({ ...here, selected: crate.id })?.by).toBe("selected");
  const tip = readObjectTip({ ...here, pointer: crate.id })!;
  expect(tip.by).toBe("pointer");
  expect(shownAction(tip, undefined, "open")).toBe(false);
  expect(shownAction(tip, { id: "other", rows: tip.rows }, "open")).toBe(false);
  expect(shownAction(tip, { id: crate.id, rows: tip.rows }, "open")).toBe(true);
});

test("a private offer with no scene object stays available while the mouse is away", () => {
  const personal = { ...crate, id: "law", personal: true };
  const input = { ...here, near: [crate, personal] };
  expect(readObjectTip(input)?.object).toBe(personal);
  expect(readObjectTip({ ...input, pointer: crate.id })?.object).toBe(crate);
});

test("aiming ignores selection and nearness, keeping only passage controls under the pointer", () => {
  const door: TipObject = {
    ...crate,
    id: "door",
    offers: [
      ...crate.offers,
      {
        id: "door",
        label: "Open door",
        verb: "door",
        distanceM: 1,
        reachM: 2,
        run: { kind: "door", id: "door" },
      },
    ],
  };
  const aim: TipInput = {
    ...here,
    mode: "aim",
    near: [crate, door],
    selected: crate.id,
  };
  expect(readObjectTip(aim)).toBeUndefined();
  expect(readObjectTip({ ...aim, pointer: crate.id })).toBeUndefined();
  expect(readObjectTip({ ...aim, pointer: door.id })?.rows).toMatchObject([
    { key: "E", id: "door" },
  ]);
});
