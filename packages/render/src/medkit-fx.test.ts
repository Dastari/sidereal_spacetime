import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { expect, it, vi, onTestFinished } from "vitest";
import { createMedkitFx } from "./medkit-fx";

const use = {
  characterId: "mate",
  startedMicros: 10000000n,
  finishMicros: 12000000n,
  startedAt: 1000,
};
function setup(time: number) {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    root = new TransformNode("body", scene);
  const body = { root, play: vi.fn(), stop: vi.fn() };
  const fx = createMedkitFx(scene, root, {
    now: () => time,
    bodyOf: () => body,
    reducedMotion: () => false,
  });
  onTestFinished(() => {
    fx.dispose();
    scene.dispose();
    engine.dispose();
  });
  return {
    fx,
    body,
    frame: (at: number) => {
      time = at;
      scene.onBeforeRenderObservable.notifyObservers(scene);
    },
  };
}
it("joins a running medkit at the server phase and expires even before the row disappears", () => {
  const { fx, body, frame } = setup(2500);
  fx.sync([use]);
  fx.sync([use]);
  expect(body.play).toHaveBeenCalledExactlyOnceWith(
    "use_medkit_plate",
    0.5,
    1.5,
  );
  frame(3000);
  expect(body.stop).toHaveBeenCalledOnce();
  fx.sync([use]);
  expect(fx.count).toBe(0);
  expect(body.play).toHaveBeenCalledOnce();
});
it("joins after rig load, visibility changes and interrupted or repeated uses", () => {
  const { fx, body, frame } = setup(1000);
  body.root.setEnabled(false);
  fx.sync([use]);
  expect(body.play).not.toHaveBeenCalled();
  body.root.setEnabled(true);
  frame(1500);
  expect(body.play).toHaveBeenLastCalledWith("use_medkit_plate", 1.5, 0.5);
  body.root.setEnabled(false);
  frame(1600);
  body.root.setEnabled(true);
  frame(1750);
  expect(body.play).toHaveBeenLastCalledWith("use_medkit_plate", 1.25, 0.75);
  fx.sync([]);
  frame(2000);
  fx.sync([use]);
  expect(body.play).toHaveBeenLastCalledWith("use_medkit_plate", 1, 1);
  fx.sync([
    {
      ...use,
      startedMicros: 11000000n,
      finishMicros: 13000000n,
      startedAt: 2000,
    },
  ]);
  expect(body.play).toHaveBeenLastCalledWith("use_medkit_plate", 2, 0);
  expect(body.stop).toHaveBeenCalledTimes(3);
});
