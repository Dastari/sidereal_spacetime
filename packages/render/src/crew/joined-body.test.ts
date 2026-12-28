import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { BoundingInfo } from "@babylonjs/core/Culling/boundingInfo";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { SURFACE_FINISHES, type SurfaceFamily } from "../molded-plastic";
import { finishRow } from "../prefab-ship/ship-finishes";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import {
  givesShape,
  inPicture,
  joinedIndices,
  wornMeshes,
} from "./joined-body";
import { createRemoteCrew, type RemoteCrewState } from "./remote-crew";

const asset = (url: string) =>
  new Uint8Array(
    readFileSync(
      new URL(
        url.replace("/assets/", "../../../../assets/runtime/"),
        import.meta.url,
      ),
    ),
  );
const loadContainer = SceneLoader.LoadAssetContainerAsync.bind(SceneLoader);
let engine: NullEngine, scene: Scene;
beforeEach(() => {
  vi.spyOn(SceneLoader, "LoadAssetContainerAsync").mockImplementation(
    (root, file, ...args) =>
      loadContainer(
        root,
        typeof file === "string" ? asset(file) : file,
        ...args,
      ),
  );
  vi.stubGlobal("fetch", async (url: string) => new Response(asset(url)));
  engine = new NullEngine();
  scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  new FreeCamera("camera", new Vector3(0, 2, 6), scene).setTarget(
    new Vector3(0, 1, 0),
  );
  (engine as unknown as { getDeltaTime: () => number }).getDeltaTime = () => 16;
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const person = {
  ...{ id: "a", name: "A", localX: 0, localY: 0, elevation: 0 },
  ...{ connected: true, sprinting: false, seated: false, dead: false },
  ...{ aimActive: false, aimAngle: 0, shotSequence: 0n },
  heldItem: "compact-carbine",
  appearance: {
    equippedComponents: {
      uniform: "wardrobe-uniform-engineering",
      boots: "wardrobe-basic-deck-boots",
    },
  } as RemoteCrewState["appearance"],
} satisfies RemoteCrewState;

/** Every corner of the solid parts of these meshes as the graphics card places it, sorted. */
function corners(meshes: readonly AbstractMesh[]) {
  const out: string[] = [],
    at = new Vector3(),
    sum = new Vector3();
  for (const mesh of meshes) {
    const world = mesh.computeWorldMatrix(true),
      points = mesh.getVerticesData("position")!,
      skin = mesh.skeleton;
    skin?.prepare(true);
    const moves = skin?.getTransformMatrices(mesh),
      ids = mesh.getVerticesData("matricesIndices"),
      shares = mesh.getVerticesData("matricesWeights");
    for (const i of mesh.getIndices()!) {
      if (!moves || !ids || !shares)
        Vector3.TransformCoordinatesFromFloatsToRef(
          ...([
            points[i * 3]!,
            points[i * 3 + 1]!,
            points[i * 3 + 2]!,
          ] as const),
          world,
          at,
        );
      else {
        sum.setAll(0);
        for (let k = i * 4; k < i * 4 + 4; k++) {
          if (!shares[k]) continue;
          Vector3.TransformCoordinatesFromFloatsToRef(
            ...([
              points[i * 3]!,
              points[i * 3 + 1]!,
              points[i * 3 + 2]!,
            ] as const),
            Matrix.FromArray(moves, ids[k]! * 16),
            at,
          );
          sum.addInPlace(at.scaleInPlace(shares[k]!));
        }
        Vector3.TransformCoordinatesToRef(sum, world, at);
      }
      out.push([at.x, at.y, at.z].map((v) => v.toFixed(3)).join());
    }
  }
  return out;
}
/** How many corners of one lie further than a millimetre or two from all of the other. */
function strays(a: string[], b: string[]) {
  const cells = new Set<string>();
  for (const at of b) {
    const [x, y, z] = at.split(",").map(Number) as [number, number, number];
    for (const dx of [-2, -1, 0, 1, 2])
      for (const dy of [-2, -1, 0, 1, 2])
        for (const dz of [-2, -1, 0, 1, 2])
          cells.add(
            [
              Math.round(x * 1000) + dx,
              Math.round(y * 1000) + dy,
              Math.round(z * 1000) + dz,
            ].join(),
          );
  }
  return a.filter(
    (at) =>
      !cells.has(
        at
          .split(",")
          .map((v) => Math.round(Number(v) * 1000))
          .join(),
      ),
  ).length;
}

/** How many corners there are of each colour and roughness. */
function paints(meshes: readonly AbstractMesh[]) {
  const all: Record<string, number> = {};
  for (const mesh of meshes) {
    const material = mesh.material as PBRMaterial,
      common = material.name === "crew-solid",
      colours = mesh.getVerticesData("color"),
      size = mesh.getVertexBuffer("color")?.getSize() ?? 0,
      { albedoColor: tint } = material;
    for (let i = 0; i < mesh.getTotalVertices(); i++) {
      const own = [0, 1, 2].map((k) => colours?.[i * size + k] ?? 1),
        colour = [tint.r, tint.g, tint.b].map((t, k) =>
          Math.min(1, t * own[k]!).toFixed(4),
        ),
        rough = common
          ? SURFACE_FINISHES[ROWS[Math.round((1 - colours![i * 4 + 3]!) * 16)]!]
              .roughness
          : material.roughness;
      const key = [...colour, rough].join();
      all[key] = (all[key] ?? 0) + 1;
    }
  }
  return all;
}
/** The finishes that share a material, in their order. */
const ROWS = Array.from({ length: 16 }, (_, row) =>
  (Object.keys(SURFACE_FINISHES) as SurfaceFamily[]).find(
    (family) =>
      finishRow(family) === row && (row > 0 || family === "plastic-light"),
  ),
) as SurfaceFamily[];

it("keeps joint 256 on a rig extended past the byte range", () => {
  expect(joinedIndices(1, 256)).toBeInstanceOf(Uint8Array);
  const ids = joinedIndices(1, 257);
  ids[0] = 256;
  expect(ids[0]).toBe(256);
});

it("draws a dressed and armed person in a few pieces that move as the parts do", async () => {
  let t = 1000;
  vi.spyOn(performance, "now").mockImplementation(() => t);
  const crew = createRemoteCrew(scene, new TransformNode("ship", scene), {
    now: () => t,
  });
  let y = 0;
  const pictures = async (n: number, more: Partial<RemoteCrewState> = {}) => {
    for (let i = 0; i < n; i++) {
      t += 16;
      if (i % 3 === 0) crew.sync([{ ...person, localY: (y += 0.06), ...more }]);
      crew.frame(true);
      scene.render();
      if (i % 5 === 0) await new Promise((done) => setTimeout(done, 1));
    }
  };
  const body = () => crew.body("a")!.crew;
  const meshes = () => body().root.getChildMeshes(false);
  const joined = () =>
    meshes().some((mesh) => mesh.name === "crew-joined" && mesh.isVisible);
  for (let i = 0; i < 60 && !(crew.body("a") && joined()); i++)
    await pictures(20);
  expect(joined()).toBe(true);
  await pictures(7);

  const drawn = meshes().filter(
      (mesh) =>
        mesh.isVisible &&
        mesh.isEnabled() &&
        mesh.skeleton?.name === "crew-joined",
    ),
    worn = wornMeshes(body().root).filter(
      (mesh) => mesh.isEnabled() && !mesh.isVisible,
    );
  expect(worn.length).toBeGreaterThan(9);
  const shapes = drawn.filter(givesShape),
    picture = drawn.filter(inPicture);
  // It was three times the number of the parts.
  expect(shapes.length).toBeLessThanOrEqual(4);
  expect(picture.length).toBeLessThan(worn.length / 2);
  // Colours and silhouettes each share one box. Compare each actual
  // transform against Babylon before any other part can refresh the box.
  expect(new Set(drawn.map((mesh) => mesh.getBoundingInfo())).size).toBe(2);
  expect(new Set(picture.map((mesh) => mesh.getBoundingInfo())).size).toBe(1);
  for (const mesh of drawn) {
    const box = mesh.getBoundingInfo();
    const exact = new BoundingInfo(
      box.minimum,
      box.maximum,
      mesh.getWorldMatrix(),
    );
    expect(box.boundingBox.vectorsWorld).toEqual(
      exact.boundingBox.vectorsWorld,
    );
    expect(box.boundingSphere.centerWorld).toEqual(
      exact.boundingSphere.centerWorld,
    );
    expect(box.boundingSphere.radiusWorld).toBe(
      exact.boundingSphere.radiusWorld,
    );
  }
  expect(paints(picture)).toEqual(paints(worn));
  const channels = (name: string) =>
    picture
      .find((mesh) => mesh.material?.name === name)
      ?.getVertexBuffer(VertexBuffer.ColorKind)
      ?.getSize();
  expect(channels("crew.face")).toBe(3);
  expect(channels("crew-solid")).toBe(4);
  // Nobody is there twice, or not at all.
  expect(worn.some((mesh) => mesh.isVisible)).toBe(false);
  // Each number that the graphics card is told of is there.
  for (const mesh of drawn)
    for (const kind of (mesh as Mesh).getVerticesDataKinds())
      expect(mesh.getVerticesData(kind)).toHaveLength(
        mesh.getTotalVertices() * mesh.getVertexBuffer(kind)!.getSize(),
      );
  for (const mesh of drawn) {
    const joints = mesh.getVertexBuffer(VertexBuffer.MatricesIndicesKind)!;
    if (givesShape(mesh) || mesh.material?.name === "crew.face")
      expect(joints.type).toBe(VertexBuffer.UNSIGNED_BYTE);
    if (mesh.material?.name === "crew-solid")
      expect(joints.type).toBe(VertexBuffer.FLOAT);
    expect(joints.normalized).toBe(false);
    expect(mesh.getVertexBuffer(VertexBuffer.MatricesWeightsKind)!.type).toBe(
      VertexBuffer.FLOAT,
    );
  }
  const parts = corners(worn);
  for (const pass of [shapes, picture]) {
    const found = corners(pass);
    expect(found).toHaveLength(parts.length);
    expect(strays(found, parts)).toBe(0);
    expect(strays(parts, found)).toBe(0);
  }

  // Outside: the thrusters of the suit go on by themselves, with the shader that they have, and the body stays
  // joined.
  const outside = {
    eva: {
      ...{ phase: "free" as const, forward: 0, strafe: 0, turn: 0 },
      ...{ walking: false, cycling: false, localHeading: 0 },
    },
  };
  for (let i = 0; i < 20; i++) await pictures(20, outside);
  const ports = scene.getMeshByName("eva-reverse-ports")!;
  expect(ports.isVisible && ports.isEnabled()).toBe(true);
  expect(joined()).toBe(true);
  expect(
    meshes().filter(
      ({ skeleton, material }) =>
        skeleton?.name === "crew-joined" && material === ports.material,
    ),
  ).toEqual([]);

  // Dressed anew: the parts themselves show until all is calm, and nothing is left behind.
  const before = scene.meshes.length;
  await pictures(3, {
    appearance: { ...person.appearance, hairStyle: "none" },
  });
  expect(worn.every((mesh) => mesh.isDisposed() || mesh.isVisible)).toBe(true);
  expect(scene.meshes.length).toBeLessThan(before);
  crew.dispose();
  expect(scene.skeletons).toHaveLength(0);
}, 60_000);
