import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { Scene } from "@babylonjs/core/scene";
import { expect, it, vi } from "vitest";
import { painted } from "./bake";

it("places the points and authored normals together and keeps the shaded face outward", () => {
  const engine = new NullEngine();
  const transform = vi.spyOn(VertexData.prototype, "transform");
  try {
    const mesh = new Mesh("item", new Scene(engine));
    const data = new VertexData();
    const points = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    data.positions = points;
    data.indices = new Uint16Array([0, 1, 2]);
    data.normals = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
    const { part } = painted(mesh, data, Matrix.Scaling(1, 1, -1));
    expect(transform).toHaveBeenCalledTimes(1);
    expect(part.positions).not.toBe(points);
    expect(part.normals![2]).toBe(-1);
    expect(Array.from(part.indices!)).toEqual([2, 0, 1]);
  } finally {
    transform.mockRestore();
    engine.dispose();
  }
});
