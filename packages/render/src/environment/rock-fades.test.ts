import { rockShare } from "@sidereal/sim/rock-horizon";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { createAppearFades } from "../appear-fade";
import { createRockField } from "../mining/look/field";
import { setRockBuilderSyncForTests } from "../mining/look/rock-builder";
import { createRockFades } from "./rock-fades";

beforeAll(() => setRockBuilderSyncForTests(true));
afterAll(() => setRockBuilderSyncForTests(false));

it("fades a rock that comes or goes, not one that mining takes over or that breaks", () => {
  const scene = new Scene(new NullEngine()),
    fades = createAppearFades(scene),
    rocks = createRockFades(scene),
    see = (...ids: string[]) =>
      rocks.begin(
        ids.map((id) => ({ id })),
        { x: 0, y: 0 },
      ),
    rock = (id: string) => ({
      node: new TransformNode(id, scene),
      x: 5,
      y: 0,
      radius: 2,
    });
  fades.settle();
  for (let ms = 0; ms <= 1000; ms += 100) fades.step(ms);

  see("a");
  const a = rock("a");
  rocks.arrive("a", a.node);
  expect(fades.fades(a.node)).toBe(true);
  // No shadow before it shows.
  expect(rocks.share("a", a.node)).toBe(0);
  // Mining gives it back: it was in sight all the time.
  see("a");
  const again = rock("a");
  rocks.arrive("a", again.node);
  expect(fades.fades(again.node)).toBe(false);

  const remove = vi.fn();
  rocks.leave("a", again, remove);
  expect(remove).toHaveBeenCalledTimes(1);
  see("a~0.1", "a~0.2");
  rocks.leave("a", again, remove);
  expect(remove).toHaveBeenCalledTimes(2);
  const piece = rock("a~0.1");
  rocks.arrive("a~0.1", piece.node);
  expect(fades.fades(piece.node)).toBe(false);

  see();
  rocks.leave("a~0.1", piece, remove);
  expect(remove).toHaveBeenCalledTimes(2);
  expect(fades.leaving(piece.node)).toBe(true);
  // It still throws its shadow, which shrinks.
  expect([...rocks.leaving()]).toEqual([{ node: piece.node, share: 1 }]);
  expect(rocks.back("a~0.1")).toBe(piece);
  expect(fades.leaving(piece.node)).toBe(false);

  // From one model to the next the shadow stays whole.
  see("b");
  const far = rock("b"),
    near = rock("b");
  rocks.swap("b", far, near.node, remove);
  expect(rocks.share("b", near.node)).toBe(1);
  for (let ms = 1100; ms <= 1300; ms += 100) fades.step(ms);
  expect(fades.share(near.node)).toBeLessThan(1);
  expect(rocks.share("b", near.node)).toBeCloseTo(1);
});

it("hands a rock to mining and back mid-fade, retaining its shadow and only the winning mesh", () => {
  const scene = new Scene(new NullEngine()),
    fades = createAppearFades(scene),
    rocks = createRockFades(scene);
  const sight = () => rocks.begin([{ id: "a" }], { x: 0, y: 0 });
  const model = () => ({
    node: new TransformNode("rock", scene),
    x: 1,
    y: 2,
    radius: 3,
  });
  const whole = model(),
    cut = model(),
    gone = vi.fn();
  fades.settle();
  for (let ms = 0; ms <= 1100; ms += 100) fades.step(ms);
  sight();
  rocks.cut("a", cut);
  sight();
  rocks.leave("a", whole, gone);
  fades.step(1200);
  fades.step(1300);
  const partial = fades.share(cut.node);
  expect(partial).toBeGreaterThan(0);
  expect(partial).toBeLessThan(1);
  expect(rocks.share("a", cut.node)).toBeCloseTo(1);
  const release = vi.fn(() => rocks.forgetCut("a", cut.node));
  rocks.retireCut("a", true, release);
  sight();
  expect(rocks.back("a")).toBe(whole);
  fades.step(1400);
  expect(fades.share(cut.node)).toBeLessThan(partial);
  expect(rocks.share("a", whole.node)).toBeCloseTo(1);
  for (let ms = 1500; ms < 2100; ms += 100) fades.step(ms);
  expect(release).toHaveBeenCalledTimes(1);
  expect(gone).not.toHaveBeenCalled();
  scene.dispose();
});

function crossing() {
  const scene = new Scene(new NullEngine()),
    fades = createAppearFades(scene),
    rocks = createRockFades(scene);
  let ms = 0;
  const pass = (frames: number) => {
    for (let i = 0; i < frames; i++) fades.step((ms += 40));
  };
  fades.settle();
  pass(30);
  const see = (id?: string) =>
      rocks.begin(id ? [{ id }] : [], { x: 80, y: 50 }),
    model = (name: string) => ({
      node: new TransformNode(name, scene),
      x: 105,
      y: 61,
      radius: 12,
    });
  return { scene, fades, rocks, pass, see, model };
}

it("keeps the current detail until the arriving field rock has filled in", () => {
  const { scene, rocks, pass, see } = crossing(),
    root = new TransformNode("environment", scene),
    field = createRockField(root)({ id: "a", radius: 12, seed: 7 });
  see("a");
  field.detail(12);
  rocks.arrive("a", field.node, () => true);
  pass(5);
  const first = field.node.getChildMeshes()[0];
  field.detail(300);
  expect(field.node.getChildMeshes()).toEqual([first]);
  pass(8);
  field.detail(300);
  expect(field.node.getChildMeshes()).toHaveLength(2);
  scene.dispose();
});

it("does not fade a fresh break, even after waiting for its pieces", () => {
  const { scene, fades, rocks, see, model } = crossing(),
    piece = model("piece");
  see("a");
  see("a~0.1");
  rocks.cut("a~0.1", piece, true);
  see("a~0.1");
  rocks.finish();
  expect(fades.share(piece.node)).toBe(1);
  scene.dispose();
});

it("waits for the whole model even if the cut surface is only half there", () => {
  const { scene, fades, rocks, pass, see, model } = crossing(),
    field = model("whole"),
    cut = model("cut"),
    release = vi.fn(() => rocks.forgetCut("a", cut.node));
  rocks.cut("a", cut);
  see("a");
  rocks.finish();
  pass(6);
  let ready = false;
  rocks.retireCut("a", true, release);
  see("a");
  rocks.arrive("a", field.node, () => ready);
  rocks.finish();
  pass(4);
  expect(fades.share(cut.node)).toBeCloseTo(0.48);
  expect(fades.share(field.node)).toBe(0);
  ready = true;
  pass(1);
  expect(fades.share(cut.node)).toBeCloseTo(0.4);
  expect(fades.share(field.node)).toBeCloseTo(0.08);
  pass(12);
  expect(release).toHaveBeenCalledOnce();
  expect(fades.count).toBe(0);
  scene.dispose();
});

it("waits for the picture of a loose piece, then keeps its last position until every dot has gone", () => {
  const { scene, fades, rocks, pass, see, model } = crossing(),
    id = "a~0.1",
    piece = model("cut");
  see(id);
  rocks.finish();
  pass(20);
  // The worker has finished. The body was in sight, but nothing drew it.
  rocks.cut(id, piece);
  see(id);
  rocks.finish();
  expect(fades.share(piece.node)).toBe(0);
  pass(13);
  expect(fades.share(piece.node)).toBe(1);

  const gone = vi.fn(() => rocks.forgetCut(id, piece.node));
  rocks.retireCut(id, false, gone);
  see();
  rocks.finish();
  expect(piece.node.position.asArray()).toEqual([25, 0, -11]);
  pass(12);
  expect(gone).not.toHaveBeenCalled();
  expect(fades.share(piece.node)).toBeCloseTo(0.04);
  pass(1);
  expect(gone).toHaveBeenCalledOnce();
  expect(fades.count).toBe(0);
  scene.dispose();
});

it("keeps both pictures as a cut replaces a rock that is still arriving", () => {
  const { scene, fades, rocks, pass, see, model } = crossing(),
    field = model("whole"),
    cut = model("cut"),
    release = vi.fn();
  see("a");
  rocks.arrive("a", field.node, () => true);
  pass(7);
  expect(fades.share(field.node)).toBeCloseTo(0.56);
  rocks.cut("a", cut);
  see("a");
  rocks.leave("a", field, release);
  rocks.finish();
  expect(release).not.toHaveBeenCalled();
  expect(fades.share(cut.node)).toBe(0);
  for (let frame = 1; frame <= 13; frame++) {
    pass(1);
    expect(fades.share(cut.node)).toBeCloseTo(Math.min(1, frame * 0.08));
    expect(release).toHaveBeenCalledTimes(frame < 7 ? 0 : 1);
  }
  expect(fades.count).toBe(0);
  scene.dispose();
});

it("keeps a cut piece if the whole model never takes its place", () => {
  const { scene, fades, rocks, pass, see, model } = crossing(),
    cut = model("cut"),
    gone = vi.fn(() => rocks.forgetCut("a", cut.node));
  rocks.cut("a", cut);
  see("a");
  rocks.finish();
  pass(13);
  rocks.retireCut("a", true, gone);
  see("a");
  rocks.finish();
  pass(5);
  expect(gone).not.toHaveBeenCalled();
  expect(fades.share(cut.node)).toBeCloseTo(0.6);
  rocks.cut("a", cut);
  see("a");
  rocks.finish();
  pass(13);
  expect(gone).not.toHaveBeenCalled();
  expect(fades.share(cut.node)).toBe(1);
  expect(fades.count).toBe(0);
  scene.dispose();
});

it("keeps a field silhouette in dots through observer corrections and return from sight loss", () => {
  const { scene, fades, rocks, pass, model } = crossing();
  const rock = model("field");
  const step = (distance: number, dt = 0.04) => {
    rocks.begin([{ id: "a" }], { x: rock.x - distance, y: rock.y });
    rocks.limit(rock.node, rockShare(distance, 10), dt);
    pass(1);
    return fades.share(rock.node);
  };
  expect(step(399)).toBe(0);
  expect(step(175)).toBeCloseTo(0.08);
  for (let i = 0; i < 12; i++) step(175);
  expect(step(175)).toBe(1);
  expect(step(399)).toBeCloseTo(0.92);
  for (let i = 0; i < 12; i++) step(399);
  const gone = vi.fn();
  rocks.begin([], { x: rock.x - 410, y: rock.y });
  rocks.leave("a", rock, gone);
  pass(1);
  expect(rocks.back("a")).toBe(rock);
  expect(step(175, 1)).toBeCloseTo(0.2);
  expect(gone).not.toHaveBeenCalled();
  fades.settle();
  expect(step(175)).toBe(1);
  expect(step(399)).toBe(0);
  pass(30);
  // A single 3 ms step is less than one dot. It still accumulates.
  for (let i = 0; i < 10; i++) step(175, 0.003);
  expect(fades.share(rock.node)).toBeCloseTo(0.06);
  scene.dispose();
});

it("picks each fragment at its displayed position during drift and skips disabled parts", () => {
  const scene = new Scene(new NullEngine());
  createAppearFades(scene);
  const fades = createRockFades(scene);
  const ids = ["rock~1.2", "rock~1.3"];
  fades.begin(
    ids.map((id) => ({ id })),
    { x: 0, y: 0 },
  );
  for (const [i, id] of ids.entries()) {
    const node = new TransformNode(id, scene);
    fades.cut(id, { node, x: i, y: 0, radius: 3 }, true);
    node.position.x = i + 5;
  }
  expect(fades.presentedNode("rock")).toBeUndefined();
  expect(fades.presentedNode("rock~1.2")?.position.x).toBe(5);
  expect(fades.presentedNode("rock~1.3")?.position.x).toBe(6);
  fades.cutNode("rock~1.2")!.setEnabled(false);
  expect(fades.presentedNode("rock~1.2")).toBeUndefined();
  scene.dispose();
});
