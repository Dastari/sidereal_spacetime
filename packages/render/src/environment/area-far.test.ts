import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { fullAreaAmbience } from "@sidereal/sim/ambience";
import { expect, it } from "vitest";
import { areaFarFragment, FAR_JOIN } from "./area-far";
import { createAreaLies } from "./area-lies";
import { createAreaFog } from "./area-fog";
import { createReliefPixels } from "./area-relief";

it("stands from far above in place of the slices, and never at the helm or beside the deck", () => {
  const scene = new Scene(new NullEngine()),
    root = new TransformNode("root", scene),
    camera = new FreeCamera("eye", Vector3.Zero(), scene),
    noise = RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, scene),
    fog = createAreaFog(scene, root, noise),
    look = fullAreaAmbience({ look: "grey-fog" }).fog as never,
    lies = createAreaLies(scene),
    seen = (height: number) => {
      camera.position.set(0, height, 0.1);
      camera.setTarget(Vector3.Zero());
      camera.getViewMatrix(true);
      fog.update(1, camera, {
        ...{ fog: look, x: 0, y: 0, age: 0 },
        far: { lies, fog: look, shown: 1, slope: [0, 0] },
      });
      return fog.far.every((sheet) => sheet.isEnabled());
    };
  lies.update(0, 0, () => 1);
  // Its picture is not painted yet: the slices do it all.
  expect(seen(2500)).toBe(false);
  let parts = 0;
  while (!fog.ready() && parts < 100) parts++;
  expect(parts).toBeGreaterThan(8);
  expect(seen(2500)).toBe(true);
  expect(seen(40)).toBe(false);
  // Its reach is 105 m: from this height nearly all of the picture is in sight.
  expect(seen(140)).toBe(false);
  fog.update(0, camera, { fog: look, x: 0, y: 0, age: 0 });
  expect(fog.far.some((sheet) => sheet.isEnabled())).toBe(false);
  scene.dispose();
});
it("lets things out of the fog dot by dot in a level view, and draws each slice once from above", () => {
  const scene = new Scene(new NullEngine()),
    camera = new FreeCamera("eye", Vector3.Zero(), scene),
    noise = RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, scene),
    fog = createAreaFog(scene, new TransformNode("root", scene), noise),
    look = fullAreaAmbience({ look: "ice-haze" }).fog as never,
    /** The slices that are drawn, from far to near, and in how many parts each. */
    drawn = (x: number, y: number, z: number) => {
      camera.position.set(0, 6, 0);
      camera.setTarget(new Vector3(x, 6 + y, z));
      camera.getViewMatrix(true);
      fog.update(1, camera, { fog: look, x: 0, y: 0, age: 0 });
      const { indexStart, indexCount } = fog.mesh.subMeshes[0]!,
        place = fog.mesh.getVerticesData("position")!,
        parts = new Map<number, Set<number>>();
      for (const v of [...fog.mesh.getIndices()!].slice(
        indexStart,
        indexStart + indexCount,
      )) {
        const at = place[v * 3 + 2]!,
          slice = Math.floor(at);
        parts.set(slice, (parts.get(slice) ?? new Set()).add(at));
      }
      return [...parts].map(([slice, own]) => [slice, own.size]);
    },
    above = drawn(0.01, -1, 0),
    level = drawn(1, -0.1, 0);
  expect(above.length).toBeGreaterThan(5);
  expect(above.every(([, parts]) => parts === 1)).toBe(true);
  expect(level).toEqual(above.map(([slice]) => [slice, 4]));
  expect(level.map(([slice]) => slice)).toEqual(
    above.map((_, i) => above.length - 1 - i),
  );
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
  ].map((m) => [m[1]!, m[2]!].map((v) => v.split(",").map(Number)));
  const waves = [
    ...areaFarFragment.matchAll(/dot\(q,vec2\(([^)]*)\)/g),
  ].flatMap((m) => m[1]!.split(",").map(Number));
  expect(folds).toHaveLength(4);
  expect(waves).toHaveLength(8);
  // The picture is steepest along its rows and half way between them: turned so, the fog would look like blocks.
  for (const [[x, y]] of folds as [[number, number]][]) {
    const turn = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 45;
    expect(Math.min(turn, 45 - turn)).toBeGreaterThan(12);
  }
  for (const share of [...folds.flat(2), ...waves])
    expect(Math.abs(share * 20 - Math.round(share * 20))).toBeLessThan(1e-9);
});
it("is whole before the slices go, even where the banks tear its edge the most", () => {
  const { floor, veil, torn } = FAR_JOIN;
  for (const { from, to, slices } of [floor, veil]) {
    expect(from).toBeLessThan(to);
    expect(to + torn).toBeLessThanOrEqual(slices[0]);
  }
});
