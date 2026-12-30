import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Scene } from "@babylonjs/core/scene";
import { describe, expect, it, vi } from "vitest";
import { hasPackedLight } from "../compact-geometry";
import { createInsetNativeBatches } from "../inset-native-batches";
import { canReadPackedLight } from "../packed-light";
import { setMeshRole } from "../mesh-roles";
import { farOfJoined, makeFarForJoining } from "../screen-detail";
import { opensForPlayer, staysSolid } from "../see-player";
import { createStationGeometry } from "./geometry";
import { createStationView } from "./station-view";
import {
  createNeonMaterials,
  createNeonRoom,
  type NeonGlow,
} from "../station-signs/neon";
import { neonStrokes } from "@sidereal/content/station-neon-strokes";

const KEYSTONE = { id: "keystone", planId: "keystone", planRevision: 3 };

function setup(renderHeight = 256) {
  const engine = new NullEngine({
    renderWidth: 512,
    renderHeight,
    textureSize: 512,
    deterministicLockstep: false,
    lockstepMaxSteps: 1,
  });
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
      // The pieces behind the batches take no room on the graphics card, and
      // all that is drawn is there. Its material can read its colours.
      const pieces = hallNode
        .getChildMeshes()
        .filter((m): m is Mesh => m instanceof Mesh && !!m.geometry);
      const onCard = (m: Mesh) => !!m.geometry!.getIndexBuffer();
      expect(pieces.filter((m) => m.isVisible && !onCard(m))).toEqual([]);
      expect(pieces.filter((m) => !m.isVisible && onCard(m))).toEqual([]);
      expect(pieces.filter((m) => !m.isVisible).length).toBeGreaterThan(5);
      for (const m of scene.meshes)
        if (m instanceof Mesh && hasPackedLight(m))
          expect(canReadPackedLight(m.material!), m.name).toBe(true);
      // Circle-of-dots policy is preserved across room batches.
      expect(opensForPlayer(floorBatch!)).toBe(false);
      expect(opensForPlayer(wallBatch!)).toBe(true);

      // Nothing in an unseen room behind closed doors is enabled or selectable.
      const unseenFixture = view.station.plan.fixtures.find(
        (f) => f.room === "arrivals" && f.kind === "map-kiosk",
      )!;
      expect(view.rooms.node("arrivals")?.isEnabled() ?? false).toBe(false);
      expect(view.thing(`station:fixture:${unseenFixture.id}`)).toBeUndefined();

      // Visit a large tiled room (Arrivals), then step back into Ship Hall behind
      // closed doors: every tiled batch in the closed room must be disabled.
      view.update({
        deck: 2,
        player: [134, 117],
        toCamera: [0, -1],
        people: [{ deck: 2, x: 134, y: 117 }],
        dt: Infinity,
      });
      expect(view.rooms.visible.has("arrivals")).toBe(true);
      const arrivalsNode = view.rooms.node("arrivals")!;
      expect(
        arrivalsNode
          .getChildMeshes()
          .some((m) => m.isEnabled(true) && m.isVisible),
      ).toBe(true);

      view.update({
        deck: 2,
        player,
        toCamera: [0, -1],
        people: [{ deck: 2, x: player[0], y: player[1] }],
        dt: Infinity,
      });
      expect([...view.rooms.visible]).toEqual(["hall"]);
      expect(arrivalsNode.isEnabled()).toBe(false);
      expect(
        arrivalsNode.getChildMeshes().filter((m) => m.isEnabled(true)),
      ).toHaveLength(0);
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

  it("splits large rooms into ~16 m floor tiles with tight bounds and box culling while keeping small rooms as one batch", () => {
    const { engine, scene, root } = setup();
    try {
      const mat = new PBRMaterial("tile-mat", scene);
      // Large 48 m x 12 m room with >= 21k triangles (e.g. Atrium / Wharf / Hall).
      const largeSources = Array.from({ length: 8 }, (_, i) => {
        const m = MeshBuilder.CreateGround(
          `large-${i}`,
          { width: 6, height: 6, subdivisions: 40 },
          scene,
        );
        m.parent = root;
        m.position.set(3 + i * 6, 1, 0);
        m.material = mat;
        m.cullingStrategy = AbstractMesh.CULLINGSTRATEGY_STANDARD;
        setMeshRole(m, "wall");
        return m;
      });
      const large = createInsetNativeBatches(scene, root, largeSources, {
        allowUnidentified: true,
        manualUpdate: true,
        tileSizeM: 16,
      });
      expect(large.meshes.length).toBeGreaterThanOrEqual(3);
      for (const batch of large.meshes) {
        expect(batch.cullingStrategy).toBe(
          AbstractMesh.CULLINGSTRATEGY_STANDARD,
        );
        expect(opensForPlayer(batch)).toBe(true);
        const bb = batch.getBoundingInfo().boundingBox;
        expect(bb.maximum.x - bb.minimum.x).toBeLessThan(26);
      }
      const indicesBefore = large.meshes.reduce(
        (sum, m) => sum + m.getTotalIndices(),
        0,
      );
      largeSources[0]!.setEnabled(false);
      large.update();
      const indicesAfter = large.meshes.reduce(
        (sum, m) => sum + (m.isEnabled() ? m.getTotalIndices() : 0),
        0,
      );
      expect(indicesAfter).toBe(
        indicesBefore - largeSources[0]!.getTotalIndices(),
      );
      large.dispose();

      // Small 12 m x 6 m room with >= 21k triangles stays a single batch.
      const smallSources = [0, 1].map((i) => {
        const m = MeshBuilder.CreateGround(
          `small-${i}`,
          { width: 6, height: 6, subdivisions: 75 },
          scene,
        );
        m.parent = root;
        m.position.set(i * 6, 1, 0);
        m.material = mat;
        m.cullingStrategy = AbstractMesh.CULLINGSTRATEGY_STANDARD;
        setMeshRole(m, "floor");
        return m;
      });
      const small = createInsetNativeBatches(scene, root, smallSources, {
        allowUnidentified: true,
        manualUpdate: true,
        tileSizeM: 16,
      });
      expect(small.meshes).toHaveLength(1);
      expect(small.meshes[0]!.cullingStrategy).toBe(
        AbstractMesh.CULLINGSTRATEGY_STANDARD,
      );
      small.dispose();
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it("batches InstancedMesh shop goods even after Babylon attaches world0..world3 instancing buffers", () => {
    const { engine, scene, root } = setup();
    try {
      const mat = new PBRMaterial("inst-mat", scene);
      const proto = MeshBuilder.CreateBox("proto", { size: 0.4 }, scene);
      proto.material = mat;
      proto.isVisible = false;
      setMeshRole(proto, "equipment");
      // Simulate Babylon's post-render instancing buffers on sourceMesh.
      proto.setVerticesData("world0", new Float32Array(4), false, 4);
      proto.setVerticesData("world1", new Float32Array(4), false, 4);
      proto.setVerticesData("world2", new Float32Array(4), false, 4);
      proto.setVerticesData("world3", new Float32Array(4), false, 4);

      const a = proto.createInstance("inst-a");
      const b = proto.createInstance("inst-b");
      a.parent = root;
      b.parent = root;
      a.position.set(1, 0, 0);
      b.position.set(-1, 0, 0);

      const batches = createInsetNativeBatches(scene, root, [a, b], {
        allowUnidentified: true,
        manualUpdate: true,
        tileSizeM: 16,
      });
      expect(batches.meshes).toHaveLength(1);
      expect(batches.metrics.fallbackMeshes).toBe(2);
      expect(batches.metrics.unbatchedMeshes).toBe(0);
      batches.dispose();
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it("draws the plainer versions of joined things while they are small on the screen", async () => {
    const { engine, scene, root } = setup();
    try {
      const paint = new PBRMaterial("paint", scene);
      const made = [-1, 1].map((x) => {
        const ball = MeshBuilder.CreateSphere("ball", { segments: 24 }, scene);
        ball.removeVerticesData("uv");
        ball.setVerticesData(
          "color",
          new Float32Array(ball.getTotalVertices() * 4).fill(1),
        );
        ball.material = paint;
        ball.parent = root;
        ball.position.x = x;
        return ball;
      });
      await makeFarForJoining(made[0]!, 200.4);
      const near = made.map((m) => m.getTotalIndices()),
        shape = farOfJoined(made[0]!)!,
        far = shape.indices!.length,
        original = shape.positions!.slice(),
        serialize = vi.spyOn(shape, "serialize");
      expect(far).toBeLessThan(near[0]! / 4);
      const batches = createInsetNativeBatches(scene, root, made, {
        allowUnidentified: true,
      });
      expect(serialize).not.toHaveBeenCalled();
      expect(shape.positions).toEqual(original);
      expect(batches.meshes).toHaveLength(1);
      const drawn = () => batches.meshes[0]!.getTotalIndices();
      expect(drawn()).toBe(near[0]! + near[1]!);

      const camera = new FreeCamera("eye", new Vector3(0, 0, -60), scene);
      camera.setTarget(Vector3.Zero());
      scene.render();
      // Only the one that has a plainer version changes; the other stays whole.
      expect(drawn()).toBe(far + near[1]!);
      made[1]!.setEnabled(false);
      batches.update();
      expect(drawn()).toBe(far);
      camera.position.z = -2;
      scene.render();
      expect(drawn()).toBe(near[0]!);
      batches.dispose();
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it("culls downward-facing interior triangles and wall-flush fixture back faces below cut height", () => {
    const plain = createStationGeometry(0);
    plain.box("metal", [0, 0, 0], [1, 1, 0.8]);
    expect(plain.triangles).toBe(12); // 6 faces * 2 tris

    const noDown = createStationGeometry(0, { cullDownward: true });
    noDown.box("metal", [0, 0, 0], [1, 1, 0.8]);
    expect(noDown.triangles).toBe(10); // bottom face culled

    const withWall = createStationGeometry(0, {
      cullDownward: true,
      wallBackCull: [
        {
          ax: 0,
          ay: 1,
          tx: 1,
          ty: 0,
          nx: 0,
          ny: 1,
          length: 4,
          maxZ: 0.24,
        },
      ],
    });
    // Low fixture flush against y = 1 wall below the 0.25 m circle-of-dots floor: bottom and +Y back face culled.
    withWall.box("metal", [0.2, 0.4, 0], [0.8, 0.98, 0.24]);
    expect(withWall.triangles).toBe(8);

    // Tall fixture extending above maxZ = 0.24 keeps its back face so neither cut walls nor the circle of dots exposes a hole.
    const tall = createStationGeometry(0, {
      cullDownward: true,
      wallBackCull: [
        {
          ax: 0,
          ay: 1,
          tx: 1,
          ty: 0,
          nx: 0,
          ny: 1,
          length: 4,
          maxZ: 0.24,
        },
      ],
    });
    tall.box("metal", [0.2, 0.4, 0], [0.8, 0.98, 1.0]);
    expect(tall.triangles).toBe(10);
  });

  it("chooses far wall LOD by screen size, upgrades on approach, and preserves sibling keeper nodes", () => {
    // As many lines as make the rooms large enough for the near version.
    const { engine, scene, root } = setup(4320);
    try {
      const camera = new FreeCamera("cam", new Vector3(134, 24, -64), scene);
      camera.setTarget(new Vector3(134, 0, -80));
      scene.activeCamera = camera;
      camera.getViewMatrix(true);
      camera.getProjectionMatrix(true);

      const seenFar = new Map<string, boolean[]>();
      const view = createStationView(scene, root, KEYSTONE, {
        pieces: {
          wall(sink, spec) {
            const key = spec.low ? "low" : "full";
            const list = seenFar.get(key) ?? [];
            list.push(Boolean(spec.far));
            seenFar.set(key, list);
            sink.box("primary", [0, 0, 0], [spec.length, 0.1, 1]);
          },
        },
      });
      // Camera centered on Atrium: own room stays near, off-screen/tiny rooms use far.
      view.update({
        deck: 2,
        player: [134, 80],
        toCamera: [0, -1],
        people: [{ deck: 2, x: 134, y: 80 }],
        dt: Infinity,
      });
      expect(seenFar.get("full")?.includes(false)).toBe(true);
      expect(seenFar.get("full")?.includes(true)).toBe(true);
      const fcheckNode = view.rooms.node("fcheck")!;
      expect(
        fcheckNode
          .getChildTransformNodes(true)
          .some(
            (n) => n.name === "station-room-lod:fcheck:far" && n.isEnabled(),
          ),
      ).toBe(true);

      // Attach a sibling keeper node directly to the room node (same pattern as attachStationShops/Posts).
      const keeper = new TransformNode("shop-keeper:test", scene);
      keeper.parent = fcheckNode;

      // Move camera onto fcheck so it fills the viewport: upgrades to near LOD, disposes far slot, and keeps sibling keeper intact.
      camera.position.set(68, 20, -68);
      camera.setTarget(new Vector3(68, 0, -82));
      camera.getViewMatrix(true);
      // It is made over some frames, and in each of them one of the two is on show.
      const shownSlots = (id: string) =>
        view.rooms
          .node(id)!
          .getChildTransformNodes(true)
          .filter(
            (n) =>
              n.name.startsWith(`station-room-lod:${id}:`) && n.isEnabled(),
          )
          .map((n) => n.name.split(":")[2]!);
      let frames = 0;
      do {
        view.update({
          deck: 2,
          player: [94, 82],
          toCamera: [0, -1],
          people: [{ deck: 2, x: 94, y: 82 }],
          dt: 0.01,
        });
        expect(shownSlots("fcheck")).toHaveLength(1);
      } while (shownSlots("fcheck")[0] === "far" && ++frames < 2000);
      expect(shownSlots("fcheck")).toEqual(["near"]);
      expect(
        scene.getTransformNodeByName("station-room-lod:fcheck:far"),
      ).toBeNull();
      expect(keeper.isDisposed()).toBe(false);
      expect(keeper.parent).toBe(fcheckNode);
      expect(keeper.isEnabled()).toBe(true);

      // Seen from high above, even the room one stands in shows the plainer version.
      camera.position.y = 200;
      camera.getViewMatrix(true);
      // Downgrades share the same per-frame detail budget as upgrades. The
      // original slot stays visible until the replacement can take over.
      frames = 0;
      do {
        view.update({
          deck: 2,
          player: [134, 80],
          toCamera: [0, -1],
          people: [{ deck: 2, x: 134, y: 80 }],
          dt: 0.1,
        });
        expect(shownSlots("atrium")).toHaveLength(1);
      } while (shownSlots("atrium")[0] === "near" && ++frames < 2000);
      expect(shownSlots("atrium")).toEqual(["far"]);
      view.dispose();
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it("builds neon signs as front-facing ridges with box culling and 16 m corridor tiling", () => {
    const { engine, scene, root } = setup();
    try {
      const glow: NeonGlow = {
        texture: null as never,
        halo: (text, icon) => ({
          shape: neonStrokes(text, icon),
          uv: [0, 0, 1, 1],
        }),
      };
      const materials = createNeonMaterials(scene, glow);
      const room = createNeonRoom(
        scene,
        "test-neon",
        [
          {
            id: "a",
            text: "EVERYDAY",
            color: "#33ffcc",
            at: [74, 80],
            z: 2.5,
            facing: 0,
            cap: 0.4,
            maxWidth: 4,
          },
          {
            id: "b",
            text: "OUTSIDE",
            color: "#33ccff",
            at: [110, 80],
            z: 2.5,
            facing: 0,
            cap: 0.4,
            maxWidth: 4,
          },
        ],
        glow,
        materials,
        root,
      );
      // 36 m corridor splits into 2 tiles (2 tube + 2 halo meshes) with standard box culling.
      expect(room.meshes.length).toBe(4);
      for (const m of room.meshes) {
        expect(m.cullingStrategy).toBe(AbstractMesh.CULLINGSTRATEGY_STANDARD);
      }
      const totalTubeTris = room.meshes
        .filter((m) => m.name.endsWith("-tube"))
        .reduce((s, m) => s + m.getTotalIndices() / 3, 0);
      // 3-point open ridge uses <= 4 tris/segment (~1/3 of the old 6-sided closed cylinder).
      const strokeSegs =
        neonStrokes("EVERYDAY").strokes.reduce(
          (s, st) => s + Math.max(0, st.points.length - 1),
          0,
        ) +
        neonStrokes("OUTSIDE").strokes.reduce(
          (s, st) => s + Math.max(0, st.points.length - 1),
          0,
        );
      expect(totalTubeTris).toBe(strokeSegs * 4);
      room.dispose();
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });
});
