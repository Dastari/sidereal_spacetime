import { existsSync, readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { prefabById } from "@sidereal/content/prefabs";
import { fleetAsset } from "./fleet-test-assets";
import { createRemoteShipExteriors } from "./remote-exteriors";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("lifts the glass of the fighter whose hatch opens, and of no other of its kind", async () => {
  vi.stubGlobal("fetch", async (url: unknown) => {
    const name = String(url),
      path = new URL(
        `../../../../assets/runtime/${name.slice("/assets/".length)}`,
        import.meta.url,
      );
    if (name.startsWith("/assets/ship-components/fleet/"))
      return fleetAsset(name);
    if (!existsSync(path)) return { ok: false };
    const bytes = new Uint8Array(readFileSync(path));
    return {
      ok: true,
      json: async () => JSON.parse(new TextDecoder().decode(bytes)),
      arrayBuffer: async () => bytes.buffer,
    };
  });
  // Marks on the hull are painted on a canvas, which is not there.
  const nothing: object = new Proxy(() => nothing, {
    get: (_, key) =>
      key === "then"
        ? undefined
        : key === Symbol.toPrimitive
          ? () => 0
          : nothing,
    apply: () => nothing,
  });
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      getContext = () => nothing;
    },
  );
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const scene = new Scene(new NullEngine());
  scene.useRightHandedSystem = true;
  const doc = prefabById("fed.xs.fighter-plan")!,
    ids = ["pilot", "other"],
    snapshot = {
      epoch: 1,
      shipMotion: ids.map((shipId) => ({ shipId })),
      shipDescription: ids.map((shipId) => ({
        shipId,
        publishedExteriorAssetId: `prefab:${doc.id}`,
        appearanceRevision: BigInt(doc.revision),
      })),
    };
  const remote = createRemoteShipExteriors(
      scene,
      {
        getSnapshot: () => snapshot,
        subscribeTable: () => () => {},
        sampleShip: (id) => ({
          x: id === "pilot" ? -12 : 12,
          y: 3,
          heading: 0.5,
        }),
      },
      {
        localShipId: () => undefined,
      },
    ),
    camera = new FreeCamera("camera", new Vector3(0, 60, 0), scene);
  await remote.settled();
  let now = 0;
  const show = (height: number, open: boolean) => {
      camera.position.y = height;
      camera.computeWorldMatrix(true);
      for (let i = 0; i < 60; i++)
        remote.update(
          { x: 0, y: 0 },
          (now += 100),
          camera,
          1000,
          undefined,
          0,
          new Map([
            [
              "pilot",
              { doors: new Map([["canopy", open]]), panels: new Map() },
            ],
          ]),
        );
    },
    /** Highest point of the parts that hang on the hinge. */
    top = (id: string) => {
      const hood = scene.getTransformNodeByName(`remote-ship-${id}:full:hood`)!;
      expect(hood.isEnabled()).toBe(true);
      const parts = hood.getChildMeshes();
      expect(parts.length).toBeGreaterThan(0);
      return Math.max(
        ...parts.map((mesh) => {
          mesh.computeWorldMatrix(true);
          return mesh.getBoundingInfo().boundingBox.maximumWorld.y;
        }),
      );
    };
  show(60, false);
  await vi.waitFor(() => {
    show(60, false);
    expect(remote.diagnostics().ships.every((s) => !s.accessPending)).toBe(
      true,
    );
  });
  show(60, false);
  const shut = top("pilot");
  expect(top("other")).toBeCloseTo(shut);
  // Near, and as far away as the doors of ships still move.
  for (const height of [60, 105]) {
    show(height, true);
    expect(top("pilot"), `${height} m`).toBeGreaterThan(shut + 1.5);
    expect(top("other")).toBeCloseTo(shut);
    show(height, false);
    expect(top("pilot")).toBeCloseTo(shut);
  }
  remote.dispose();
  expect(
    scene.getTransformNodeByName("remote-ship-pilot:full:hood"),
  ).toBeNull();
}, 60_000);
