import "@babylonjs/core/Meshes/instancedMesh";
import { expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { compactExterior, formationBank } from "./compact-exterior";

it("shares the moving silhouette, keeps accepted bearings per contact and never bakes the turret into the hull", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine),
      root = new TransformNode("prototype", scene);
    const sources = Array.from({ length: 14 }, (_, i) => {
      const mesh = CreateBox("surface:" + i, {}, scene);
      mesh.material = new PBRMaterial("paint", scene);
      mesh.isVisible = false;
      mesh.parent = root;
      if (i >= 8) {
        mesh.metadata = {
          orbitalJoint: i < 12 ? "yaw" : "scan",
          orbitalFrame: Matrix.Identity(),
          authoredStudy: {
            placementRanges: [{ object: "mount:" + Math.floor(i / 2) }],
          },
        };
      }
      return { mesh };
    });
    const compact = compactExterior(sources.map((p) => p.mesh))!;
    expect(compact.mesh.getTotalIndices()).toBe(8 * 36);
    compact.mesh.dispose(false, true);
    const bank = formationBank(
      root,
      () => sources,
      (mesh) => ({ mesh }),
      (parts, parent) => {
        for (const { mesh } of parts) {
          const instance = mesh.createInstance("surface");
          instance.isVisible = true;
          instance.parent = parent;
        }
      },
    );
    const a = new TransformNode("a", scene),
      b = new TransformNode("b", scene);
    const ship = bank.instance(a, "a"),
      peer = bank.instance(b, "b");
    ship.prepareFull(120);
    peer.prepareFull(120);
    ship.updateMotion(0.08, 120, "full");
    const idle = a.getChildMeshes().find((m) => m.metadata?.remoteJoints)!;
    expect(idle.getTotalIndices()).toBe(6 * 36);
    expect(idle.geometry).toBe(
      b.getChildMeshes().find((m) => m.metadata?.remoteJoints)?.geometry,
    );
    const first = Float32Array.from(idle.getVerticesData("position")!);
    vi.spyOn(scene, "getFrameId").mockReturnValue(2);
    peer.updateMotion(0.08, 120, "full");
    expect(first).not.toEqual(idle.getVerticesData("position"));
    const angles = new Map([["mount:4", Math.PI / 2]]);
    ship.activeMounts(new Set(["mount:4"]), angles);
    ship.prepareFull(110);
    ship.updateMotion(0.05, 110, "full");
    const barrel = a
      .getChildMeshes()
      .find(
        (m) =>
          m.metadata?.authoredStudy?.placementRanges[0].object === "mount:4",
      )!;
    const forward = () =>
      Vector3.TransformNormal(
        Vector3.Forward(),
        barrel.computeWorldMatrix(true),
      );
    expect(forward().x).toBeCloseTo(1);
    // Firing one mount must not restart unrelated moving parts at t=0.
    const scanner = a
      .getChildMeshes()
      .find((m) => m.metadata?.orbitalJoint === "scan")!;
    const sharedScanner = bank.sources.find(
      (m) => m.metadata?.orbitalJoint === "scan",
    )!;
    expect(scanner.rotationQuaternion!.y).toBeGreaterThan(0);
    expect(scanner.rotationQuaternion!.y).toBeCloseTo(
      sharedScanner.rotationQuaternion!.y,
      6,
    );
    expect(idle.isEnabled()).toBe(false);
    expect(
      b
        .getChildMeshes()
        .find((m) => m.metadata?.remoteJoints)
        ?.isEnabled(),
    ).toBe(true);
    // The gun that turned, and one drawing for the two machines that did not.
    const drawn = () =>
        a
          .getChildMeshes()
          .filter(
            (m) =>
              m.isVisible &&
              m.isEnabled() &&
              (m.metadata?.remoteJoints || m.metadata?.orbitalJoint),
          ),
      resting = drawn().find((m) => m.metadata.remoteJoints)!;
    expect(drawn()).toHaveLength(2);
    expect(resting.getTotalIndices()).toBe(4 * 36);
    // They turn with those of every other ship.
    expect(resting.getVertexBuffer("position")!.getBuffer()).toBe(
      idle.getVertexBuffer("position")!.getBuffer(),
    );
    ship.lostMounts(["5"]);
    ship.prepareFull(110);
    expect(resting.isDisposed()).toBe(true);
    expect(drawn()).toEqual([barrel, scanner]);
    ship.lostMounts([]);
    ship.prepareFull(110);
    expect(drawn()).toHaveLength(2);
    // On a wreck each machine leans its own way.
    ship.updateMotion(0.05, 110, "full", true);
    ship.prepareFull(110);
    expect(drawn()).toHaveLength(3);
    ship.updateMotion(0.05, 110, "full");
    ship.prepareFull(110);
    expect(drawn()).toHaveLength(2);
    angles.clear();
    ship.activeMounts(new Set(), angles);
    ship.activeMounts(new Set(["mount:5"]), new Map([["mount:5", -0.5]]));
    ship.prepareFull(280);
    ship.updateMotion(0.05, 280, "full");
    expect(forward().x).toBeCloseTo(1);
    expect(barrel.isVisible).toBe(false);
    expect(barrel.getChildMeshes()).toHaveLength(2);
    for (const finish of barrel.getChildMeshes())
      expect(
        Vector3.TransformNormal(
          Vector3.Forward(),
          finish.computeWorldMatrix(true),
        ).x,
      ).toBeCloseTo(1);
    ship.prepareFull(100);
    expect(barrel.isVisible).toBe(true);
    // A wreck: its scanner stands still, also when the same ship beside it goes on.
    const turned = (dead: boolean) => {
      const before = scanner.rotationQuaternion!.y;
      peer.updateMotion(0.3, 120, "full");
      ship.updateMotion(0.3, 100, "full", dead);
      return scanner.rotationQuaternion!.y !== before;
    };
    let picture = 3;
    vi.spyOn(scene, "getFrameId").mockImplementation(() => picture++);
    expect(turned(true)).toBe(false);
    expect(turned(false)).toBe(true);
    ship.releaseFull();
    peer.releaseFull();
    expect(a.getChildMeshes()).toHaveLength(0);
    bank.dispose();
    expect(sources.every((source) => !source.mesh.isDisposed())).toBe(true);
  } finally {
    engine.dispose();
  }
});
