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
  const mark = () =>
    scene.meshes.filter((m) => m.name === "medkit-use-mark" && m.isEnabled());
  return { scene, root, play, stop, bodies, fx, frame, mark };
}
const use = (startedMicros = 1n, ms = 2000) => ({
  characterId: "mate",
  startedMicros,
  finishMicros: startedMicros + BigInt(ms) * 1000n,
});

it("marks the body and plays the clip once over the whole use", () => {
  const { fx, frame, play, mark, root } = setup();
  root.position.set(3, 1, -4);
  fx.sync([use()]);
  expect(play).toHaveBeenCalledTimes(1);
  expect(mark()).toHaveLength(1);
  frame(500);
  fx.sync([use()]);
  frame(1000);
  expect(play).toHaveBeenCalledTimes(1);
  expect(play).toHaveBeenCalledWith("use_medkit_plate", 2);
  root.position.x = 5;
  frame(16);
  expect(mark()[0].parent).toMatchObject({ position: { x: 5, y: 1, z: -4 } });
  fx.sync([]);
  expect(mark()).toHaveLength(0);
  frame(2000);
  expect(play).toHaveBeenCalledTimes(1);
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
  const { fx, bodies, mark, root, frame } = setup(true);
  delete bodies.mate;
  fx.sync([use()]);
  expect(mark()).toHaveLength(0);
  bodies.mate = { root };
  frame(16);
  expect(mark()).toHaveLength(1);
  frame(250);
  expect(mark()[0].scaling.x).toBe(1);
});

it("lasts as long as the item takes, and a late arrival joins the rest", () => {
  const { fx, bodies, root, play, frame } = setup();
  delete bodies.mate;
  fx.sync([use(1n, 3000)]);
  frame(1000);
  bodies.mate = { root, play };
  frame(0);
  expect(play.mock.calls).toEqual([["use_medkit_plate", 2]]);
});

it("moves the body as the kind of medkit needs, and stops when the use is broken off", () => {
  const { fx, play, stop, frame } = setup();
  const kinds = [
    ["medkit-ampoule", "use_medkit_ampoule", 1000],
    ["medkit", "use_medkit_plate", 2000],
    ["medkit-cuff", "use_medkit_cuff", 3000],
  ] as const;
  kinds.forEach(([definitionId, clip, ms], i) => {
    fx.sync([{ ...use(BigInt(i + 1), ms), definitionId }]);
    expect(play).toHaveBeenLastCalledWith(clip, ms / 1000);
    frame(300);
    fx.sync([]);
    expect(stop).toHaveBeenLastCalledWith(clip);
  });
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
    expect(play).toHaveBeenLastCalledWith(clip, 2);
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
