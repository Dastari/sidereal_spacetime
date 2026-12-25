import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { expect, test } from "vitest";
import {
  lightOf,
  pointsOf,
  replacePoints,
  uploadGeometry,
} from "./compact-geometry";
import { createStationGeometry } from "./station/geometry";

test("a station mesh takes few bytes and reads back the same, light above 1 too", () => {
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
      (kind) => mesh.getVertexBuffer(kind)!.byteStride,
    ),
  ).toEqual([4, 8, 4]);

  expect(mesh.isVerticesDataPresent("uv")).toBe(false);
  const colors = lightOf(mesh)!;
  expect(colors).toHaveLength(shades.length);
  // Half a step of a byte, of the strongest part of a colour.
  colors.forEach((c, i) =>
    expect(Math.abs(c - shades[i]!)).toBeLessThanOrEqual(shades[i]! / 480),
  );
  expect(pointsOf(mesh).colors).toEqual(colors);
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

test("a held mesh stays off the graphics card until it is asked for", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    geometry = createStationGeometry(37);
  geometry.box("primary", [0, 0, 0], [1, 2, 3]);
  const drawn = geometry.build("drawn", scene)!,
    held = geometry.build("held", scene, true)!,
    onCard = () => [
      !!held.geometry!.getIndexBuffer(),
      ...Object.values(held.geometry!.getVertexBuffers()!).map(
        (buffer) => !!buffer.getBuffer(),
      ),
    ];
  expect(onCard()).toEqual([false, false, false, false, false]);
  // All that a batch reads of it is there.
  for (const kind of ["position", "normal", "uv2", "color"])
    expect(held.getVerticesData(kind)).toEqual(drawn.getVerticesData(kind));
  expect(held.getIndices()).toEqual(drawn.getIndices());
  expect(held.subMeshes).toHaveLength(1);
  expect(held.getBoundingInfo().boundingBox.maximum).toEqual(
    drawn.getBoundingInfo().boundingBox.maximum,
  );

  // The browser took the graphics card away and gave it back.
  scene._rebuildGeometries();
  expect(onCard()).toEqual([false, false, false, false, false]);
  uploadGeometry(held);
  const normals = held.getVertexBuffer("normal")!,
    lost = normals.getBuffer();
  scene._rebuildGeometries();
  expect(normals.getBuffer()).not.toBe(lost);
  expect(onCard()).toEqual([true, true, true, true, true]);
  engine.dispose();
});

test("other points for a mesh are kept the way its own were", () => {
  const engine = new NullEngine(),
    geometry = createStationGeometry(37);
  geometry.box("primary", [0, 0, 0], [1, 2, 3], { shade: 12.32 });
  const mesh = geometry.build("room", new Scene(engine))!,
    before = { ...pointsOf(mesh) },
    bytes = () => [...(mesh.getVertexBuffer("color")!.getData() as Uint8Array)],
    was = bytes();
  replacePoints(mesh, pointsOf(mesh).merge(pointsOf(mesh), true));
  expect(mesh.getVertexBuffer("color")!.byteStride).toBe(4);
  expect(bytes()).toEqual([...was, ...was]);
  expect(mesh.getTotalIndices()).toBe(before.indices!.length * 2);
  expect(mesh.geometry!.getIndexBuffer()).toBeTruthy();
  expect(mesh.getScene().geometries).toEqual([mesh.geometry]);
  engine.dispose();
});
