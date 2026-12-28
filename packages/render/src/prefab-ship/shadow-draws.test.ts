import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import "@babylonjs/loaders/glTF";
import type { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import {
  PREFAB_SHIPS,
  SHIP_PLANS,
  STATION_PLANS,
} from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { createConstructionLighting } from "../construction-instance";
import { fleetAsset } from "./fleet-test-assets";
import { createPrefabShipView } from "./ship-view";

/** The map is drawn again in every picture in which somebody moves: each draw of it counts each time. */
const MOST = 16;

const runtime = fileURLToPath(
  new URL("../../../../assets/runtime/", import.meta.url),
);
let engine: NullEngine;
beforeEach(() => {
  engine = new NullEngine();
  vi.stubGlobal("fetch", async (url: unknown) => {
    const name = String(url);
    if (name.startsWith("/assets/ship-components/fleet/"))
      return fleetAsset(name);
    const path = runtime + name.replace("/assets/", "");
    if (!name.startsWith("/assets/") || !existsSync(path))
      return new Response(null, { status: 404 });
    return new Response(Uint8Array.from(readFileSync(path)));
  });
  const stub: object = new Proxy(() => stub, {
    get: (_, key) =>
      key === "then" ? undefined : key === Symbol.toPrimitive ? () => 0 : stub,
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
});
afterEach(() => {
  engine.dispose();
  vi.unstubAllGlobals();
});

const draws = (shadow: ShadowGenerator) => {
  const map = shadow.getShadowMap()!,
    all = map.renderList!,
    list: readonly AbstractMesh[] =
      map.getCustomRenderList?.(0, all, all.length) ?? all;
  return list
    .filter((mesh) => mesh.isEnabled() && mesh.isVisible)
    .reduce((sum, mesh) => sum + (mesh.subMeshes?.length ?? 0), 0);
};

test.each(
  [...PREFAB_SHIPS, ...SHIP_PLANS, ...STATION_PLANS].map(
    (doc) => [doc.id, doc] as const,
  ),
)(
  "the shadows of %s are few draws",
  async (_, doc) => {
    const scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    new FreeCamera("eye", new Vector3(0, 30, 0), scene);
    const light = createConstructionLighting(scene, []),
      shadow = light.primaryLight.getShadowGenerator() as ShadowGenerator,
      view = await createPrefabShipView(scene, doc, {
        catalog: defaultPrefabComponentCatalog(),
        view: "deck",
        parent: new TransformNode("ship", scene),
      });
    const seen: number[] = [];
    for (const place of ["deck", "flight"] as const) {
      view.setView(place);
      for (let i = 0; i < 3000 && (i < 100 || draws(shadow) > MOST); i++)
        scene.onBeforeRenderObservable.notifyObservers(scene);
      seen.push(draws(shadow));
    }
    expect(Math.max(...seen)).toBeLessThanOrEqual(MOST);
  },
  60_000,
);
