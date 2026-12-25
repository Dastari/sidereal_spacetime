// @own-modules: other files register more loader extensions.
import { expect, test } from "vitest";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { registeredGLTFExtensions } from "@babylonjs/loaders/glTF/2.0/glTFLoaderExtensionRegistry";
import "./gltf2-loader";

test("lean glTF 2.0 loader registers .glb/.gltf and required extensions while omitting flowGraph/audio/splatting", () => {
  expect(SceneLoader.IsPluginForExtensionAvailable(".glb")).toBe(true);
  expect(SceneLoader.IsPluginForExtensionAvailable(".gltf")).toBe(true);

  const required = [
    "KHR_materials_clearcoat",
    "KHR_materials_emissive_strength",
    "KHR_materials_ior",
    "KHR_materials_specular",
    "KHR_materials_transmission",
    "KHR_mesh_quantization",
    "KHR_texture_transform",
  ];
  for (const ext of required) {
    expect(registeredGLTFExtensions.has(ext)).toBe(true);
  }

  for (const omitted of [
    "KHR_interactivity",
    "MSFT_audio_emitter",
    "KHR_gaussian_splatting",
  ]) {
    expect(registeredGLTFExtensions.has(omitted)).toBe(false);
  }
});
