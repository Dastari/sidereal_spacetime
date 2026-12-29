import { afterEach, expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { emptyLayout, stampTile } from "../../content/src/ship-layout";
import { bindConstructionLayout } from "../../sim/src/construction-layout";
import { PINNED_FLOOR_KIT } from "../../sim/src/construction-transactions";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import { compileShownShip } from "@sidereal/sim/visitor-document";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
vi.mock("./installed-equipment", () => ({
  loadEquipmentPrototypes: async () => new Map(),
  equipmentPlacement: (
    scene: Scene,
    parent: TransformNode,
    asset: any,
    p: any,
  ) => {
    const node = new TransformNode(p.id, scene);
    node.parent = parent;
    node.metadata = { partId: p.id, assetId: asset.id };
    node.position.set(p.position[0], p.position[2], -p.position[1]);
    const mesh = new Mesh("native-" + p.id, scene);
    mesh.parent = node;
    return { node, meshes: [mesh], lighting: { dispose: vi.fn() } };
  },
}));
import { CONSTRUCTION_ROOF_PIN } from "@sidereal/content/construction-roof";
import * as roofLoader from "./construction-roofs";
import { loadConstructionInstance } from "./construction-instance";
afterEach(() => vi.unstubAllGlobals());
function fixture() {
  const layout = emptyLayout("instance", "lower");
  layout.decks.push({
    ...layout.decks[0],
    id: "upper",
    name: "Upper",
    order: 1,
    elevation: 128,
  });
  layout.tiles.push(
    stampTile("lower-floor", "lower", "rectangle", [0, 0]),
    stampTile("upper-floor", "upper", "rectangle", [64, 0]),
  );
  const doc = bindConstructionLayout(layout).document;
  const n = PINNED_FLOOR_KIT.parts.find((p) => p.id === "square-2m")!.native;
  const catalog = {
    entries: [
      {
        asset: {
          id: n.assetId,
          category: "floor",
          visual: { sha256: n.sha256, nodePrefix: n.nodePrefix, revision: 2 },
        },
        placements: [{ id: "old-wayfarer-floor", position: [-5, -9, 0] }],
      },
    ],
  };
  return { doc, catalog };
}
test("selected deck uses only authored instance placement and metre elevation, ignoring installed Wayfarer placements", async () => {
  const { doc, catalog } = fixture();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, json: async () => catalog })),
  );
  const engine = new NullEngine(),
    scene = new Scene(engine),
    root = new TransformNode("instance", scene);
  try {
    const result = await loadConstructionInstance(scene, root, {
      instanceId: "instance",
      deckId: "upper",
      documentJson: JSON.stringify(doc),
    });
    expect(result.placements).toHaveLength(1);
    expect(result.placements[0].node.metadata).toMatchObject({
      partId: "upper-floor",
      instanceId: "instance",
      deckId: "upper",
    });
    expect(result.placements[0].node.position.asArray()).toEqual([2, 4, -0]);
    expect(result.walkingElevation).toBe(4.1875);
    expect(result.placements[0].meshes[0].isPickable).toBe(true);
    expect(result.placements[0].meshes[0].metadata).toMatchObject({
      partId: "upper-floor",
      category: "floor",
      instanceId: "instance",
      deckId: "upper",
    });
    expect(scene.meshes.some((m) => m.name.includes("old-wayfarer"))).toBe(
      false,
    );
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
test("wrong native revision hash fails instead of substituting a current catalog asset", async () => {
  const { doc, catalog } = fixture();
  catalog.entries[0].asset.visual.sha256 = "0".repeat(64);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, json: async () => catalog })),
  );
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    await expect(
      loadConstructionInstance(scene, new TransformNode("instance", scene), {
        instanceId: "instance",
        deckId: "upper",
        documentJson: JSON.stringify(doc),
      }),
    ).rejects.toThrow("Pinned");
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

test("a later roof failure releases already-allocated floor placements without disposing the world", async () => {
  const { doc, catalog } = fixture();
  doc.roofKit = CONSTRUCTION_ROOF_PIN;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, json: async () => catalog })),
  );
  const failure = vi
    .spyOn(roofLoader, "loadConstructionRoofs")
    .mockRejectedValue(Error("roof failed"));
  const engine = new NullEngine(),
    scene = new Scene(engine),
    parent = new TransformNode("instance", scene);
  const observerCount = scene.onBeforeRenderObservable.observers.length;
  try {
    await expect(
      loadConstructionInstance(scene, parent, {
        instanceId: "instance",
        deckId: "upper",
        documentJson: JSON.stringify(doc),
      }),
    ).rejects.toThrow("roof failed");
    expect(failure).toHaveBeenCalledTimes(1);
    expect(parent.isDisposed()).toBe(false);
    expect(parent.getChildMeshes()).toHaveLength(0);
    expect(parent.getChildTransformNodes()).toHaveLength(0);
    expect(scene.onBeforeRenderObservable.observers).toHaveLength(
      observerCount,
    );
  } finally {
    failure.mockRestore();
    scene.dispose();
    engine.dispose();
  }
});

test("a ship that is drawn whole asks for no floor of the old kit", async () => {
  const fetched = vi.fn();
  vi.stubGlobal("fetch", fetched);
  const doc = prefabConstructionDocument(
    prefabById("fed.l.bastion")!,
    defaultPrefabComponentCatalog(),
  );
  const engine = new NullEngine(),
    scene = new Scene(engine),
    root = new TransformNode("instance", scene);
  try {
    const result = await loadConstructionInstance(scene, root, {
      instanceId: doc.layout.id,
      deckId: "deck-0",
      documentJson: JSON.stringify(doc),
    });
    expect(fetched).not.toHaveBeenCalled();
    expect(result.placements).toHaveLength(0);
    expect(root.getChildMeshes()).toHaveLength(0);
    // The place to walk on and the camera still come from its layout.
    expect(result.walkingElevation).toBe(PINNED_FLOOR_KIT.datums.floorTop / 32);
    expect(result.cameraFrame.halfExtent).toBeGreaterThan(5);
    const compiled = JSON.parse(
      compileShownShip(JSON.stringify(doc)).canonical,
    );
    const verts = compiled.layout.tiles
      .filter((t: { deckId: string }) => t.deckId === "deck-0")
      .flatMap((t: { vertices: [number, number][] }) => t.vertices);
    const minX = Math.min(...verts.map((p: [number, number]) => p[0])) / 32;
    const maxX = Math.max(...verts.map((p: [number, number]) => p[0])) / 32;
    const minY = Math.min(...verts.map((p: [number, number]) => p[1])) / 32;
    const maxY = Math.max(...verts.map((p: [number, number]) => p[1])) / 32;
    expect(result.cameraFrame).toEqual({
      centerX: (minX + maxX) / 2,
      centerY: (minY + maxY) / 2,
      halfExtent: Math.max(maxX - minX, maxY - minY) / 2,
      halfX: (maxX - minX) / 2,
      halfY: (maxY - minY) / 2,
    });
    await expect(
      loadConstructionInstance(scene, root, {
        instanceId: "wrong-instance",
        deckId: "deck-0",
        documentJson: JSON.stringify(doc),
      }),
    ).rejects.toThrow("mismatch");
    await expect(
      loadConstructionInstance(scene, root, {
        instanceId: doc.layout.id,
        deckId: "missing-deck",
        documentJson: JSON.stringify(doc),
      }),
    ).rejects.toThrow("mismatch");
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
