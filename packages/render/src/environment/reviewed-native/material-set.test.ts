import { expect, test } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { createReviewedMaterialSet } from "./material-set";
test("accepts readonly authored headers and shares compatible textures without changing PBR roles", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const header = {
    layout: "gas-bands-and-rings",
    materials: [
      {
        name: "a",
        linearColor: [0.1, 0.2, 0.3],
        roughness: 0.8,
        baseColorTexture: "rock.png",
      },
      {
        name: "b",
        linearColor: [0.4, 0.5, 0.6],
        roughness: 0.3,
        baseColorTexture: "rock.png",
        clearcoatFactor: 0.4,
      },
    ] as const,
  };
  const set = await createReviewedMaterialSet(scene, {
    header,
    textureBaseURL: "/assets/planets/test/",
  });
  expect(set.materials[0].albedoTexture).toBe(set.materials[1].albedoTexture);
  expect(set.materials[0].roughness).toBe(0.8);
  expect(set.materials[1].clearCoat.intensity).toBe(0.4);
  const owned = set.materials[0].albedoTexture!;
  set.dispose();
  expect(scene.textures.includes(owned)).toBe(false);
  expect(scene.materials).toHaveLength(0);
  expect(scene.textures.every((t) => t === scene.environmentBRDFTexture)).toBe(
    true,
  );
  scene.dispose();
  engine.dispose();
});
test("scene disposal rejects pending texture loads instead of stranding runtime creation", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const pending = createReviewedMaterialSet(scene, {
    header: {
      layout: "gas-bands-and-rings",
      materials: [
        {
          name: "a",
          linearColor: [1, 1, 1],
          roughness: 1,
          baseColorTexture: "pending.png",
        },
      ],
    },
    textureBaseURL: "/assets/planets/test/",
  });
  scene.dispose();
  await expect(pending).rejects.toThrow("cancelled");
  expect(scene.materials).toHaveLength(0);
  engine.dispose();
});

test("planet daylight is local to each material set and preserves authored factors", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const role = {
    name: "rock",
    linearColor: [0.12, 0.4, 0.2],
    roughness: 0.7,
    metallic: 0.15,
  };
  for (const layout of [
    "temperate-native-continents",
    "volcanic-regional-geology",
  ]) {
    const set = await createReviewedMaterialSet(scene, {
      header: { layout, materials: [role] },
      textureBaseURL: "/assets/",
    });
    const [surface] = set.materials;
    expect(surface.albedoColor.asArray()).toEqual(role.linearColor);
    expect(surface.roughness).toBe(role.roughness);
    expect(surface.metallic).toBe(role.metallic);
    expect(surface.directIntensity).toBe(
      layout === "temperate-native-continents" ? 1.95 : 1.65,
    );
    set.dispose();
  }
  scene.dispose();
  engine.dispose();
});

test("planet facet daylight leaves shared moon role names alone", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const facet = {
    name: "crystal-violet",
    linearColor: [0.18, 0.05, 0.8],
    roughness: 0.36,
  };
  for (const layout of ["crystal-geology", "crystal-moon-native-body"]) {
    const set = await createReviewedMaterialSet(scene, {
      header: { layout, materials: [facet] },
      textureBaseURL: "/assets/",
    });
    expect(set.materials[0].directIntensity).toBeCloseTo(
      layout === "crystal-geology" ? 2.1 * 4.2 : 1,
    );
    set.dispose();
  }
  scene.dispose();
  engine.dispose();
});

test("only cloud banks get diffuse sky light, without another texture or scene light", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const role = {
    name: "cloud-white",
    linearColor: [0.86, 0.91, 1],
    roughness: 0.94,
  };
  for (const layout of ["cloud-banks", "other-weather"]) {
    const set = await createReviewedMaterialSet(scene, {
      header: { layout: "temperate-native-continents", materials: [] },
      weatherHeader: { layout, materials: [role] },
      textureBaseURL: "/assets/",
    });
    const weather = set.weather!;
    expect(weather.emissiveColor.asArray()).toEqual(
      layout === "cloud-banks" ? [0.15, 0.14, 0.31] : [0, 0, 0],
    );
    expect(weather.albedoColor.asArray()).toEqual(role.linearColor);
    expect(weather.getActiveTextures()).toHaveLength(0);
    expect(scene.lights).toHaveLength(0);
    set.dispose();
    expect(scene.materials).toHaveLength(0);
  }
  scene.dispose();
  engine.dispose();
});
