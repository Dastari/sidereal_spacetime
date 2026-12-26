import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { machineryMotion, playback } from "./orbital-motion";
import { MachineState } from "./machine-state";
import { shipSystems } from "./prefab-ship/orbital-systems";

it("runs up only on a real start, tracks load and charge and clears stale signals", () => {
  const state = new MachineState(),
    controls = playback();
  const key = "mount:pump";
  controls.state = "off";
  state.advance(controls, key, 0.1);
  expect(state.phase).toBe("off");
  controls.state = "running";
  state.advance(controls, key, 0.1);
  expect(state.phase).toBe("starting");
  expect(state.speed).toBeGreaterThan(0);
  for (let i = 0; i < 25; i++) state.advance(controls, key, 0.1);
  expect(state.phase).toBe("idle");
  const idle = state.open;
  controls.machines = new Map([[key, { load: 2 }]]);
  controls.charge = new Map([[key, { level: 0.2, charging: true }]]);
  for (let i = 0; i < 5; i++) state.advance(controls, key, 0.1);
  expect(state.phase).toBe("working");
  expect(state.load).toBe(1);
  expect(state.open).toBeGreaterThan(idle);
  expect(state.charge?.level).toBe(0.2);
  controls.machines = new Map([[key, { overheated: true }]]);
  state.advance(controls, key, 0.1);
  expect(state.phase).toBe("overloaded");
  state.advance(controls, "mount:other", 0.1);
  expect(state.signals).toBeUndefined();
  expect(state.charge).toBeUndefined();
  expect(state.phase).toBe("idle");
});

it("a dead reactor loses its collar and cover, a switched off neighbour keeps both, repair restores them", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine),
      controls = playback(),
      root = new TransformNode("ship", scene);
    function parts(id: string) {
      return ["rotor", "core.0", "primary", "core.1"].map((name) => {
        const mesh = CreateBox(name, { width: 2 }, scene);
        mesh.parent = root;
        mesh.material = new PBRMaterial(name, scene);
        mesh.metadata = {
          authoredStudy: {
            placementRanges: [{ object: "core:" + id, piece: "reactor.sm" }],
          },
          reactorLamp: "mount:" + id,
          orbitalJoint: name === "primary" ? "casing0" : undefined,
        };
        return mesh;
      });
    }
    const port = parts("p"),
      starboard = parts("s");
    const update = shipSystems(root, controls, 1000);
    const step = machineryMotion([...port, ...starboard], controls)!;
    const state = new MachineState();
    function show(hp: number) {
      update(
        {
          shipId: "a",
          revision: 1n,
          reactors: new Map([
            ["mount:p", true],
            ["mount:s", false],
          ]),
          damage:
            hp === 100
              ? []
              : [
                  {
                    id: "p",
                    objectId: "mount:p",
                    hp,
                    maxHp: 100,
                    revision: 1n,
                  },
                ],
        },
        0,
        false,
      );
      state.advance(controls, "mount:p", 0.1, true);
      step(0.1);
      return state.phase;
    }
    expect(show(55)).toBe("damaged");
    expect(state.damage).toBeCloseTo(0.45);
    expect(port[2].rotationQuaternion!.z).not.toBe(0);
    expect(show(0)).toBe("broken");
    expect(port[0].isEnabled()).toBe(false);
    expect(port[3].isEnabled()).toBe(false);
    expect(port[2].isEnabled()).toBe(false);
    expect((port[1].material as PBRMaterial).emissiveIntensity).toBe(0);
    expect(starboard.every((m) => m.isEnabled())).toBe(true);
    expect(show(100)).toBe("repaired");
    expect(port.every((m) => m.isEnabled())).toBe(true);
    expect(port[2].rotationQuaternion!.z).toBe(0);
  } finally {
    engine.dispose();
  }
});
