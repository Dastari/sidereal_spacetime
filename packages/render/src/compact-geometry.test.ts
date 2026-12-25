import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { expect, test } from "vitest";
import { createStationGeometry } from "./station/geometry";

test("a station mesh takes half the bytes and reads back the same, light above 1 too", () => {
  const engine = new NullEngine(),
    geometry = createStationGeometry(37);
  geometry
    .at(0, 0, 0, 0.3)
    .box("emit_b_low", [0, 0, 0], [1, 2, 3], { shade: 12.32 });
  geometry.box("primary", [0, 0, 0], [1, 2, 3], { shade: 0.0021 });
  const shades = geometry.shades(),
    { paints } = geometry.raw(),
    mesh = geometry.build("room", new Scene(engine))!;
  expect(
    ["color", "normal", "uv2"].map(
      (kind) => mesh.getVertexBuffer(kind)!.effectiveByteStride,
    ),
  ).toEqual([8, 8, 4]);

  const colors = mesh.getVerticesData("color")!;
  expect(colors).toHaveLength(shades.length);
  // A step of a half float is a thousandth of its value.
  colors.forEach((c, i) =>
    expect(Math.abs(c - shades[i]!)).toBeLessThanOrEqual(shades[i]! / 1000),
  );
  const normals = mesh.getVerticesData("normal")!;
  expect(normals).toHaveLength(mesh.getTotalVertices() * 3);
  for (let i = 0; i < normals.length; i += 3)
    expect(
      Math.hypot(normals[i]!, normals[i + 1]!, normals[i + 2]!),
    ).toBeCloseTo(1, 4);
  // The paint table is 16 by 1024: each point stays on its own field.
  const table = mesh.getVerticesData("uv2")!;
  expect(Array.from(table, (v, i) => v * (i % 2 ? 1024 : 16) - 0.5)).toEqual(
    paints.map((slot) => expect.closeTo(slot, 1)),
  );
  engine.dispose();
});
