import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { expect, test } from "vitest";
import { packColors, packNormals } from "./compact-geometry";
import { createStationGeometry } from "./station/geometry";

const bytes = (mesh: ReturnType<typeof build>["mesh"], kind: string) =>
  mesh.getVertexBuffer(kind)!.effectiveByteStride;
function build(shade: number, turn = 0) {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    geometry = createStationGeometry(0);
  geometry.at(0, 0, 0, turn).box("primary", [0, 0, 0], [1, 2, 3], { shade });
  const shades = [...geometry.shades()],
    mesh = geometry.build("room", scene)!;
  return { mesh, shades, end: () => engine.dispose() };
}

test("a station mesh keeps colours and normals in four bytes each and reads back the same", () => {
  const { mesh, shades, end } = build(0.8);
  expect([bytes(mesh, "color"), bytes(mesh, "normal")]).toEqual([4, 4]);
  const colors = mesh.getVerticesData("color")!;
  expect(colors).toHaveLength(shades.length);
  colors.forEach((c, i) => expect(c).toBeCloseTo(shades[i]!, 6));
  const up = mesh.getVerticesData("normal")!;
  expect(up).toHaveLength(mesh.getTotalVertices() * 3);
  expect(Math.max(...up)).toBe(1);
  end();
});

test("light above 1, dark colours and slanted faces keep their finer steps", () => {
  const { mesh, end } = build(1.7, 0.3);
  expect([bytes(mesh, "color"), bytes(mesh, "normal")]).toEqual([8, 8]);
  expect(mesh.getVerticesData("color")![0]).toBeCloseTo(1.7, 2);
  end();
  expect(packColors([0.0021, 0.0021, 0.0021, 1]).data.BYTES_PER_ELEMENT).toBe(
    2,
  );
  const slant = packNormals([0.6, 0.8, 0]).data;
  expect(slant[0]! / 32767).toBeCloseTo(0.6, 4);
});
