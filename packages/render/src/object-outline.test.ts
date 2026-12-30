import { afterEach, describe, expect, it, vi } from "vitest";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Bone } from "@babylonjs/core/Bones/bone";
import { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { Scene } from "@babylonjs/core/scene";
import { createObjectOutline } from "./object-outline";
import {
  createWebGPUShaderHarness,
  describeShaderFailure,
  type WebGPUShaderHarness,
} from "./webgpu-shader-harness";

function addVertexColor(mesh: ReturnType<typeof CreateBox>) {
  mesh.setVerticesData(
    "color",
    new Float32Array(mesh.getTotalVertices() * 4).fill(1),
  );
  return mesh;
}

function addSkeleton(scene: Scene, mesh: ReturnType<typeof CreateBox>) {
  const vertices = mesh.getTotalVertices();
  const skeleton = new Skeleton(`${mesh.name}-rig`, `${mesh.name}-rig`, scene);
  new Bone("root", skeleton, null, Matrix.Identity());
  mesh.skeleton = skeleton;
  mesh.setVerticesData("matricesIndices", new Float32Array(vertices * 4));
  mesh.setVerticesData(
    "matricesWeights",
    Float32Array.from({ length: vertices * 4 }, (_, i) => +(i % 4 === 0)),
  );
  skeleton.prepare(true);
  return mesh;
}

describe("object outline shader sharing", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shares one effect across selected, cover, plain and coloured meshes while keeping distinct mask values", () => {
    const engine = new NullEngine();
    engine.getCaps().instancedArrays = true;
    const scene = new Scene(engine);
    new ArcRotateCamera("cam", 0.4, 1, 12, Vector3.Zero(), scene);
    const outline = createObjectOutline(scene);

    const selected = scene.getMaterialByName(
      "object-outline-selected",
    ) as ShaderMaterial;
    const cover = scene.getMaterialByName(
      "object-outline-cover",
    ) as ShaderMaterial;
    expect(selected).toBeTruthy();
    expect(cover).toBeTruthy();

    const plain = CreateBox("plain", {}, scene);
    const colored = addVertexColor(CreateBox("colored", {}, scene));
    const thinColored = CreateBox("thin-colored", {}, scene);
    thinColored.thinInstanceAdd(Matrix.Identity());
    thinColored.thinInstanceSetBuffer(
      "instanceColor",
      new Float32Array([1, 1, 1, 1]),
      4,
    );

    // Guard: confirm Babylon still injects VERTEXCOLOR / INSTANCESCOLOR on a
    // plain ShaderMaterial so our customShaderNameResolve strip remains real.
    const unstripped = new ShaderMaterial(
      "unstripped-check",
      scene,
      "objectOutlineMask",
      {
        attributes: ["position"],
        uniforms: ["world", "viewProjection", "nearer", "maskValue"],
      },
    );
    expect(
      unstripped.isReadyForSubMesh(colored, colored.subMeshes[0]!, false),
    ).toBe(true);
    expect(colored.subMeshes[0]!.effect?.defines).toContain(
      "#define VERTEXCOLOR",
    );
    expect(
      unstripped.isReadyForSubMesh(
        thinColored,
        thinColored.subMeshes[0]!,
        true,
      ),
    ).toBe(true);
    expect(thinColored.subMeshes[0]!.effect?.defines).toContain(
      "#define INSTANCESCOLOR",
    );
    colored.subMeshes[0]!.setEffect(null);
    thinColored.subMeshes[0]!.setEffect(null);
    unstripped.dispose();

    expect(selected.isReadyForSubMesh(plain, plain.subMeshes[0]!, false)).toBe(
      true,
    );
    const staticEffect = plain.subMeshes[0]!.effect;
    expect(staticEffect).toBeTruthy();
    expect(staticEffect!.defines).not.toContain("VERTEXCOLOR");
    expect(staticEffect!.getAttributesNames()).not.toContain("color");

    for (const [mat, mesh] of [
      [cover, plain],
      [selected, colored],
      [cover, colored],
    ] as const) {
      const sub = mesh.subMeshes[0]!;
      sub.setEffect(null);
      expect(mat.isReadyForSubMesh(mesh, sub, false)).toBe(true);
      expect(sub.effect).toBe(staticEffect);
      expect(sub.effect!.defines).not.toContain("VERTEXCOLOR");
    }

    // Thin-instanced meshes with instance colours also strip INSTANCESCOLOR.
    const thinSub = thinColored.subMeshes[0]!;
    expect(selected.isReadyForSubMesh(thinColored, thinSub, true)).toBe(true);
    const thinEffect = thinSub.effect;
    expect(thinEffect).toBeTruthy();
    expect(thinEffect!.defines).toContain("THIN_INSTANCES");
    expect(thinEffect!.defines).not.toContain("INSTANCESCOLOR");
    expect(thinEffect!.getAttributesNames()).not.toContain("instanceColor");
    thinSub.setEffect(null);
    expect(cover.isReadyForSubMesh(thinColored, thinSub, true)).toBe(true);
    expect(thinSub.effect).toBe(thinEffect);

    // Distinct mask values remain on the two ShaderMaterial instances.
    const selectedFloats = (
      selected as unknown as { _floats: Record<string, number> }
    )._floats;
    const coverFloats = (
      cover as unknown as { _floats: Record<string, number> }
    )._floats;
    expect(selectedFloats.maskValue).toBe(1);
    expect(coverFloats.maskValue).toBe(0);

    outline.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("shares one skinned effect across selected, cover, plain and coloured people", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    new ArcRotateCamera("cam", 0.4, 1, 12, Vector3.Zero(), scene);
    const outline = createObjectOutline(scene);

    const selected = scene.getMaterialByName(
      "object-outline-selected",
    ) as ShaderMaterial;
    const cover = scene.getMaterialByName(
      "object-outline-cover",
    ) as ShaderMaterial;

    const plainBody = addSkeleton(scene, CreateBox("plain-body", {}, scene));
    const coloredBody = addVertexColor(
      addSkeleton(scene, CreateBox("colored-body", {}, scene)),
    );

    expect(
      selected.isReadyForSubMesh(plainBody, plainBody.subMeshes[0]!, false),
    ).toBe(true);
    const skinnedEffect = plainBody.subMeshes[0]!.effect;
    expect(skinnedEffect).toBeTruthy();
    expect(skinnedEffect!.defines).toContain("NUM_BONE_INFLUENCERS 4");
    expect(skinnedEffect!.defines).not.toContain("VERTEXCOLOR");

    for (const [mat, mesh] of [
      [cover, plainBody],
      [selected, coloredBody],
      [cover, coloredBody],
    ] as const) {
      const sub = mesh.subMeshes[0]!;
      sub.setEffect(null);
      expect(mat.isReadyForSubMesh(mesh, sub, false)).toBe(true);
      expect(sub.effect).toBe(skinnedEffect);
    }

    outline.dispose();
    scene.dispose();
    engine.dispose();
  });

  it.each([false, true])(
    "compiles only one shared mask shader across all 4 static outline combinations (native WGSL=%s)",
    async (native) => {
      vi.stubGlobal("location", { search: native ? "?wgsl=1" : "?wgsl=0" });
      const harness: WebGPUShaderHarness = await createWebGPUShaderHarness();
      const scene = new Scene(harness.engine);
      new ArcRotateCamera("cam", 0.4, 1, 12, Vector3.Zero(), scene);
      const beforeFailures = harness.failures.length;
      const outline = createObjectOutline(scene);
      const maskModules = () =>
        harness.modules.filter(
          (code) => code.includes("nearer") || code.includes("maskValue"),
        );
      try {
        const selected = scene.getMaterialByName(
          "object-outline-selected",
        ) as ShaderMaterial;
        const cover = scene.getMaterialByName(
          "object-outline-cover",
        ) as ShaderMaterial;
        const plain = CreateBox("plain", {}, scene);
        const colored = addVertexColor(CreateBox("colored", {}, scene));

        const plainSub = plain.subMeshes[0]!;
        await expect
          .poll(() => selected.isReadyForSubMesh(plain, plainSub, false), {
            timeout: 20_000,
          })
          .toBe(true);
        const sharedEffect = plainSub.effect;
        expect(sharedEffect).toBeTruthy();
        // 1 vertex + 1 fragment stage for the shared mask shader.
        expect(maskModules().length).toBe(2);

        // Cover, coloured selected, and coloured cover reuse the exact same
        // compiled Effect and trigger zero additional WebGPU shader modules.
        for (const [mat, mesh] of [
          [cover, plain],
          [selected, colored],
          [cover, colored],
        ] as const) {
          const sub = mesh.subMeshes[0]!;
          sub.setEffect(null);
          expect(mat.isReadyForSubMesh(mesh, sub, false)).toBe(true);
          expect(sub.effect).toBe(sharedEffect);
        }
        expect(maskModules().length).toBe(2);

        const newFailures = harness.failures.slice(beforeFailures);
        expect(newFailures.map(describeShaderFailure).join("\n")).toBe("");
      } finally {
        outline.dispose();
        scene.dispose();
        harness.dispose();
      }
    },
    30_000,
  );
});
