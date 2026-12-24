import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Scene } from "@babylonjs/core/scene";
import { describe, expect, it } from "vitest";
import { createInsetNativeBatches } from "../inset-native-batches";
import { setMeshRole } from "../mesh-roles";
import { opensForPlayer, staysSolid } from "../see-player";
import { createStationView } from "./station-view";

const KEYSTONE = { id: "keystone", planId: "keystone", planRevision: 1 };

function setup() {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const root = new TransformNode("station", scene);
  return { engine, scene, root };
}

describe("per-room station render batches (#493 Stage A)", () => {
  it("batches static room geometry by role while keeping hidden rooms behind closed doors disabled and unselectable", () => {
    const { engine, scene, root } = setup();
    try {
      const view = createStationView(scene, root, KEYSTONE, {
        passages: () => ({ doors: new Set() }),
      });
      // Stand in Ship Hall (isolated behind closed doors on Deck 2).
      const player: [number, number] = [198, 83];
      view.update({
        deck: 2,
        player,
        toCamera: [0, -1],
        people: [{ deck: 2, x: player[0], y: player[1] }],
        dt: Infinity,
      });

      expect([...view.rooms.visible]).toEqual(["hall"]);
      const hallNode = view.rooms.node("hall")!;
      const drawnSolid = hallNode
        .getChildMeshes()
        .filter(
          (m) =>
            m.isEnabled() && m.isVisible && m.material === view.materials.solid,
        );
      // One floor+furniture batch and one active wall batch for the whole room.
      expect(drawnSolid.length).toBeLessThanOrEqual(2);
      const floorBatch = drawnSolid.find((m) => m.metadata?.role === "floor");
      const wallBatch = drawnSolid.find((m) => m.metadata?.role === "wall");
      expect(floorBatch).toBeDefined();
      expect(wallBatch).toBeDefined();
      // Circle-of-dots policy is preserved across room batches.
      expect(opensForPlayer(floorBatch!)).toBe(false);
      expect(opensForPlayer(wallBatch!)).toBe(true);

      // Nothing in an unseen room behind closed doors is enabled or selectable.
      const unseenFixture = view.station.plan.fixtures.find(
        (f) => f.room === "arrivals" && f.kind === "map-kiosk",
      )!;
      expect(view.rooms.node("arrivals")?.isEnabled() ?? false).toBe(false);
      expect(view.thing(`station:fixture:${unseenFixture.id}`)).toBeUndefined();

      // Fixtures inside the visible room remain selectable and pickable.
      const visibleFixture = view.station.plan.fixtures.find(
        (f) => f.room === "hall",
      )!;
      const shown = view.thing(`station:fixture:${visibleFixture.id}`);
      expect(shown).toBeDefined();
      expect(shown!.shape.indices.length).toBeGreaterThan(0);

      // Picking along a ray aimed into an unseen room returns nothing.
      const ray = view.thingAt(
        root,
        2,
        new Vector3(134, 2, -117),
        new Vector3(0, -1, 0),
      );
      expect(ray?.pick(10)).toBeUndefined();

      view.dispose();
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it("never merges staysSolid meshes with meshes that open in the circle of dots", () => {
    const { engine, scene, root } = setup();
    try {
      const mat = new PBRMaterial("wall-mat", scene);
      const wallA = MeshBuilder.CreateBox("wall-a", { size: 1 }, scene);
      const wallB = MeshBuilder.CreateBox("wall-b", { size: 1 }, scene);
      const solidA = MeshBuilder.CreateBox("solid-a", { size: 1 }, scene);
      const solidB = MeshBuilder.CreateBox("solid-b", { size: 1 }, scene);
      for (const m of [wallA, wallB, solidA, solidB]) {
        m.parent = root;
        m.material = mat;
        setMeshRole(m, "wall");
      }
      staysSolid(solidA);
      staysSolid(solidB);

      const batches = createInsetNativeBatches(
        scene,
        root,
        [wallA, wallB, solidA, solidB],
        { allowUnidentified: true, manualUpdate: true },
      );
      expect(batches.meshes).toHaveLength(2);
      expect(batches.meshes.filter((m) => opensForPlayer(m))).toHaveLength(1);
      expect(batches.meshes.filter((m) => !opensForPlayer(m))).toHaveLength(1);
      batches.dispose();
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it("batches static InstancedMesh shop goods into one draw per material and respects parent hide", () => {
    const { engine, scene, root } = setup();
    try {
      const mat = new PBRMaterial("shop-mat", scene);
      const protoA = MeshBuilder.CreateBox("proto-a", { size: 0.4 }, scene);
      const protoB = MeshBuilder.CreateBox("proto-b", { size: 0.5 }, scene);
      protoA.material = mat;
      protoB.material = mat;
      protoA.isVisible = false;
      protoB.isVisible = false;
      setMeshRole(protoA, "equipment");
      setMeshRole(protoB, "equipment");

      const groupA = new TransformNode("group-a", scene);
      const groupB = new TransformNode("group-b", scene);
      groupA.parent = root;
      groupB.parent = root;
      const instA = protoA.createInstance("good-a");
      const instB = protoB.createInstance("good-b");
      instA.parent = groupA;
      instB.parent = groupB;
      instA.position.set(1, 0, 0);
      instB.position.set(-1, 0, 0);

      const batches = createInsetNativeBatches(scene, root, [instA, instB], {
        allowUnidentified: true,
        manualUpdate: true,
      });
      expect(batches.meshes).toHaveLength(1);
      const batch = batches.meshes[0]!;
      expect(opensForPlayer(batch)).toBe(true);
      const fullIndices = batch.getTotalIndices();
      expect(fullIndices).toBe(
        protoA.getTotalIndices() + protoB.getTotalIndices(),
      );

      // Hiding one shelf group drops only its triangles from the batch.
      groupA.setEnabled(false);
      batches.update();
      expect(batch.getTotalIndices()).toBe(protoB.getTotalIndices());
      expect(batch.isEnabled()).toBe(true);

      // Hiding the whole room disables the batch completely.
      root.setEnabled(false);
      batches.update();
      expect(batch.isEnabled()).toBe(false);

      batches.dispose();
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });
});
