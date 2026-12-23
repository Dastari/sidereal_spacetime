import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { prefabById } from "@sidereal/content/prefabs";
import {
  SHIP_THEMES,
  type SurfacePattern,
} from "@sidereal/content/ship-themes";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { fleetAsset } from "./fleet-test-assets";
import { createPrefabShipView } from "./ship-view";
import { MOLDED_FINISH_KEY, moldedImageProcessing } from "../molded-plastic";
import { compactExterior } from "./compact-exterior";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { PATTERN_ATTRIBUTE, PatternPaint } from "../surface-pattern";

const runtime = fileURLToPath(
  new URL("../../../../assets/runtime/", import.meta.url),
);
const checks: SurfacePattern = {
  kind: "checker",
  a: [1, 0.5, 0],
  b: [0, 0.5, 1],
  rows: 2,
  cell: { ship: 0.5, drone: 0.04, crew: 0.0625, station: 0.25 },
};
const engine = new NullEngine();
const scene = new Scene(engine);
scene.useRightHandedSystem = true;
const themes = SHIP_THEMES as Record<string, (typeof SHIP_THEMES)["aurelian"]>;
beforeAll(() => {
  vi.stubGlobal("fetch", async (url: unknown) => {
    const name = String(url);
    if (name.startsWith("/assets/ship-components/fleet/"))
      return fleetAsset(name);
    const path = join(runtime, name.slice(8));
    if (!name.startsWith("/assets/") || !existsSync(path)) return { ok: false };
    const b = readFileSync(path);
    return {
      ok: true,
      json: async () => JSON.parse(b.toString()),
      arrayBuffer: async () =>
        b.buffer.slice(b.byteOffset, b.byteOffset + b.length),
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
      getContext() {
        return stub;
      }
    },
  );
  const base = { ...SHIP_THEMES.federation };
  themes["test-checks"] = { ...base, pattern: checks };
  themes["test-other"] = {
    ...base,
    gloss: 0.3,
    pattern: { ...checks, a: [0, 1, 0], b: [0, 0, 0] },
  };
});
afterAll(() => {
  delete themes["test-checks"];
  delete themes["test-other"];
  engine.dispose();
  vi.unstubAllGlobals();
});
const build = async (theme: string) => {
  const view = await createPrefabShipView(scene, prefabById("fed.m.crest")!, {
    catalog: defaultPrefabComponentCatalog(),
    view: "flight",
    exteriorOnly: true,
    theme: theme as "federation",
  });
  const meshes = view.root.getChildMeshes() as Mesh[];
  return { view, meshes };
};
const colours = (m: PBRMaterial) => {
  const sent: Record<string, number[]> = {};
  const plugin = m.pluginManager?.getPlugin("PatternPaint");
  plugin?.bindForSubMesh(
    {
      updateFloat4: (name: string, ...v: number[]) => {
        sent[name] = v;
      },
    } as never,
    scene,
    engine,
    undefined as never,
  );
  return sent;
};
const marked = (meshes: readonly Mesh[]) =>
  meshes.filter((m) =>
    m.getVerticesData(PATTERN_ATTRIBUTE)?.some((v, i) => i % 3 === 2 && v > 0),
  );

it("paints the cutter's roof rails and nose, and none of its small parts", async () => {
  const { view, meshes } = await build("test-checks");
  const painted = marked(meshes);
  expect(painted.length).toBeGreaterThan(0);
  let roof = 0,
    nose = 0;
  for (const mesh of painted) {
    const p = mesh.getVerticesData("position")!,
      at = mesh.getVerticesData(PATTERN_ATTRIBUTE)!,
      index = mesh.getIndices()!;
    for (const range of mesh.metadata.authoredStudy.placementRanges) {
      const box = [
        Infinity,
        Infinity,
        Infinity,
        -Infinity,
        -Infinity,
        -Infinity,
      ];
      for (
        let i = range.indexStart;
        i < range.indexStart + range.indexCount;
        i++
      ) {
        const v = 3 * index[i];
        if (!at[v + 2]) continue;
        for (let k = 0; k < 3; k++) {
          box[k] = Math.min(box[k], p[v + k]);
          box[3 + k] = Math.max(box[3 + k], p[v + k]);
        }
      }
      if (box[0] === Infinity) continue;
      const size = [0, 1, 2].map((k) => box[3 + k] - box[k]);
      // Every painted part is at least half a metre long in some direction and a real plate.
      expect(Math.max(...size)).toBeGreaterThan(0.45);
      if (range.piece === "dorsal.rail") roof++;
      else if (range.piece === "bow.glass") nose++;
      // The busy hull sides stay plain on this ship.
      else expect(range.piece).toBe("roof edge or nose");
    }
  }
  expect(roof).toBe(10);
  expect(nose).toBeGreaterThanOrEqual(10);

  // Moving the ship cannot move its squares: the marks never use the world position.
  const before = marked(meshes).map(
    (m) => m.getVerticesData(PATTERN_ATTRIBUTE)![0],
  );
  view.root.position.set(500, 0, -80);
  view.root.rotation.y = 1;
  scene.incrementRenderId();
  expect(
    marked(meshes).map((m) => m.getVerticesData(PATTERN_ATTRIBUTE)![0]),
  ).toEqual(before);
  view.dispose();
}, 60_000);

it("keeps two ships with different patterns apart, and switches with the theme", async () => {
  const one = await build("test-checks"),
    two = await build("test-other");
  const a = marked(one.meshes)[0].material as PBRMaterial,
    b = marked(two.meshes)[0].material as PBRMaterial;
  expect(a).not.toBe(b);
  expect(colours(a).patternA).toEqual([1, 0.5, 0, 1]);
  expect(colours(b).patternA).toEqual([0, 1, 0, 1]);

  // Every mesh drawn with a marked material supplies the attribute.
  for (const mesh of one.meshes)
    if (
      (mesh.material as PBRMaterial)?.pluginManager?.getPlugin("PatternPaint")
    )
      expect(mesh.isVerticesDataPresent(PATTERN_ATTRIBUTE)).toBe(true);

  one.view.setTheme("federation");
  expect(colours(a).patternA[3]).toBe(0);
  one.view.setTheme("test-other" as "federation");
  expect(colours(a).patternA).toEqual([0, 1, 0, 1]);
  one.view.dispose();
  two.view.dispose();
}, 60_000);

it("dulls the paint of a theme that asks for it, and nothing else", async () => {
  const { view, meshes } = await build("test-other");
  const gloss = () => {
    const seen = { paint: new Set<number>(), rest: new Set<number>() };
    for (const { material, metadata } of meshes)
      if (metadata?.authoredStudy && material instanceof PBRMaterial)
        seen[
          material.metadata?.[MOLDED_FINISH_KEY]?.startsWith("plastic")
            ? "paint"
            : "rest"
        ].add(material.metallicF0Factor);
    return { paint: [...seen.paint], rest: [...seen.rest] };
  };
  expect(gloss()).toEqual({ paint: [0.3], rest: [1] });
  view.setTheme("federation");
  expect(gloss()).toEqual({ paint: [1], rest: [1] });
  view.dispose();
}, 60_000);

it("adds nothing to a ship whose theme has no pattern", async () => {
  const { view, meshes } = await build("federation");
  expect(meshes.some((m) => m.isVerticesDataPresent(PATTERN_ATTRIBUTE))).toBe(
    false,
  );
  view.dispose();
}, 60_000);

it("keeps the squares when a hull is simplified for other players", () => {
  const boxes = Array.from({ length: 8 }, (_, i) => {
    const box = CreateBox(`far-${i}`, {}, scene);
    box.material = new PBRMaterial(`far-${i}`, scene);
    return box;
  });
  expect(compactExterior(boxes)!.surface.paintwork).toBeUndefined();
  new PatternPaint(boxes[3].material as PBRMaterial, checks);
  const count = boxes[0].getTotalVertices() * 3;
  const marks = new Float32Array(count).map((_, i) => i % 3);
  boxes[3].setVerticesData(PATTERN_ATTRIBUTE, marks, false, 3);
  const { mesh, surface } = compactExterior(boxes)!;
  const kept = mesh.getVerticesData(PATTERN_ATTRIBUTE)!;
  expect(kept).toHaveLength(8 * count);
  expect(Array.from(kept).slice(3 * count, 4 * count)).toEqual([...marks]);
  expect(kept.slice(0, 3 * count).some(Boolean)).toBe(false);
  expect(colours(mesh.material as PBRMaterial).patternA).toEqual([
    1, 0.5, 0, 1,
  ]);
  expect(surface.paintwork!.pattern).toBe(checks);
  // Dark paint stays blue only with the grading of the close model.
  expect((mesh.material as PBRMaterial).imageProcessingConfiguration).toBe(
    moldedImageProcessing(scene),
  );
});
