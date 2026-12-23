import { expect, it } from "vitest";
import { createGlassFade } from "./glass-fade";

function hall() {
  const drawn = { far: true, near: false },
    far = {
      visibility: 1,
      setEnabled: (on: boolean) => void (drawn.far = on),
    };
  return {
    drawn,
    far,
    parts: { far, near: (on: boolean) => void (drawn.near = on) },
  };
}

it("dissolves the stage set over the real hall, and back", () => {
  const fade = createGlassFade(1000),
    { drawn, far, parts } = hall();
  expect(fade.step(0)).toBe(false);
  fade.show("a", parts, true, 0);
  fade.step(250);
  expect(far.visibility).toBeCloseTo(0.75);
  expect(drawn).toEqual({ far: true, near: true });
  fade.step(1000);
  expect(drawn).toEqual({ far: false, near: true });
  expect(fade.step(1016)).toBe(false);
  fade.show("a", parts, false, 2000);
  fade.step(2100);
  expect(far.visibility).toBeCloseTo(0.1);
  expect(drawn).toEqual({ far: true, near: true });
  fade.step(3000);
  expect(drawn).toEqual({ far: true, near: false });
  expect(far.visibility).toBe(1);
});

it("turns round where it is, without a jump", () => {
  const fade = createGlassFade(1000),
    { drawn, far, parts } = hall();
  fade.show("a", parts, true, 0);
  fade.step(400);
  fade.show("a", parts, false, 400);
  fade.step(410);
  expect(far.visibility).toBeCloseTo(0.61);
  fade.step(1000);
  expect(drawn).toEqual({ far: true, near: false });
});

it("changes at once without a length", () => {
  const fade = createGlassFade(),
    { drawn, parts } = hall();
  fade.show("a", parts, true, 5);
  expect(fade.step(5)).toBe(true);
  expect(drawn).toEqual({ far: false, near: true });
});
