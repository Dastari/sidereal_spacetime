import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { expect, test } from "vitest";
import { createRepairDroneView } from "./repair-drone-view";

test("parked repair drones leave the ship frame alone", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    const frame = new TransformNode("ship", scene);
    const view = createRepairDroneView(scene, frame);
    const bay = {
      shipId: "ship",
      deviceId: "bay",
      dronesJson: JSON.stringify([
        { slot: 0, phase: "docked", position: [1, 0, 0] },
      ]),
    };
    frame.computeWorldMatrix(true);
    const version = frame._childUpdateId;
    for (let i = 0; i < 4; i++) view.update([bay], "ship", 1 / 60, i * 16);
    expect(view.launching.size).toBe(0);
    expect(frame._childUpdateId).toBe(version);
    view.dispose();
  } finally {
    engine.dispose();
  }
});
