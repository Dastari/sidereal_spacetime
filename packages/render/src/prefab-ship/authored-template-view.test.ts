import { configureShipBatches } from "./ship-palette";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { hasShipFinishes } from "./ship-finishes";
import { isRoomFitting } from "./orbital-deck-light";
import { configureStructuralDetail } from "./structural-detail";
import { fleetAsset } from "./fleet-test-assets";
import { afterEach, expect, it, vi } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { createPrefabShipView } from "./ship-view";
import { getAuthoredAssetLightSources } from "../authored-asset-lighting";
const runtime = fileURLToPath(
  new URL("../../../../assets/runtime/", import.meta.url),
);
const engines: NullEngine[] = [];
afterEach(() => {
  for (const e of engines.splice(0)) e.dispose();
  vi.unstubAllGlobals();
});
function serveAssets(changed = false) {
  const requests: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: unknown) => {
      const name = String(url);
      requests.push(name);
      if (!name.startsWith("/assets/")) return { ok: false };
      if (name.startsWith("/assets/ship-components/fleet/"))
        return fleetAsset(name);
      const path = join(runtime, name.slice(8));
      if (!existsSync(path)) return { ok: false };
      const b = readFileSync(path);
      if (changed && name.endsWith("template-authored-r001/manifest.json"))
        b[0] ^= 1;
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
  return requests;
}
function makeScene() {
  const e = new NullEngine();
  engines.push(e);
  const s = new Scene(e);
  s.useRightHandedSystem = true;
  return s;
}
it.each(["fed.s.wren", "au.m.crescent", "ind.m.mule"])(
  "admits real authored sources for %s and keeps view/lifecycle ownership coherent",
  async (id) => {
    const requested = serveAssets(),
      scene = makeScene(),
      parent = new TransformNode("placed-ship", scene);
    const v = await createPrefabShipView(scene, prefabById(id)!, {
      catalog: defaultPrefabComponentCatalog(),
      view: "deck",
      parent,
    });
    expect(v.metrics().visualRevision).toBe("template-authored-r001");
    expect(v.metrics().generatedTriangles).toBe(0);
    expect(
      requested.filter((u) => u.includes("ship-components/r004/")),
    ).toEqual([]);
    const pieces = v.root
      .getChildMeshes()
      .flatMap(
        (m) =>
          m.metadata?.authoredStudy?.placementRanges?.map(
            (r: { piece: string }) => r.piece,
          ) ?? [],
      );
    expect(pieces.some((p) => p.startsWith("dorsal."))).toBe(true);
    expect(pieces.some((p) => p.startsWith("reactor."))).toBe(true);
    expect(pieces.some((p) => p.startsWith("drive."))).toBe(true);
    expect(pieces.some((p) => p.startsWith("engine.pod."))).toBe(false);
    expect(requested.some((u) => u.includes("/ship-objects/"))).toBe(false);
    const native = v.root
      .getChildMeshes()
      .filter((m) => m.metadata?.authoredStudy);
    expect(native.length).toBeGreaterThan(0);
    expect(native.every((m) => m.metadata.roleRanges.length > 0)).toBe(true);
    expect(getAuthoredAssetLightSources(scene).length).toBeGreaterThan(0);
    expect(
      scene.lights.some((light) =>
        light.includedOnlyMeshes.some((m) =>
          m.metadata?.authoredStudy?.placementRanges.every(
            (r: { role: string }) => r.role === "floor",
          ),
        ),
      ),
    ).toBe(true);
    const active = native.filter((m) => m.isEnabled()),
      before = active.map((m) => m.computeWorldMatrix(true).getTranslation());
    parent.position.set(80, 0, -31);
    parent.rotation.y = Math.PI / 2;
    expect(v.dressed.labels.length).toBeGreaterThan(0);
    expect(
      v.root.getDescendants().some((node) => node.name.includes(":label:")),
    ).toBe(false);
    expect(scene.textures.some((t) => t.name.includes(":label:"))).toBe(false);
    const matrix = parent.computeWorldMatrix(true);
    active.forEach((m, i) =>
      expect(
        Vector3.Distance(
          m.computeWorldMatrix(true).getTranslation(),
          Vector3.TransformCoordinates(before[i], matrix),
        ),
      ).toBeLessThan(1e-5),
    );
    v.setView("flight");
    expect(v.metrics().generatedTriangles).toBe(0);
    expect(
      native
        .filter((m) => m.isEnabled())
        .every((m) =>
          m.metadata.authoredStudy.placementRanges.every(
            (r: { role: string }) => r.role !== "wall" && r.role !== "post",
          ),
        ),
    ).toBe(true);
    v.setView("deck");
    expect(native.some((m) => m.isEnabled())).toBe(true);
    v.dispose();
    expect(scene.meshes.filter((m) => m.metadata?.authoredStudy)).toHaveLength(
      0,
    );
    expect(getAuthoredAssetLightSources(scene)).toHaveLength(0);
  },
  30000,
);
it("lights Bastion's two cargo grids as one deck-only floor batch", async () => {
  serveAssets();
  const scene = makeScene();
  const view = await createPrefabShipView(scene, prefabById("fed.l.bastion")!, {
    catalog: defaultPrefabComponentCatalog(),
    view: "deck",
  });
  const floors = view.root
    .getChildMeshes()
    .filter((m) => m.name === "cargo deck");
  expect(floors).toHaveLength(1);
  const [floor] = floors;
  expect(floor.isVerticesDataPresent("cabinWeights")).toBe(true);
  expect(floor.isEnabled()).toBe(true);
  expect(floor.isPickable).toBe(false);
  view.setView("flight");
  expect(floor.isEnabled()).toBe(false);
  view.dispose();
  expect(floor.isDisposed()).toBe(true);
}, 30000);

it("fails closed on changed manifest bytes before any native mesh request", async () => {
  // A warm client reuses its verified manifest. Exercise a fresh client
  // against the changed source, independent of any previous test order.
  vi.resetModules();
  const { createPrefabShipView: coldView } = await import("./ship-view");
  const requested = serveAssets(true),
    scene = makeScene();
  await expect(
    coldView(scene, prefabById("fed.s.wren")!, {
      catalog: defaultPrefabComponentCatalog(),
      view: "flight",
    }),
  ).rejects.toThrow("Changed authored template source");
  expect(requested.some((u) => u.endsWith(".glb"))).toBe(false);
  expect(scene.meshes.filter((m) => m.metadata?.authoredStudy)).toHaveLength(0);
  expect(scene.transformNodes).toHaveLength(0);
});

it("remote exterior admission loads no cabin cohort or attached light owners", async () => {
  const requested = serveAssets(),
    scene = makeScene();
  const view = await createPrefabShipView(scene, prefabById("fed.s.wren")!, {
    catalog: defaultPrefabComponentCatalog(),
    view: "flight",
    exteriorOnly: true,
  });
  expect(view.metrics().visualRevision).toBe("template-authored-r001");
  expect(
    view.root
      .getChildMeshes()
      .some((m) =>
        m.metadata?.authoredStudy?.placementRanges.some(
          (r: { piece: string }) => r.piece.startsWith("dorsal."),
        ),
      ),
  ).toBe(true);
  expect(getAuthoredAssetLightSources(scene)).toHaveLength(0);
  expect(requested.some((url) => url.includes("prop.props_"))).toBe(false);
  for (const mesh of view.root
    .getChildMeshes()
    .filter((m) => m.metadata?.authoredStudy)) {
    expect(
      mesh.metadata.authoredStudy.placementRanges.every(
        (r: { object: string; role: string }) =>
          !r.object.startsWith("furnishing:") &&
          r.role !== "floor" &&
          r.role !== "wall",
      ),
    ).toBe(true);
  }
  view.dispose();
  expect(scene.transformNodes).toHaveLength(0);
});

it("coalesces remote opaque receivers without changing native placement coverage or bounds", async () => {
  serveAssets();
  const scene = makeScene();
  // Match the live client's palette batching for the draw budget.
  configureShipBatches(scene);
  const doc = prefabById("fed.s.wren")!;
  const options = {
    catalog: defaultPrefabComponentCatalog(),
    view: "flight" as const,
  };
  const own = await createPrefabShipView(scene, doc, options);
  const remote = await createPrefabShipView(scene, doc, {
    ...options,
    exteriorOnly: true,
  });
  const native = (view: typeof own) =>
    view.root
      .getChildMeshes()
      .filter((m) => m.isEnabled() && m.metadata?.authoredStudy);
  const coverage = (view: typeof own) => {
    const totals = new Map<string, number>();
    for (const mesh of native(view)) {
      for (const r of mesh.metadata.authoredStudy.placementRanges) {
        const key = JSON.stringify([r.object, r.piece, r.role, r.material]);
        totals.set(key, (totals.get(key) ?? 0) + r.indexCount);
      }
    }
    return [...totals].sort(([a], [b]) => a.localeCompare(b));
  };
  expect(coverage(remote)).toEqual(coverage(own));
  // Each illuminated nozzle must retain its own achieved output, including on
  // a remote hull. Only the remaining static receivers can share draws.
  const staticCount = (view: typeof own) =>
    native(view).filter((m) => !m.metadata.driveSource).length;
  // Bound both counts independently. Better batching on the owner view
  // should never cause a remote-view regression by changing a ratio.
  expect(staticCount(own)).toBeLessThanOrEqual(145);
  expect(staticCount(remote)).toBeLessThanOrEqual(106);
  expect(staticCount(remote)).toBeLessThan(staticCount(own));
  expect(native(remote).filter((m) => m.metadata.driveSource).length).toEqual(
    native(own).filter((m) => m.metadata.driveSource).length,
  );
  const bounds = (view: typeof own) => {
    const min = new Vector3(Infinity, Infinity, Infinity);
    const max = new Vector3(-Infinity, -Infinity, -Infinity);
    for (const m of native(view)) {
      m.computeWorldMatrix(true);
      const b = m.getBoundingInfo().boundingBox;
      min.minimizeInPlace(b.minimumWorld);
      max.maximizeInPlace(b.maximumWorld);
    }
    return [...min.asArray(), ...max.asArray()];
  };
  bounds(remote).forEach((v, i) => expect(v).toBeCloseTo(bounds(own)[i], 5));
  expect(
    native(remote).every((m) => !m.metadata.authoredStudy.receiverRegion),
  ).toBe(true);
  own.dispose();
  remote.dispose();
  expect(scene.transformNodes).toHaveLength(0);
}, 30000);

it("replaces both original Wayfarer pod banks and visible machines without baking over access", async () => {
  const requested = serveAssets(),
    scene = makeScene();
  const view = await createPrefabShipView(
    scene,
    prefabById("fed.m.wayfarer")!,
    { catalog: defaultPrefabComponentCatalog(), view: "deck" },
  );
  for (const mode of ["deck", "flight"] as const) {
    view.setView(mode);
    const pieces = new Map<string, string>();
    for (const mesh of view.root.getChildMeshes()) {
      if (!mesh.isEnabled()) continue;
      for (const row of mesh.metadata?.authoredStudy?.placementRanges ?? [])
        pieces.set(row.object, row.piece);
    }
    const ids = [...pieces.values()];
    expect(ids.filter((p) => p === "drive.ion-drive.lg")).toHaveLength(3);
    expect(ids.filter((p) => p === "drive.rcs.md")).toHaveLength(4);
    expect(ids.some((p) => p.startsWith("engine."))).toBe(false);
    if (mode === "deck") {
      expect(pieces.get("Cockpit_command_station")).toBe(
        "prop.props_bridge.command_station",
      );
      expect(pieces.get("Cockpit_pilot_chair")).toBe(
        "module.console.navigation.sm",
      );
      expect(pieces.get("Utility_utility_twin")).toBe("module.life-support.md");
    } else expect(ids.some((p) => p.startsWith("module."))).toBe(false);
  }
  expect(view.mapExhaust).toBeDefined();
  expect(requested.some((u) => u.endsWith("/rcs.md.glb"))).toBe(false);
  view.dispose();
}, 30000);

it("reduces repeated Wren structure in gameplay and keeps exact placement coverage", async () => {
  serveAssets();
  async function measure(full: boolean) {
    const scene = makeScene();
    configureStructuralDetail(
      scene,
      new URLSearchParams(full ? "shipDetail=full" : ""),
    );
    const view = await createPrefabShipView(scene, prefabById("fed.s.wren")!, {
      catalog: defaultPrefabComponentCatalog(),
      view: "deck",
      parent: new TransformNode("test", scene),
    });
    const result = {
      structure: 0,
      equipment: 0,
      placements: new Set<string>(),
    };
    try {
      for (const mesh of view.root.getChildMeshes()) {
        if (!mesh.isEnabled() || !mesh.metadata?.authoredStudy) continue;
        let start = 0;
        for (const r of mesh.metadata.authoredStudy.placementRanges) {
          expect(r.indexStart).toBe(start);
          start += r.indexCount;
          result.placements.add(r.object);
          if (r.role === "equipment") result.equipment += r.indexCount;
          else result.structure += r.indexCount;
        }
        expect(start).toBe(mesh.getTotalIndices());
      }
      return result;
    } finally {
      view.dispose();
    }
  }
  const full = await measure(true),
    reduced = await measure(false);
  expect(reduced.placements).toEqual(full.placements);
  expect(reduced.equipment).toBe(full.equipment);
  expect(reduced.structure).toBeGreaterThan(0);
  expect(reduced.structure).toBeLessThan(full.structure * 0.8);
}, 20000);

it("draws each moving part's plain surfaces as one mesh in one shared material", async () => {
  serveAssets();
  async function measure(joined: boolean) {
    const scene = makeScene();
    configureStructuralDetail(scene, new URLSearchParams("shipDetail=full"));
    if (joined) configureShipBatches(scene);
    const view = await createPrefabShipView(scene, prefabById("fed.s.wren")!, {
      catalog: defaultPrefabComponentCatalog(),
      view: "flight",
      parent: new TransformNode("test", scene),
    });
    try {
      const parts = new Map<string, { plain: number; meshes: number }>();
      const paint = new Map<string, string>();
      const materials = new Set<unknown>();
      let triangles = 0;
      for (const mesh of view.root.getChildMeshes()) {
        const joint = mesh.metadata?.orbitalJoint;
        if (!joint || !mesh.isEnabled()) continue;
        const ranges = mesh.metadata.authoredStudy.placementRanges;
        const material = mesh.material as PBRMaterial;
        const key = `${ranges[0].object}:${joint}`;
        const part = parts.get(key) ?? { plain: 0, meshes: 0 };
        part.meshes++;
        parts.set(key, part);
        triangles += mesh.getTotalIndices() / 3;
        if (hasShipFinishes(material)) {
          part.plain++;
          materials.add(material);
          expect(mesh.hasVertexAlpha).toBe(false);
          expect(mesh.isVerticesDataPresent("uv")).toBe(false);
        }
        const colours = mesh.getVerticesData("color"),
          indices = mesh.getIndices()!;
        for (const r of ranges) {
          const v = indices[r.indexStart] * 4;
          const tint = material.albedoColor.asArray();
          paint.set(
            `${key}:${r.material}`,
            tint.map((c, i) => (c * (colours?.[v + i] ?? 1)).toFixed(5)).join(),
          );
        }
      }
      return { parts, paint, triangles, materials: materials.size };
    } finally {
      view.dispose();
    }
  }
  const before = await measure(false),
    after = await measure(true);
  expect(before.parts.size).toBeGreaterThan(0);
  expect([...after.parts.keys()].sort()).toEqual(
    [...before.parts.keys()].sort(),
  );
  expect(after.triangles).toBe(before.triangles);
  expect(after.paint).toEqual(before.paint);
  expect(before.materials).toBe(0);
  expect(after.materials).toBe(1);
  for (const part of after.parts.values()) expect(part.plain).toBeLessThan(2);
  const count = (m: typeof before) =>
    [...m.parts.values()].reduce((n, p) => n + p.meshes, 0);
  expect(count(after)).toBeLessThan(count(before));
}, 30000);

it("draws the solid surfaces of still equipment once per area, with the same colours and cabin light", async () => {
  serveAssets();
  async function measure(joined: boolean) {
    const scene = makeScene();
    if (joined) configureShipBatches(scene);
    const view = await createPrefabShipView(scene, prefabById("fed.s.wren")!, {
      catalog: defaultPrefabComponentCatalog(),
      view: "deck",
      parent: new TransformNode("test", scene),
    });
    try {
      const surfaces = new Map<string, string[]>();
      const areas = new Map<string, number>();
      let meshes = 0;
      for (const mesh of view.root.getChildMeshes()) {
        const study = mesh.metadata?.authoredStudy;
        if (!study?.equipmentOnly || !mesh.isEnabled()) continue;
        if (mesh.metadata.orbitalJoint) continue;
        meshes++;
        const material = mesh.material as PBRMaterial;
        const tint = material.albedoColor.asArray();
        const indices = mesh.getIndices()!,
          points = mesh.getVerticesData("position")!,
          colours = mesh.getVerticesData("color"),
          light = mesh.getVerticesData("cabinWeights");
        if (hasShipFinishes(material)) {
          expect(light).toBeNull();
          const fitting = isRoomFitting(study.placementRanges);
          const area = `${study.receiverRegion}:${fitting}`;
          areas.set(area, (areas.get(area) ?? 0) + 1);
        }
        for (const r of study.placementRanges) {
          const seen: number[] = [];
          for (let i = 0; i < r.indexCount; i++) {
            const v = indices[r.indexStart + i];
            for (let c = 0; c < 3; c++)
              seen.push(
                points[v * 3 + c],
                tint[c] * (colours?.[v * 4 + c] ?? 1),
              );
            for (let c = 0; light && c < 4; c++) seen.push(light[v * 4 + c]);
          }
          const key = `${r.object}:${r.material}:${study.receiverRegion}`;
          const list = surfaces.get(key) ?? [];
          list.push(seen.map((x) => x.toFixed(4)).join());
          surfaces.set(key, list.sort());
        }
      }
      return { surfaces, areas, meshes };
    } finally {
      view.dispose();
    }
  }
  const before = await measure(false),
    after = await measure(true);
  expect(before.areas.size).toBe(0);
  expect(after.areas.size).toBeGreaterThan(0);
  for (const n of after.areas.values()) expect(n).toBe(1);
  expect(after.meshes).toBeLessThan(before.meshes);
  expect([...after.surfaces.keys()].sort()).toEqual(
    [...before.surfaces.keys()].sort(),
  );
  for (const [key, list] of before.surfaces)
    expect(after.surfaces.get(key), key).toEqual(list);
}, 30000);

it("draws the plates of each floor area once", async () => {
  serveAssets();
  const scene = makeScene();
  configureShipBatches(scene);
  const view = await createPrefabShipView(scene, prefabById("fed.s.wren")!, {
    catalog: defaultPrefabComponentCatalog(),
    view: "deck",
    parent: new TransformNode("test", scene),
  });
  try {
    const floors = new Map<string, Set<string>[]>();
    for (const mesh of view.root.getChildMeshes()) {
      const study = mesh.metadata?.authoredStudy;
      const material = mesh.material as PBRMaterial;
      if (!mesh.isEnabled() || !study) continue;
      const ranges = study.placementRanges as {
        role: string;
        material: string;
      }[];
      if (!ranges.some((r) => r.role === "floor")) continue;
      expect(hasShipFinishes(material)).toBe(false);
      const list = floors.get(study.receiverRegion) ?? [];
      list.push(new Set(ranges.map((r) => r.material)));
      floors.set(study.receiverRegion, list);
    }
    expect(floors.size).toBeGreaterThan(0);
    for (const list of floors.values()) expect(list).toHaveLength(1);
    expect(
      [...floors.values()].some(([m]) => m.has("deck") && m.has("trim")),
    ).toBe(true);
  } finally {
    view.dispose();
  }
}, 30000);
