import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { expect, test, vi } from "vitest";
import { createShipSkillFx } from "./ship-skill-fx";

test("the burst blows away from where the ship goes, and a line joins ships while both are seen", () => {
  const scene = new Scene(new NullEngine()),
    doc = prefabById("fed.m.wayfarer")!,
    catalog = defaultPrefabComponentCatalog(),
    ships = new Map(
      ["own", "mate"].map((id, n) => {
        const root = new TransformNode(id, scene);
        root.position.set(n * 30, 0, n * -40);
        root.computeWorldMatrix(true);
        return [
          id,
          { root, doc: n ? prefabById("fed.s.wren")! : doc, catalog },
        ];
      }),
    ),
    clock = vi.spyOn(performance, "now").mockReturnValue(1_000),
    fx = createShipSkillFx(scene, {
      shipOf: (id) => ships.get(id),
      reducedMotion: () => true,
      nowMicros: () => 5_000_000,
    }),
    cue = {
      ...{ key: "c", shipId: "own", ability: "break-lock", target: "-1" },
      ...{ startedMicros: 5_000_000n, untilMicros: 8_000_000n },
    },
    pact = { key: "p", kind: "convoy", shipId: "own", otherShipId: "mate" };
  fx.update([cue], [pact], 10);
  const burst = () => scene.meshes.filter((m) => m.name === "ship-burst"),
    line = () => scene.getMeshByName("ship-pact");
  expect(burst().length).toBeGreaterThan(1);
  // The ship goes to -X, its jets blow to +X, and each starts at the wall beside it: the hull is wider aft.
  const tiles = doc.volumes.flatMap((v) => (v.kind === "hull" ? v.tiles : []));
  for (const mesh of burst()) {
    const points = mesh.getVerticesData("position")!;
    for (let at = 0; at < points.length; at += 15) {
      const [x, , z] = points.slice(at, at + 3) as [number, number, number],
        row = tiles.filter(({ y }) => Math.abs(y + 0.5 + z) < 1.5),
        wall = Math.max(...row.map((tile) => tile.x + 1));
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThan(wall);
      expect(points[at + 9]!).toBeGreaterThan(wall);
    }
  }
  expect(line()!.scaling.z).toBeCloseTo(50, 5);
  // The picture of the burst is over before the lock works again.
  clock.mockReturnValue(2_500);
  fx.update([cue], [pact], 10);
  expect(burst().some((m) => m.isEnabled())).toBe(false);
  const guns = {
    ...{ key: "g", shipId: "mate", ability: "overcharge", target: "glow" },
    ...{ startedMicros: 4_000_000n, untilMicros: 5_000_000n },
  };
  fx.update([guns], [], 10);
  const halo = scene.getMeshByName("gun-heat")!;
  expect(halo.parent).toBe(ships.get("mate")!.root);
  expect(halo.visibility).toBe(1);
  expect(halo.getTotalVertices()).toBeGreaterThan(20);
  fx.update([{ ...guns, target: "locked" }], [], 10);
  expect(halo.visibility).toBe(0);
  // Scoop: from the door to the person, and halfway through half as long. +Y of the ship is -Z.
  const cable = {
    ...{ key: "s", shipId: "own", ability: "scoop-cable", target: "2,1,2,13" },
    ...{ startedMicros: 4_500_000n, untilMicros: 5_500_000n },
  };
  fx.update([cable], [], 10);
  const rope = scene.getMeshByName("scoop-cable")!;
  expect(rope.scaling.z).toBeCloseTo(6, 5);
  expect(Math.cos(rope.rotation.y)).toBeCloseTo(-1, 5);
  expect(rope.position.asArray()).toEqual([2, 1.1, -1]);
  ships.delete("mate");
  fx.update([], [pact], 10);
  expect([burst().length, line()]).toEqual([0, null]);
  clock.mockRestore();
});
