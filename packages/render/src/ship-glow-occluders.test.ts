import { Plane } from "@babylonjs/core/Maths/math.plane";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { vi, expect, test } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { Matrix, Quaternion } from "@babylonjs/core/Maths/math.vector";
import { Constants } from "@babylonjs/core/Engines/constants";
import { createGlowOccluders, setGlowOccludingActors } from "./glow-occluders";
import {
  createShipGlowOccluders,
  glowPlacementAtTriangle,
  type GlowPlacementRange,
} from "./ship-glow-occluders";

test("glow batches retain triangle placement lookup, independent hidden decks, fading and moving roots", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    root = new TransformNode("ship", scene),
    layer = new GlowLayer("glow", scene);
  const mat = new PBRMaterial("authored", scene);
  const a = CreateBox("arbitrary-one", {}, scene),
    b = CreateBox("arbitrary-two", {}, scene),
    roof = CreateBox("arbitrary-three", {}, scene);
  for (const [i, mesh] of [a, b, roof].entries()) {
    mesh.parent = root;
    mesh.material = mat;
    mesh.metadata = {
      partId: String(i),
      role: i === 2 ? "roof" : "wall",
      deckId: "lower",
    };
    mesh.position.x = i * 3;
  }
  const originalPositions = Array.from(a.getVerticesData("position")!);
  const batch = createShipGlowOccluders(scene, root, layer);
  try {
    batch.set([a, b, roof]);
    expect(batch.proxies).toHaveLength(2);
    const wall = batch.proxies.find(
      (p) => p.metadata.structuralRole === "wall",
    )!;
    expect(wall.metadata.trianglePlacements).toEqual([
      { start: 0, count: 12, placementId: "0", sourceMeshId: a.uniqueId },
      { start: 12, count: 12, placementId: "1", sourceMeshId: b.uniqueId },
    ]);
    expect(glowPlacementAtTriangle(wall, 11)).toBe("0");
    expect(glowPlacementAtTriangle(wall, 12)).toBe("1");
    expect(glowPlacementAtTriangle(wall, 24)).toBeUndefined();
    expect(wall.layerMask).toBe(0);
    expect(wall.isPickable).toBe(false);
    expect(wall.metadata.role).toBe("proxy");
    expect(wall.metadata.glowOccluder).toBe(true);
    // Only the glow draws it: whether the ship is ready must not cost a shader of its paint.
    expect(wall.isReady(true)).toBe(true);
    expect(wall.subMeshes[0]!.effect).toBeNull();
    expect(a.isReady(true) || a.subMeshes[0]!.effect).toBeTruthy();
    expect(a.material).toBe(mat);
    expect(a.getVerticesData("position")).toEqual(originalPositions);
    root.position.x = 20;
    batch.update();
    expect(batch.proxies).toContain(wall);
    b.setEnabled(false);
    batch.update();
    expect(
      batch.proxies
        .find((p) => p.metadata.structuralRole === "wall")!
        .getTotalIndices(),
    ).toBe(36);
    roof.setEnabled(false);
    batch.update();
    expect(batch.proxies).toHaveLength(1);
    a.visibility = 0.5;
    batch.update();
    expect(batch.proxies).toHaveLength(0);
    expect(batch.retained).toContain(a);
    a.visibility = 1;
    batch.update();
    expect(batch.proxies).toHaveLength(1);
    const animated = CreateBox("crew", {}, scene);
    animated.parent = root;
    animated.material = mat;
    animated.metadata = { role: "crew" };
    batch.set([a, b, roof, animated]);
    const staticProxy = batch.proxies[0];
    animated.position.x = 10;
    batch.update();
    expect(batch.proxies[0]).toBe(staticProxy);
    animated.setEnabled(false);
    batch.update();
    expect(batch.proxies[0]).toBe(staticProxy);
    const prior = batch.proxies[0];
    a.position.z = 4;
    batch.update();
    expect(batch.proxies[0]).not.toBe(prior);
    const positions = Array.from(a.getVerticesData("position")!);
    positions[0] += 1;
    a.setVerticesData("position", positions, true);
    batch.update();
    expect(batch.proxies[0].getVerticesData("position")![0]).toBe(positions[0]);
    a.dispose();
    batch.update();
    expect(batch.proxies).toHaveLength(0);
  } finally {
    batch.dispose();
    expect(layer.mainTexture.renderList).toBeNull();
    scene.dispose();
    engine.dispose();
  }
});

test("authored ranges batch exact transformed triangles while receiver cohorts and malformed identity remain independent", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    root = new TransformNode("ship", scene),
    layer = new GlowLayer("glow", scene),
    material = new PBRMaterial("source-finish", scene);
  material.backFaceCulling = false;
  material.cullBackFaces = false;
  material.depthFunction = Constants.LEQUAL;
  const meshes = ["a", "b", "flight", "invalid"].map((id, i) => {
    const mesh = CreateBox(id, {}, scene);
    mesh.parent = root;
    mesh.material = material;
    mesh.position.x = i * 3;
    mesh.metadata = {
      role: "hull",
      authoredStudy: {
        materialKey: "source-palette-primary",
        receiverRegion: i === 2 ? "exterior/flight" : "own/rest",
        placementRanges: [0, 1].map((n) => ({
          object: `${id}-${n}`,
          piece: "hull.panel",
          role: "hull-bay",
          material: "primary",
          indexStart: n * 18,
          indexCount: 18,
        })),
      },
    };
    return mesh;
  });
  meshes[1].scaling.x = -1;
  meshes[3].metadata.authoredStudy.placementRanges[1].indexStart = 17;
  const originalPositions = meshes.map((m) =>
    Array.from(m.getVerticesData("position")!),
  );
  const originalIndices = meshes.map((m) => Array.from(m.getIndices()!));
  const batch = createShipGlowOccluders(scene, root, layer);
  try {
    batch.set(meshes);
    expect(batch.proxies).toHaveLength(2);
    expect(batch.retained).toEqual([meshes[3]]);
    const deck = batch.proxies.find((m) => m.getTotalIndices() === 72)!;
    expect(
      [0, 5, 6, 11, 12, 17, 18, 23].map((i) =>
        glowPlacementAtTriangle(deck, i),
      ),
    ).toEqual(["a-0", "a-0", "a-1", "a-1", "b-0", "b-0", "b-1", "b-1"]);
    const expectedPositions: number[] = [],
      expectedIndices: number[] = [];
    for (const mesh of meshes.slice(0, 2)) {
      const part = new VertexData();
      part.positions = Array.from(mesh.getVerticesData("position")!);
      part.indices = Array.from(mesh.getIndices()!);
      root.computeWorldMatrix(true);
      part.transform(
        mesh
          .computeWorldMatrix(true)
          .multiply(Matrix.Invert(root.getWorldMatrix())),
      );
      const offset = expectedPositions.length / 3;
      expectedPositions.push(...part.positions);
      expectedIndices.push(...part.indices.map((i) => i + offset));
    }
    const maskPositions = deck.getVerticesData("position")!;
    const maskIndices = deck.getIndices()!;
    expect(maskPositions.length).toBeLessThan(expectedPositions.length);
    expect(maskIndices.length).toBe(expectedIndices.length);
    // The mirrored mesh and original box must cover exactly the same triangles
    // in the same order after dropping normal/UV splits from this depth mask.
    const corners = (
      positions: ArrayLike<number>,
      indices: ArrayLike<number>,
    ) =>
      Array.from(indices).flatMap((i) => [
        positions[i * 3],
        positions[i * 3 + 1],
        positions[i * 3 + 2],
      ]);
    expect(corners(maskPositions, maskIndices)).toEqual(
      corners(Float32Array.from(expectedPositions), expectedIndices),
    );
    expect(deck.material!.backFaceCulling).toBe(material.backFaceCulling);
    expect(deck.material!.cullBackFaces).toBe(material.cullBackFaces);
    expect(deck.material!.depthFunction).toBe(material.depthFunction);
    expect(
      meshes.map((m) => Array.from(m.getVerticesData("position")!)),
    ).toEqual(originalPositions);
    expect(meshes.map((m) => Array.from(m.getIndices()!))).toEqual(
      originalIndices,
    );
    expect(meshes.every((m) => m.material === material)).toBe(true);
    meshes[2].setEnabled(false);
    batch.update();
    expect(batch.proxies).toHaveLength(1);
    meshes[0].setEnabled(false);
    meshes[1].setEnabled(false);
    meshes[2].setEnabled(true);
    batch.update();
    expect(batch.proxies).toHaveLength(1);
    expect(batch.proxies[0].getTotalIndices()).toBe(36);
    expect(glowPlacementAtTriangle(batch.proxies[0], 0)).toBe("flight-0");
  } finally {
    batch.dispose();
    scene.dispose();
    engine.dispose();
  }
});

test("custom mask retains late registered actors and emitters, suppresses only batched originals and restores prior ownership", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    root = new TransformNode("ship", scene),
    layer = new GlowLayer("glow", scene),
    material = new PBRMaterial("source", scene),
    wall = CreateBox("wall", {}, scene);
  wall.parent = root;
  wall.material = material;
  wall.metadata = { role: "wall", partId: "wall" };
  const priorList = [wall];
  layer.mainTexture.renderList = priorList;
  const priorCustom = () => null;
  layer.mainTexture.getCustomRenderList = priorCustom;
  const black = createGlowOccluders(layer),
    batch = createShipGlowOccluders(scene, root, layer);
  black.set([wall]);
  batch.set([wall]);
  const actor = CreateBox("late-crew", {}, scene),
    jet = CreateBox("late-exhaust", {}, scene),
    unrelated = CreateBox("unrelated", {}, scene);
  const actorMaterial = new PBRMaterial("crew-emission", scene);
  actorMaterial.emissiveColor = Color3.White();
  actor.material = actorMaterial;
  jet.material = actorMaterial;
  unrelated.material = material;
  setGlowOccludingActors(scene, [actor]);
  layer.addIncludedOnlyMesh(jet);
  const active = scene.getActiveMeshes();
  active.push(wall);
  active.push(actor);
  active.push(jet);
  active.push(unrelated);
  try {
    const list = layer.mainTexture.getCustomRenderList!(0, null, 0)!;
    expect(list).toContain(actor);
    expect(list).toContain(jet);
    expect(list).toContain(batch.proxies[0]);
    expect(list).not.toContain(wall);
    expect(list).not.toContain(unrelated);
    const color = new Color4();
    layer.customEmissiveColorSelector!(
      actor,
      actor.subMeshes[0],
      actorMaterial,
      color,
    );
    expect(color.asArray()).toEqual([0, 0, 0, 1]);
    layer.customEmissiveColorSelector!(
      jet,
      jet.subMeshes[0],
      actorMaterial,
      color,
    );
    expect(color.asArray()).toEqual([1, 1, 1, 1]);
    const proxy = batch.proxies[0];
    batch.dispose();
    expect(proxy.isDisposed()).toBe(true);
    expect(layer.mainTexture.renderList).toBe(priorList);
    expect(layer.mainTexture.getCustomRenderList).toBe(priorCustom);
    expect(layer.hasMesh(actor)).toBe(true);
    expect(layer.hasMesh(jet)).toBe(true);
  } finally {
    batch.dispose();
    black.dispose();
    scene.dispose();
    engine.dispose();
  }
});

test("actual emission, alpha glass and missing placement identity stay on their original surface", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    root = new TransformNode("ship", scene),
    layer = new GlowLayer("glow", scene),
    mat = new PBRMaterial("authored", scene);
  const meshes = [0, 1, 2].map((i) => {
    const m = CreateBox("item" + i, {}, scene);
    m.parent = root;
    m.material = mat;
    m.metadata = { role: "equipment", partId: String(i), deckId: "upper" };
    return m;
  });
  mat.emissiveColor = Color3.White();
  const batch = createShipGlowOccluders(scene, root, layer);
  try {
    batch.set(meshes);
    expect(batch.proxies).toHaveLength(0);
    expect(batch.retained).toHaveLength(3);
    mat.emissiveColor = Color3.Black();
    batch.update();
    expect(batch.proxies).toHaveLength(1);
    mat.alpha = 0.3;
    batch.update();
    expect(batch.proxies).toHaveLength(0);
    expect(batch.retained).toHaveLength(3);
    mat.alpha = 1;
    delete meshes[0].metadata.partId;
    meshes[1].metadata.deckId = "lower";
    batch.update();
    expect(batch.proxies).toHaveLength(2);
    expect(batch.retained).toContain(meshes[0]);
  } finally {
    batch.dispose();
    scene.dispose();
    engine.dispose();
  }
});

test("procedural equipment rotates without rebuilding the entire ship and disabled glow sleeps", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    root = new TransformNode("ship", scene),
    layer = new GlowLayer("glow", scene);
  const hull = CreateBox("deck", {}, scene),
    rotor = CreateBox("core", {}, scene),
    joint = CreateBox("vanes", {}, scene);
  for (const mesh of [hull, rotor, joint]) {
    mesh.parent = root;
    mesh.material = new PBRMaterial(mesh === rotor ? "rotor" : "metal", scene);
    mesh.metadata = {
      partId: mesh.name,
      role: mesh === hull ? "floor" : "equipment",
    };
  }
  joint.metadata.orbitalJoint = "fan";
  const batch = createShipGlowOccluders(scene, root, layer);
  try {
    layer.isEnabled = false;
    batch.set([hull, rotor, joint]);
    expect(batch.proxies).toHaveLength(0);
    layer.isEnabled = true;
    batch.update();
    expect(batch.proxies).toHaveLength(1);
    const first = batch.proxies[0];
    expect(batch.retained).toContain(joint);
    expect(batch.retained).toContain(rotor);
    for (let i = 0; i < 40; i++) {
      rotor.rotation.y += 0.02;
      joint.position.x += 0.01;
      batch.update();
      expect(batch.proxies[0]).toBe(first);
    }
    layer.isEnabled = false;
    hull.position.x += 1;
    batch.update();
    expect(batch.proxies[0]).toBe(first);
    layer.isEnabled = true;
    batch.update();
    expect(batch.proxies[0]).not.toBe(first);
  } finally {
    batch.dispose();
    scene.dispose();
    engine.dispose();
  }
});

test("a clipped-out panel does not disqualify its hull batch or steal the adjacent triangle", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    root = new TransformNode("ship", scene),
    layer = new GlowLayer("glow", scene);
  const mesh = CreateBox("hull", {}, scene);
  mesh.parent = root;
  mesh.material = new PBRMaterial("opaque", scene);
  const placementRanges = ["left", "clipped", "right"].map((object, i) => ({
    object,
    piece: "hull.straight.a",
    role: "hull",
    material: "trim",
    indexStart: i === 0 ? 0 : 18,
    indexCount: i === 1 ? 0 : 18,
  }));
  mesh.metadata = {
    role: "hull",
    authoredStudy: { materialKey: "panel", placementRanges },
  };
  const batch = createShipGlowOccluders(scene, root, layer);
  try {
    batch.set([mesh]);
    expect(batch.retained).toHaveLength(0);
    expect(batch.proxies).toHaveLength(1);
    expect(glowPlacementAtTriangle(batch.proxies[0], 5)).toBe("left");
    expect(glowPlacementAtTriangle(batch.proxies[0], 6)).toBe("right");
    placementRanges[1].indexStart = 15;
    batch.update();
    expect(batch.retained).toEqual([mesh]);
  } finally {
    batch.dispose();
    engine.dispose();
  }
});

test("gameplay mask batches differently lit emission, keeps moving parts separate and reuses a parked deck", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    root = new TransformNode("deck", scene),
    layer = new GlowLayer("halo", scene);
  Object.assign(engine.getCaps(), { textureFloat: true, maxTextureSize: 2048 });
  const batch = createShipGlowOccluders(scene, root, layer, true);
  const lights = [0, 1, 2].map((i) => {
    const mesh = CreateBox("strip" + i, {}, scene);
    const mat = new PBRMaterial("emit", scene);
    mat.emissiveColor = new Color3(i, 0, 1);
    mesh.material = mat;
    mesh.parent = root;
    mesh.metadata = {
      role: "hull",
      partId: String(i),
      authoredStudy: { receiverRegion: String(i) },
      orbitalJoint: i === 2 ? "fan" : undefined,
    };
    return mesh;
  });
  layer.customEmissiveColorSelector = (_mesh, _sub, material, result) => {
    const c = (material as PBRMaterial).emissiveColor;
    result.set(c.r, c.g, c.b, 1);
  };
  try {
    batch.set([], lights);
    expect(batch.proxies).toHaveLength(1);
    expect(batch.retained.map((m) => m.name)).toEqual(["strip2"]);
    const proxy = batch.proxies[0];
    expect(proxy.metadata.glowPalette).toBe(true);
    const uvs = proxy.getVerticesData("uv")!;
    expect(uvs[0]).toBe(0.25);
    expect(uvs[uvs.length - 2]).toBe(0.75);
    expect(glowPlacementAtTriangle(proxy, 12)).toBe("1");
    // A joined camera batch appears and a small unmerged lamp changes
    // ownership. Neither is part of the two strips in the mask.
    const solid = CreateBox("joined hull", {}, scene);
    solid.metadata = { helmBatch: true };
    const palette = proxy.material!.getActiveTextures()[0];
    const geometry = proxy.geometry;
    batch.set([solid, lights[2]], lights.slice(0, 2));
    expect(batch.proxies[0]).toBe(proxy);
    expect(proxy.geometry).toBe(geometry);
    expect(proxy.material!.getActiveTextures()[0]).toBe(palette);
    expect(batch.retained).toEqual([solid, lights[2]]);
    expect(glowPlacementAtTriangle(proxy, 12)).toBe("1");
    root.setEnabled(false);
    batch.update();
    root.setEnabled(true);
    batch.set([], lights);
    expect(batch.proxies[0].uniqueId).toBe(proxy.uniqueId);
    (lights[1].material as PBRMaterial).emissiveColor.r = 3;
    new FreeCamera("pilot", new Vector3(0, 0, -10), scene);
    expect(layer.mainTexture._shouldRender()).toBe(true);
    batch.update();
    expect(batch.proxies[0].uniqueId).toBe(proxy.uniqueId);
    lights[0].setEnabled(false);
    batch.update();
    expect(proxy.isDisposed()).toBe(true);
    expect(glowPlacementAtTriangle(batch.proxies[0], 0)).toBe("1");
  } finally {
    batch.dispose();
    scene.dispose();
    engine.dispose();
  }
});

test("a static emitter can sleep until its sampled colour changes", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  new FreeCamera("pilot", new Vector3(0, 0, -10), scene);
  Object.assign(engine.getCaps(), { textureFloat: true, maxTextureSize: 2048 });
  const root = new TransformNode("deck", scene),
    layer = new GlowLayer("glow", scene),
    batch = createShipGlowOccluders(scene, root, layer, true),
    lamp = CreateBox("lamp", {}, scene),
    mat = new PBRMaterial("lamp", scene);
  lamp.parent = root;
  lamp.material = mat;
  lamp.metadata = {
    role: "hull",
    partId: "lamp",
    authoredStudy: { receiverRegion: "a" },
  };
  mat.emissiveColor = Color3.White();
  layer.customEmissiveColorSelector = (_, __, ___, c) =>
    c.set(mat.emissiveColor.r, 0, 0, 1);
  const clock = vi.spyOn(performance, "now").mockReturnValue(0);
  const draw = () => layer.mainTexture._shouldRender();
  try {
    batch.set([], [lamp]);
    expect(batch.proxies[0].metadata.glowPalette).toBe(true);
    expect(draw()).toBe(true);
    clock.mockReturnValue(1000);
    expect(draw()).toBe(false);
    mat.emissiveColor.r = 0.2;
    clock.mockReturnValue(1040);
    expect(draw()).toBe(true);
    clock.mockReturnValue(1100);
    expect(draw()).toBe(false);
  } finally {
    clock.mockRestore();
    batch.dispose();
    engine.dispose();
  }
});

test("stationary ship halo reuses its blurred texture and responds immediately to motion", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    cam = new FreeCamera("pilot", new Vector3(0, 0, -10), scene),
    root = new TransformNode("vessel", scene),
    layer = new GlowLayer("halo", scene);
  const batch = createShipGlowOccluders(scene, root, layer, true);
  const clock = vi.spyOn(performance, "now").mockReturnValue(0);
  const frame = () => {
    scene.incrementRenderId();
    return layer.mainTexture._shouldRender();
  };
  try {
    expect(frame()).toBe(true);
    clock.mockReturnValue(20);
    expect(frame()).toBe(false);
    clock.mockReturnValue(3500);
    expect(frame()).toBe(false);
    cam.position.x += 1;
    expect(frame()).toBe(true);
    cam.fov *= 0.9;
    expect(frame()).toBe(true);
    root.rotation.y += 0.1;
    expect(frame()).toBe(true);
    expect(frame()).toBe(false);
    layer.isEnabled = false;
    batch.update();
    layer.isEnabled = true;
    expect(frame()).toBe(true);
  } finally {
    clock.mockRestore();
    batch.dispose();
    scene.dispose();
    engine.dispose();
  }
});

test("rigid hatch masks follow their moving leaf without rebuilding or merging clipped trim", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine),
      root = new TransformNode("ship", scene),
      leaf = new TransformNode("leaf", scene);
    new FreeCamera("pilot", new Vector3(0, 0, -10), scene);
    leaf.parent = root;
    const panels = [0, 1].map((i) => {
      const mesh = CreateBox("trim" + i, {}, scene);
      mesh.parent = leaf;
      mesh.position.x = i;
      mesh.material = new PBRMaterial("trim", scene);
      mesh.metadata = {
        role: "equipment",
        authoredAccessDoor: { id: "hatch", part: "leaf" },
      };
      return mesh;
    });
    const layer = new GlowLayer("glow", scene);
    const batch = createShipGlowOccluders(scene, root, layer, true);
    batch.set(panels);
    expect(batch.proxies).toHaveLength(1);
    const mask = batch.proxies[0];
    expect(mask.parent).toBe(leaf);
    expect(mask.getTotalIndices()).toBe(72);
    expect(layer.mainTexture._shouldRender()).toBe(true);
    expect(layer.mainTexture._shouldRender()).toBe(false);
    leaf.position.x = 1.2;
    scene.incrementRenderId();
    batch.update();
    expect(layer.mainTexture._shouldRender()).toBe(true);
    expect(batch.proxies[0]).toBe(mask);
    expect(mask.computeWorldMatrix(true).m[12]).toBeCloseTo(1.2);
    panels[0].material!.clipPlane = new Plane(0, 1, 0, 0);
    batch.update();
    expect(batch.retained).toContain(panels[0]);
    expect(batch.proxies[0].getTotalIndices()).toBe(36);
    batch.dispose();
  } finally {
    engine.dispose();
  }
});

test("resting guns sleep, either gun wakes the mask and a returning bank repaints", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  new FreeCamera("pilot", new Vector3(0, 0, -10), scene);
  Object.assign(engine.getCaps(), { textureFloat: true, maxTextureSize: 2048 });
  const root = new TransformNode("ship", scene),
    layer = new GlowLayer("glow", scene),
    batch = createShipGlowOccluders(scene, root, layer, true);
  const guns = ["deck", "flight"].map((name) => {
    const bank = new TransformNode("authored-template:test:" + name, scene);
    bank.parent = root;
    return [0, 1].map((i) => {
      const part = CreateBox(name + i, {}, scene);
      part.parent = bank;
      part.material = new PBRMaterial("metal", scene);
      part.metadata = {
        role: "equipment",
        orbitalJoint: "fan",
        authoredStudy: {
          materialKey: "metal",
          placementRanges: [
            {
              object: name,
              piece: "module.test",
              role: "module",
              material: "metal",
              indexStart: 0,
              indexCount: 36,
            },
          ],
        },
      };
      return part;
    });
  });
  const clock = vi.spyOn(performance, "now").mockReturnValue(0);
  const draw = () => {
    scene.incrementRenderId();
    batch.update();
    return layer.mainTexture._shouldRender();
  };
  try {
    batch.set(guns.flat());
    expect(batch.proxies).toHaveLength(2);
    expect(draw()).toBe(true);
    clock.mockReturnValue(1000);
    expect(draw()).toBe(false);
    const positions = () =>
      batch.proxies.map((m) => Array.from(m.getVerticesData("position")!));
    const first = positions();
    for (const gun of guns) gun[0].rotation.y += 0.2;
    expect(draw()).toBe(true);
    const next = positions();
    for (let i = 0; i < 2; i++) expect(next[i]).not.toEqual(first[i]);
    expect(draw()).toBe(false);
    guns[1][0].rotation.y += 0.4;
    expect(draw()).toBe(true);
    expect(positions()[1]).not.toEqual(next[1]);
    const bank = guns[1][0].parent!;
    bank.setEnabled(false);
    expect(draw()).toBe(true);
    guns[1][0].rotation.y += 0.4;
    expect(draw()).toBe(false);
    bank.setEnabled(true);
    expect(draw()).toBe(true);
    expect(draw()).toBe(false);
  } finally {
    clock.mockRestore();
    batch.dispose();
    engine.dispose();
  }
});

test("everything that turns is one mask, which follows each part and loses only what is gone (#766)", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    root = new TransformNode("ship", scene),
    layer = new GlowLayer("glow", scene),
    batch = createShipGlowOccluders(scene, root, layer, true);
  try {
    const hull = CreateBox("deck", {}, scene);
    hull.metadata = { role: "hull", partId: "deck" };
    hull.parent = root;
    hull.material = new PBRMaterial("deck", scene);
    const joints = ["port", "starboard"].flatMap((object) =>
      ["metal", "blue", "trim"].map((material) => {
        const mesh = CreateBox(object + material, {}, scene);
        mesh.parent = root;
        mesh.material = new PBRMaterial(material, scene);
        mesh.rotationQuaternion = Quaternion.Identity();
        mesh.setPivotPoint(new Vector3(3, 2, -1));
        mesh.metadata = {
          role: "equipment",
          orbitalJoint: "fan",
          authoredStudy: {
            materialKey: material,
            placementRanges: [
              {
                object,
                piece: "module.test",
                role: "module",
                material,
                indexStart: 0,
                indexCount: 36,
              },
            ],
          },
        };
        if (material === "trim") {
          const ranges = mesh.metadata.authoredStudy.placementRanges;
          ranges[0].indexCount = 18;
          ranges.push({ ...ranges[0], indexStart: 18, material: "accent" });
        }
        return mesh;
      }),
    );
    Object.assign(engine.getCaps(), {
      textureFloat: true,
      maxTextureSize: 2048,
    });
    const lights = joints.filter((_, i) => i % 3 === 1);
    for (const light of lights)
      (light.material as PBRMaterial).emissiveColor = Color3.White();
    batch.set([hull, ...joints.filter((m) => !lights.includes(m))], lights);
    const [deck, turning] = batch.proxies;
    expect(batch.proxies).toHaveLength(2);
    expect(batch.retained).toEqual([]);
    expect(turning.getTotalIndices()).toBe(6 * 36);
    expect(turning.metadata.glowPalette).toBe(true);
    // Each corner of the mask is where the same corner of its part is.
    const follows = (mask: Mesh) => {
      const ranges = mask.metadata
          .trianglePlacements as readonly GlowPlacementRange[],
        read = new Map<number, number>(),
        here = new Vector3(),
        there = new Vector3();
      for (const { start, count, sourceMeshId, placementId } of ranges) {
        const part = joints.find((m) => m.uniqueId === sourceMeshId)!,
          from = read.get(sourceMeshId) ?? 0;
        expect(part.name).toContain(placementId);
        read.set(sourceMeshId, from + count);
        for (const [mesh, first, out] of [
          [mask, start, here],
          [part, from, there],
        ] as const) {
          const at = mesh.getIndices()![(first + count - 1) * 3 + 1]! * 3,
            p = mesh.getVerticesData("position")!;
          Vector3.TransformCoordinatesFromFloatsToRef(
            ...[p[at]!, p[at + 1]!, p[at + 2]!],
            ...[mesh.computeWorldMatrix(true), out],
          );
        }
        expect(here.subtract(there).length()).toBeLessThan(1e-5);
      }
      return read.size;
    };
    for (let frame = 0; frame < 20; frame++) {
      for (let i = 0; i < joints.length; i++) {
        const part = joints[i];
        part.position.z = frame * 0.02 * (i + 1);
        Quaternion.RotationAxisToRef(
          Vector3.Up(),
          frame * (i < 3 ? 0.04 : -0.03),
          part.rotationQuaternion!,
        );
      }
      batch.update();
      expect(batch.proxies).toEqual([deck, turning]);
      expect(follows(turning)).toBe(6);
    }
    // A lost part leaves the mask, the others keep turning in it.
    joints[4].setEnabled(false);
    joints[0].position.y += 1;
    batch.update();
    expect(batch.proxies).toHaveLength(2);
    expect(batch.proxies[1].getTotalIndices()).toBe(5 * 36);
    expect(follows(batch.proxies[1])).toBe(5);
    // One that fades is drawn by itself, as before.
    joints[2].visibility = 0.5;
    batch.update();
    expect(batch.retained).toEqual([joints[2]]);
    expect(follows(batch.proxies[1])).toBe(4);
    batch.dispose();
    expect(joints.every((m) => !m.isDisposed())).toBe(true);
  } finally {
    batch.dispose();
    scene.dispose();
    engine.dispose();
  }
});

test("parks only the full-size hull mask during tactical zoom and reuses both buffers", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    root = new TransformNode("ship", scene),
    layer = new GlowLayer("glow", scene);
  const a = CreateBox("paint", {}, scene),
    b = CreateBox("frame", {}, scene);
  for (const mesh of [a, b]) {
    mesh.parent = root;
    mesh.material = new PBRMaterial("opaque", scene);
    mesh.metadata = { role: "hull", partId: mesh.name };
  }
  const detail = { active: false, sources: new Set([a]) };
  const batch = createShipGlowOccluders(scene, root, layer, true, detail);
  const draw = () =>
    Array.from(layer.mainTexture.getCustomRenderList!(0, [], 0)!);
  try {
    batch.set([a, b]);
    const before = draw();
    expect(before).toHaveLength(2);
    detail.active = true;
    a.setEnabled(false);
    batch.update();
    expect(draw()).toEqual([before[1]]);
    expect(batch.proxies).toEqual(before);
    detail.active = false;
    a.setEnabled(true);
    batch.update();
    expect(draw()).toEqual(before);
    a.setEnabled(false);
    batch.update();
    expect(batch.proxies).toHaveLength(1);
  } finally {
    batch.dispose();
    engine.dispose();
  }
});

test("deck, flight and EVA park switches reuse only the visible bank's glow buffers", () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const root = new TransformNode("Bastion", scene);
  const layer = new GlowLayer("glow", scene);
  const batch = createShipGlowOccluders(scene, root, layer, true);
  const opaque = new PBRMaterial("paint", scene);
  const sources = ["deck", "flight"].map((id) => {
    const bank = new TransformNode(
      "authored-template:fed.l.bastion:" + id,
      scene,
    );
    bank.parent = root;
    bank.setEnabled(id === "deck");
    const mesh = CreateBox(id, {}, scene);
    mesh.parent = bank;
    mesh.metadata = { role: "hull", partId: id };
    mesh.material = opaque;
    return mesh;
  });
  const shell = CreateBox("merged roof", {}, scene);
  shell.parent = root;
  shell.material = opaque;
  shell.metadata = {
    role: "roof",
    shipSurfaceCharts: [],
    roleRanges: [{ first: 0, count: 36 }],
  };
  const all = [...sources, shell];
  const draw = () =>
    Array.from(layer.mainTexture.getCustomRenderList!(0, [], 0)!);
  try {
    batch.set(all);
    const [deck, flight] = batch.proxies;
    expect(batch.retained).toContain(shell);
    expect(draw()).toEqual([deck]);
    for (const flightView of [true, false, true]) {
      sources[0].parent!.setEnabled(!flightView);
      sources[1].parent!.setEnabled(flightView);
      shell.setEnabled(flightView);
      batch.set(all);
      expect(batch.proxies[0]).toBe(deck);
      expect(batch.proxies[1]).toBe(flight);
      expect(draw()).toEqual([flightView ? flight : deck]);
    }
    root.setEnabled(false);
    batch.update();
    expect(draw()).toEqual([]);
    root.setEnabled(true);
    batch.update();
    expect(batch.proxies[1]).toBe(flight);
    sources[1].setEnabled(false);
    batch.update();
    expect(draw()).toEqual([]);
  } finally {
    batch.dispose();
    scene.dispose();
    engine.dispose();
  }
});

test("per-frame beforeRender catches bank toggle, shared material alpha change and active move without explicit batch.update", () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const root = new TransformNode("Bastion", scene);
  const layer = new GlowLayer("glow", scene);
  const batch = createShipGlowOccluders(scene, root, layer, true);
  const shared = new PBRMaterial("shared-paint", scene);
  const deckBank = new TransformNode(
    "authored-template:fed.l.bastion:deck",
    scene,
  );
  const flightBank = new TransformNode(
    "authored-template:fed.l.bastion:flight",
    scene,
  );
  deckBank.parent = root;
  flightBank.parent = root;
  deckBank.setEnabled(false);
  flightBank.setEnabled(true);
  const deckMesh = CreateBox("deck-box", {}, scene);
  const flightMesh = CreateBox("flight-box", {}, scene);
  deckMesh.parent = deckBank;
  flightMesh.parent = flightBank;
  deckMesh.material = shared;
  flightMesh.material = shared;
  deckMesh.metadata = { role: "hull", partId: "deck-box" };
  flightMesh.metadata = { role: "hull", partId: "flight-box" };
  const stepFrame = () => scene.onBeforeRenderObservable.notifyObservers(scene);
  try {
    batch.set([deckMesh, flightMesh]);
    const initialProxies = [...batch.proxies];
    expect(initialProxies).toHaveLength(2);
    // Steady frames skip parked deck bank without rebuilding.
    stepFrame();
    stepFrame();
    expect(batch.proxies).toEqual(initialProxies);
    // A mutation while deck bank is parked is caught on the exact frame deck wakes.
    deckMesh.position.x = 5;
    stepFrame();
    expect(batch.proxies).toEqual(initialProxies);
    deckBank.setEnabled(true);
    stepFrame();
    expect(batch.proxies[0]).not.toBe(initialProxies[0]);
    const afterWake = batch.proxies[0];
    // Shared material alpha mutation is caught immediately via unique material scan.
    shared.alpha = 0.5;
    stepFrame();
    expect(batch.proxies).toHaveLength(0);
    expect(batch.retained).toEqual([deckMesh, flightMesh]);
    shared.alpha = 1;
    stepFrame();
    expect(batch.proxies).toHaveLength(2);
    expect(batch.proxies[0]).not.toBe(afterWake);
  } finally {
    batch.dispose();
    scene.dispose();
    engine.dispose();
  }
});

test("a new lamp material merges no mask again, a changed part only its own", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    root = new TransformNode("ship", scene),
    layer = new GlowLayer("glow", scene),
    white = new PBRMaterial("white", scene);
  const parts = ["wall", "wall", "roof"].map((role, i) => {
    const mesh = CreateBox(role + i, {}, scene);
    mesh.parent = root;
    mesh.position.x = 3 * i;
    mesh.material = white;
    mesh.metadata = { partId: String(i), role };
    return mesh;
  });
  const [one, , roof] = parts as [Mesh, Mesh, Mesh];
  const batch = createShipGlowOccluders(scene, root, layer);
  const maskOf = (role: string) => {
    const mask = batch.proxies.find(
      ({ metadata }) => metadata.structuralRole === role,
    )!;
    return {
      points: Array.from(mask.getVerticesData("position")!),
      triangles: Array.from(mask.getIndices()!),
      owners: mask.metadata.trianglePlacements,
    };
  };
  const merged = vi.spyOn(VertexData.prototype, "transform");
  try {
    batch.set(parts);
    const wall = maskOf("wall"),
      top = maskOf("roof");
    expect(merged).toHaveBeenCalledTimes(3);
    // Somebody takes triangles out of the finished mask, as the room cull does.
    batch.proxies[0]!.getIndices()!.fill(0);
    roof.material = new PBRMaterial("other", scene);
    batch.update();
    expect(merged).toHaveBeenCalledTimes(3);
    expect(maskOf("wall")).toEqual(wall);
    expect(maskOf("roof")).toEqual(top);

    // Under way every part gets other last digits, but keeps its place in the ship.
    root.position.set(211.37, 0, -98.21);
    root.rotation.y = 1.234;
    roof.material = white;
    batch.update();
    expect(merged).toHaveBeenCalledTimes(3);

    roof.position.y = 0.5;
    batch.update();
    expect(merged).toHaveBeenCalledTimes(4);
    expect(maskOf("roof")).not.toEqual(top);

    const points = Array.from(one.getVerticesData("position")!);
    points[0]! += 1;
    one.setVerticesData("position", points, true);
    batch.update();
    expect(merged).toHaveBeenCalledTimes(6);
    expect(maskOf("wall").points[0]).toBeCloseTo(points[0]!);

    // While the glow sleeps nobody follows the parts.
    layer.isEnabled = false;
    batch.set([...parts].reverse());
    points[0]! += 1;
    one.setVerticesData("position", points, true);
    layer.isEnabled = true;
    batch.update();
    expect(
      maskOf("wall").points.some((x) => Math.abs(x - points[0]!) < 1e-4),
    ).toBe(true);
  } finally {
    merged.mockRestore();
    batch.dispose();
    scene.dispose();
    engine.dispose();
  }
});
