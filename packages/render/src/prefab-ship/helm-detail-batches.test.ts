import "@babylonjs/core/Meshes/instancedMesh";
import { expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import { moldedLightRig } from "../molded-plastic";
import {
  createShipGlowOccluders,
  glowPlacementAtTriangle,
} from "../ship-glow-occluders";
import {
  configureShipBatches,
  finishAlpha,
  tintShipPaint,
} from "./ship-palette";
import { ShipFinishes } from "./ship-finishes";
import { isStaticMaterialUse } from "../static-material-freeze";
import { helmBatches, inHelmBatch } from "./helm-detail-batches";

function fixture() {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const root = new TransformNode("ship", scene),
    bank = new TransformNode("flight", scene);
  bank.parent = root;
  configureShipBatches(scene);
  Object.assign(engine.getCaps(), { textureFloat: true, maxTextureSize: 1024 });
  const parts = ["port", "starboard"].map((object, i) => {
    const m = CreateBox(object, {}, scene);
    m.parent = bank;
    m.setPivotPoint(new Vector3(2 * i, 0, -1));
    const material = new PBRMaterial("insert", scene);
    material.metallic = i;
    material.roughness = 0.4;
    material.emissiveColor.set(1, 0, 0);
    material.emissiveIntensity = 5;
    m.material = material;
    m.metadata = {
      role: "equipment",
      orbitalJoint: "yaw",
      authoredStudy: {
        materialKey: "insert",
        placementRanges: [
          {
            object,
            piece: "module.test",
            role: "equipment",
            material: "insert",
            indexStart: 0,
            indexCount: 36,
          },
        ],
      },
    };
    return m;
  });
  moldedLightRig(scene).include(parts);
  return { root, bank, parts, scene, engine };
}
it("keeps independent pivots, normals, emission and original selection meshes across helm swaps", () => {
  const { root, bank, parts, scene, engine } = fixture();
  try {
    const [a, b] = parts,
      mask = a.layerMask;
    const drive = CreateBox("drive", {}, scene);
    drive.metadata = { ...a.metadata, driveSource: "independent" };
    drive.parent = bank;
    drive.material = a.material;
    moldedLightRig(scene).include([drive]);
    const batches = helmBatches(root, bank)!;
    const batch = scene.meshes.find((m) => m.metadata?.helmBatch)!;
    expect(batch.material?.allowShaderHotSwapping).toBe(false);
    expect(isStaticMaterialUse(batch)).toBe(false);
    const ready = vi.spyOn(batch, "isReady").mockReturnValue(false);
    batches.update(true);
    expect(a.layerMask).toBe(mask);
    ready.mockReturnValue(true);
    root.position.x = 1e5;
    bank.rotation.y = 0.5;
    a.position.z = 0.7;
    b.rotation.y = 0.35;
    batches.update(true);
    expect(batch.layerMask).toBe(mask);
    expect(batch.isPickable).toBe(false);
    expect(drive.layerMask).toBe(mask);
    expect(a.isPickable).toBe(true);
    expect(inHelmBatch(a)).toBe(true);
    const offset = a.getTotalVertices() * 3;
    const vertex = Vector3.FromArray(b.getVerticesData("position")!);
    const normal = Vector3.FromArray(b.getVerticesData("normal")!);
    const local = b._localMatrix;
    expect(
      Vector3.FromArray(
        batch.getVerticesData("position")!,
        offset,
      ).equalsWithEpsilon(Vector3.TransformCoordinates(vertex, local), 1e-5),
    ).toBe(true);
    expect(
      Vector3.FromArray(
        batch.getVerticesData("normal")!,
        offset,
      ).equalsWithEpsilon(Vector3.TransformNormal(normal, local), 1e-5),
    ).toBe(true);
    const finish = batch.material as PBRMaterial;
    expect(finish.metallicTexture).toBeTruthy();
    const upload = vi.spyOn(finish.emissiveTexture as RawTexture, "update");
    (b.material as PBRMaterial).emissiveIntensity = 0;
    batches.update(true);
    batches.update(true);
    expect(upload).toHaveBeenCalledOnce();
    expect(Array.from(upload.mock.calls[0][0] as Float32Array)).toEqual([
      5, 0, 0, 1, 0, 0, 0, 1,
    ]);
    a.setEnabled(false);
    batches.update(true);
    expect(b.layerMask).toBe(mask);
    expect(batch.layerMask).toBe(0);
    a.setEnabled(true);
    batches.update(true);
    expect(b.layerMask).toBe(0);
    batches.update(false);
    expect(b.layerMask).toBe(mask);
    batches.update(true);
    b.scaling.x = 2;
    batches.update(true);
    expect(a.layerMask).toBe(mask);
    b.scaling.x = 1;
    batches.update(true);
    batches.dispose();
    expect(inHelmBatch(a)).toBe(false);
    expect(batch.isDisposed()).toBe(true);
    expect(a.layerMask).toBe(mask);
  } finally {
    engine.dispose();
  }
});

it("moves each glow range with its own mount and keeps retained camera-hidden lamps in the mask", () => {
  const { root, bank, parts, scene, engine } = fixture();
  try {
    const layer = new GlowLayer("glow", scene);
    const glow = createShipGlowOccluders(scene, root, layer, true, {
      active: true,
      sources: new Set(),
    });
    glow.set([], parts);
    const [a, b] = parts;
    const proxy = glow.proxies[0];
    expect(glow.proxies).toHaveLength(1);
    expect(glowPlacementAtTriangle(proxy, 12)).toBe("starboard");
    a.position.x = 4;
    b.position.x = -2;
    glow.update();
    const pos = proxy.getVerticesData("position")!;
    expect(pos[0]).toBeCloseTo(a.getVerticesData("position")![0] + 4);
    expect(pos[a.getTotalVertices() * 3]).toBeCloseTo(
      b.getVerticesData("position")![0] - 2,
    );
    const batches = helmBatches(root, bank)!;
    const batch = scene.meshes.find((m) => m.metadata?.helmBatch)!;
    vi.spyOn(batch, "isReady").mockReturnValue(true);
    batches.update(true);
    glow.set(parts);
    expect(glow.retained).toHaveLength(2);
    expect(layer.mainTexture.getCustomRenderList!(0, [], 0)).toEqual(parts);
    batches.dispose();
    glow.dispose();
  } finally {
    engine.dispose();
  }
});

it("keeps the finish of every vertex when it joins parts with the shared ship material", () => {
  const { root, bank, parts, engine, scene } = fixture();
  try {
    const solid = new PBRMaterial("solid", scene);
    new ShipFinishes(solid);
    solid.metallic = 0;
    solid.roughness = 0.3;
    parts.forEach((part, row) => {
      part.material = solid;
      part.metadata.paintSpans = [
        {
          start: 0,
          name: "metal~yaw",
          colour: [0.5, 0.25, 0],
          finish: row + 1,
        },
      ];
      tintShipPaint(part, () => undefined);
    });
    const batches = helmBatches(root, bank)!;
    const batch = scene.meshes.find((m) => m.metadata?.helmBatch)!;
    expect(batch.material).toBe(solid);
    expect(batch.hasVertexAlpha).toBe(false);
    const colours = batch.getVerticesData("color")!;
    expect(Array.from(colours.slice(0, 4))).toEqual([
      0.5,
      0.25,
      0,
      finishAlpha(1),
    ]);
    expect(colours[colours.length - 1]).toBe(finishAlpha(2));
    batches.dispose();
    // The ship still uses the material.
    expect(scene.materials).toContain(solid);
  } finally {
    engine.dispose();
  }
});
