import { describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import "@babylonjs/core/Meshes/instancedMesh";
import { Scene } from "@babylonjs/core/scene";
import {
  APPEAR_MS,
  createAppearFades,
  createCopyFades,
  shareOf,
  takeTurns,
} from "./appear-fade";

function setup() {
  const scene = new Scene(new NullEngine());
  new FreeCamera("camera", Vector3.Zero(), scene);
  const fades = createAppearFades(scene);
  let now = 0;
  const pass = (ms: number) => {
    for (const end = now + ms; now < end;) {
      now = Math.min(end, now + 50);
      fades.step(now);
    }
  };
  fades.settle();
  fades.step(0);
  pass(1000);
  const source = CreateBox("source", {}, scene),
    root = new TransformNode("ship", scene),
    part = source.createInstance("part");
  part.parent = root;
  const share = (node: TransformNode = part) => {
    root.computeWorldMatrix();
    node.computeWorldMatrix();
    return shareOf(node);
  };
  return { scene, fades, pass, root, part, share, source };
}

describe("coming into and going out of view", () => {
  it("fills up as soon as it can be drawn, and is as before afterwards", () => {
    const { fades, pass, root, part, share } = setup();
    let ready = false;
    fades.arrive(root, () => ready);
    pass(400);
    expect(share()).toBe(0);
    ready = true;
    pass(APPEAR_MS / 2);
    expect(share()).toBeCloseTo(0.5, 1);
    // A copy hands the same number to the graphics card, and its place is right to a hair.
    expect(Math.fround(part.getWorldMatrix().m[15]!)).not.toBe(1);
    expect(part.getAbsolutePosition().length()).toBeLessThan(1e-3);
    pass(APPEAR_MS);
    expect(share()).toBe(1);
    expect(part.getWorldMatrix().m[15]).toBe(1);
    expect(fades.count).toBe(0);
  });

  it("is thrown away only when nothing is left of it, and only once", () => {
    const { fades, pass, root, share } = setup(),
      gone = vi.fn(() => root.dispose());
    fades.leave(root, gone);
    pass(APPEAR_MS / 2);
    fades.leave(root, gone);
    expect(share()).toBeCloseTo(0.5, 1);
    expect(gone).not.toHaveBeenCalled();
    pass(APPEAR_MS);
    expect(gone).toHaveBeenCalledTimes(1);
  });

  it("turns round where it is", () => {
    const { fades, pass, root, share } = setup(),
      gone = vi.fn();
    fades.leave(root, gone);
    pass(150);
    const half = share();
    fades.arrive(root);
    expect(share()).toBe(half);
    pass(50);
    expect(share()).toBeGreaterThan(half);
    pass(APPEAR_MS);
    expect(share()).toBe(1);
    expect(gone).not.toHaveBeenCalled();
  });

  it("shows two models of one thing so that each fills the holes of the other", () => {
    const { scene, fades, pass, root, share } = setup(),
      near = new TransformNode("near", scene),
      far = new TransformNode("far", scene);
    near.parent = far.parent = root;
    near.setEnabled(false);
    takeTurns(far, near);
    for (const back of [false, true]) {
      if (back) takeTurns(near, far);
      pass(back ? 50 : 150);
      const w = [near, far].map((node) => {
        share(node);
        return node.getWorldMatrix().m[15]! - 1;
      });
      expect(share(near) + share(far)).toBe(1);
      expect(Math.sign(w[0]!)).toBe(-Math.sign(w[1]!));
    }
    pass(APPEAR_MS);
    expect([near.isEnabled(), far.isEnabled()]).toEqual([false, true]);
    expect(share(far)).toBe(1);
    // A change inside of a model that takes turns itself is done at once: it would tear holes.
    const [plain, fine] = ["plain", "fine"].map((name) => {
      const node = new TransformNode(name, scene);
      node.parent = near;
      return node;
    });
    fine!.setEnabled(false);
    takeTurns(far, near);
    takeTurns(plain, fine);
    expect([plain!.isEnabled(false), fine!.isEnabled(false)]).toEqual([
      false,
      true,
    ]);
    takeTurns(near, far);
    pass(APPEAR_MS);
    // A model of a thing that comes into view itself has at most the share of that thing.
    fades.leave(root, () => {});
    takeTurns(far, near);
    pass(250);
    expect(share(near)).toBeLessThan(0.3);
    pass(APPEAR_MS);
    // The better model of a thing that only begins to show takes over at once, under the same dots.
    fades.arrive(root, () => true);
    pass(100);
    takeTurns(near, far);
    pass(50);
    expect([near.isEnabled(), fades.count]).toEqual([false, 1]);
    expect(share(far)).toBeCloseTo(0.3, 1);
  });

  it("does not fade while the picture settles, nor in a scene without fades", () => {
    const { fades, pass, root, share } = setup(),
      gone = vi.fn();
    fades.leave(root, gone);
    fades.settle();
    // One slow picture does not use up the time that a new place needs.
    fades.step(1e6);
    expect(gone).toHaveBeenCalledTimes(1);
    fades.arrive(root);
    expect(share()).toBe(1);
    fades.leave(root, gone);
    expect(gone).toHaveBeenCalledTimes(2);
    pass(0);
    const scene = new Scene(new NullEngine()),
      [a, b] = [new TransformNode("a", scene), new TransformNode("b", scene)];
    takeTurns(a, b);
    expect([a.isEnabled(), b.isEnabled()]).toEqual([false, true]);
  });

  it("fades one of many copies on the graphics card", () => {
    const { scene, pass } = setup(),
      copies = createCopyFades(scene),
      gone = vi.fn();
    expect(copies.leave("ore", gone)).toBe(true);
    pass(APPEAR_MS / 2);
    const [one, other] = [Matrix.Translation(3, 0, 0), Matrix.Identity()];
    copies.mark("ore", one);
    copies.mark("other", other);
    expect(one.m[15]).not.toBe(1);
    expect(other.m[15]).toBe(1);
    pass(APPEAR_MS);
    expect(gone).toHaveBeenCalledTimes(1);
    expect(copies.share("ore")).toBe(1);
  });
});

it("a stationary rock stays faint after arrival and can brighten or dim without restarting", () => {
  const { fades, pass, root, share } = setup();
  fades.arrive(root, () => true);
  fades.limit(root, 0.25);
  pass(APPEAR_MS / 2);
  expect(share()).toBeCloseTo(0.125, 1);
  pass(4 * APPEAR_MS);
  expect(share()).toBeCloseTo(0.25, 1);
  expect(fades.share(root)).toBeCloseTo(0.25, 1);
  fades.limit(root, 0.75);
  expect(share()).toBeCloseTo(0.75, 1);
  fades.limit(root, 0);
  expect(share()).toBe(0);
  fades.limit(root, 1);
  expect(share()).toBe(1);
});
