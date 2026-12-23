import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { stationToWing } from "@sidereal/sim/station-structure";
import { stationPrintsBesideCodes } from "./roof-fields";
import { createStationRoofPrint } from "./roof-print";
import { fanPlan } from "./sample-plans";

/** A canvas that takes every call and draws nothing. */
const context = new Proxy({} as Record<PropertyKey, unknown>, {
  get: (target, key) => Reflect.get(target, key) ?? (() => {}),
  set: (target, key, value) => Reflect.set(target, key, value),
});
class Canvas {
  constructor(
    public width: number,
    public height: number,
  ) {}
  getContext = () => context;
}
beforeAll(() => {
  vi.stubGlobal("OffscreenCanvas", Canvas);
  vi.stubGlobal("document", {
    fonts: { load: async () => [] },
    removeEventListener() {},
  });
});
afterAll(() => void vi.unstubAllGlobals());

it("prints the name and the hangar numbers, which go with their roof", async () => {
  const prints = stationPrintsBesideCodes(KEYSTONE_PLAN),
    name = prints.find(({ kind }) => kind === "name")!,
    rooms = prints.map(({ room }) => room).sort();
  expect(rooms).toHaveLength(6);
  const engine = new NullEngine();
  engine.createCanvas = (w, h) => new Canvas(w, h) as never;
  const scene = new Scene(engine),
    print = createStationRoofPrint(
      scene,
      new TransformNode("root", scene),
      KEYSTONE_PLAN,
      (deck) => (deck - 2) * KEYSTONE_PLAN.deckPitchM,
    ),
    drawn = () =>
      scene.meshes
        .filter((mesh) => mesh.isEnabled())
        .map(({ name }) => name.split(":").pop())
        .sort();
  // A hangar may open before the letters are there.
  print.show("h1", 0);
  await vi.waitFor(() => expect(print.sync()).toBe(true));
  expect(print.sync()).toBe(false);
  expect(drawn()).toEqual(rooms.filter((room) => room !== "h1"));
  // Half gone, then whole again.
  const number = scene.getMeshByName("station-exterior:print:h1")!;
  print.show("h1", 0.5);
  expect(drawn()).toContain("h1");
  expect(number.visibility).toBe(0.5);
  print.show("h1", 1);
  expect(number.visibility).toBe(1);
  // The name lies above the plates of its own roof.
  const mesh = scene.getMeshByName(`station-exterior:print:${name.room}`)!;
  expect(mesh.getBoundingInfo().boundingBox.minimum.y).toBeCloseTo(
    (name.deck + name.storeys - 2) * KEYSTONE_PLAN.deckPitchM + 0.5,
  );
  print.dispose();
  expect(scene.meshes).toHaveLength(0);
  engine.dispose();
});

it.each([[[]], [[-40, 7, 33, 1]], [[20, 170, -150, 5]]])(
  "lays each print on its own wing, turned by %j",
  async (turns) => {
    const plan = turns.length ? fanPlan(turns) : fanPlan(),
      engine = new NullEngine();
    engine.createCanvas = (w, h) => new Canvas(w, h) as never;
    const scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    const print = createStationRoofPrint(
      scene,
      new TransformNode("root", scene),
      plan,
      () => 0,
    );
    await vi.waitFor(() => expect(print.sync()).toBe(true));
    const prints = stationPrintsBesideCodes(plan);
    expect(prints.length).toBeGreaterThan(1);
    for (const { room: id, wing } of prints) {
      const mesh = scene.getMeshByName(`station-exterior:print:${id}`)!,
        room = plan.rooms.find((r) => r.id === id)!,
        local = mesh.getVerticesData("position")!,
        world = mesh.computeWorldMatrix(true),
        at = (i: number) =>
          Vector3.TransformCoordinates(Vector3.FromArray(local, i), world);
      for (let i = 0; i < local.length; i += 3) {
        const { x, z } = at(i),
          [a, b] = stationToWing(
            plan.wings.find((w) => w.id === wing)!,
            [x, -z],
          );
        expect(a > room.rect[0] && a < room.rect[2]).toBe(true);
        expect(b > room.rect[1] && b < room.rect[3]).toBe(true);
      }
      // To the right in the letters is never to the left for the camera.
      const right = Vector3.TransformNormal(new Vector3(1, 0, 0), world);
      expect(right.x).toBeGreaterThan(0);
    }
    print.dispose();
    engine.dispose();
  },
);
