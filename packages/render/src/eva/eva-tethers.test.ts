import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { CREW_STUDY } from "@sidereal/content/crew-study";
import { createAppearFades, shareOf } from "../appear-fade";
import { createRemoteCrew, type RemoteCrewState } from "../crew/remote-crew";
import { createVoxelCrewVisual } from "../crew/voxel-crew";
import {
  createEvaTethers,
  evaTetherMount,
  type EvaTetherSceneState,
} from "./eva-tethers";

const link: EvaTetherSceneState = {
  sourceCharacterId: "pilot",
  targetKind: "eva_body",
  targetId: "mate",
  mode: "tow",
  maxLengthM: 20,
};
const mate: RemoteCrewState = {
  id: "mate",
  name: "Mate",
  localX: 2,
  localY: -3,
  elevation: 0.5,
  connected: false,
  sprinting: false,
  seated: false,
  dead: false,
  aimActive: false,
  aimAngle: 0,
  shotSequence: 0n,
  appearance: {},
  heldItem: null,
  eva: {
    phase: "free",
    localHeading: 0,
    forward: 0,
    strafe: 0,
    turn: 0,
    walking: false,
    cycling: false,
  },
};

// Recover the actual centre of a tube cross section in render coordinates.
function point(mesh: AbstractMesh, fraction: number) {
  const vertices = mesh.getVerticesData(VertexBuffer.PositionKind)!;
  const start = (vertices.length - 18) * fraction;
  const centre = Vector3.Zero();
  for (let i = 0; i < 6; i++)
    centre.addInPlace(Vector3.FromArray(vertices, start + i * 3));
  return Vector3.TransformCoordinates(
    centre.scale(1 / 6),
    mesh.computeWorldMatrix(true),
  );
}

describe("projected EVA tether presentation", () => {
  let engine: NullEngine;
  function setup() {
    engine = new NullEngine();
    const scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    new FreeCamera("camera", new Vector3(0, 3, 10), scene);
    const ship = new TransformNode("ship", scene);
    const mesh = () => scene.getMeshByName("eva-tether")!;
    return { scene, ship, mesh };
  }
  afterEach(() => engine.dispose());

  it("joins the animated belt to an interpolated remote marker across a rotating ship frame", async () => {
    const { scene, ship, mesh } = setup();
    const bytes = (file: string) =>
      new Uint8Array(
        readFileSync(
          new URL(
            `../../../../assets/runtime/crew/${CREW_STUDY.revision}/${file}`,
            import.meta.url,
          ),
        ),
      );
    const crew = await createVoxelCrewVisual(
      scene,
      ship,
      bytes("crew-body.glb"),
      {
        faceAtlas: false,
        studyAnimation: bytes("anim/crew-anims.glb"),
      },
    );
    const belt = crew.socketNodes["socket.belt"];
    let now = 0;
    const remote = createRemoteCrew(scene, ship, {
      fullBodies: 0,
      now: () => now,
    });
    const cables = createEvaTethers(scene, ship, (id, out) =>
      id === "pilot" ? evaTetherMount(belt, out) : remote.tetherMount(id, out),
    );
    crew.root.position.set(-4, 0.5, 1);
    crew.update({ moving: false, seated: false, eva: mate.eva });
    remote.sync([mate]);
    remote.frame(true);
    now = 50;
    remote.sync([{ ...mate, localX: 3 }]);
    now = 100;
    remote.frame(true);
    ship.rotation.y = 1.2;
    scene.onAfterAnimationsObservable.add(() => cables.update([link]));
    scene.render();
    const cable = mesh();
    expect(cable.isPickable).toBe(false);
    expect(
      Vector3.Distance(point(cable, 0), belt.getAbsolutePosition()),
    ).toBeLessThan(1e-5);
    const target = Vector3.TransformCoordinates(
      new Vector3(2.5, 1.3, 3),
      ship.getWorldMatrix(),
    );
    expect(Vector3.Distance(point(cable, 1), target)).toBeLessThan(1e-5);
    crew.root.rotation.y = 1;
    ship.rotation.y = 2;
    scene.render();
    expect(mesh()).toBe(cable);
    expect(
      Vector3.Distance(point(cable, 0), belt.getAbsolutePosition()),
    ).toBeLessThan(1e-5);
    remote.frame(false);
    scene.render();
    expect(cable.isDisposed()).toBe(true);
    remote.frame(true);
    scene.render();
    expect(cables.count).toBe(1);
    remote.sync([]);
    scene.render();
    expect(cables.count).toBe(0);
    remote.dispose();
    cables.dispose();
    crew.dispose();
  });

  it("reuses geometry for mode changes, bows only slack cable and releases vanished links", () => {
    const { scene, ship, mesh } = setup();
    const mounts = new Map([
      ["pilot", new Vector3(1, 2, 3)],
      ["mate", new Vector3(6, 2, 3)],
    ]);
    const cables = createEvaTethers(scene, ship, (id, out) => {
      const mount = mounts.get(id);
      if (!mount) return false;
      out.copyFrom(mount);
      return true;
    });
    cables.update([{ ...link, mode: "slack" }]);
    const cable = mesh();
    const previous = cable.getVertexBuffer(VertexBuffer.PositionKind);
    expect(point(cable, 0.5).z).toBeGreaterThan(3.4);
    cables.update([{ ...link, mode: "slack", maxLengthM: 5 }]);
    expect(point(cable, 0.5).z).toBeCloseTo(3);
    mounts.get("mate")!.x = 9;
    cables.update([{ ...link, mode: "reel_in" }]);
    expect(mesh()).toBe(cable);
    expect(cable.getVertexBuffer(VertexBuffer.PositionKind)).toBe(previous);
    expect(point(cable, 0.5).x).toBeCloseTo(5);
    expect(point(cable, 0.5).z).toBeCloseTo(3);
    const upload = vi.spyOn(cable, "updateVerticesData");
    mounts.get("pilot")!.z += 1;
    mounts.get("mate")!.z += 1;
    cables.update([{ ...link, mode: "reel_in" }]);
    expect(upload).not.toHaveBeenCalled();
    expect(point(cable, 0.5).z).toBeCloseTo(4);
    cables.update([]);
    expect(cable.isDisposed()).toBe(true);
    cables.dispose();
    expect(scene.getMaterialByName("eva-tether")).toBeNull();
  });

  it("lets a line come and go with the person who hangs on it, but fires and cuts it at once", () => {
    const { scene, ship, mesh } = setup();
    vi.spyOn(AbstractMesh.prototype, "isReady").mockReturnValue(true);
    vi.spyOn(Mesh.prototype, "isReady").mockReturnValue(true);
    const fades = createAppearFades(scene);
    let ms = 0;
    fades.settle();
    for (; ms < 2000; ms += 100) fades.step(ms);
    const remote = createRemoteCrew(scene, ship, {
        fullBodies: 0,
        now: () => ms,
      }),
      cables = createEvaTethers(
        scene,
        ship,
        remote.tetherMount,
        undefined,
        remote.linePerson,
      ),
      anchor = {
        ...link,
        sourceCharacterId: "mate",
        targetKind: "ship_anchor",
        targetId: "ship",
        anchor: { localX: 4, localY: 2 },
      },
      step = (times: number, there: boolean, on = there) => {
        for (; times > 0; times--) {
          remote.sync(there ? [mate] : []);
          remote.frame(true);
          cables.update(on ? [anchor] : []);
          fades.step((ms += 100));
        }
      },
      shares = () =>
        [mesh(), scene.getMeshByName("eva-anchor")!].map((m) => {
          m.computeWorldMatrix(true);
          return shareOf(m);
        });
    step(3, true);
    for (const share of shares()) {
      expect(share).toBeGreaterThan(0);
      expect(share).toBeLessThan(0.9);
    }
    step(5, true);
    expect(shares()).toEqual([1, 1]);
    const cable = mesh();
    step(3, false);
    expect(mesh()).toBe(cable);
    for (const share of shares()) expect(share).toBeLessThan(0.9);
    // They come back in the middle of it: the same line turns round.
    step(6, true);
    expect(mesh()).toBe(cable);
    expect(shares()).toEqual([1, 1]);
    // Cut and fired again, by somebody who stays in sight.
    step(1, true, false);
    expect(cables.count).toBe(0);
    step(1, true);
    expect(shares()).toEqual([1, 1]);
    step(8, false);
    expect(cables.count).toBe(0);
    expect(scene.getMeshByName("eva-anchor")).toBeNull();
    remote.dispose();
    cables.dispose();
    vi.restoreAllMocks();
  });

  it("projects an anchored link for a deck observer and removes unavailable endpoints immediately", () => {
    const { scene, ship, mesh } = setup();
    const remote = createRemoteCrew(scene, ship, { fullBodies: 0 });
    const cables = createEvaTethers(scene, ship, remote.tetherMount);
    const anchor = {
      ...link,
      sourceCharacterId: "mate",
      targetKind: "ship_anchor",
      targetId: "ship",
      anchor: { localX: 4, localY: 2 },
    };
    ship.rotation.y = Math.PI / 2;
    remote.sync([mate]);
    remote.frame(true);
    cables.update([anchor]);
    expect(
      Vector3.Distance(point(mesh(), 1), new Vector3(-2, 1.3, -4)),
    ).toBeLessThan(1e-5);
    const socket = scene.getMeshByName("eva-anchor")!;
    expect(Vector3.Distance(socket.position, point(mesh(), 1))).toBeLessThan(
      1e-5,
    );
    cables.update([anchor]);
    expect(scene.getMeshByName("eva-anchor")).toBe(socket);
    cables.update([{ ...anchor, anchor: undefined }]);
    expect(socket.isDisposed()).toBe(true);
    expect(mesh()).toBeNull();
    cables.update([{ ...anchor, anchor: { localX: NaN, localY: 2 } }]);
    expect(mesh()).toBeNull();
    remote.sync([{ ...mate, eva: undefined }]);
    cables.update([anchor]);
    expect(mesh()).toBeNull();
    remote.dispose();
    cables.dispose();
  });
});
