import { expect, test } from "vitest";
import { anchorKey, chooseAnchor, type AnchorVessel } from "./anchor";

const ship = (id: string, x: number): AnchorVessel => ({
  id,
  kind: "ship",
  x,
  y: 0,
});
const above = (x: number, halfExtent = 20) => ({ x, y: 0, halfExtent });
const on = (id: string) => ({ kind: "vessel", id }) as const;

test("the vessel under the camera is built in full", () => {
  const vessels = [ship("a", 0), ship("b", 100)];
  expect(chooseAnchor(above(5), vessels, undefined)).toEqual(on("a"));
  expect(chooseAnchor(above(95), vessels, on("a"))).toEqual(on("b"));
});
test("a small move or two ships side by side change nothing", () => {
  const vessels = [ship("a", 0), ship("b", 60)];
  expect(chooseAnchor(above(32), vessels, on("a"))).toEqual(on("a"));
  expect(chooseAnchor(above(32), vessels, on("b"))).toEqual(on("b"));
  expect(chooseAnchor(above(0, 180), [ship("a", 0)], on("a"))).toEqual(on("a"));
});
test("from far away no vessel is built, and the origin follows in long steps", () => {
  const open = chooseAnchor(above(0, 5000), [ship("a", 0)], on("a"));
  expect(open.kind).toBe("open");
  expect(chooseAnchor(above(3000, 300), [], open)).toBe(open);
  const next = chooseAnchor(above(900_000, 300), [], open);
  expect(next).toEqual({ kind: "open", x: 900_000, y: 0 });
  expect(anchorKey(next)).not.toBe(anchorKey(open));
});
