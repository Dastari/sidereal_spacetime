import { describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import {
  countLayouts,
  partitionSamples,
} from "./prefab-render-harness/cluster-study";

describe("local light census", () => {
  it("counts a different lamp prefix once, while preserving shadows, plugins and vertex layout", () => {
    const program = (id: number, local: string, other = "") => ({
      id,
      key:
        "pbr+pbr@#define NORMAL\n#define DIRLIGHT0\n#define LIGHT0\n" +
        local +
        other,
      blocks: ["Scene", "Light0", "Light1", "Light2"],
    });
    const one = "#define LIGHT1\n#define POINTLIGHT1\n#define LIGHTCOUNT 2";
    const two =
      "#define LIGHT1\n#define SPOTLIGHT1\n#define LIGHT2\n#define POINTLIGHT2\n#define LIGHTCOUNT 3";
    const path = (id: number, stride = 12) => [
      ...Array<number>(11).fill(0),
      id,
      0,
      stride,
    ];
    expect(
      countLayouts(
        [
          program(1, one),
          program(2, two),
          program(3, one, "\n#define SHADOW0"),
          program(4, one, "\n#define SHIP_LAMPS"),
          program(5, ""),
        ],
        [path(1), path(2), path(2, 24), path(3), path(4), path(5)],
      ),
    ).toEqual({
      localPrograms: 4,
      extraPrograms: 1,
      localBindings: 5,
      peakBindings: 2,
      localPipelines: 5,
      extraPipelines: 1,
    });
  });
  it("finds a blocked floor sample even when both rooms use the same mesh", () => {
    const engine = new NullEngine(),
      scene = new Scene(engine);
    try {
      const floor = new Mesh("floor", scene);
      floor.setVerticesData(
        "position",
        [-1, 0, -0.5, 0, 0, 1, 1, 0, -0.5, 3, 0, -0.5, 4, 0, 1, 5, 0, -0.5],
      );
      floor.setVerticesData("normal", Array(6).fill([0, 1, 0]).flat());
      floor.setIndices([0, 1, 2, 3, 4, 5]);
      const wall = new Mesh("wall", scene);
      wall.setVerticesData("position", [2, 0, -1, 2, 2, 0, 2, 0, 1]);
      wall.setVerticesData("normal", Array(3).fill([1, 0, 0]).flat());
      wall.setIndices([0, 1, 2]);
      for (const mesh of [floor, wall]) {
        mesh.metadata = {
          authoredStudy: {
            receiverRegion: "own/rest",
            placementRanges: Array.from(
              { length: mesh === floor ? 2 : 1 },
              (_, i) => ({
                role: mesh === wall ? "partition" : "floor",
                object: mesh === wall ? "divider" : i ? "far" : "near",
                indexStart: i * 3,
                indexCount: 3,
              }),
            ),
          },
        };
        mesh.computeWorldMatrix(true);
      }
      const lamp = new PointLight("lamp", new Vector3(0, 1, 0), scene);
      lamp.includedOnlyMeshes = [floor];
      lamp.shadowEnabled = false;
      lamp.range = 5;
      expect(partitionSamples(scene).hits).toMatchObject([
        { floor: "far", wall: "divider", inPrefix: true },
      ]);
      lamp.range = 3;
      expect(partitionSamples(scene).hits).toHaveLength(0);
      lamp.range = 5;
      wall.setEnabled(false);
      expect(partitionSamples(scene).hits).toHaveLength(0);
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });
});
