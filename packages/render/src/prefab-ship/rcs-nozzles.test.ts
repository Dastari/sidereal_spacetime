import { expect, it } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import type { TemplatePropulsionPlan } from "./authored-template-propulsion";
import { componentMatrix } from "./frames";
import { mountExhaust } from "./orbital-exhaust";

it("attaches the steering bank at all four rotations and leaves lateral jets at their own apertures", () => {
  const doc = prefabById("fed.s.wren")!;
  const id = "drive.rcs.t5.md";
  const exits = [-0.2, 0.2].flatMap((x) =>
    [-0.2, 0.2].map((z) => [x, -0.854, z, 0.18]),
  );
  for (const [turn, [exhaustX, exhaustY]] of [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
  ].entries()) {
    const m = componentMatrix(prefabOrigin(doc), 0, turn);
    const matrix = Array.from({ length: 4 }, (_, r) =>
      Array.from({ length: 4 }, (_, c) => m[4 * c + r]),
    );
    const plan: TemplatePropulsionPlan = {
      pieces: [
        {
          id,
          frame: "piece-local",
          exits,
          base: "",
          file: id + ".glb",
          boundsMin: [-0.625, -1, -0.625],
          boundsMax: [0.625, 0, 0.625],
          materials: [],
          sha256: "",
          triangles: 0,
        },
      ],
      instances: [
        {
          piece: id,
          object: "propulsion:nozzle",
          view: "both",
          role: "equipment",
          region: "propulsion",
          matrix,
        },
      ],
      replacedMounts: new Set<string>(),
    };
    const map = mountExhaust(
      doc,
      { revision: "", get: () => undefined, list: () => [] },
      plan,
    )!;
    const on = {
      id: "mount-nozzle#fore",
      kind: "rcs" as const,
      nozzleX: 2,
      nozzleY: 2,
      height: 0,
      exhaustX,
      exhaustY,
      radius: 0.14,
      throttle: 0.75,
    };
    const side = {
      ...on,
      id: "mount-nozzle#port",
      exhaustX: -exhaustY,
      exhaustY: exhaustX,
    };
    expect(map([side])).toEqual([side]);
    const bank = map([on]);
    expect(bank).toHaveLength(4);
    expect(new Set(bank.map((j) => j.id)).size).toBe(4);
    for (const jet of bank) {
      expect(jet.nozzleX * exhaustX + jet.nozzleY * exhaustY).toBeCloseTo(
        0.854,
      );
      expect(jet.throttle).toBe(0.75);
    }
  }
});
