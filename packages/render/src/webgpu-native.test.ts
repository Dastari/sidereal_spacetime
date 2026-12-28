import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parseSync, types as t } from "@babel/core";
import { expect, it } from "vitest";

// Count construction sites, including cold branches which no single scene exercises.
// A site can compile many variants. webgpu-shaders.test.ts exercises real effects.
it("keeps WebGPU translation confined to the remaining GLSL sites", () => {
  const sites: Record<string, string[]> = {};
  for (const path of readdirSync(import.meta.dirname, { recursive: true })
    .map(String)
    .sort()) {
    if (!/\.tsx?$/.test(path) || path.includes(".test.")) continue;
    const text = readFileSync(join(import.meta.dirname, path), "utf8");
    if (
      !/MaterialPluginBase|ShaderMaterial|EffectWrapper|PostProcess|ParticleSystem|ProceduralTexture|PBRMaterial|StandardMaterial|Layer|Effect|forceGLSL/i.test(
        text,
      )
    )
      continue;
    const source = parseSync(text, {
      configFile: false,
      babelrc: false,
      parserOpts: {
        plugins: [
          "typescript",
          ...(path.endsWith("x") ? ["jsx" as const] : []),
        ],
      },
    })!;
    const aliases = new Map<string, string>();
    for (const entry of source.program.body) {
      if (!t.isImportDeclaration(entry)) continue;
      for (const item of entry.specifiers)
        if (t.isImportSpecifier(item) && t.isIdentifier(item.imported))
          aliases.set(item.local.name, item.imported.name);
    }
    function nameOf(node: t.Node): string {
      if (t.isMemberExpression(node)) return nameOf(node.property);
      return t.isIdentifier(node) ? (aliases.get(node.name) ?? node.name) : "";
    }
    function record(kind: string) {
      (sites[kind] ??= []).push(
        path.replaceAll("\\", "/").replace(/\.tsx?$/, ""),
      );
    }
    t.traverseFast(source, (node) => {
      if (t.isNewExpression(node)) {
        const name = nameOf(node.callee);
        const args = node.arguments;
        if (
          [
            "ShaderMaterial",
            "EffectWrapper",
            "PostProcess",
            "Effect",
            "ProceduralTexture",
            "ParticleSystem",
            "GPUParticleSystem",
          ].includes(name)
        ) {
          const options =
            args[
              name === "ShaderMaterial" ? 3 : name === "PostProcess" ? 2 : 0
            ];
          if (
            !t.isObjectExpression(options) ||
            !options.properties.some(
              (prop) =>
                t.isObjectProperty(prop) &&
                nameOf(prop.key) === "shaderLanguage",
            ) ||
            !text.includes("ShaderLanguage.WGSL")
          )
            record(name);
        }
        if (
          (["PBRMaterial", "StandardMaterial"].includes(name) && args[2]) ||
          (name === "Layer" && args[5])
        )
          record("languageOverride");
      }
      if (
        t.isClass(node) &&
        node.superClass &&
        nameOf(node.superClass) === "MaterialPluginBase" &&
        !node.body.body.some(
          (m) =>
            t.isClassMethod(m) &&
            nameOf(m.key) === "isCompatible" &&
            text.slice(m.start!, m.end!).includes("ShaderLanguage.WGSL"),
        )
      )
        record("glslPlugin");
      if (
        t.isCallExpression(node) &&
        [
          "createEffect",
          "createEffectForParticles",
          "createShaderProgram",
        ].includes(nameOf(node.callee))
      )
        record("directEffect");
      if (
        t.isAssignmentExpression(node) &&
        /^_?forceGLSL$/i.test(nameOf(node.left))
      )
        record("forced");
    });
  }
  expect(sites).toMatchInlineSnapshot(`
    {
      "EffectWrapper": [
        "environment/fog-flow",
        "environment/fog-stream",
      ],
      "PostProcess": [
        "environment/jump-wave-pass",
        "graphics-settings",
        "jump-drive/lens",
        "object-outline",
        "screen-effects/pass",
        "selection-silhouette",
      ],
      "ShaderMaterial": [
        "build-hologram",
        "build-hologram",
        "cargo-preview",
        "character-stage-set",
        "character-stage-set",
        "environment/area-bolt",
        "environment/area-far",
        "environment/area-fog",
        "environment/area-sky",
        "environment/area-wisps",
        "environment/baked-sky",
        "environment/baked-sky",
        "environment/distant-star",
        "environment/fog-stream",
        "environment/hyperspace",
        "environment/index",
        "environment/index",
        "environment/planet-atmosphere",
        "environment/planet-lava-spill",
        "environment/planet-night",
        "environment/planet-sparkles",
        "environment/starfield",
        "environment/stellar-black-hole",
        "environment/stellar-neutron",
        "environment/stellar-ring",
        "environment/stellar-sun",
        "environment/voxel-material",
        "holographic-disc",
        "jump-gate/index",
        "jump-gate/ring",
        "jump-gate/wild",
        "object-outline",
        "orbital-effects",
        "prefab-ship/open-room",
        "prefab-ship/orbital-exhaust",
        "prefab-ship/orbital-lighting",
        "selection-silhouette",
        "sensor-ping/index",
        "station-docking/glow",
        "station-factory/plan",
        "station/glow-cards",
        "station/surround",
        "world-screens/screen-material",
        "world-screens/screen-material",
      ],
      "languageOverride": [
        "environment/ice-material",
        "environment/native-ice-material",
        "environment/native-volcanic-material",
        "prefab-ship/orbital-print-art",
      ],
    }
  `);
}, 30000);
