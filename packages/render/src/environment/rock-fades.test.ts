import { expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { createAppearFades } from "../appear-fade";
import { createRockFades } from "./rock-fades";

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
  expect([...rocks.leaving()]).toEqual([{ x: 5, y: 0, height: 0, radius: 2 }]);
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
