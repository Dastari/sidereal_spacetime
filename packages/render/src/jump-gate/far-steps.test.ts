import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { Scene } from "@babylonjs/core/scene";
import { MeshoptSimplifier } from "meshoptimizer/simplifier";
import { expect, it, vi } from "vitest";
import { shaderBudget } from "../shader-budget";
import { gateLists, type GateLists, type GatePoints } from "./far-lists";
import { addFarSteps, showStep } from "./far-steps";

it("keeps live gate copies intact through a view change, worker failure and disposal", async () => {
  await MeshoptSimplifier.ready;
  const engine = new NullEngine(),
    scene = new Scene(engine),
    budget = shaderBudget(scene);
  const gate = () => {
    const mesh = CreateSphere("gate", { segments: 12 }, scene),
      count = mesh.getTotalVertices();
    mesh.setVerticesData("color", new Float32Array(count * 4).fill(1));
    mesh.setVerticesData("uv2", new Float32Array(count * 2));
    return mesh;
  };
  const jobs: Job[] = [];
  class Job {
    points!: GatePoints;
    onmessage!: (m: { data: GateLists }) => void;
    onerror!: () => void;
    terminate = vi.fn();
    postMessage(points: GatePoints) {
      this.points = structuredClone(points);
      jobs.push(this);
    }
  }
  vi.stubGlobal("Worker", Job);
  const tick = () => new Promise<void>((resolve) => setTimeout(resolve));
  try {
    const mesh = gate(),
      copy = mesh.clone("copy"),
      near = mesh.getTotalIndices();
    budget.hold(true, false);
    const asked = addFarSteps(mesh, tick);
    await tick();
    expect(jobs).toHaveLength(0);
    budget.hold(false, false);
    await tick();
    const active = jobs[0]!;
    const data = await gateLists(MeshoptSimplifier, active.points);
    budget.hold(true, false);
    active.onmessage({ data });
    await tick();
    expect(copy.getTotalIndices()).toBe(near);
    budget.hold(false, false);
    await asked;
    expect(active.terminate).toHaveBeenCalledOnce();
    expect(mesh.getTotalIndices()).toBeGreaterThan(near);
    expect(copy.subMeshes[0]!.indexCount).toBe(near);
    expect(showStep(copy, 2)).toBe(true);
    expect(copy.subMeshes[0]!.indexCount).toBeLessThan(near);
    expect(mesh.subMeshes[0]!.indexCount).toBe(near);

    const other = gate(),
      fallback = addFarSteps(other, tick);
    await tick();
    jobs[1]!.onerror();
    await fallback;
    expect(jobs[1]!.terminate).toHaveBeenCalledOnce();
    expect(other.getIndices()).toEqual(mesh.getIndices());
    const gone = gate(),
      cancel = addFarSteps(gone, tick);
    await tick();
    gone.dispose();
    await cancel;
    expect(jobs[2]!.terminate).toHaveBeenCalledOnce();
  } finally {
    budget.hold(false, false);
    vi.unstubAllGlobals();
    scene.dispose();
    engine.dispose();
  }
});
