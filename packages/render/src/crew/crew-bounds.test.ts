import { expect, it, vi } from "vitest";
import { BoundingInfo } from "@babylonjs/core/Culling/boundingInfo";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { CrewSun, JoinedBounds, groupCrewBounds } from "./crew-bounds";

it("transforms the eight corners once for equal matrices, including a turn within a frame", () => {
  const lo = new Vector3(-1, -2, -3),
    hi = new Vector3(1, 3, 2);
  const box = new JoinedBounds(lo, hi);
  const update = vi.spyOn(box.boundingBox, "_update");
  const world = Matrix.RotationY(0.4);
  for (const x of [10, -2, 1.25]) {
    world.setTranslationFromFloats(x, 1, 3);
    const expected = new BoundingInfo(lo, hi, world);
    for (const m of [world, world.clone(), world]) {
      box.update(m);
      expect(box.boundingBox.vectorsWorld).toEqual(
        expected.boundingBox.vectorsWorld,
      );
      expect(box.boundingSphere.centerWorld).toEqual(
        expected.boundingSphere.centerWorld,
      );
      expect(box.boundingSphere.radiusWorld).toBe(
        expected.boundingSphere.radiusWorld,
      );
    }
  }
  expect(update).toHaveBeenCalledTimes(3);
});

it("fits the same shadow through movement, a missing peer and a new local box", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const light = new CrewSun("crew", Vector3.Down(), scene);
    const reference = new DirectionalLight("all", Vector3.Down(), scene);
    light.autoCalcShadowZBounds = reference.autoCalcShadowZBounds = true;
    const a = CreateBox("one", {}, scene),
      b = CreateBox("two", {}, scene);
    const model = new TransformNode("model", scene);
    const wrapper = new Mesh("__root__", scene);
    wrapper.parent = model;
    a.parent = wrapper;
    b.parent = model;
    b.name = "__root__";
    groupCrewBounds([a, b, wrapper], model);
    expect(wrapper.layerMask).toBe(0);
    expect(a.layerMask).toBeGreaterThan(0);
    expect(b.layerMask).toBeGreaterThan(0);
    const view = Matrix.RotationY(0.7);
    const check = (list: (typeof a)[]) => {
      const got = Matrix.Identity(),
        expected = Matrix.Identity();
      light.setShadowProjectionMatrix(got, view, list);
      reference.setShadowProjectionMatrix(expected, view, list);
      expect(got.asArray()).toEqual(expected.asArray());
    };
    const update = vi.spyOn(b.getBoundingInfo().boundingBox, "_update");
    for (const m of [a, b]) {
      m.position.x = 20;
      m.computeWorldMatrix(true);
    }
    const got = Matrix.Identity();
    light.setShadowProjectionMatrix(got, view, [a, b]);
    expect(update).not.toHaveBeenCalled();
    check([a, b]);
    expect(update).toHaveBeenCalledTimes(1);
    b.position.x = 21;
    b.computeWorldMatrix(true);
    check([a, b]);
    check([b]);
    b.position.x = 20;
    b.computeWorldMatrix(true);
    b.setBoundingInfo(
      new BoundingInfo(
        new Vector3(-1, -4, -1),
        new Vector3(1, 4, 1),
        b.getWorldMatrix(),
      ),
    );
    check([a, b]);
    check([b, a]);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
