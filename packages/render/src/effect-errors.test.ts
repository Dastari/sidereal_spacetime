import { afterEach, expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Effect } from "@babylonjs/core/Materials/effect";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import { Scene } from "@babylonjs/core/scene";
import { Logger } from "@babylonjs/core/Misc/logger";
import { createRenderDiagnostics } from "./diagnostics";
import {
  createEffectErrorTracker,
  getSceneEffectErrorTracker,
  redactEffectName,
  redactEffectText,
  sanitizeEffectErrorSnapshot,
} from "./effect-errors";
import { createWebGPUShaderHarness } from "./webgpu-shader-harness";

const disposables: Array<() => void> = [];
afterEach(() => {
  for (const dispose of disposables.splice(0).reverse()) dispose();
  vi.restoreAllMocks();
});

test("captures real Babylon 9.40 WebGPU WGSL compilation errors into diagnostics and frame profile without suppressing existing handlers", async () => {
  vi.spyOn(Logger, "Error").mockImplementation(() => {});
  const harness = await createWebGPUShaderHarness({
    getCompilationInfo: (code) => {
      if (code.includes("bad_symbol")) {
        return {
          messages: [
            {
              type: "error",
              lineNum: 3,
              linePos: 12,
              message:
                "unresolved identifier 'bad_symbol' at https://auth.dastari.net/realms/dastari?token=supersecret Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.sig /root/private/shader.wgsl 550e8400-e29b-41d4-a716-446655440000",
            },
          ],
        };
      }
      return { messages: [] };
    },
  });
  disposables.push(() => harness.dispose());

  const scene = new Scene(harness.engine);
  disposables.push(() => scene.dispose());

  let now = 1000;
  const diagnostics = createRenderDiagnostics(scene, {
    effectErrors: { now: () => now },
  });
  disposables.push(() => diagnostics.dispose());

  // Existing handlers on both engine and effect must continue to fire unsuppressed.
  const siblingEngineErrors: string[] = [];
  const siblingObserver = harness.engine.onEffectErrorObservable.add(
    ({ errors }) => siblingEngineErrors.push(errors),
  );
  disposables.push(() =>
    harness.engine.onEffectErrorObservable.remove(siblingObserver),
  );

  const effectCallbackErrors: string[] = [];
  const effectObservableHits: Effect[] = [];

  ShaderStore.ShadersStoreWGSL["siderealBrokenDiagVertexShader"] = [
    "@vertex fn main() -> @builtin(position) vec4<f32> {",
    "  return vec4<f32>(0.0, 0.0, 0.0, 1.0);",
    "}",
  ].join("\n");
  ShaderStore.ShadersStoreWGSL["siderealBrokenDiagFragmentShader"] = [
    "// SIDEREAL_BROKEN_WGSL_MARKER",
    "@fragment fn main() -> @location(0) vec4<f32> {",
    "  let secret_line_should_not_leak = 1.0;",
    "  return vec4<f32>(bad_symbol, 0.0, 0.0, 1.0);",
    "}",
  ].join("\n");
  disposables.push(() => {
    delete ShaderStore.ShadersStoreWGSL["siderealBrokenDiagVertexShader"];
    delete ShaderStore.ShadersStoreWGSL["siderealBrokenDiagFragmentShader"];
  });

  const effect = harness.engine.createEffect(
    { vertex: "siderealBrokenDiag", fragment: "siderealBrokenDiag" },
    {
      attributes: [],
      uniformsNames: [],
      samplers: [],
      defines: "",
      fallbacks: null,
      onCompiled: null,
      shaderLanguage: ShaderLanguage.WGSL,
      onError: (_e, errors) => {
        effectCallbackErrors.push(errors);
      },
    },
    harness.engine,
  );
  effect.onErrorObservable.add((e) => effectObservableHits.push(e));

  await vi.waitFor(() => {
    expect(diagnostics.effectErrors().total).toBeGreaterThanOrEqual(1);
  });

  // Existing handlers were NOT suppressed.
  expect(siblingEngineErrors.length).toBeGreaterThanOrEqual(1);
  expect(effectCallbackErrors.length).toBeGreaterThanOrEqual(1);
  expect(effectObservableHits.length).toBeGreaterThanOrEqual(1);

  const snap = diagnostics.effectErrors();
  expect(snap.total).toBe(1);
  expect(snap.unique).toBe(1);
  expect(snap.wgslTotal).toBe(1);
  expect(snap.dropped).toBe(0);
  expect(snap.recent).toHaveLength(1);
  expect(snap.recent[0]).toMatchObject({
    name: "siderealBrokenDiag",
    shaderLanguage: "wgsl",
    stage: "fragment",
    wgsl: true,
    line: 3,
    column: 12,
    count: 1,
    firstAtMs: 1000,
    lastAtMs: 1000,
  });

  // Sensitive data and raw shader source lines are redacted.
  const exported = JSON.stringify(snap);
  expect(exported).not.toContain("supersecret");
  expect(exported).not.toContain("auth.dastari.net");
  expect(exported).not.toContain("eyJhbGci");
  expect(exported).not.toContain("/root/private/shader.wgsl");
  expect(exported).not.toContain("550e8400-e29b-41d4-a716-446655440000");
  expect(exported).not.toContain("bad_symbol, 0.0");

  // Also flows into RenderDiagnostics snapshot (F3) and sidereal.render-profile.v1.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  disposables.push(() => vi.useRealTimers());
  diagnostics.read(true);
  scene.onAfterRenderObservable.notifyObservers(scene);
  const readSnap = diagnostics.read(true)!;
  expect(readSnap.effectErrors).toEqual(snap);

  const controls = diagnostics.controls(diagnostics.latest);
  controls.start();
  vi.advanceTimersByTime(10_000);
  const report = JSON.parse(controls.json()!);
  expect(report.schema).toBe("sidereal.render-profile.v1");
  expect(report.effectErrors).toEqual(snap);
  expect(report.start.effectErrors).toEqual(snap);
  expect(report.end.effectErrors).toEqual(snap);
});

test("classifies GLSL-to-WGSL compilation failures on real Babylon 9.40 WebGPUEngine as wgsl errors with glsl source language", async () => {
  vi.spyOn(Logger, "Error").mockImplementation(() => {});
  const harness = await createWebGPUShaderHarness({
    getCompilationInfo: (code) => {
      if (code.includes("fragColor") || code.includes("@fragment")) {
        return {
          messages: [
            {
              type: "error",
              lineNum: 11,
              linePos: 5,
              message: "WGSL validation failed for translated fragment shader",
            },
          ],
        };
      }
      return { messages: [] };
    },
  });
  disposables.push(() => harness.dispose());

  const scene = new Scene(harness.engine);
  disposables.push(() => scene.dispose());

  const diagnostics = createRenderDiagnostics(scene);
  disposables.push(() => diagnostics.dispose());

  ShaderStore.ShadersStore["siderealGlslWebgpuDiagVertexShader"] = [
    "precision highp float;",
    "attribute vec3 position;",
    "void main() { gl_Position = vec4(position, 1.0); }",
  ].join("\n");
  ShaderStore.ShadersStore["siderealGlslWebgpuDiagFragmentShader"] = [
    "precision highp float;",
    "void main() { gl_FragColor = vec4(1.0, 0.0, 0.0, 1.0); }",
  ].join("\n");
  disposables.push(() => {
    delete ShaderStore.ShadersStore["siderealGlslWebgpuDiagVertexShader"];
    delete ShaderStore.ShadersStore["siderealGlslWebgpuDiagFragmentShader"];
  });

  harness.engine.createEffect(
    {
      vertex: "siderealGlslWebgpuDiag",
      fragment: "siderealGlslWebgpuDiag",
    },
    {
      attributes: ["position"],
      uniformsNames: [],
      samplers: [],
      defines: "",
      fallbacks: null,
      onCompiled: null,
      onError: null,
    },
    harness.engine,
  );

  await vi.waitFor(() => {
    expect(diagnostics.effectErrors().total).toBeGreaterThanOrEqual(1);
  });

  const snap = diagnostics.effectErrors();
  expect(snap.wgslTotal).toBe(1);
  expect(snap.recent[0]).toMatchObject({
    name: "siderealGlslWebgpuDiag",
    shaderLanguage: "glsl",
    stage: "fragment",
    wgsl: true,
    line: 11,
    column: 5,
  });
});

test("redacts URLs, query strings, credentials, UUIDs, file paths, emails, stack frames and inline shader sources", () => {
  expect(
    redactEffectName({
      vertexSource: "void main() { /* secret */ }",
      fragmentSource: "void main() { gl_FragColor = vec4(1.0); }",
    }),
  ).toBe("inline");
  expect(redactEffectName("line1\nline2")).toBe("inline");
  expect(
    redactEffectName({
      vertex: "customV",
      fragment: "customF",
    }),
  ).toBe("customV/customF");
  expect(
    redactEffectName({
      spectorName: "myPass?token=abc123",
      vertexSource: "inline",
      fragmentSource: "inline",
    }),
  ).not.toContain("abc123");

  const raw = [
    "FRAGMENT SHADER ERROR: 0:19: failed loading https://sidereal.example/shaders/pbr.fx?session=topsecret#frag",
    "Authorization: Bearer abcdef123456 password=hunter2 user@example.com",
    "Account 123e4567-e89b-12d3-a456-426614174000 at /Users/alice/sidereal/shader.glsl and C:\\Users\\alice\\shader.wgsl",
    "Offending line [19] in fragment code: vec4 leak_source_token = vec4(1.0);",
    "    at compileShader (https://sidereal.example/assets/index.js:42:9)",
    "    at Object.render (/root/sidereal_spacetime/packages/render/src/index.ts:123:4)",
  ].join("\n");

  const cleaned = redactEffectText(raw, 400);
  expect(cleaned).not.toContain("topsecret");
  expect(cleaned).not.toContain("sidereal.example");
  expect(cleaned).not.toContain("abcdef123456");
  expect(cleaned).not.toContain("hunter2");
  expect(cleaned).not.toContain("user@example.com");
  expect(cleaned).not.toContain("123e4567-e89b-12d3-a456-426614174000");
  expect(cleaned).not.toContain("/Users/alice");
  expect(cleaned).not.toContain("C:\\Users\\alice");
  expect(cleaned).not.toContain("leak_source_token");
  expect(cleaned).not.toContain("compileShader");
  expect(cleaned).toContain("FRAGMENT SHADER ERROR: 0:19:");
  expect(cleaned).toContain("Offending line [19] in fragment code");

  // Strict length bound.
  expect(redactEffectText("x".repeat(1000)).length).toBeLessThanOrEqual(240);

  // Whitelist sanitizer strips unknown properties attached to snapshot objects.
  const sanitized = sanitizeEffectErrorSnapshot({
    total: 1,
    unique: 1,
    wgslTotal: 0,
    dropped: 0,
    secretField: "private",
    recent: [
      {
        name: "pbr",
        shaderLanguage: "glsl",
        stage: "vertex",
        wgsl: false,
        message: "VERTEX SHADER ERROR: 0:3: syntax",
        count: 1,
        firstAtMs: 10,
        lastAtMs: 10,
        extraSecret: "private",
      },
    ],
  } as never);
  expect(JSON.stringify(sanitized)).not.toContain("private");
});

test("deduplicates repeated errors, bounds history with LRU eviction, and captures while F3 is closed", () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  disposables.push(
    () => engine.dispose(),
    () => scene.dispose(),
  );

  let now = 100;
  const diagnostics = createRenderDiagnostics(scene, {
    effectErrors: { maxEntries: 3, now: () => now },
  });
  disposables.push(() => diagnostics.dispose());

  // F3 is closed (`read(false)`), errors are still captured with zero per-frame instrumentation.
  expect(diagnostics.read(false)).toBeUndefined();

  const emit = (name: string, errors: string, lang = ShaderLanguage.GLSL) => {
    engine.onEffectErrorObservable.notifyObservers({
      effect: { name, shaderLanguage: lang } as unknown as Effect,
      errors,
    });
  };

  emit("alpha", "VERTEX SHADER ERROR: 0:10: err-a");
  now = 150;
  emit("alpha", "VERTEX SHADER ERROR: 0:10: err-a");
  now = 200;
  emit("beta", "FRAGMENT SHADER ERROR: 0:20: err-b");
  now = 250;
  emit("gamma", "FRAGMENT SHADER ERROR: 0:30: err-c");
  // Touch alpha again so beta becomes the least-recently-seen entry.
  now = 300;
  emit("alpha", "VERTEX SHADER ERROR: 0:10: err-a");
  now = 350;
  emit("delta", "FRAGMENT SHADER ERROR: 8:2: wgsl err", ShaderLanguage.WGSL);

  const snap = diagnostics.effectErrors();
  expect(snap.total).toBe(6);
  expect(snap.unique).toBe(4);
  expect(snap.wgslTotal).toBe(1);
  expect(snap.dropped).toBe(1);
  expect(snap.recent).toHaveLength(3);
  // beta was evicted; gamma, alpha (refreshed), delta remain in recency order.
  expect(snap.recent.map((e) => e.name)).toEqual(["gamma", "alpha", "delta"]);
  expect(snap.recent.find((e) => e.name === "alpha")).toMatchObject({
    count: 3,
    firstAtMs: 100,
    lastAtMs: 300,
    line: 10,
  });
  expect(snap.recent.find((e) => e.name === "delta")).toMatchObject({
    wgsl: true,
    shaderLanguage: "wgsl",
    line: 8,
    column: 2,
  });
});

test("cleans up engine observers on dispose and on direct scene disposal without disturbing sibling observers", () => {
  const engine = new NullEngine();
  disposables.push(() => engine.dispose());

  const externalHits: string[] = [];
  const external = engine.onEffectErrorObservable.add(({ errors }) =>
    externalHits.push(errors),
  );
  const baseline = engine.onEffectErrorObservable.observers.length;

  // 1. Explicit tracker.dispose() cleans up both engine and scene observers.
  const scene1 = new Scene(engine);
  const scene1DisposeBaseline = scene1.onDisposeObservable.observers.length;
  const tracker1 = createEffectErrorTracker(scene1);
  expect(getSceneEffectErrorTracker(scene1)).toBe(tracker1);
  expect(engine.onEffectErrorObservable.observers.length).toBe(baseline + 1);

  tracker1.dispose();
  tracker1.dispose(); // idempotent
  expect(getSceneEffectErrorTracker(scene1)).toBeUndefined();
  expect(
    engine.onEffectErrorObservable.observers.filter(
      (o) => !o._willBeUnregistered,
    ).length,
  ).toBe(baseline);
  expect(
    scene1.onDisposeObservable.observers.filter((o) => !o._willBeUnregistered)
      .length,
  ).toBe(scene1DisposeBaseline);
  scene1.dispose();

  // 2. Disposing scene directly also releases engine observer.
  const scene2 = new Scene(engine);
  const tracker2 = createEffectErrorTracker(scene2);
  expect(
    engine.onEffectErrorObservable.observers.filter(
      (o) => !o._willBeUnregistered,
    ).length,
  ).toBe(baseline + 1);
  scene2.dispose();
  expect(
    engine.onEffectErrorObservable.observers.filter(
      (o) => !o._willBeUnregistered,
    ).length,
  ).toBe(baseline);
  expect(getSceneEffectErrorTracker(scene2)).toBeUndefined();

  // Sibling observer still fires after both trackers are gone.
  engine.onEffectErrorObservable.notifyObservers({
    effect: { name: "post-cleanup" } as unknown as Effect,
    errors: "still delivered",
  });
  expect(externalHits).toEqual(["still delivered"]);
  expect(tracker2.snapshot().total).toBe(0);
  engine.onEffectErrorObservable.remove(external);
});
