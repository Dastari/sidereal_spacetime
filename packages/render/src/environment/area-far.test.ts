import { CLEAR_AMBIENCE } from "@sidereal/content/ambience";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { fullAreaAmbience } from "@sidereal/sim/ambience";
import { expect, it, vi } from "vitest";
import * as shaders from "../native-shaders";
import { areaFarFragment, FAR_JOIN } from "./area-far";
import { createAreaLies } from "./area-lies";
import { createAreaFog } from "./area-fog";
import { createReliefPixels } from "./area-relief";
import { QUALITY, setSceneQuality } from "../quality-presets";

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
it("draws each slice once, and tells its depth dot by dot only in a level view", () => {
  const scene = new Scene(new NullEngine()),
    camera = new FreeCamera("eye", Vector3.Zero(), scene),
    noise = RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, scene),
    fog = createAreaFog(scene, new TransformNode("root", scene), noise),
    look = fullAreaAmbience({ look: "ice-haze" }).fog as never,
    drawn = (x: number, y: number) => {
      camera.position.set(0, 6, 0);
      camera.setTarget(new Vector3(x, 6 + y, 0));
      camera.getViewMatrix(true);
      fog.update(1, camera, { fog: look, x: 0, y: 0, age: 0 });
      return fog.meshes
        .filter((mesh) => mesh.isEnabled())
        .map((mesh) => [mesh.name, mesh.subMeshes[0]!.indexCount / 6]);
    };
  const above = drawn(0.01, -1),
    level = drawn(1, -0.1);
  expect(above).toEqual([["area-fog", expect.any(Number)]]);
  // Not more sheets than from above: a card shades all of each, whatever is left out of it.
  expect(level).toEqual([["area-fog-level", above[0]![1]]]);
  // Without the dots the sheet of the view from above does both.
  setSceneQuality(scene, { ...QUALITY.high, fogDots: false });
  expect(drawn(1, -0.1)).toEqual(above);
  fog.update(0, camera, { fog: look, x: 0, y: 0, age: 0 });
  expect(fog.meshes.some((mesh) => mesh.isEnabled())).toBe(false);
  scene.dispose();
});
it.each([false, true])(
  "skips zero-weight wake and trail work in near fog (native WGSL %s)",
  (native) => {
    const scene = new Scene(new NullEngine());
    const language = vi
      .spyOn(shaders, "useNativeShaders")
      .mockReturnValue(native);
    try {
      const noise = RawTexture.CreateRGBATexture(
        new Uint8Array(4),
        1,
        1,
        scene,
      );
      const fog = createAreaFog(scene, new TransformNode("root", scene), noise);
      const path = (fog.meshes[0]!.material as ShaderMaterial).shaderPath;
      if (typeof path === "string") throw Error("Expected inline fog shader");
      const fragment = path
        .fragmentSource!.replace(/\s+/g, "")
        .replaceAll("uniforms.", "");
      expect(fragment.match(/farOn\(ray\)/g)).toHaveLength(1);
      expect(fragment).toMatch(/if\(wake>0\.\)\{?stream=texture\w+\(fogBody,/);
      // Clamp the trail separately from the bank, only inside the live trail branch.
      expect(fragment).toMatch(
        /if\(fogTrailTo\[0\]\.w>\.001\)\{.*left=ceiling\(fogStrikeHue/,
      );
      expect(fragment).toContain("c=ceiling(c)*a+left;");
    } finally {
      language.mockRestore();
      scene.dispose();
    }
  },
);
it("omits empty near slices from above without moving the other samples", () => {
  const scene = new Scene(new NullEngine()),
    camera = new FreeCamera("eye", new Vector3(0, 150, 0.1), scene),
    noise = RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, scene),
    fog = createAreaFog(scene, new TransformNode("root", scene), noise),
    look = {
      ...CLEAR_AMBIENCE.fog,
      ...fullAreaAmbience({ look: "ice-haze" }).fog,
      reachM: 520,
    },
    slices = QUALITY.high.fogSamples;
  setSceneQuality(scene, QUALITY.high);
  camera.fov = 0.5;
  camera.setTarget(Vector3.Zero());
  camera.getViewMatrix(true);
  fog.update(1, camera, { fog: look, x: 0, y: 0, age: 0 });
  const mesh = fog.meshes.find((m) => m.isEnabled())!,
    draw = mesh.subMeshes[0]!,
    { span } = (
      mesh.material as unknown as { _vectors4: { span: { z: number } } }
    )._vectors4;
  expect(draw.indexCount).toBeLessThan(6 * slices);
  expect(draw.indexCount).toBeGreaterThan(0);
  expect(draw.indexStart).toBe(0);
  expect(span.z).toBe(slices);
  camera.position.set(0, 4, 0);
  camera.setTarget(new Vector3(10, 4, 0));
  camera.getViewMatrix(true);
  fog.update(1, camera, { fog: look, x: 0, y: 0, age: 0 });
  expect(fog.meshes.find((m) => m.isEnabled())!.subMeshes[0]!.indexCount).toBe(
    6 * slices,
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

it("links the distant fog and both viewing angles on separate frames even on synchronous GL", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const fog = createAreaFog(
    scene,
    new TransformNode("fog", scene),
    RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, scene),
  );
  let frame = 0;
  vi.spyOn(scene, "getFrameId").mockImplementation(() => frame);
  const starts = new Map<string, number>();
  const check = vi
    .spyOn(ShaderMaterial.prototype, "isReady")
    .mockImplementation(function (this: ShaderMaterial) {
      if (!starts.has(this.name)) {
        starts.set(this.name, frame);
        engine.onBeforeShaderCompilationObservable.notifyObservers(engine);
      }
      return true;
    });
  try {
    while (frame < 100 && !fog.ready()) frame++;
    expect(frame).toBeLessThan(100);
    expect(starts.size).toBe(3);
    expect(new Set(starts.values()).size).toBe(3);
  } finally {
    check.mockRestore();
    engine.dispose();
  }
});
