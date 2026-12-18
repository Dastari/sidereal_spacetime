import { bakeHull } from "./distant-hull";
import "@babylonjs/core/Meshes/instancedMesh";
import { expect, it, vi } from "vitest";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { joinPaint, type PaintBatch } from "./distant-hull";
import { helmDetail } from "./helm-detail";
import { configureStructuralDetail } from "./structural-detail";

it("swaps only rigid painted flight structure after bake and shader readiness, then restores it", async () => {
  const jobs: Job[] = [];
  class Job {
    terminate = vi.fn();
    onmessage?: (event: { data: unknown }) => void;
    parts: PaintBatch[] = [];
    postMessage(parts: PaintBatch[]) {
      this.parts = parts;
      jobs.push(this);
    }
  }
  vi.stubGlobal("Worker", Job);
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    const root = new TransformNode("ship", scene);
    const bank = new TransformNode(
      "authored-template:fed.s.wren:flight",
      scene,
    );
    bank.parent = root;
    function create(name: string) {
      const m = CreateBox(name, { size: 1 }, scene);
      m.parent = bank;
      m.material = new PBRMaterial("paint", scene);
      m.metadata = {
        role: "hull",
        paintSpans: [{}],
        authoredStudy: { placementRanges: [{ piece: "hull.straight.a" }] },
      };
      m.hasVertexAlpha = false;
      m.setVerticesData(
        "color",
        new Float32Array(4 * m.getTotalVertices()).fill(1),
      );
      const indices = new Uint32Array(30000);
      indices.set(m.getIndices()!);
      m.setIndices(indices);
      return m;
    }
    const a = create("a"),
      b = create("b"),
      joint = create("joint"),
      glass = create("glass");
    b.metadata.authoredStudy.placementRanges[0].piece = "dorsal.armor";
    const grain = new Texture(null, scene);
    grain.name = "Orbital/pigment";
    (b.material as PBRMaterial).albedoTexture = grain;
    (create("texturedHull").material as PBRMaterial).albedoTexture = grain;
    joint.metadata.orbitalJoint = true;
    glass.material!.alpha = 0.6;
    const register = vi.fn();
    expect(helmDetail(root, register)).toBeUndefined();
    configureStructuralDetail(scene);
    const detail = helmDetail(root, register)!;
    expect(detail.update(200)).toBe(false);
    await Promise.resolve();
    expect(jobs[0].parts).toHaveLength(2);
    const surface = joinPaint(jobs[0].parts);
    expect(surface.indices[30000]).toBe(
      a.getTotalVertices() + b.getIndices()![0],
    );
    const data = bakeHull(surface);
    expect(data).toBeDefined();
    jobs[0].onmessage!({ data });
    expect(register).toHaveBeenCalledOnce();
    const mesh = scene.meshes.find((m) => m.metadata.helmDetail)!;
    const ready = vi.spyOn(mesh, "isReady").mockReturnValue(false);
    expect(detail.update(200)).toBe(false);
    expect(a.isEnabled()).toBe(true);
    ready.mockReturnValue(true);
    expect(detail.update(200)).toBe(true);
    expect([a, b, joint, glass, mesh].map((m) => m.isEnabled())).toEqual([
      false,
      false,
      true,
      true,
      true,
    ]);
    expect(detail.update(300)).toBe(false);
    expect(detail.update(Infinity)).toBe(true);
    expect(detail.update(300)).toBe(false);
    expect(mesh.isEnabled()).toBe(false);
    expect(a.isEnabled()).toBe(true);
    detail.update(200);
    detail.dispose();
    expect(a.isEnabled()).toBe(true);
    expect(mesh.isDisposed()).toBe(true);
    expect(jobs).toHaveLength(1);
    const cancel = helmDetail(root, register)!;
    cancel.update(200);
    cancel.dispose();
    await Promise.resolve();
    expect(jobs).toHaveLength(1);
  } finally {
    engine.dispose();
    vi.unstubAllGlobals();
  }
});
