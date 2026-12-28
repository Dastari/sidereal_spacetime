import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parseSync, types as t } from "@babel/core";
import { expect, it } from "vitest";

// Count construction sites, including cold branches which no single scene exercises.
// A site can compile many variants. webgpu-shaders.test.ts exercises real effects.
it("keeps WebGPU translation confined to the remaining GLSL sites", () => {
  const sites: Record<string, string[]> = {};
  // The canvas UI can submit its own effects, independently of the world renderer.
  const roots = [
    "",
    "../../canvas-ui/src",
    "../../../apps/client/src",
    "../../../apps/dashboard/src",
  ];
  const paths = roots.flatMap((root) =>
    readdirSync(join(import.meta.dirname, root), { recursive: true }).map(
      (file) => join(root, String(file)),
    ),
  );
  for (const path of paths.sort()) {
    if (!/\.tsx?$/.test(path) || path.includes(".test.")) continue;
    const text = readFileSync(join(import.meta.dirname, path), "utf8");
    if (
      !/MaterialPluginBase|ShaderMaterial|EffectWrapper|PostProcess|ParticleSystem|ProceduralTexture|PBRMaterial|StandardMaterial|\bLayer\b|\bEffect\b|createEffect|createShaderProgram|forceGLSL/i.test(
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
    function nativeOption(node: t.Node | undefined) {
      if (!t.isObjectExpression(node)) return false;
      return node.properties.some((prop) => {
        if (!t.isObjectProperty(prop) || nameOf(prop.key) !== "shaderLanguage")
          return false;
        const value = prop.shorthand
          ? text
          : text.slice(prop.value.start!, prop.value.end!);
        return value.includes("ShaderLanguage.WGSL");
      });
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
          if (!nativeOption(options)) record(name);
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
        ].includes(nameOf(node.callee)) &&
        !(
          nameOf(node.callee) === "createEffect" &&
          nativeOption(node.arguments[1])
        )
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
      "languageOverride": [
        "environment/ice-material",
        "environment/native-ice-material",
        "environment/native-volcanic-material",
        "prefab-ship/orbital-print-art",
      ],
    }
  `);
}, 30000);
