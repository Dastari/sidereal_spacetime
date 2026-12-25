import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { prefabById } from "@sidereal/content/prefabs";
import { expect, test, vi } from "vitest";
import { createShipSkillFx } from "./ship-skill-fx";

test("the burst blows away from where the ship goes, and a line joins ships while both are seen", () => {
  const scene = new Scene(new NullEngine()),
    doc = prefabById("fed.s.wren")!,
    ships = new Map(
      ["own", "mate"].map((id, n) => {
        const root = new TransformNode(id, scene);
        root.position.set(n * 30, 0, n * -40);
        root.computeWorldMatrix(true);
        return [id, { root, doc }];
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
  // The ship goes to -X, its jets blow to +X.
  for (const mesh of burst()) expect(mesh.position.x).toBeGreaterThan(1);
  expect(line()!.scaling.z).toBeCloseTo(50, 5);
  // The picture of the burst is over before the lock works again.
  clock.mockReturnValue(2_500);
  fx.update([cue], [pact], 10);
  expect(burst().some((m) => m.isEnabled())).toBe(false);
  ships.delete("mate");
  fx.update([], [pact], 10);
  expect([burst().length, line()]).toEqual([0, null]);
  clock.mockRestore();
});
