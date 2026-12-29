import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { planConstructionInstance } from "@sidereal/sim/construction-instance";
import { compileConstruction } from "@sidereal/sim/construction-transactions";
import {
  PREFAB_DECK_ID,
  prefabConstructionDocument,
} from "@sidereal/sim/prefab-construction";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cabinLighting } from "../cabin-lighting";
import { createConstructionLighting } from "../construction-instance";
import { createInteriorScope } from "../interior-scope";
import { shipCovers } from "../machine-damage";
import { keepForScene } from "../molded-plastic";
import { createPbrLightBudget } from "../pbr-light-budget";
import { prefabBindingOf } from "../prefab-ship-interaction";
import { loadPrefabShipPresentation } from "../prefab-ship-presentation";
import { createStationVessel } from "../station/vessel";
import { fleetAsset } from "./fleet-test-assets";
import { offLamps } from "./off-lamps";
import { configureShipBatches } from "./ship-palette";

function capableEngine() {
  const engine = new NullEngine();
  const caps = engine.getCaps();
  caps.textureHalfFloat = true;
  caps.texture2DArrayMaxLayerCount = 256;
  vi.spyOn(engine, "createRawTexture2DArray").mockImplementation((_, w, h) =>
    engine.createRawTexture(null, w, h, 5, false, false, 1),
  );
  vi.spyOn(engine, "enableScissor").mockImplementation(() => {});
  vi.spyOn(engine, "disableScissor").mockImplementation(() => {});
  return engine;
}

const runtime = fileURLToPath(
  new URL("../../../../assets/runtime/", import.meta.url),
);
const engines: NullEngine[] = [];
afterEach(() => {
  vi.unstubAllGlobals();
  for (const e of engines.splice(0)) e.dispose();
});

function serveAssets(search: string) {
  vi.stubGlobal("location", { search });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: unknown) => {
      const name = String(url);
      if (!name.startsWith("/assets/")) return { ok: false };
      if (name.startsWith("/assets/ship-components/fleet/"))
        return fleetAsset(name);
      const path = join(runtime, name.slice(8));
      if (!existsSync(path)) return { ok: false };
      const b = readFileSync(path);
      return {
        ok: true,
        json: async () => JSON.parse(b.toString()),
        arrayBuffer: async () =>
          b.buffer.slice(b.byteOffset, b.byteOffset + b.length),
      };
    }),
  );
  const stub: object = new Proxy(() => stub, {
    get: (_, key) =>
      key === "then"
        ? undefined
        : key === Symbol.toPrimitive
          ? () => 0
          : key === "measureText"
            ? () => ({ width: 10 })
            : key === "getImageData"
              ? (_x: number, _y: number, w: number, h: number) => ({
                  data: new Uint8ClampedArray(w * h * 4),
                  width: w,
                  height: h,
                })
              : stub,
    apply: () => stub,
  });
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      constructor(
        public width: number,
        public height: number,
      ) {}
      getContext() {
        return stub;
      }
    },
  );
  vi.stubGlobal("document", {
    createElement: () => ({
      width: 1024,
      height: 1024,
      getContext: () => stub,
    }),
    addEventListener: () => {},
    removeEventListener: () => {},
  });
}

function installed(prefabId: string) {
  const snapshot = compileConstruction(
    JSON.stringify(
      prefabConstructionDocument(
        prefabById(prefabId)!,
        defaultPrefabComponentCatalog(),
      ),
    ),
  );
  let id = 0;
  const plan = planConstructionInstance(
    snapshot,
    {
      blueprintRevisionId: "b",
      expectedBlueprintSha256: snapshot.sha256,
      sourceDeckId: PREFAB_DECK_ID,
      bodyRadiusM: 0.3,
      bodyHeightM: 1.8,
      perimeterHalfWidthM: 0,
      partitionHalfWidthM: 0,
      objectCollisionBindings: [],
    },
    () => `00000000-0000-4000-8000-${String(++id).padStart(12, "0")}`,
  );
  return {
    instanceId: plan.document.layout.id,
    documentJson: JSON.stringify(plan.document),
  };
}

function counts(scene: Scene) {
  const live = (obs: {
    observers: {
      _willBeUnregistered?: boolean;
      unregisterOnNextCall?: boolean;
    }[];
  }) =>
    obs.observers.filter(
      (o) => !o._willBeUnregistered && !o.unregisterOnNextCall,
    ).length;
  return {
    textures: scene.textures.length,
    meshes: scene.meshes.length,
    materials: scene.materials.length,
    lights: scene.lights.length,
    particleSystems: scene.particleSystems.length,
    beforeRender: live(scene.onBeforeRenderObservable),
    afterRender: live(scene.onAfterRenderObservable),
    beforeAnim: live(scene.onBeforeAnimationsObservable),
    dispose: live(scene.onDisposeObservable),
  };
}

describe("ship swaps and station transitions leave no textures, meshes, materials or observers behind (#3107)", () => {
  it("keeps scene-owned textures shared across material clones and cleans up resting lenses and damage cover observers", () => {
    const engine = capableEngine();
    engines.push(engine);
    const scene = new Scene(engine);

    const shared = RawTexture.CreateRGBATexture(
      new Uint8Array([255, 255, 255, 255]),
      1,
      1,
      scene,
      false,
      false,
    );
    const endShared = keepForScene(shared);
    const base = new PBRMaterial("base", scene);
    base.albedoTexture = shared;
    const beforeTextures = scene.textures.length;

    const copy = base.clone("copy");
    expect(copy.albedoTexture).toBe(shared);
    expect(scene.textures.length).toBe(beforeTextures);
    copy.dispose(false, true);
    expect(scene.textures).toContain(shared);

    // Resting lamp dark-lens material must dispose when the ship bank disposes.
    const bank = new TransformNode("bank", scene);
    const lamp = new Mesh("lamp", scene);
    lamp.parent = bank;
    const vd = new VertexData();
    vd.positions = [0, 0, 0, 1, 0, 0, 0, 1, 0];
    vd.normals = [0, 1, 0, 0, 1, 0, 0, 1, 0];
    vd.indices = [0, 1, 2];
    vd.applyToMesh(lamp);
    lamp.material = base;
    lamp.metadata = {
      authoredStudy: {
        placementRanges: [
          { object: "mount:reactor", indexStart: 0, indexCount: 3 },
        ],
      },
    };
    const beforeMatCount = scene.materials.length;
    const beforeMeshCount = scene.meshes.length;
    const setOff = offLamps([lamp]);
    expect(setOff(new Set(["mount:reactor"]))).toBe(true);
    expect(scene.materials.length).toBe(beforeMatCount + 1);
    expect(scene.meshes.length).toBe(beforeMeshCount + 1);
    bank.dispose();
    expect(scene.materials.length).toBe(beforeMatCount);
    expect(scene.meshes.length).toBe(beforeMeshCount - 1);

    // Disposing shipCovers mid-build must remove its onAfterRenderObservable observer.
    const target = new Mesh("machine", scene);
    vd.applyToMesh(target);
    target.metadata = {
      authoredStudy: {
        placementRanges: [{ object: "mount:m1", indexStart: 0, indexCount: 3 }],
      },
    };
    const liveAfter = () =>
      scene.onAfterRenderObservable.observers.filter(
        (o) => !o._willBeUnregistered && !o.unregisterOnNextCall,
      ).length;
    const beforeAfterObs = liveAfter();
    const covers = shipCovers([target]);
    covers.update(new Map([["mount:m1", 0.5]]));
    expect(liveAfter()).toBe(beforeAfterObs + 1);
    covers.dispose();
    expect(liveAfter()).toBe(beforeAfterObs);

    endShared();
    expect(scene.textures).not.toContain(shared);
  });

  for (const [label, search] of [
    ["surfaces ON", ""],
    ["surfaces OFF", "?surfaces=0"],
  ] as const) {
    it(`keeps scene counts flat across Bastion <-> Wren swaps and station dock/leave (${label})`, async () => {
      serveAssets(search);
      const engine = capableEngine();
      engines.push(engine);
      const scene = new Scene(engine);
      scene.useRightHandedSystem = true;
      const cam = new FreeCamera("cam", new Vector3(0, 12, -20), scene);
      cam.setTarget(Vector3.Zero());
      scene.activeCamera = cam;
      configureShipBatches(scene);
      const budget = createPbrLightBudget(scene);
      const lighting = createConstructionLighting(scene, []);
      const deckLight = cabinLighting(scene, []);

      const bastion = installed("fed.l.bastion-plan");
      const wren = installed("fed.s.wren-plan");
      const bastionPrefab = prefabById("fed.l.bastion-plan")!;
      const wrenPrefab = prefabById("fed.s.wren-plan")!;
      const bastionRest = new Set(
        bastionPrefab.mounts.slice(0, 4).map((m) => `mount:${m.id}`),
      );
      const wrenRest = new Set(
        wrenPrefab.mounts.slice(0, 3).map((m) => `mount:${m.id}`),
      );
      let rev = 1n;

      const mountShip = async (
        ship: { instanceId: string; documentJson: string },
        resting: ReadonlySet<string>,
        damagedMount: string,
      ) => {
        const root = new TransformNode("local-vessel", scene);
        const view = (await loadPrefabShipPresentation(
          scene,
          root,
          ship.documentJson,
          undefined,
          "{}",
          undefined,
          true,
        ))!;
        const binding = prefabBindingOf(ship.documentJson, "{}");
        const scope = binding
          ? createInteriorScope(scene, {
              instanceId: ship.instanceId,
              documentJson: ship.documentJson,
              deckId: PREFAB_DECK_ID,
              root,
              glowMasks: () => view.glowMasks?.() ?? [],
              holdGlowMasks: (on) => view.holdGlowMasks?.(on),
              setFittings: (fn) => view.setFittings?.(fn),
            })
          : undefined;
        deckLight.structure(root.getChildMeshes());
        view.setName?.("ISS TEST");
        view.updateSystems(
          {
            shipId: ship.instanceId,
            revision: ++rev,
            resting,
            damage: [
              {
                id: "dmg-0",
                objectId: `mount:${damagedMount}`,
                hp: 50,
                maxHp: 100,
                revision: rev,
              },
            ],
            power: {
              corePowered: true,
              brownout: false,
              generationW: 5000,
              energyJ: 10000,
            },
          },
          1000,
          false,
        );
        // Render a few frames so incremental damage cover work settles consistently.
        for (let f = 0; f < 4; f++) scene.render();
        return () => {
          scope?.dispose();
          view.dispose();
          root.dispose();
          lighting.replaceStructure([]);
          deckLight.structure([]);
          scene.render();
        };
      };

      const mountStation = () => {
        const root = new TransformNode("local-vessel", scene);
        const vessel = createStationVessel(scene, root, {
          id: "station-test",
          planId: KEYSTONE_PLAN.id,
          planRevision: KEYSTONE_PLAN.revision,
          factionId: "concord",
        });
        // Render a few frames so incremental damage cover work settles consistently.
        for (let f = 0; f < 4; f++) scene.render();
        return () => {
          vessel.dispose();
          root.dispose();
          scene.render();
        };
      };

      // Cycle 1: Bastion -> Wren -> Bastion
      let unmount = await mountShip(
        bastion,
        bastionRest,
        bastionPrefab.mounts[0]!.id,
      );
      unmount();
      unmount = await mountShip(wren, wrenRest, wrenPrefab.mounts[0]!.id);
      unmount();
      unmount = await mountShip(
        bastion,
        bastionRest,
        bastionPrefab.mounts[0]!.id,
      );
      const afterCycle1 = counts(scene);
      unmount();

      // Additional swaps back to Bastion
      for (let i = 0; i < 2; i++) {
        unmount = await mountShip(wren, wrenRest, wrenPrefab.mounts[0]!.id);
        unmount();
        unmount = await mountShip(
          bastion,
          bastionRest,
          bastionPrefab.mounts[0]!.id,
        );
        if (i === 1) expect(counts(scene)).toEqual(afterCycle1);
        unmount();
      }

      // Dock at station and leave, twice
      const unmountSt1 = mountStation();
      const dock1 = counts(scene);
      unmountSt1();
      const unmountLeave1 = await mountShip(
        bastion,
        bastionRest,
        bastionPrefab.mounts[0]!.id,
      );
      const leave1 = counts(scene);
      unmountLeave1();

      const unmountSt2 = mountStation();
      const dock2 = counts(scene);
      unmountSt2();
      const unmountLeave2 = await mountShip(
        bastion,
        bastionRest,
        bastionPrefab.mounts[0]!.id,
      );
      const leave2 = counts(scene);
      unmountLeave2();

      expect(dock2).toEqual(dock1);
      expect(leave2).toEqual(leave1);

      deckLight.dispose();
      budget.dispose();
    }, 60_000);
  }
});
