import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { Scene } from "@babylonjs/core/scene";
import { expect, test } from "vitest";
import { createOpaquePlanetPreparationMaterial } from "../planet-shadow-preparation-material";
import { createReviewedMaterialSet } from "./material-set";

const volcanic = "volcanic-regional-geology",
  ice = "single-glacial-cut-diagnostic",
  crystal = "crystal-geology";
const role = (name: string) => ({
  name,
  roughness: 0.78,
  linearColor: [0.1, 0.2, 0.3],
  emissiveColor: [0.7, 0.1, 0.02],
  emissiveStrength: 4,
});

test("restricts rock and geode finishes to their own planet layouts", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  for (const layout of [
    volcanic,
    crystal,
    "volcanic-moon-craters",
    "crystal-moon-native-body",
    "desert-geology",
    "rocky-crater-geology",
    "temperate-native-continents",
    ice,
    "ice-moon-glacial",
    "gas-bands-and-rings",
    "connected-toxic-crust",
    "ocean-island-geology",
  ]) {
    const materials = [
      "basalt-cliff",
      "dark-lilac-crust",
      "rock",
      "mesa-cap",
      "warm-mineral",
      "chimney-wall",
      "chemical-shallow",
      "powder-snow",
      "clear-glacial-shard",
      "blue-glacial-shard",
    ].map(role);
    const set = await createReviewedMaterialSet(scene, {
      header: { layout, materials },
      textureBaseURL: "/",
    });
    expect(
      set.materials.map((m) => !!m.pluginManager?.getPlugin("NativeGeology")),
      layout,
    ).toEqual([
      layout === volcanic,
      layout === crystal,
      false,
      layout === "desert-geology",
      layout === "rocky-crater-geology",
      layout === "connected-toxic-crust",
      layout === "connected-toxic-crust",
      layout === ice,
      false,
      false,
    ]);
    for (const material of set.materials) {
      expect(material.albedoColor.asArray()).toEqual(materials[0].linearColor);
      expect(material.emissiveColor.asArray()).toEqual(
        materials[0].emissiveColor,
      );
      expect(material.emissiveIntensity).toBe(4);
    }
    set.dispose();
    expect(scene.materials).toHaveLength(0);
    expect(scene.lights).toHaveLength(0);
  }
  scene.dispose();
  engine.dispose();
});

test("ice refraction prepares the same finish without sharing plugin state", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const set = await createReviewedMaterialSet(scene, {
    header: { layout: ice, materials: [role("powder-snow")] },
    textureBaseURL: "/",
  });
  const source = set.materials[0];
  const original = source.pluginManager!.getPlugin("NativeGeology")!;
  const prepared = createOpaquePlanetPreparationMaterial(source);
  const cloned = prepared.material.pluginManager!.getPlugin("NativeGeology")!;
  expect(cloned).not.toBe(original);
  for (const lang of [ShaderLanguage.GLSL, ShaderLanguage.WGSL]) {
    expect(cloned.getCustomCode("fragment", lang)).toEqual(
      original.getCustomCode("fragment", lang),
    );
  }
  prepared.dispose();
  expect(source.pluginManager!.getPlugin("NativeGeology")).toBe(original);
  set.dispose();
  expect(scene.materials).toHaveLength(0);
  scene.dispose();
  engine.dispose();
});

test("surface finishes have distinct shader keys and use only existing attributes", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const keys = new Set<string>();
  for (const [layout, roles] of [
    [volcanic, ["basalt-top", "molten-core"]],
    [
      ice,
      [
        "powder-snow",
        "pale-ice-edge",
        "cobalt-ice",
        "cyan-ice-face",
        "deep-ice",
      ],
    ],
    ["desert-geology", ["mesa-cap", "sand-peach", "canyon-burgundy"]],
    [
      "rocky-crater-geology",
      ["warm-mineral", "regolith-lilac", "fractured-side"],
    ],
    [
      "connected-toxic-crust",
      [
        "chimney-wall",
        "toxic-dark-plateau",
        "chemical-liquid",
        "chemical-shallow",
        "chemical-active",
      ],
    ],
    [
      "temperate-native-continents",
      [
        "deep-cobalt",
        "island-finish-shallow-turquoise",
        "island-finish-plateau-green",
        "canopy-dark",
        "island-finish-grey-coastal-rock",
      ],
    ],
    [
      "ocean-island-geology",
      [
        "deep-cobalt",
        "island-finish-shelf-blue",
        "island-finish-plateau-green",
        "canopy-bright",
        "island-finish-pale-beach",
      ],
    ],
    [
      crystal,
      ["fracture-shadow", "crystal-dark-facet", "geode-fracture-magenta"],
    ],
  ] as const) {
    const set = await createReviewedMaterialSet(scene, {
      header: { layout, materials: roles.map(role) },
      textureBaseURL: "/",
    });
    for (const [i, m] of set.materials.entries()) {
      const plugin = m.pluginManager!.getPlugin("NativeGeology")!;
      const defines = {};
      plugin.collectDefines(defines);
      keys.add(JSON.stringify(defines));
      for (const lang of [ShaderLanguage.GLSL, ShaderLanguage.WGSL]) {
        expect(plugin.isCompatible(lang)).toBe(true);
        expect(plugin.getUniforms(lang)).toEqual({});
        const vertex = plugin.getCustomCode("vertex", lang);
        const fragment = plugin.getCustomCode(
          "fragment",
          lang,
        )!.CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION;
        expect(fragment).toContain("finalEmissive");
        expect(fragment).not.toMatch(/texture|sampler|\bfor\b|\bwhile\b/);
        if (
          roles[i] !== "molten-core" &&
          roles[i] !== "geode-fracture-magenta"
        ) {
          expect(vertex!.CUSTOM_VERTEX_MAIN_END).toContain("positionUpdated");
          if (roles[i] !== "crystal-dark-facet")
            expect(fragment).toContain("fwidth");
          expect(fragment.includes("fragmentInputs.")).toBe(
            lang === ShaderLanguage.WGSL,
          );
        } else expect(vertex).toBeNull();
      }
    }
    set.dispose();
  }
  expect(keys.size).toBe(16);
  scene.dispose();
  engine.dispose();
});
