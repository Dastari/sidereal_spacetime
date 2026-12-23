import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { expect, test, vi } from "vitest";
import { createStationVessel } from "../station/vessel";
import type { DroneRow } from "./motion";
import { createArenaDrones } from "./scene";

// The board and the consoles draw their text on a browser canvas.
vi.mock("./board", () => ({
  BOARD_H: 1,
  BOARD_W: 1,
  createArenaBoard: () => ({
    mesh: { isEnabled: () => false, setEnabled() {} },
    update() {},
    dispose() {},
  }),
}));

vi.mock("./console-screen", () => ({
  createConsoleScreen: () => ({ material: null, draw() {}, dispose() {} }),
}));

const SHIELD: DroneRow = {
  id: "a",
  droneType: "shield",
  x: 10,
  y: 20,
  yaw: 0,
  aim: 0,
  ducked: false,
  intent: "calm",
  health: 100,
  maxHealth: 100,
  guard: 0,
  shotSequence: 0,
  hitSequence: 0,
  raysJson: "[]",
};
test("tells once what breaks off, and what a shot at it strikes", () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const ship = new TransformNode("ship", scene);
  const station = createStationVessel(scene, ship, {
    id: "k",
    planId: "keystone",
    planRevision: 1,
  });
  const deck = [...station.station.station.decks.keys()].at(-1)!,
    floorM = station.station.station.decks.get(deck)!.elevationM;
  const lost: string[] = [];
  const drones = createArenaDrones(scene, ship, () => station, {
    onLoss: ({ loss, deck, at }) => {
      lost.push(loss);
      expect(deck).toBe(floorM);
      expect(at()!.y).toBeGreaterThan(floorM);
    },
  });
  let now = 0;
  const see = (change: Partial<DroneRow>) => {
    const rows = [{ ...{ ...SHIELD, ...change }, deck }];
    for (let i = 0; i < 12; i++)
      drones.update(rows, (now += 1000 / 60), 1 / 60, 5);
  };
  see({ guard: 50 });
  // It faces north: shot from the north its plates stop it, from the south not.
  expect(drones.material(10, 20.48)).toBe("armor");
  expect(drones.material(10, 19.52)).toBe("drone");
  expect(drones.material(12, 20)).toBeUndefined();
  see({ guard: 0 });
  expect(drones.material(10, 20.48)).toBe("drone");
  see({ guard: 0, health: 30 });
  see({ guard: 0, health: 0, intent: "dead" });
  expect(lost).toEqual(["plates", "shell", "down"]);
  drones.dispose();
  engine.dispose();
});
