import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Scene } from "@babylonjs/core/scene";
import { prefabById } from "@sidereal/content/prefabs";
import { expect, it, vi } from "vitest";
import { createWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import { createShipLampModels } from "./models";
import { createShipLampSources } from "./ships";

vi.mock("@babylonjs/core/Loading/sceneLoader", async (original) => ({
  ...(await original<typeof import("@babylonjs/core/Loading/sceneLoader")>()),
  async LoadAssetContainerAsync(_: string, scene: Scene) {
    const meshes = ["case~roof", "case~head", "emit_w"].map((slot) => {
      const mesh = CreateBox(slot, {}, scene);
      mesh.material = new PBRMaterial(slot, scene);
      return mesh;
    });
    return { meshes, dispose: () => meshes.forEach((mesh) => mesh.dispose()) };
  },
}));

it("sends only changed lamp groups and keeps identical mounts on different ships independent", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    models = createShipLampModels(scene),
    doc = prefabById("fed.l.bastion-plan")!,
    root = new TransformNode("ship", scene),
    ship = {
      id: "a",
      doc,
      root,
      state: { front: true, spot: true, heading: 0 },
    },
    head = createShipLampSources()
      .step([ship], 0)
      .find(
        ({ place }) => place.out === undefined && place.spec.kind === "spot",
      )!,
    other = {
      ...head,
      id: "b",
      angle: 1,
      ship: { ...ship, id: "b", root: new TransformNode("other", scene) },
    };
  const send = vi.spyOn(Mesh.prototype, "thinInstanceBufferUpdated");
  try {
    expect(models.update([head, other])).toBe(false);
    await vi.waitFor(() => expect(models.update([head, other])).toBe(true));
    const group = (part: string) =>
      scene.meshes.find((m) => m.name.endsWith("/" + part)) as Mesh;
    const sent = () =>
      send.mock.contexts
        .filter((_, i) => send.mock.calls[i]![0] === "matrix")
        .map((m) => (m as Mesh).name.split("/").at(-1))
        .sort();
    send.mockClear();
    expect(models.update([head, other])).toBe(false);
    expect(send).not.toHaveBeenCalled();
    const [first, second] = group("head").thinInstanceGetWorldMatrices();
    expect(first!.equals(second!)).toBe(false);
    engine.onContextRestoredObservable.notifyObservers(engine);
    expect(models.update([head, other])).toBe(false);
    expect(sent()).toEqual(["glowing", "head", "roof"]);
    expect(send.mock.calls.filter(([kind]) => kind === "lampRed")).toHaveLength(
      2,
    );
    send.mockClear();
    const aimed = { ...head, angle: 0.25 };
    expect(models.update([aimed, other])).toBe(false);
    expect(sent()).toEqual(["glowing", "head"]);
    send.mockClear();
    root.position.x += 3;
    root.computeWorldMatrix(true);
    expect(models.update([aimed, other])).toBe(false);
    expect(sent()).toEqual(["glowing", "head", "roof"]);
    expect(models.update([aimed, other], () => true)).toBe(true);
    expect(group("glowing").isEnabled()).toBe(false);
    expect(group("bright").thinInstanceCount).toBe(2);
    expect(models.update([])).toBe(true);
    expect(group("head").isEnabled()).toBe(false);
    expect(models.update(Array(7).fill(aimed))).toBe(true);
    expect(group("head").thinInstanceCount).toBe(7);
    expect(group("head").isEnabled()).toBe(true);
    expect(models.update([aimed])).toBe(true);
    expect(group("head").thinInstanceCount).toBe(1);
  } finally {
    send.mockRestore();
    models.dispose();
    engine.dispose();
  }
});

it("shows all parts of one lamp together on WebGPU and returns true when the 500 ms cap enables them", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    prewarm = createWebGPUPipelinePrewarm(scene);
  Object.defineProperty(prewarm, "supported", { value: true });
  // Only the glowing glass is ready; roof housing and head stay stalled.
  prewarm.ensureMeshReady = (meshes) =>
    meshes.every((mesh) => mesh.name.endsWith("/glowing"));
  let now = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  const models = createShipLampModels(scene),
    doc = prefabById("fed.l.bastion-plan")!,
    root = new TransformNode("ship", scene),
    ship = {
      id: "a",
      doc,
      root,
      state: { front: true, spot: true, heading: 0 },
    },
    head = createShipLampSources()
      .step([ship], 0)
      .find(
        ({ place }) => place.out === undefined && place.spec.kind === "spot",
      )!;
  const enabledNames = () =>
    scene.meshes
      .filter((m) => m.name.startsWith("ship-lamp:") && m.isEnabled())
      .map((m) => m.name.split("/").at(-1))
      .sort();
  try {
    expect(models.update([head])).toBe(false);
    await vi.waitFor(() => {
      models.update([head]);
      expect(scene.meshes.some((m) => m.name.startsWith("ship-lamp:"))).toBe(
        true,
      );
    });
    expect(enabledNames()).toEqual([]);

    now = 100;
    expect(models.update([head])).toBe(false);
    expect(enabledNames()).toEqual([]);

    now = 499;
    expect(models.update([head])).toBe(false);
    expect(enabledNames()).toEqual([]);

    now = 500;
    expect(models.update([head])).toBe(true);
    expect(enabledNames()).toEqual(["glowing", "head", "roof"]);

    now = 550;
    expect(models.update([head])).toBe(false);
    expect(enabledNames()).toEqual(["glowing", "head", "roof"]);
  } finally {
    clock.mockRestore();
    models.dispose();
    prewarm.dispose();
    engine.dispose();
  }
});
