import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { manifest } from "./prefab-ship/orbital-kit";
import { shipCovers } from "./machine-damage";
import { storeLights } from "./prefab-ship/store-lights";
import { playback } from "./orbital-motion";
import { beforeEach, afterEach, expect, it } from "vitest";
import { objectProxyMesh } from "./prefab-ship-interaction";
import { hideRanges } from "./hidden-ranges";
import { fixtureModel, fleetUrl } from "./prefab-ship/fleet-components";
import { fleetAsset } from "./prefab-ship/fleet-test-assets";
import {
  loadAuthoredStudy,
  type AuthoredRange,
} from "./prefab-ship/wayfarer-authored-study";

let engine: NullEngine, scene: Scene, root: TransformNode;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  root = new TransformNode("deck", scene);
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
});

function deck(
  pin: { id: string; triangles: number; sha256: string },
  ids: string[],
  merge = true,
) {
  return loadAuthoredStudy(
    scene,
    [{ ...pin, file: "", frame: "piece-local" }],
    ids.map((object, i) => ({
      object,
      piece: pin.id,
      role: object.startsWith("mount:") ? "equipment" : "room-content",
      matrix: [
        [1, 0, 0, 10 * i],
        [0, 1, 0, 0],
        [0, 0, 1, 0],
        [0, 0, 0, 1],
      ],
    })),
    {},
    [0, 0],
    async () =>
      new Uint8Array(await fleetAsset(fleetUrl(pin.sha256)).arrayBuffer()),
    {
      parent: root,
      reuseSources: true,
      regionPaints: true,
      gunLamps: true,
      batchRegions: new Map(
        ids.map((id) => [id, id === "other" ? "rest" : "lounge"]),
      ),
      deckCoating: merge ? () => false : undefined,
    },
  );
}

it("batches opaque paint within a room and keeps each placed sofa selectable and removable", async () => {
  const pin = fixtureModel("prop.props_lounge.sofa_l")!;
  const load = (merge: boolean) => deck(pin, ["left", "right", "other"], merge);
  const snapshot = (study: Awaited<ReturnType<typeof load>>) =>
    study.meshes
      .flatMap((mesh) => {
        const material = mesh.material as PBRMaterial;
        const p = mesh.getVerticesData("position")!,
          indices = mesh.getIndices()!,
          colors = mesh.getVerticesData("color");
        const { placementRanges, receiverRegion } = mesh.metadata.authoredStudy;
        return (placementRanges as AuthoredRange[]).map((r) => {
          const vertices = Array.from(
            indices.slice(r.indexStart, r.indexStart + r.indexCount),
          );
          const colour = material.albedoColor.asArray();
          const rgb = colour.map(
            (c, k) => c * (colors?.[4 * vertices[0] + k] ?? 1),
          );
          if (colors)
            expect(
              vertices.every((i) =>
                colour.every((c, k) => colors[4 * i + k] * c === rgb[k]),
              ),
            ).toBe(true);
          return {
            id: [receiverRegion, r.object, r.material].join("/"),
            positions: vertices.flatMap((i) => [
              p[3 * i],
              p[3 * i + 1],
              p[3 * i + 2],
            ]),
            rgb,
            emission: material.emissiveColor.asArray(),
            roughness: material.roughness,
            metallic: material.metallic,
          };
        });
      })
      .sort((a, b) => a.id.localeCompare(b.id));
  const before = await load(false),
    expected = snapshot(before);
  const boxes = before.meshes.map((m) => m.getBoundingInfo().boundingBox);
  const n = before.meshes.length;
  before.dispose();
  const after = await load(true),
    actual = snapshot(after);
  expect(after.meshes.length).toBeLessThan(n);
  expect(new Set(after.meshes.map((m) => m.material)).size).toBeLessThan(n / 2);
  expect(actual).toHaveLength(expected.length);
  for (const mesh of after.meshes) {
    expect(mesh.receiveShadows).toBe(true);
    // No new extremum for the star's auto-fitted shadow map, at any heading.
    const box = mesh.getBoundingInfo().boundingBox;
    expect(
      boxes.some(
        (b) => b.intersectsPoint(box.minimum) && b.intersectsPoint(box.maximum),
      ),
    ).toBe(true);
    expect(
      after.meshes
        .filter((m) => m.material === mesh.material)
        .every(
          (m) =>
            m.metadata.authoredStudy.receiverRegion ===
            mesh.metadata.authoredStudy.receiverRegion,
        ),
    ).toBe(true);
  }
  actual.forEach(({ rgb, ...rest }, i) => {
    const { rgb: base, ...was } = expected[i];
    expect(rest).toEqual(was);
    rgb.forEach((c, k) => expect(c).toBeCloseTo(base[k], 3));
  });
  const proxy = objectProxyMesh(
    scene,
    root,
    root,
    { min: Vector3.Zero(), max: Vector3.One() },
    "right",
    undefined,
    [],
    "right",
  );
  expect(proxy.name).toBe("right");
  expect(proxy.getTotalVertices()).toBe(
    expected
      .filter((v) => v.id.startsWith("lounge/right/"))
      .reduce((n, v) => n + v.positions.length / 3, 0),
  );
  proxy.dispose();
  const batch = after.meshes.find(
    (m) =>
      m.isVerticesDataPresent("color") &&
      m.metadata.authoredStudy.receiverRegion === "lounge",
  )!;
  const ranges = batch.metadata.authoredStudy
    .placementRanges as AuthoredRange[];
  const saved = Array.from(batch.getIndices()!);
  const who = {};
  hideRanges(
    batch,
    who,
    ranges.filter((r) => r.object === "right"),
  );
  for (const r of ranges) {
    const end = r.indexStart + r.indexCount,
      values = Array.from(batch.getIndices()!.slice(r.indexStart, end));
    if (r.object === "right") expect(new Set(values).size).toBe(1);
    else expect(values).toEqual(saved.slice(r.indexStart, end));
  }
  hideRanges(batch, who, []);
  expect(Array.from(batch.getIndices()!)).toEqual(saved);
  after.dispose();
});

it("separates live battery gauges and places damage on just the broken mount of a shared casing", async () => {
  const pin = manifest.pieces.find((p) => p.id === "module.battery.sm")!;
  const objects = ["mount:a", "mount:b"];
  const study = await deck(pin, objects);
  const shared = study.meshes.find(
    (m) =>
      m.isVerticesDataPresent("color") &&
      m.metadata.authoredStudy.placementRanges.length >= 4,
  );
  expect(shared).toBeDefined();
  const lamps = objects.map((id) =>
    study.meshes.find((m) => m.metadata.chargeLamp === id)!,
  );
  expect(lamps[0].material).not.toBe(lamps[1].material);
  const controls = playback();
  const charge = new Map(
    objects.map((id) => [id, { level: 1, charging: false }]),
  );
  controls.charge = charge;
  const update = storeLights(study.meshes, controls)!;
  update(0);
  expect(lamps.map((m) => m.isVisible)).toEqual([true, true]);
  charge.get("mount:b")!.level = 0;
  update(0);
  expect(lamps.map((m) => m.isVisible)).toEqual([true, false]);
  const tear = shipCovers(study.meshes);
  tear.update(new Map([["mount:b", 1]]));
  for (let i = 0; i < 50 && !scene.getMeshByName("torn machine cover"); i++)
    scene.onAfterRenderObservable.notifyObservers(scene);
  expect(tear.shows("a")).toBe(false);
  const cover = scene.getMeshByName("torn machine cover")!;
  // The authoring frame maps forward (+X) to -Z in Babylon.
  expect(cover.getBoundingInfo().boundingBox.maximum.z).toBeLessThan(-8);
  tear.update(new Map());
  expect(cover.isDisposed()).toBe(true);
  study.dispose();
});
