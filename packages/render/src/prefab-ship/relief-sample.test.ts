import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, vi } from "vitest";
import "@babylonjs/core/Meshes/instancedMesh";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { prefabById } from "@sidereal/content/prefabs";
import { prefabExteriorAssetId } from "@sidereal/sim/ship-exterior";
import { createAppearFades } from "../appear-fade";
import { reliefSample } from "./compact-exterior";
import { publishedShipAccessBytes } from "./wayfarer-access-assets";
import { bakeHull } from "./distant-hull";
import {
  loadRemoteExteriorPrototype,
  resolvePublishedExterior,
} from "./remote-exteriors";

const runtime = fileURLToPath(
  new URL("../../../../assets/runtime/", import.meta.url),
);

it.each(["ind.s.shuttle-plan", "fed.s.wren-plan"])(
  "has the shader of a far %s before the first one comes into view",
  async (id) => {
    const jobs: HullWorker[] = [];
    class HullWorker {
      terminate = vi.fn();
      onmessage?: (event: { data: unknown }) => void;
      data?: Parameters<typeof bakeHull>[0];
      postMessage(surface: Parameters<typeof bakeHull>[0]) {
        this.data = surface;
        jobs.push(this);
      }
    }
    vi.stubGlobal("Worker", HullWorker);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown) => {
        const path = join(runtime, String(url).slice(8));
        if (!existsSync(path)) return { ok: false };
        const bytes = new Uint8Array(readFileSync(path));
        return {
          ok: true,
          json: async () => JSON.parse(new TextDecoder().decode(bytes)),
          arrayBuffer: async () => bytes.buffer,
        };
      }),
    );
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
    // Without a graphics card a picture made in memory never counts as there.
    vi.spyOn(BaseTexture.prototype, "isReady").mockReturnValue(true);
    const engine = new NullEngine();
    try {
      engine.getCaps().instancedArrays = true;
      const scene = new Scene(engine);
      scene.useRightHandedSystem = true;
      createAppearFades(scene);
      /** What decides whether a shader is there already. */
      const shaderOf = (mesh: Mesh) => {
        mesh.isReady(true);
        const effect = mesh.subMeshes[0]!.effect!;
        return {
          defines: effect.defines.split("\n").sort(),
          attributes: [...effect.getAttributesNames()].sort(),
        };
      };
      const doc = prefabById(id)!,
        ship = await loadRemoteExteriorPrototype(
          scene,
          resolvePublishedExterior(
            prefabExteriorAssetId(doc.id),
            BigInt(doc.revision),
          )!,
          { standinComponents: true, accessResolver: publishedShipAccessBytes },
        );
      expect(ship.prepareProxy!()).toBe(false);
      await vi.waitFor(() => expect(jobs).toHaveLength(1));
      jobs[0]!.onmessage!({ data: bakeHull(jobs[0]!.data!) });
      expect(ship.prepareProxy!()).toBe(true);
      const { proxy } = ship.instantiate(new TransformNode("ship", scene), "a"),
        hull = (proxy.getChildMeshes()[0] as InstancedMesh).sourceMesh,
        sample = reliefSample(scene);
      expect(hull.material!.name).toBe("formation-relief");
      const { defines } = shaderOf(sample.mesh);
      expect(defines).toContain("#define INSTANCES");
      expect(defines).toContain("#define APPEARS");
      expect(shaderOf(sample.mesh)).toEqual(shaderOf(hull));
      const meshes = scene.meshes.length;
      sample.dispose();
      expect(scene.meshes.length).toBe(meshes - 2);
    } finally {
      engine.dispose();
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  },
);
