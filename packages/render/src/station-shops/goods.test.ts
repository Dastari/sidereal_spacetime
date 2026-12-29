import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { NELCYNDA_FURNISH } from "@sidereal/content/station-furnish";
import { NELCYNDA_PLAN } from "@sidereal/content/station-plan";
import {
  shopLayout,
  type ShopLayout,
} from "@sidereal/content/station-shop-layout";
import { STATION_SHOPS } from "@sidereal/content/station-shops";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { createWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import { prepareShopPaints } from "./prepare";
import { expect, it, vi } from "vitest";
import { createShopGoods, seatGood } from "./goods";

it("lays a long engine along its stand at its real size (#885)", () => {
  const engine: [number, number, number] = [2, 1.92, 4.63],
    stand: [number, number, number] = [5.1, 2.9, 2.1];
  expect(seatGood(engine, stand, "flat", false, true).size).toEqual([
    4.63, 1.92, 2,
  ]);
  // Goods on a shelf still show their front.
  expect(seatGood(engine, stand, "flat").size[2]).toBeCloseTo(2.1);
});

it("takes the goods away with a shelf that hangs on a low wall", () => {
  const shop = STATION_SHOPS.find(
    (s) =>
      "room" in s.place &&
      s.place.room === "store" &&
      s.planId === NELCYNDA_PLAN.id,
  )!;
  const home = { plan: NELCYNDA_PLAN, furnish: NELCYNDA_FURNISH };
  const { pieces } = shopLayout(home, shop)!;
  const scene = new Scene(new NullEngine());
  const made = createShopGoods(scene).show(
    shopLayout(home, shop)!,
    new TransformNode("wing", scene),
  );
  const on = () =>
    pieces
      .filter((p) => p.hung)
      .map((p) => scene.getNodeByName(`shop-group:${p.id}`)!.isEnabled());
  expect(on().length).toBeGreaterThan(2);
  // The wall behind the customer side that looks to -Y.
  made.setWallLow([0, -1], true);
  expect(on()).toContain(false);
  made.setWallLow([0, -1], false);
  expect(on()).not.toContain(false);
  scene.dispose();
});

it("prepares both shop paints alone, in copies and on a real skeleton, then releases the samples", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    paints = {
      lit: new PBRMaterial("lit", scene),
      glow: new PBRMaterial("glow", scene),
    },
    rig = new Skeleton("person", "person", scene);
  try {
    for (const skeleton of [undefined, rig]) {
      const done = prepareShopPaints(scene, paints, () => true, skeleton);
      const samples = scene.meshes.filter(
        (mesh): mesh is Mesh => mesh instanceof Mesh,
      );
      expect(
        samples.map((m) => [m.material?.name, m.instances.length]),
      ).toEqual(
        skeleton
          ? [
              ["lit", 0],
              ["glow", 0],
            ]
          : [
              ["lit", 1],
              ["lit", 0],
              ["glow", 1],
              ["glow", 0],
            ],
      );
      expect(scene.meshes.every((m) => !m.isEnabled())).toBe(true);
      for (const mesh of samples) {
        expect(mesh.skeleton).toBe(skeleton ?? null);
        expect(mesh.isVerticesDataPresent("matricesWeights")).toBe(!!skeleton);
        vi.spyOn(mesh, "isReady").mockReturnValue(true);
      }
      for (let i = 0; i <= samples.length; i++) {
        scene.onAfterRenderObservable.notifyObservers(scene);
        await Promise.resolve();
      }
      await done;
      for (const mesh of samples)
        expect(mesh.isReady).toHaveBeenCalledWith(true);
      expect(scene.meshes).toHaveLength(0);
    }
  } finally {
    engine.dispose();
  }
});

it("caps first loaded shop display wait at 500 ms from first approach, including prior load time", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    prewarm = createWebGPUPipelinePrewarm(scene);
  Object.defineProperty(prewarm, "supported", { value: true });
  prewarm.ensureMeshReady = () => false;
  let now = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  let resolveSlowLoad: (() => void) | undefined;
  const loader = vi
    .spyOn(SceneLoader, "LoadAssetContainerAsync")
    .mockImplementation(async (_root, url, s) => {
      if (String(url).includes("weld")) {
        await new Promise<void>((resolve) => {
          resolveSlowLoad = resolve;
        });
      }
      const target = s ?? scene;
      const lit = CreateBox("body", { size: 0.25 }, target);
      lit.material = new PBRMaterial("lit", target);
      const glow = CreateBox("trim", { size: 0.2 }, target);
      const glowMat = new PBRMaterial("glow", target);
      glowMat.emissiveColor.set(1, 0.5, 0.2);
      glow.material = glowMat;
      return {
        meshes: [lit, glow],
        dispose: () => {
          lit.dispose();
          glow.dispose();
        },
      } as never;
    });
  const layout: ShopLayout = {
    wing: "w0",
    deck: 0,
    rooms: ["store"],
    desks: [],
    pieces: [
      {
        id: "p0",
        kind: "shelf",
        at: [0, 0],
        size: [1.6, 1.4, 0.5],
        rotationDeg: 0,
        hung: false,
      },
    ],
    displays: [
      {
        id: "d-fast",
        piece: "p0",
        slot: 0,
        definitionId: "quantum-canister",
        at: [0, 0],
        rotationDeg: 0,
        heightM: 1,
        box: [0.6, 0.4, 0.4],
        hold: "upright",
        reachM: 1.5,
      },
      {
        id: "d-slow",
        piece: "p0",
        slot: 1,
        definitionId: "weld-head",
        at: [0.8, 0],
        rotationDeg: 0,
        heightM: 1,
        box: [0.6, 0.4, 0.4],
        hold: "upright",
        reachM: 1.5,
      },
    ],
  };
  const goods = createShopGoods(scene);
  const shown = goods.show(layout, new TransformNode("wing", scene));
  const flush = async () => {
    scene.onAfterRenderObservable.notifyObservers(scene);
    for (let i = 0; i < 6; i++) await Promise.resolve();
  };
  try {
    shown.look([0, 0], true);
    await vi.waitFor(() =>
      expect(scene.getTransformNodeByName("shop-good:d-fast")).not.toBeNull(),
    );
    const fast = scene.getTransformNodeByName("shop-good:d-fast")!;
    expect(fast.getChildMeshes(false).length).toBeGreaterThanOrEqual(4);
    expect(fast.isEnabled()).toBe(false);

    now = 499;
    await flush();
    expect(fast.isEnabled()).toBe(false);

    now = 500;
    await flush();
    expect(fast.isEnabled()).toBe(true);

    // Slow model load already spent >= 500 ms since first approach: shows immediately.
    now = 600;
    resolveSlowLoad?.();
    await vi.waitFor(() =>
      expect(scene.getTransformNodeByName("shop-good:d-slow")).not.toBeNull(),
    );
    expect(scene.getTransformNodeByName("shop-good:d-slow")!.isEnabled()).toBe(
      true,
    );
  } finally {
    shown.dispose();
    goods.dispose();
    loader.mockRestore();
    clock.mockRestore();
    prewarm.dispose();
    engine.dispose();
  }
});
