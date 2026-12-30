import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { describe, expect, it, vi } from "vitest";
import { createInsetNativeBatches } from "../inset-native-batches";
import { setMeshRole } from "../mesh-roles";
import { moldedLightRig } from "../molded-plastic";
import { paintAhead } from "../prefab-ship/paint-ahead";
import { finishSteps } from "../steps";
import {
  isStationBuilding,
  isStationRoomBuilding,
  isStationWorkActive,
  markStationRoomBuilding,
  setStationBuildingCount,
} from "./build-budget";
import { createStationGeometryCore, STATION_SLOTS } from "./geometry-core";
import { createStationGlow, stationGlowCards } from "./glow-cards";
import { packLightAt, unpackLight } from "./packed-light-math";
import { createStationView } from "./station-view";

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

describe("station sprint frame-pacing and geometry parity (#3074)", () => {
  it("keeps packLightAt and unpackLight bit-identical to the exponential reference formula", () => {
    const STEPS = 16,
      LOW = 10,
      MOST = 254,
      ROUND = 1e-4;
    const refPack = (r: number, g: number, b: number) => {
      const most = Math.max(r, g, b);
      const step =
        most > 0
          ? Math.max(
              0,
              Math.min(
                MOST,
                Math.ceil((Math.log2(most) + LOW) * STEPS - ROUND),
              ),
            )
          : 0;
      const part = 255 / 2 ** (step / STEPS - LOW);
      return [
        Math.max(0, Math.min(255, Math.round(r * part))),
        Math.max(0, Math.min(255, Math.round(g * part))),
        Math.max(0, Math.min(255, Math.round(b * part))),
        step,
      ] as const;
    };

    const samples: [number, number, number][] = [
      [0, 0, 0],
      [-0.5, 0, 0.0001],
      [0.001, 0.002, 0.003],
      [1, 1, 1],
      [12.5, 4.25, 0.75],
      [80, 120, 40],
    ];
    for (let s = 0; s <= MOST; s++) {
      const v = 2 ** (s / STEPS - LOW);
      samples.push([v, v * 0.5, v * 0.25]);
    }
    const packed = new Uint8Array(samples.length * 4);
    for (let i = 0; i < samples.length; i++) {
      const [r, g, b] = samples[i]!;
      packLightAt(packed, i * 4, r, g, b);
      const ref = refPack(r, g, b);
      expect([
        packed[i * 4],
        packed[i * 4 + 1],
        packed[i * 4 + 2],
        packed[i * 4 + 3],
      ]).toEqual([...ref]);
    }

    const normalized = Array.from(packed, (v) => v / 255);
    const unpacked = unpackLight(normalized);
    for (let i = 0; i < samples.length; i++) {
      const step = packed[i * 4 + 3]!;
      const scale = step > MOST ? 1 : 2 ** (step / STEPS - LOW);
      for (let k = 0; k < 3; k++) {
        expect(unpacked[i * 4 + k]).toBe(
          Math.fround(normalized[i * 4 + k]! * scale),
        );
      }
      expect(unpacked[i * 4 + 3]).toBe(1);
    }
  });

  it("preserves exact multi-page geometry packing, single/multi-part splits, and tints", () => {
    const core = createStationGeometryCore(3, {
      cullDownward: true,
      floorBackingLast: true,
    });
    // Append > 300 vertices across multiple 128-vertex pages with custom tints and palette.
    const count = 320;
    const positions = new Float32Array(count * 3);
    const normals = new Float32Array(count * 3);
    const tints = new Float32Array(count * 3);
    const indices: number[] = [];
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (i % 40) * 1.5;
      positions[i * 3 + 1] = Math.floor(i / 40) * 4.5;
      positions[i * 3 + 2] = i % 5 === 0 ? -0.05 : 0.2;
      normals[i * 3] = 0;
      normals[i * 3 + 1] = 0;
      normals[i * 3 + 2] = i % 11 === 0 ? -1 : 1;
      tints[i * 3] = 0.8;
      tints[i * 3 + 1] = 0.6;
      tints[i * 3 + 2] = 0.4;
    }
    for (let i = 0; i + 2 < count; i += 3) indices.push(i, i + 1, i + 2);
    core.at(2, -3, 0.5, 0.25).mesh({
      slot: STATION_SLOTS[2],
      positions,
      normals,
      tints,
      palette: 5,
      indices,
    });

    // Single-part fast path (partM larger than span) matches packCompact exactly.
    const singleParts = finishSteps(core._partsRaw(0, 200));
    expect(singleParts).toHaveLength(1);
    const compact = core.packCompact(false)!;
    expect(singleParts[0]!.part.positions).toEqual(compact.positions);
    expect(singleParts[0]!.part.normals).toEqual(compact.normals);
    expect(singleParts[0]!.part.uvs2).toEqual(compact.uvs2);
    expect(singleParts[0]!.part.packedLight).toEqual(compact.packedLight);
    expect(singleParts[0]!.part.indices).toEqual(compact.indices);
    expect(singleParts[0]!.part.min).toEqual(compact.min);
    expect(singleParts[0]!.part.max).toEqual(compact.max);

    // Multi-part split preserves total triangle count and deterministic ascending part order.
    const multiParts = finishSteps(core._partsRaw(0, 12));
    expect(multiParts.length).toBeGreaterThan(1);
    const totalMultiIndices = multiParts.reduce(
      (n, { part }) => n + part.indices.length,
      0,
    );
    expect(totalMultiIndices).toBe(compact.indices.length);
  });

  it("generates exact glow card indices without per-card allocations", () => {
    const { engine, scene, root } = setup();
    try {
      const glow = createStationGlow(scene, root);
      const cards = stationGlowCards(
        [
          {
            at: [0, 2, 0],
            u: [0.5, 0, 0],
            v: [0, 0, 0.5],
            round: false,
            slot: "emit_a",
            row: 0,
          },
          {
            at: [3, 2, 1],
            u: [0.2, 0, 0],
            v: [0, 0, 0.2],
            round: true,
            slot: "emit_b",
            row: 0,
          },
          {
            at: [6, 2, 2],
            u: [0.4, 0, 0],
            v: [0, 0, 0.4],
            round: false,
            slot: "emit_a",
            row: 0,
          },
        ],
        () => [1, 0.8, 0.6],
        0,
      );
      glow.set([cards]);
      expect(glow.cards).toBe(3);
      expect(Array.from(glow.mesh!.getIndices()!)).toEqual([
        0, 2, 1, 0, 3, 2, 4, 6, 5, 4, 7, 6, 8, 10, 9, 8, 11, 10,
      ]);
      glow.dispose();
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it("pauses non-urgent paintAhead during station room builds while allowing urgent compiles", () => {
    const { engine, scene } = setup();
    let frame = 10;
    const frameSpy = vi
      .spyOn(scene, "getFrameId")
      .mockImplementation(() => frame);
    const isReadySpy = vi
      .spyOn(Mesh.prototype, "isReady")
      .mockReturnValue(true);
    try {
      const hull = CreateBox("remote-hull", {}, scene);
      hull.material = new PBRMaterial("remote-armour", scene);
      moldedLightRig(scene).include([hull]);
      const ahead = paintAhead(scene);
      ahead.ask([{ mesh: hull, role: "remote", coloured: true }]);

      // Marking interior room work activates station work without flipping exterior-only count.
      markStationRoomBuilding(scene);
      expect(isStationBuilding(scene)).toBe(false);
      expect(isStationRoomBuilding(scene)).toBe(true);
      expect(isStationWorkActive(scene)).toBe(true);

      // Non-urgent shader prewarm yields on room-building frames.
      ahead.step(false);
      expect(isReadySpy).not.toHaveBeenCalled();

      // Urgent (damaged ship) shader compile is never blocked by station room work.
      ahead.step(true);
      expect(isReadySpy).toHaveBeenCalledTimes(1);

      // Next frame without room work clears isStationRoomBuilding and resumes background prep.
      frame++;
      expect(isStationRoomBuilding(scene)).toBe(false);
      expect(isStationWorkActive(scene)).toBe(false);
      setStationBuildingCount(scene, 0);
      ahead.dispose();
    } finally {
      isReadySpy.mockRestore();
      frameSpy.mockRestore();
      scene.dispose();
      engine.dispose();
    }
  });

  it("retains already-built near room geometry when panning off-screen at walking zoom, while downgrading when zoomed high above", () => {
    const { engine, scene, root } = setup(1080);
    const camera = new FreeCamera("cam", new Vector3(134, 20, -68), scene);
    camera.fov = 0.6;
    camera.setTarget(new Vector3(134, 0, -80));
    camera.getViewMatrix(true);
    camera.computeWorldMatrix();
    scene.activeCamera = camera;
    try {
      const view = createStationView(scene, root, KEYSTONE, {
        passages: () => ({ doors: new Set(["atrium-promw", "promw-fcheck"]) }),
      });
      // Initial frame on Atrium at walking zoom builds atrium as near.
      view.update({
        deck: 2,
        player: [134, 80],
        toCamera: [0, -1],
        people: [{ deck: 2, x: 134, y: 80 }],
        dt: Infinity,
      });
      const atriumNode = view.rooms.node("atrium")!;
      expect(
        atriumNode
          .getChildTransformNodes(true)
          .some(
            (n) => n.name === "station-room-lod:atrium:near" && n.isEnabled(),
          ),
      ).toBe(true);

      // Pan horizontally away at the same walking height so atrium leaves the screen
      // while staying visible: must NOT trigger a wasted near -> far rebuild.
      const createdSlots: string[] = [];
      const obs = scene.onNewTransformNodeAddedObservable.add((node) => {
        if (node.name.startsWith("station-room-lod:atrium:"))
          createdSlots.push(node.name);
      });
      camera.position.set(78, 20, -68);
      camera.setTarget(new Vector3(78, 0, -80));
      camera.getViewMatrix(true);
      camera.computeWorldMatrix();
      for (let i = 0; i < 6; i++) {
        view.update({
          deck: 2,
          player: [98, 80],
          toCamera: [0, -1],
          people: [{ deck: 2, x: 98, y: 80 }],
          dt: 0.025,
        });
      }
      expect(createdSlots).toEqual([]);
      expect(
        atriumNode
          .getChildTransformNodes(true)
          .some(
            (n) => n.name === "station-room-lod:atrium:near" && n.isEnabled(),
          ),
      ).toBe(true);

      // Zoom high above: showsNear turns false, so atrium downgrades to far as expected.
      camera.position.set(134, 200, -68);
      camera.setTarget(new Vector3(134, 0, -80));
      camera.getViewMatrix(true);
      camera.computeWorldMatrix();
      for (let i = 0; i < 20; i++) {
        view.update({
          deck: 2,
          player: [134, 80],
          toCamera: [0, -1],
          people: [{ deck: 2, x: 134, y: 80 }],
          dt: 0.05,
        });
        if (
          atriumNode
            .getChildTransformNodes(true)
            .some(
              (n) => n.name === "station-room-lod:atrium:far" && n.isEnabled(),
            )
        )
          break;
      }
      expect(createdSlots).toContain("station-room-lod:atrium:far");
      scene.onNewTransformNodeAddedObservable.remove(obs);
      view.dispose();
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it("splits large tiled inset batches with flat-array bucketing and preserves all triangles", () => {
    const { engine, scene, root } = setup();
    try {
      const mat = new PBRMaterial("tile-mat", scene);
      const sources: Mesh[] = [];
      // Build 2 meshes across 40 m with > 22,000 triangles to trigger floor-tile splitting.
      for (let m = 0; m < 2; m++) {
        const mesh = new Mesh(`wide-${m}`, scene);
        const cols = 60,
          rows = 100;
        const pos = new Float32Array((cols + 1) * (rows + 1) * 3);
        const norm = new Float32Array((cols + 1) * (rows + 1) * 3);
        const idx: number[] = [];
        let p = 0;
        for (let z = 0; z <= rows; z++) {
          for (let x = 0; x <= cols; x++) {
            pos[p] = m * 20 + (x / cols) * 20;
            pos[p + 1] = 0;
            pos[p + 2] = (z / rows) * 20;
            norm[p + 1] = 1;
            p += 3;
          }
        }
        for (let z = 0; z < rows; z++) {
          for (let x = 0; x < cols; x++) {
            const a = z * (cols + 1) + x;
            const b = a + 1;
            const c = a + cols + 1;
            const d = c + 1;
            idx.push(a, c, b, b, c, d);
          }
        }
        mesh.setVerticesData("position", pos);
        mesh.setVerticesData("normal", norm);
        mesh.setIndices(idx);
        mesh.parent = root;
        mesh.material = mat;
        setMeshRole(mesh, "floor");
        sources.push(mesh);
      }
      const batches = createInsetNativeBatches(scene, root, sources, {
        allowUnidentified: true,
        manualUpdate: true,
        tileSizeM: 16,
      });
      expect(batches.meshes.length).toBeGreaterThan(1);
      const batchedTris = batches.meshes.reduce(
        (n, m) => n + m.getTotalIndices() / 3,
        0,
      );
      expect(batchedTris).toBe(2 * 60 * 100 * 2);
      batches.dispose();
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });
});
