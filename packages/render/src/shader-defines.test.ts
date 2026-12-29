import { describe, expect, test } from "vitest";
import { every } from "@sidereal/content/test-every";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Process } from "@babylonjs/core/Engines/Processors/shaderProcessor";
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import { WebGL2ShaderProcessor } from "@babylonjs/core/Engines/WebGL/webGL2ShaderProcessors";
import "@babylonjs/core/Shaders/pbr.vertex";
import "@babylonjs/core/Shaders/pbr.fragment";
import "@babylonjs/core/Shaders/default.vertex";
import "@babylonjs/core/Shaders/default.fragment";
import "@babylonjs/core/ShadersWGSL/pbr.vertex";
import "@babylonjs/core/ShadersWGSL/pbr.fragment";
import "@babylonjs/core/ShadersWGSL/default.vertex";
import "@babylonjs/core/ShadersWGSL/default.fragment";
import {
  createDefineCache,
  definesThatMatter,
  pbrWGSLDefines,
  NEVER_READ,
  ONLY_WITH,
} from "./shader-defines";
import { keepShaders } from "./shader-keeping";

const text = (list: string[]) => list.map((d) => `#define ${d}\n`).join("");

/** The text Babylon gives to the graphics card, both stages. */
function shader(name: string, wgsl: boolean, list: string[], lights = 4) {
  const store = wgsl ? ShaderStore.ShadersStoreWGSL : ShaderStore.ShadersStore;
  return ["Vertex", "Pixel"].map((stage) => {
    let out = "";
    Process(
      store[`${name}${stage}Shader`],
      {
        defines: list.map((d) => `#define ${d}`),
        indexParameters: { maxSimultaneousLights: lights },
        isFragment: stage === "Pixel",
        shouldUseHighPrecisionShader: true,
        supportsUniformBuffers: true,
        shadersRepository: "",
        includesShadersStore: wgsl
          ? ShaderStore.IncludesShadersStoreWGSL
          : ShaderStore.IncludesShadersStore,
        version: "300",
        platformName: "WEBGL2",
        processor: wgsl ? { shaderLanguage: 1 } : new WebGL2ShaderProcessor(),
        processingContext: null,
        isNDCHalfZRange: false,
        useReverseDepthBuffer: false,
      } as never,
      (done) => (out = done),
    );
    expect(out.length).toBeGreaterThan(500);
    return out;
  });
}

const PLAIN = ["UV1", "DIFFUSE", "ALBEDO", "INSTANCES", "THIN_INSTANCES"];
const BUILDS = [
  PLAIN,
  [...PLAIN, "ALPHABLEND", "EMISSIVE", "OPACITY", "VERTEXCOLOR", "BONETEXTURE"],
  [
    ...PLAIN,
    "NORMAL",
    "TANGENT",
    "BUMP",
    "BENTNORMAL",
    "LIGHT0",
    "DIRLIGHT0",
    "SHADOWS",
    "SHADOW0",
  ],
];

describe.each([
  ["pbr", false],
  ["default", false],
  ["pbr", true],
  ["default", true],
] as const)("%s, WGSL %s", (name, wgsl) => {
  test("a define changes nothing without the one it goes with", () =>
    every(Object.entries(ONLY_WITH), (setting, needed) => {
      for (const build of BUILDS) {
        if (build.includes(needed)) continue;
        expect(shader(name, wgsl, [...build, setting])).toEqual(
          shader(name, wgsl, build),
        );
      }
    }));
  test("the order of the settings changes nothing", () => {
    for (const build of BUILDS)
      expect(shader(name, wgsl, [...build].reverse())).toEqual(
        shader(name, wgsl, build),
      );
  });
  test("room for more lights changes nothing", () => {
    for (const build of BUILDS)
      expect(shader(name, wgsl, [...build, `${NEVER_READ} 8`], 8)).toEqual(
        shader(name, wgsl, build),
      );
  });
});

test("only settings that change nothing are left out", () => {
  const list = [
    "PBR",
    "NONUNIFORMSCALING",
    "MAXLIGHTCOUNT 8",
    "VERTEX_PULLING_INDEX_BUFFER_32BITS",
    "UV1",
  ];
  expect(definesThatMatter(text(list))).toBe(text(["PBR", "UV1"]));
  const needed = [...list, "NORMAL", "LIGHT0", "USE_VERTEX_PULLING"];
  expect(definesThatMatter(text(needed))).toBe(
    text(needed.filter((name) => !name.startsWith(NEVER_READ)).sort()),
  );
  // Another name that only begins the same is no reason to keep a setting.
  expect(definesThatMatter(text(["NORMALXYSCALE", "NONUNIFORMSCALING"]))).toBe(
    text(["NORMALXYSCALE"]),
  );
  const long = "#define B vec3(1.0,\n2.0, 3.0)\n#define A\n";
  expect(definesThatMatter(long)).toBe(long);
  expect(definesThatMatter("#define UV1\n#define NONUNIFORMSCALING")).toBe(
    "#define UV1\n",
  );
});

test("two meshes that differ in nothing the shader reads share one", () => {
  const engine = new NullEngine();
  keepShaders(engine);
  const build = (defines: string) =>
    engine.createEffect(
      { vertexSource: "void main(){}", fragmentSource: "void main(){}" },
      {
        attributes: [],
        uniformsNames: [],
        uniformBuffersNames: [],
        samplers: [],
        defines,
      } as never,
      engine,
    );
  const small = build(text(["UV1"]));
  expect(build(text(["UV1", "VERTEX_PULLING_INDEX_BUFFER_32BITS"]))).toBe(
    small,
  );
  const lit = build(text(["UV1", "NORMAL"]));
  expect(lit).not.toBe(small);
  expect(build(text(["NORMAL", "UV1"]))).toBe(lit);
  engine.dispose();
});

test("repeated raw defines are sorted once, including empty results, until evicted", () => {
  const calls: string[] = [];
  const normalize = createDefineCache((key) => {
    calls.push(key);
    return definesThatMatter(key);
  }, 2);
  const blank = text(["MAXLIGHTCOUNT 8"]),
    a = text(["UV1", "PBR"]),
    b = text(["UV1", "PBR", "NORMAL"]);
  expect(normalize(blank)).toBe("");
  expect(normalize(blank)).toBe("");
  expect(normalize(a)).toBe(text(["PBR", "UV1"]));
  expect(normalize(a)).toBe(text(["PBR", "UV1"]));
  expect(normalize(b)).toBe(text(["NORMAL", "PBR", "UV1"]));
  expect(normalize(blank)).toBe("");
  expect(calls).toEqual([blank, a, b, blank]);
});

test("only opaque PBR WGSL shares the over-alpha switches", () => {
  const over = ["SPECULAROVERALPHA", "RADIANCEOVERALPHA"];
  const lit = [
    "PBR",
    "NORMAL",
    "SPECULARTERM",
    "REFLECTION",
    "LIGHT0",
    "DIRLIGHT0",
  ];
  for (const list of [lit, [...lit, "ALPHATEST"]]) {
    expect(shader("pbr", true, [...list, ...over])).toEqual(
      shader("pbr", true, list),
    );
    expect(pbrWGSLDefines(text([...list, ...over]))).toBe(
      pbrWGSLDefines(text(list)),
    );
    expect(definesThatMatter(text([...list, ...over]))).not.toBe(
      definesThatMatter(text(list)),
    );
  }
  const blend = [...lit, "ALPHABLEND"];
  expect(shader("pbr", true, [...blend, ...over])).not.toEqual(
    shader("pbr", true, blend),
  );
  expect(pbrWGSLDefines(text([...blend, ...over]))).toBe(
    definesThatMatter(text([...blend, ...over])),
  );
});
