import { expect, it } from "vitest";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { projectSphere, projectTracks } from "./space-projection";

const fov = 0.5,
  aspect = 16 / 9;
const projection = Matrix.PerspectiveFovLH(fov, aspect, 0.1, 10_000);
const focal = projection.m[5];
const look = (eye: Vector3, up = new Vector3(0, 0, 1)) =>
  Matrix.LookAtLH(eye, Vector3.Zero(), up).multiply(projection);
const top = look(new Vector3(0, 400, 0));

it("frames a drawn hull at its perspective position and size", () => {
  const f = projectSphere(top, focal, { x: 0, y: 0, z: 50, radius: 10 })!;
  expect(f.x).toBeCloseTo(0.5);
  // Half the viewport height spans 400 * tan(fov / 2) metres at the plane.
  const half = 400 * Math.tan(fov / 2);
  expect(f.y).toBeCloseTo(0.5 - 50 / half / 2);
  expect(f.size).toBeCloseTo(10 / half, 2);
  const near = projectSphere(look(new Vector3(0, 200, 0)), focal, {
    x: 0,
    y: 0,
    z: 50,
    radius: 10,
  })!;
  expect(near.size / f.size).toBeCloseTo(2, 1);
});

it("rejects points behind an oblique camera, outside the view or around the eye", () => {
  const oblique = look(new Vector3(0, 100, -100), Vector3.Up());
  const at = (x: number, y: number, z: number, radius = 1) =>
    projectSphere(oblique, focal, { x, y, z, radius });
  expect(at(0, 0, 0)).toBeDefined();
  expect(at(0, 200, -200)).toBeUndefined();
  expect(at(500, 0, 0)).toBeUndefined();
  expect(at(0, 0, 0, 900)).toBeUndefined();
  expect(at(NaN, 0, 0)).toBeUndefined();
});

it("prefers the drawn pose, falls back to the accepted one and drops vanished contacts", () => {
  const row = { x: 1020, y: 500 };
  const result = projectTracks(
    [
      { key: "space:ship:a", ...row },
      { key: "space:ship:loading", ...row },
      { key: "space:ship:lost", ...row },
      { key: "space:body:far", ...row },
      row,
      { x: 9000, y: 500 },
      { key: "space:ship:loading" },
    ],
    { x: 1000, y: 500 },
    top,
    focal,
    (_kind, id) =>
      id === "a"
        ? { x: -20, y: 0, z: 0, radius: 8 }
        : id === "lost"
          ? "gone"
          : id === "far"
            ? "hidden"
            : undefined,
  );
  const [drawn, loading, lost, far, point, off, unknown] = result;
  expect(drawn).toMatchObject({ y: expect.closeTo(0.5) });
  if (typeof drawn !== "object" || typeof loading !== "object")
    throw new Error("expected frames");
  expect(drawn.x - 0.5).toBeCloseTo(-(loading.x - 0.5));
  expect(drawn.size).toBeGreaterThan(0);
  expect(lost).toBe("gone");
  expect([far, off, unknown]).toEqual([undefined, undefined, undefined]);
  expect(point).toEqual({ ...loading, size: 0 });
});
