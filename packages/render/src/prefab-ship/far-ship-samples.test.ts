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
import { canAppear, createAppearFades } from "../appear-fade";
import { farShipSamples, stepDistantHull } from "./compact-exterior";
import { publishedShipAccessBytes } from "./wayfarer-access-assets";
import { moldedLightRig } from "../molded-plastic";
import { formationLights } from "./formation-lights";
import { configureShipBatches } from "./ship-palette";
import { bakeHull } from "./distant-hull";
import {
  buildProxy,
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
      const caps = engine.getCaps();
      caps.instancedArrays = caps.textureFloat = true;
      const scene = new Scene(engine);
      scene.useRightHandedSystem = true;
      createAppearFades(scene);
      configureShipBatches(scene);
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
      // The far hull is built a few milliseconds per picture.
      for (let i = 0; i < 3000; i++) stepDistantHull(scene, false);
      await vi.waitFor(() => expect(jobs).toHaveLength(1));
      jobs[0]!.onmessage!({ data: bakeHull(jobs[0]!.data!) });
      expect(ship.prepareProxy!()).toBe(true);
      const { proxy } = ship.instantiate(new TransformNode("ship", scene), "a"),
        hull = (proxy.getChildMeshes()[0] as InstancedMesh).sourceMesh,
        samples = farShipSamples(scene),
        [paint, lamp, proxySample] = samples.meshes;
      expect(hull.material!.name).toBe("formation-relief");
      const { defines } = shaderOf(paint!);
      expect(defines).toContain("#define INSTANCES");
      expect(defines).toContain("#define APPEARS");
      expect(shaderOf(paint!)).toEqual(shaderOf(hull));
      const proxyFrame = canAppear(
        new TransformNode("proxy-check-frame", scene),
      );
      const [proxyHull] = buildProxy(scene, doc, proxyFrame, "proxy-check");
      expect(proxyHull).toBeDefined();
      proxyHull!.receiveShadows = true;
      moldedLightRig(scene).include([proxyHull!]);
      proxyHull!.createInstance("proxy-check");
      expect(shaderOf(proxySample!)).toEqual(shaderOf(proxyHull!));
      // A larger ship has at least three.
      const own = ship.sources.filter(
          (mesh) =>
            mesh.metadata?.authoredStudy && /^emit_/.test(mesh.material!.name),
        ),
        lamps = formationLights([...own, own[0]!.clone("third")])!.mesh;
      moldedLightRig(scene).include([lamps]);
      lamps.receiveShadows = true;
      lamps.createInstance("lamps");
      expect(shaderOf(lamp!)).toEqual(shaderOf(lamps));
      const all = () => [scene.meshes, scene.materials, scene.transformNodes],
        before = all().map((some) => some.length);
      samples.dispose();
      expect(all().map((some) => some.length)).toEqual([
        before[0]! - 6,
        before[1]! - 5,
        before[2]! - 1,
      ]);
    } finally {
      engine.dispose();
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  },
);
