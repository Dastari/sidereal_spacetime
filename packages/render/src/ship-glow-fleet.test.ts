/** The glow of a ship is drawn with joined masks. Here every design is asked whether they still hold
 * all of it, in its place and with its light, also after everything that turns has turned (#766). */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { prefabById, SHIP_PLANS } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import { afterEach, expect, it, vi } from "vitest";
import { loadPrefabShipPresentation } from "./prefab-ship-presentation";
import { fleetAsset } from "./prefab-ship/fleet-test-assets";
import { configureShipBatches } from "./prefab-ship/ship-palette";
import type { GlowPlacementRange } from "./ship-glow-occluders";
import { configureShipStructure } from "./structure/switch";

const runtime = fileURLToPath(
  new URL("../../../assets/runtime/", import.meta.url),
);
afterEach(() => vi.unstubAllGlobals());

function serveAssets() {
  vi.stubGlobal("fetch", async (url: unknown) => {
    const name = String(url),
      path = join(runtime, name.replace(/^\/assets\//, ""));
    if (name.startsWith("/assets/ship-components/fleet/"))
      return fleetAsset(name);
    if (!name.startsWith("/assets/") || !existsSync(path)) return { ok: false };
    const file = readFileSync(path);
    return {
      ok: true,
      json: async () => JSON.parse(file.toString()),
      arrayBuffer: async () =>
        file.buffer.slice(file.byteOffset, file.byteOffset + file.length),
    };
  });
  const stub: object = new Proxy(() => stub, {
    get: (_, key) =>
      key === "then" ? undefined : key === Symbol.toPrimitive ? () => 0 : stub,
    apply: () => stub,
  });
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      getContext = () => stub;
    },
  );
}

/** Where a corner of a mesh is in the world. */
function corner(mesh: Mesh, index: number) {
  const at = mesh.getIndices()![index]! * 3,
    p = mesh.getVerticesData("position")!;
  return Vector3.TransformCoordinates(
    new Vector3(p[at], p[at + 1], p[at + 2]),
    mesh.computeWorldMatrix(true),
  );
}

it.each(SHIP_PLANS.map(({ id }) => id))(
  "%s keeps all of its glow in few draws",
  async (id) => {
    serveAssets();
    const engine = new NullEngine(),
      scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    new FreeCamera("eye", new Vector3(0, 60, 0), scene).setTarget(
      Vector3.Zero(),
    );
    Object.assign(engine.getCaps(), {
      textureFloat: true,
      maxTextureSize: 4096,
    });
    configureShipStructure(scene);
    configureShipBatches(scene);
    const root = new TransformNode("ship", scene);
    try {
      const ship = (await loadPrefabShipPresentation(
        scene,
        root,
        JSON.stringify(
          prefabConstructionDocument(
            prefabById(id)!,
            defaultPrefabComponentCatalog(),
          ),
        ),
      ))!;
      const layer = scene.effectLayers.find(
        ({ name }) => name === "prefab-ship-glow",
      ) as GlowLayer;
      for (const inside of [false, true]) {
        ship.setInterior(inside);
        scene.render();
        const parts = new Map(
            (root.getChildMeshes() as Mesh[]).map((m) => [m.uniqueId, m]),
          ),
          turning = [...parts.values()].filter(
            (m) => m.metadata?.orbitalJoint && m.isEnabled(),
          );
        // The ship goes and comes back, and all of its machines stand another way.
        root.setEnabled(false);
        ship.setInterior(inside);
        for (const [i, m] of turning.entries()) {
          m.position.y += 0.1;
          m.rotationQuaternion = Quaternion.RotationAxis(
            Vector3.Up(),
            0.2 + i * 0.1,
          );
        }
        root.setEnabled(true);
        ship.setInterior(inside);
        const drawn = Array.from(
            layer.mainTexture.getCustomRenderList!(0, [], 0)!,
          ).filter((m) => m.isEnabled() && m.isVisible) as Mesh[],
          covered = new Set<Mesh>(drawn),
          color = new Color4();
        for (const mask of drawn) {
          if (!mask.metadata?.glowOccluder) continue;
          const read = new Map<Mesh, number>(),
            uv = mask.getVerticesData("uv"),
            lights = new Map<number, Mesh>();
          for (const range of mask.metadata
            .trianglePlacements as GlowPlacementRange[]) {
            const part = parts.get(range.sourceMeshId)!,
              from = read.get(part) ?? 0;
            read.set(part, from + range.count);
            covered.add(part);
            for (const k of [0, range.count * 3 - 1]) {
              const off = corner(mask, range.start * 3 + k)
                .subtract(corner(part, from * 3 + k))
                .length();
              expect(off, `${part.name} in ${mask.parent?.name}`).toBeLessThan(
                1e-3,
              );
            }
            color.set(0, 0, 0, 1);
            layer.customEmissiveColorSelector(
              part,
              part.subMeshes[0]!,
              part.material!,
              color,
            );
            if (uv) {
              // One spot of the palette for each part.
              const spot = uv[mask.getIndices()![range.start * 3]! * 2]!;
              expect(lights.get(spot) ?? part).toBe(part);
              lights.set(spot, part);
            } else expect([color.r, color.g, color.b]).toEqual([0, 0, 0]);
          }
          for (const [part, count] of read)
            expect(count * 3, part.name).toBe(part.getTotalIndices());
        }
        // Nothing that turns is left out, and none of it is a draw of its own.
        const missing = turning.filter(
          (m) =>
            m.isVisible &&
            m.visibility === 1 &&
            layer.hasMesh(m) &&
            !covered.has(m),
        );
        expect(missing.map((m) => m.name)).toEqual([]);
        expect(drawn.length, drawn.map((m) => m.name).join()).toBeLessThan(26);
      }
      ship.dispose();
    } finally {
      scene.dispose();
      engine.dispose();
    }
  },
  30_000,
);
