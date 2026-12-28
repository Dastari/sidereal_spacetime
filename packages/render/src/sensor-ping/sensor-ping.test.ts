import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { expect, it, vi } from "vitest";
import { answersPing, createSensorPings } from ".";
import { pingFogOf } from "./fog";
import { pingAt, pingEndsS, pingTint, type SensorPing } from "./wave";

const ping: SensorPing = {
  ...{ id: "p", shipId: "own", x: 1000, y: 500, startMs: 10_000 },
  ...{ rangeM: 900, speedMs: 400, holdSeconds: 3.75 },
};

it("a ping is seen to leave the ship, goes dark at its range on time and is over when things let go of its light", () => {
  expect(pingAt(ping, 9_999)).toBeUndefined();
  // A strong scanner leaves as slowly as a weak one, and is at its edge as early.
  for (const rangeM of [900, 4500, 10_000]) {
    const sent = { ...ping, rangeM, speedMs: rangeM / 2.25 };
    expect(pingAt(sent, 10_550)!.front).toBeCloseTo(150);
    expect(pingAt(sent, 12_249)!.front / rangeM).toBeCloseTo(1, 2);
    expect(pingAt(sent, 11_000)!.evenM).toBeCloseTo(rangeM / 2.25);
  }
  expect(pingAt(ping, 11_000)!.light).toBeGreaterThan(0.6);
  expect(pingAt(ping, 12_250)!.light).toBe(0);
  expect(pingEndsS(ping)).toBeCloseTo(6);
  expect(pingAt(ping, 16_001)).toBeUndefined();
});

it("its light has no cyan in it where the gas is purple", () => {
  const [r, g, b] = pingTint([0.7, 0.1, 0.9]);
  expect(Math.min(r, g, b)).toBeGreaterThan(0.75);
  expect(pingTint([0.4, 0.45, 0.5])[0]).toBeLessThan(0.6);
});

function world() {
  const engine = new NullEngine();
  // The pictures are not drawn here, but asked for.
  engine.getCaps().textureHalfFloatRender = true;
  const scene = new Scene(engine);
  scene.activeCamera = new ArcRotateCamera(
    ...(["c", 1, 1, 90, Vector3.Zero(), scene] as const),
  );
  const thing = (name: string) => {
      const root = new TransformNode(name, scene),
        mesh = CreateBox(`${name}-hull`, {}, scene);
      mesh.parent = root;
      mesh.material = new StandardMaterial(name, scene);
      return { root, mesh };
    },
    pings = createSensorPings(scene),
    frame = (nowMs: number, more = {}) =>
      pings.update({
        ...{ pings: [ping], nowMs, x: 1000, y: 500, heading: 0 },
        own: { shipId: "own", length: 8, width: 4 },
        ...more,
      });
  return { engine, scene, thing, pings, frame };
}

it("only what is in the scene and tagged answers, and without a ping nothing is drawn or lit", () => {
  const { engine, scene, thing, pings, frame } = world(),
    rock = answersPing(thing("rock").root, "rock"),
    hidden = answersPing(thing("ship").root, "ship");
  thing("own-room");
  hidden.setEnabled(false);
  expect(frame(9_000)).toBe(false);
  expect(scene.customRenderTargets).toHaveLength(0);
  expect(scene.getMeshByName("sensor-ping-front")).toBeNull();

  expect(frame(11_000)).toBe(true);
  const [target] = scene.customRenderTargets;
  expect(target!.renderList!.map((m) => m.name)).toEqual(["rock-hull"]);
  // It came into view after the front had passed.
  hidden.setEnabled(true);
  frame(11_300);
  expect(target!.renderList).toHaveLength(2);
  rock.dispose();
  frame(11_600);
  expect(target!.renderList!.map((m) => m.name)).toEqual(["ship-hull"]);

  expect(frame(15_900)).toBe(true);
  // One more picture takes it away, then all is still.
  expect(frame(16_100)).toBe(true);
  expect(frame(16_200)).toBe(false);
  expect(scene.customRenderTargets).toHaveLength(0);
  expect(pings.state).toMatchObject({ drawing: false, answers: 0 });
  engine.dispose();
});

it("the fog is lit while a ping runs, softer with fewer flashes, and never of two colours in clear space", () => {
  const { engine, scene, frame } = world(),
    gas = {
      ...{ density: 0.8, glow: [0.4, 0.45, 0.5], clearM: 60, reachM: 300 },
    };
  frame(11_000, { fog: gas });
  const lit = pingFogOf(scene),
    strong = lit.fade[0]!;
  expect(lit.hue[3]).toBe(1);
  frame(11_000, { fog: gas, calm: true });
  expect(lit.fade[0]).toBeLessThan(strong * 0.7);
  frame(11_000);
  expect(lit.hue[3]).toBe(0);
  frame(11_000, { fog: gas, hidden: true });
  expect(lit.fade.every((x) => x === 0)).toBe(true);
  engine.dispose();
});

it("is made ready one small step a picture, unseen, and the first ping finds all of it there", () => {
  const { engine, scene, thing, pings, frame } = world();
  for (let i = 0; i < 40; i++) answersPing(thing(`rock-${i}`).root, "rock");
  const here = scene.meshes.length,
    drawn: number[] = [];
  // This engine cannot draw it, so what would be drawn is counted.
  const render = vi
    .spyOn(RenderTargetTexture.prototype, "render")
    .mockImplementation(function (this: RenderTargetTexture) {
      drawn.push(this.renderList!.length);
    });
  let steps = 0;
  for (; !pings.prepare(true) && steps < 200; steps++) {
    // Between two steps the game goes on, and nothing of it answers.
    expect(frame(9_000)).toBe(false);
    expect(scene.customRenderTargets).toHaveLength(0);
  }
  expect(steps).toBeGreaterThan(5);
  expect(steps).toBeLessThan(30);
  // Never all at once, and in the end all of them.
  expect(Math.max(...drawn)).toBeLessThanOrEqual(16);
  expect(drawn.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(40);
  pings.prepare(true);
  const target = scene.textures.find(
    (t) => t.name === "sensor-ping-answers",
  ) as RenderTargetTexture;
  expect(target.getSize().width).toBe(engine.getRenderWidth());
  const made = [scene.meshes.length, scene.materials.length];
  // Only the ring and the sheet are new, and both are out.
  expect(made[0]).toBe(here + 2);
  for (const name of ["sensor-ping-front", "sensor-ping-hologram"])
    expect(scene.getMeshByName(name)!.isEnabled()).toBe(false);
  expect(frame(11_000)).toBe(true);
  expect([scene.meshes.length, scene.materials.length]).toEqual(made);
  expect(target.renderList).toHaveLength(40);
  // A ping that comes in the middle of it is not disturbed.
  expect(pings.prepare(true)).toBe(false);
  expect(target.renderList).toHaveLength(40);
  render.mockRestore();
  engine.dispose();
});
