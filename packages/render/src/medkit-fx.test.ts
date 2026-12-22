import { expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { createMedkitFx } from "./medkit-fx";

function setup(reduced = false) {
  const scene = new Scene(new NullEngine());
  const ship = new TransformNode("ship", scene);
  const root = new TransformNode("body", scene);
  const play = vi.fn();
  const stop = vi.fn();
  let now = 0;
  const bodies: Record<
    string,
    { root: TransformNode; play?: () => void; stop?: () => void }
  > = {
    mate: { root, play, stop },
  };
  const fx = createMedkitFx(scene, ship, {
    bodyOf: (id) => bodies[id],
    reducedMotion: () => reduced,
    now: () => now,
  });
  const frame = (ms: number) => {
    now += ms;
    scene.onBeforeRenderObservable.notifyObservers(scene);
  };
  const cross = () =>
    scene.meshes.filter((m) => m.name === "medkit-use-cross" && m.isEnabled());
  return { scene, root, play, stop, bodies, fx, frame, cross };
}
const use = (startedMicros = 1n) => ({ characterId: "mate", startedMicros });

it("marks the body for as long as the use lasts, and plays the clip once", () => {
  const { fx, frame, play, stop, cross, root } = setup();
  root.position.set(3, 1, -4);
  fx.sync([use()]);
  expect(play).toHaveBeenCalledTimes(1);
  expect(cross()).toHaveLength(1);
  frame(500);
  fx.sync([use()]);
  frame(1400);
  expect(play).toHaveBeenCalledTimes(1);
  expect(play).toHaveBeenCalledWith("use_medkit_plate");
  root.position.x = 5;
  frame(16);
  expect(cross()[0].parent).toMatchObject({ position: { x: 5, y: 1, z: -4 } });
  expect(stop).not.toHaveBeenCalled();
  fx.sync([]);
  expect(cross()).toHaveLength(0);
  frame(2000);
  expect(play).toHaveBeenCalledTimes(1);
  expect(stop).toHaveBeenCalledTimes(1);
});

it("reuses its meshes and starts again for a new use", () => {
  const { fx, play, scene } = setup();
  fx.sync([use(1n)]);
  const meshes = scene.meshes.length;
  fx.sync([use(2n)]);
  expect(play).toHaveBeenCalledTimes(2);
  expect(scene.meshes).toHaveLength(meshes);
  fx.dispose();
  expect(scene.meshes).toHaveLength(0);
});

it("keeps a seated body seated, waits for a body that is still loading, and holds still", () => {
  const { fx, bodies, cross, root, frame } = setup(true);
  delete bodies.mate;
  fx.sync([use()]);
  expect(cross()).toHaveLength(0);
  bodies.mate = { root };
  frame(16);
  expect(cross()).toHaveLength(1);
  frame(250);
  expect(cross()[0].scaling.x).toBe(1);
});

it("moves the body as each kind needs, and breaks the clip off with the use", () => {
  const { fx, play, stop, frame, bodies } = setup();
  const kinds = [
    ["medkit-ampoule", "use_medkit_ampoule"],
    ["medkit", "use_medkit_plate"],
    ["medkit-cuff", "use_medkit_cuff"],
    ["medkit-of-tomorrow", "use_medkit_plate"],
  ];
  kinds.forEach(([definitionId, clip], i) => {
    fx.sync([{ ...use(BigInt(i + 1)), definitionId }]);
    expect(play).toHaveBeenLastCalledWith(clip);
    frame(300);
    fx.sync([]);
    expect(stop).toHaveBeenLastCalledWith(clip);
    expect(stop).toHaveBeenCalledTimes(i + 1);
  });
  // A new use straight after another: the old clip goes first.
  fx.sync([use(10n)]);
  fx.sync([use(11n)]);
  expect(stop.mock.invocationCallOrder.at(-1)).toBeLessThan(
    play.mock.invocationCallOrder.at(-1)!,
  );
  // A body that has left takes its clip with it.
  delete bodies.mate;
  fx.sync([]);
  expect(stop).toHaveBeenCalledTimes(kinds.length + 1);
});
