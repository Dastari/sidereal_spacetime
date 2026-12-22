/** What comes to the picture bit by bit: the first look at a station, the rooms
 * next door and the outside. */
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, expect, it, vi } from "vitest";
import { createStationExteriors } from "./exterior";
import { createFadeIn } from "./fade";
import { createStationView } from "./station-view";

const KEYSTONE = { id: "k", planId: "keystone", planRevision: 1 };
function setup() {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  return { engine, scene, root: new TransformNode("ship", scene) };
}
afterEach(() => void vi.restoreAllMocks());

const atrium = {
  deck: 2,
  player: [134, 90] as [number, number],
  toCamera: [-0.9, 0.43] as [number, number],
  people: [{ deck: 2, x: 134, y: 90 }],
};

it("builds the first look room by room and ends with the same picture", () => {
  const whole = setup(),
    sliced = setup();
  const all = createStationView(whole.scene, whole.root, KEYSTONE);
  all.update({ ...atrium, dt: Infinity });
  expect(all.settled()).toBe(true);

  const view = createStationView(sliced.scene, sliced.root, KEYSTONE);
  let frames = 0;
  do view.update({ ...atrium, dt: Infinity, sliceMs: 0 });
  while (!view.settled() && ++frames < 1000);
  expect(frames).toBeGreaterThan(1);
  expect(frames).toBeLessThan(1000);
  expect([...view.rooms.visible].sort()).toEqual([...all.rooms.visible].sort());
  const shown = (scene: Scene) =>
    scene.meshes
      .filter((mesh) => mesh.isEnabled())
      .map(({ name }) => name)
      .sort();
  expect(shown(sliced.scene)).toEqual(shown(whole.scene));

  // The rooms next door follow one at a time, out of sight.
  const before = sliced.scene.meshes.length;
  for (let i = 0; i < 40; i++) view.update({ ...atrium, dt: 0.1 });
  expect(sliced.scene.meshes.length).toBeGreaterThan(before);
  expect(shown(sliced.scene)).toEqual(shown(whole.scene));
  whole.engine.dispose();
  sliced.engine.dispose();
});

function outside(options?: Parameters<typeof createStationExteriors>[1]) {
  const { scene, engine } = setup();
  const camera = new FreeCamera("c", new Vector3(110, 200, -70), scene);
  const exteriors = createStationExteriors(scene, options);
  const pose = { ...KEYSTONE, x: 0, y: 0, heading: 0 };
  return {
    engine,
    shell: () => scene.getMeshByName("station-exterior:shell"),
    show: (inside?: string, opened?: boolean) =>
      exteriors.update(
        [pose],
        { x: 0, y: 0 },
        inside,
        camera,
        720,
        undefined,
        opened,
      ),
  };
}

it("leaves the outside of a station until the first picture is there", () => {
  const { show, shell, engine } = outside();
  expect(show("k", false)).toBe(false);
  expect(shell()).toBeNull();
  // Then it is built a little in each frame while the player is inside.
  let frames = 0;
  while (!shell() && ++frames < 5000) show("k");
  expect(frames).toBeGreaterThan(1);
  expect(shell()!.isEnabled()).toBe(false);
  // Stepping out shows it at once: it did not just arrive.
  show();
  expect(shell()!.isEnabled()).toBe(true);
  expect(shell()!.visibility).toBe(1);
  engine.dispose();
});

it("lets a station fade in for somebody in space", () => {
  let now = 5000;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const { show, shell, engine } = outside({ fadeInMs: 600 });
  expect(show()).toBe(true);
  expect(shell()!.visibility).toBe(0);
  now += 300;
  expect(show()).toBe(true);
  expect(shell()!.visibility).toBe(0.5);
  now += 300;
  expect(show()).toBe(true);
  expect(shell()!.visibility).toBe(1);
  expect(show()).toBe(false);
  engine.dispose();
});

it("is there at once when no time is given", () => {
  const mesh = { visibility: 0 };
  const fade = createFadeIn(() => [mesh]);
  expect(fade(0)).toBe(true);
  expect(mesh.visibility).toBe(1);
  expect(fade(16)).toBe(false);
});
