import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { fullAreaAmbience } from "@sidereal/sim/ambience";
import { expect, it } from "vitest";
import { areaFarFragment, FOG_FAR } from "./area-far";
import { createAreaFog } from "./area-fog";
import { createReliefPixels } from "./area-relief";

it("stands from far above in place of the slices, and never at the helm or beside the deck", () => {
  const scene = new Scene(new NullEngine()),
    root = new TransformNode("root", scene),
    camera = new FreeCamera("eye", Vector3.Zero(), scene),
    noise = RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, scene),
    fog = createAreaFog(scene, root, noise),
    look = fullAreaAmbience({ look: "grey-fog" }).fog as never,
    seen = (height: number) => {
      camera.position.set(0, height, 0.1);
      camera.setTarget(Vector3.Zero());
      camera.computeWorldMatrix(true);
      fog.update(1, camera, { fog: look, x: 0, y: 0, age: 0 });
      return fog.far.isEnabled();
    };
  // Its picture is not painted yet: the slices do it all.
  expect(seen(2500)).toBe(false);
  let parts = 0;
  while (!fog.ready() && parts < 100) parts++;
  expect(parts).toBeGreaterThan(8);
  expect(seen(2500)).toBe(true);
  expect(seen(40)).toBe(false);
  fog.update(0, camera, { fog: look, x: 0, y: 0, age: 0 });
  expect(fog.far.isEnabled()).toBe(false);
  scene.dispose();
});
it("has a picture of the banks without a seam and with its contrast whole", () => {
  const size = 64,
    { pixels, next } = createReliefPixels(size);
  while (next());
  const at = (x: number, y: number) =>
    pixels[(((y + size) % size) * size + ((x + size) % size)) * 4]!;
  let inside = 0,
    seam = 0,
    cut = 0;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const step = Math.abs(at(x, y) - at(x - 1, y));
      if (x) inside += step / (size - 1);
      else seam += step;
      if (at(x, y) <= 0 || at(x, y) >= 255) cut++;
    }
  expect(seam).toBeLessThan(inside * 1.6);
  expect(cut / size ** 2).toBeLessThan(0.01);
});
it("has no other shares of the place in the banks than those that are whole when it starts again", () => {
  // After 20 turns the place is 0 once more. With a share such as .33 all banks would jump there.
  const folds = [
    ...areaFarFragment.matchAll(
      /fold\([^;]*?,vec2\(([^)]*)\),vec2\(([^)]*)\),/g,
    ),
  ].flatMap((m) => [m[1]!, m[2]!].flatMap((v) => v.split(",").map(Number)));
  expect(folds).toHaveLength(16);
  for (const share of folds)
    expect(Math.abs(share * 20 - Math.round(share * 20))).toBeLessThan(1e-9);
});
it("is whole before the slices go, even where the banks tear its edge the most", () => {
  const [, from, to] = FOG_FAR.match(
      /farIn.*?smoothstep\(([\d.]+),([\d.]+)/s,
    )!.map(Number),
    [, begins] = FOG_FAR.match(/slicesGo\(float.*?smoothstep\(([\d.]+)/s)!.map(
      Number,
    ),
    [, torn] = FOG_FAR.match(/\(torn-\.5\)\*([\d.]+)/)!.map(Number);
  expect(from).toBeLessThan(to!);
  expect(to! + torn! / 2).toBeLessThanOrEqual(begins!);
});
