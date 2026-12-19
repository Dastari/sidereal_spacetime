import { expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { bakeOrbitalDeckLighting } from "./orbital-deck-light";
import { playback } from "../orbital-motion";
import { shipSystems } from "./orbital-systems";

it("switches both lens colours and diffuse light only on the dangerous side of a shared partition", () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const root = new Mesh("ship", scene);
    const controls = playback();
    const batch = (role: string, name: string) => {
      const m = new Mesh(name, scene);
      m.parent = root;
      m.setVerticesData(
        "position",
        [
          -0.1, 1.25, 0, -0.1, 1.25, 0.1, -0.1, 1.3, 0.1, 0.1, 1.25, 0, 0.1,
          1.25, 0.1, 0.1, 1.3, 0.1,
        ],
      );
      m.setIndices([0, 1, 2, 3, 4, 5]);
      m.material = new PBRMaterial(name, scene);
      m.metadata = {
        authoredStudy: {
          placementRanges: [
            {
              role,
              piece: role === "wall" ? "wall.straight.b" : "floor.square",
              object: "test",
              indexStart: 0,
              indexCount: 6,
            },
          ],
        },
      };
      return m;
    };
    const lamps = [batch("wall", "emit_a"), batch("wall", "emit_b")];
    const meshes = [...lamps, batch("wall", "primary"), batch("floor", "deck")];
    const unrelated = batch("equipment", "emit_a");
    bakeOrbitalDeckLighting([...meshes, unrelated], "federation", {
      plan: { instances: [] },
      origin: [5, 3],
      controls,
      rooms: [
        {
          id: "lock",
          rect: [4, 3, 6, 4],
          label: "lock",
          type: "airlock",
          deck: 0,
        },
        {
          id: "hall",
          rect: [4, 2, 6, 3],
          label: "hall",
          type: "corridor",
          deck: 0,
        },
      ],
    });
    const update = shipSystems(root, controls);
    const state = { shipId: "ship", revision: 1n };
    update(state, 0, false);
    const weights = () =>
      meshes.map((m) => Array.from(m.getVerticesData("cabinWeights")!));
    const before = weights();
    const write = vi.spyOn(lamps[0], "updateVerticesData");
    expect(update({ ...state, pressureWarnings: ["lock"] }, 1, false)).toBe(
      true,
    );
    expect(weights()).toEqual(
      before.map((row) => row.map((v, i) => (i % 4 === 3 && i < 12 ? -v : v))),
    );
    expect(update({ ...state, pressureWarnings: ["lock"] }, 2, false)).toBe(
      false,
    );
    expect(write).toHaveBeenCalledTimes(1);
    expect(unrelated.isVerticesDataPresent("cabinWeights")).toBe(false);
    expect(update(undefined, 3, false)).toBe(true);
    expect(weights()).toEqual(before);
    expect(scene.lights).toHaveLength(0);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
