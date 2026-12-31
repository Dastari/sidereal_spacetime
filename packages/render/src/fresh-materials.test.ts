import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, expect, test, vi } from "vitest";
import { quietFreshMaterials } from "./fresh-materials";

quietFreshMaterials();
afterEach(() => vi.restoreAllMocks());

class Plugin extends MaterialPluginBase {
  constructor(material: PBRMaterial | StandardMaterial) {
    super(material, "Fresh", 200, { FRESH: true });
    this._enable(true);
  }
}

test.each([PBRMaterial, StandardMaterial])(
  "%o: a new material looks at no mesh, a used one is still marked",
  (Kind) => {
    const engine = new NullEngine(),
      scene = new Scene(engine),
      worn = new Kind("worn", scene),
      box = CreateBox("box", {}, scene),
      looked = vi.spyOn(SubMesh.prototype, "_mayRenderWithMaterial");
    box.material = worn;
    const defines = () =>
      box.subMeshes[0].materialDefines as unknown as Record<string, unknown>;
    const ready = () => worn.isReadyForSubMesh(box, box.subMeshes[0]);
    ready();
    expect(defines().TWOSIDEDLIGHTING).toBe(false);

    const fresh = new Kind("fresh", scene);
    fresh.backFaceCulling = false;
    fresh.twoSidedLighting = true;
    fresh.alphaMode = 1;
    expect(looked).not.toHaveBeenCalled();

    // What the walk is for: the shader of a mesh follows a change of its material.
    worn.backFaceCulling = false;
    worn.twoSidedLighting = true;
    expect(looked).toHaveBeenCalled();
    ready();
    expect(defines().TWOSIDEDLIGHTING).toBe(true);

    // What was set while it was new arrives with its first mesh.
    box.material = fresh;
    fresh.isReadyForSubMesh(box, box.subMeshes[0]);
    expect(defines().TWOSIDEDLIGHTING).toBe(true);

    // A plugin takes the layout away again; the change after it must not get lost.
    box.material = worn;
    ready();
    new Plugin(worn);
    worn.twoSidedLighting = false;
    ready();
    expect([defines().FRESH, defines().TWOSIDEDLIGHTING]).toEqual([
      true,
      false,
    ]);
    scene.dispose();
    engine.dispose();
  },
);

test("a shader material looks at no mesh, and holds nothing that could be marked", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    screen = new ShaderMaterial("screen", scene, "color", {
      attributes: ["position"],
      uniforms: ["worldViewProjection"],
      defines: ["#define LIT"],
    }),
    box = CreateBox("box", {}, scene),
    looked = vi.spyOn(SubMesh.prototype, "_mayRenderWithMaterial"),
    version = () =>
      (screen as unknown as { _drawCacheVersion: number })._drawCacheVersion;
  box.material = screen;
  screen.isReadyForSubMesh(box, box.subMeshes[0]);
  const wrapper = box.subMeshes[0]._drawWrapper,
    before = version();
  expect(wrapper.effect).toBeTruthy();
  expect(wrapper.defines).toContain("LIT");
  expect(wrapper.defines).not.toHaveProperty("markAllAsDirty");
  screen.backFaceCulling = false;
  screen.alphaMode = 1;
  expect(looked).not.toHaveBeenCalled();
  expect(version()).toBeGreaterThan(before);
  scene.dispose();
  engine.dispose();
});
