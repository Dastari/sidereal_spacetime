import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { expect, it } from "vitest";
import { objectProxyMesh } from "./prefab-ship-interaction";
import { hideRanges } from "./hidden-ranges";
import { fixtureModel, fleetUrl } from "./prefab-ship/fleet-components";
import { fleetAsset } from "./prefab-ship/fleet-test-assets";
import {
  loadAuthoredStudy,
  type AuthoredRange,
} from "./prefab-ship/wayfarer-authored-study";

it("batches opaque paint within a room and keeps each placed sofa selectable and removable", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const root = new TransformNode("ship", scene);
  try {
    const pin = fixtureModel("prop.props_lounge.sofa_l")!;
    const bytes = new Uint8Array(
      await fleetAsset(fleetUrl(pin.sha256)).arrayBuffer(),
    );
    const ids = ["left", "right", "other"];
    const load = (merge: boolean) =>
      loadAuthoredStudy(
        scene,
        [{ ...pin, file: "", frame: "piece-local" }],
        ids.map((object, i) => ({
          object,
          piece: pin.id,
          role: "room-content",
          matrix: [
            [1, 0, 0, 5 * i],
            [0, 1, 0, 0],
            [0, 0, 1, 0],
            [0, 0, 0, 1],
          ],
        })),
        {},
        [0, 0],
        async () => bytes,
        {
          parent: root,
          reuseSources: true,
          regionPaints: true,
          batchRegions: new Map(
            ids.map((id) => [id, id === "other" ? "rest" : "lounge"]),
          ),
          deckCoating: merge ? () => false : undefined,
        },
      );
    const snapshot = (study: Awaited<ReturnType<typeof load>>) =>
      study.meshes
        .flatMap((mesh) => {
          const material = mesh.material as PBRMaterial;
          const p = mesh.getVerticesData("position")!,
            indices = mesh.getIndices()!,
            colors = mesh.getVerticesData("color");
          const { placementRanges, receiverRegion } =
            mesh.metadata.authoredStudy;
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
    const n = before.meshes.length;
    before.dispose();
    const after = await load(true),
      actual = snapshot(after);
    expect(after.meshes.length).toBeLessThan(n / 2);
    expect(actual).toHaveLength(expected.length);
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
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
