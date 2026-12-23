import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { Scene } from "@babylonjs/core/scene";
import { expect, it } from "vitest";
import { applySurfaceFinish } from "../molded-plastic";
import { REFLECTANCE, ShipFinishes, solidFinish } from "./ship-finishes";
import { finishAlpha } from "./ship-palette";

it("still finds the reflectance terms it replaces in Babylon's shaders", () => {
  const require = createRequire(import.meta.url);
  for (const folder of ["Shaders", "ShadersWGSL"]) {
    const code = readFileSync(
      require.resolve(
        `@babylonjs/core/${folder}/ShadersInclude/pbrBlockReflectivity.js`,
      ),
      "utf8",
    );
    for (const term of Object.values(REFLECTANCE))
      expect(
        code.match(new RegExp(term, "g")),
        `${folder} ${term}`,
      ).toHaveLength(1);
  }
  // Babylon puts a line break after replaced text and drops a semicolon that starts a line.
  for (const term of Object.values(REFLECTANCE)) expect(term).toMatch(/;$/);
});

it("shares plain solid surfaces only", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const make = (name: string, family: "metal" | "plastic-dark" | "glass") =>
      applySurfaceFinish(new PBRMaterial(name, scene), family);
    const metal = make("metal~fan0", "metal"),
      wall = make("wall~fan0", "plastic-dark");
    const rows = [
      solidFinish(metal, "metal"),
      solidFinish(wall, "plastic-dark"),
    ];
    expect(rows.every((r) => r !== undefined)).toBe(true);
    expect(rows[0]).not.toBe(rows[1]);
    // The row survives the trip through the vertex colour.
    for (const row of rows)
      expect(Math.round((1 - Math.fround(finishAlpha(row))) * 16)).toBe(row);
    expect(solidFinish(make("pane~yaw", "glass"), "glass")).toBeUndefined();
    expect(solidFinish(make("rotor", "metal"), "metal")).toBeUndefined();
    wall.emissiveColor.r = 1;
    expect(solidFinish(wall, "plastic-dark")).toBeUndefined();
    metal.alpha = 0.5;
    expect(solidFinish(metal, "metal")).toBeUndefined();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it("writes code for both shader languages", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const plugin = new ShipFinishes(new PBRMaterial("solid", scene));
    const glsl = plugin.getCustomCode("vertex", ShaderLanguage.GLSL)!,
      wgsl = plugin.getCustomCode("vertex", ShaderLanguage.WGSL)!;
    expect(glsl.CUSTOM_VERTEX_MAIN_END).toContain("vec4(0.850000,0.340000");
    expect(wgsl.CUSTOM_VERTEX_MAIN_END).toContain("vec4f(0.850000,0.340000");
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
