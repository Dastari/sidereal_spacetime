import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Scene } from "@babylonjs/core/scene";
import { expect, it } from "vitest";
import { testFactoryLayout } from "@sidereal/sim/factory-floor-full";
import { FACTORY_LAYER } from "../conveyor/layer";
import { EDGE, hall, spawn, stepArena } from "./crew-arena";
import { createFactoryHall, hallBlocks, hallBounds } from "./factory-hall";

const layout = testFactoryLayout();
const blocks = hallBlocks(layout);
const bounds = hallBounds(layout);
type Point = { x: number; y: number };
const walkTo = (from: Point, to: Point) => {
  let at = from;
  for (let i = 0; i < 1200; i++) {
    const dx = to.x - at.x,
      dy = to.y - at.y;
    if (Math.hypot(dx, dy) < 0.1) break;
    at = stepArena(at, dx * 8, dy * 8, true, false, 0.05, blocks, bounds);
  }
  return at;
};
const plan = (x: number, y: number) => ({ x: hall.x + x, y: hall.y + y });

it("lets a visitor walk the whole aisle, under the bridge and out the south door", () => {
  const start = spawn("Factory");
  const end = walkTo(start, plan(42.5, 11.5));
  expect(end.x).toBeCloseTo(hall.x + 42.5, 0);
  const cross = walkTo(end, plan(27, 11.5));
  const door = walkTo(cross, plan(27, -2));
  expect(door.y).toBeCloseTo(hall.y - 2, 0);
});
it("stops people at belts, machines and the edge of the deck", () => {
  // The first smelter stands north of the aisle.
  const from = plan(13.5, 11.5);
  expect(walkTo(from, plan(13.5, 15.5)).y).toBeLessThan(hall.y + 14);
  expect(walkTo(spawn("Factory"), plan(-30, 11.5)).x).toBeCloseTo(
    hall.x - hall.margin,
    1,
  );
  // The hall is out of sight of the range, at any zoom.
  expect(hall.x - hall.margin - EDGE).toBeGreaterThan(40);
});
it("runs from published models only, in light of its own, while someone is there", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const other = new HemisphericLight("other room", Vector3.Up(), scene);
  other.excludeWithLayerMask = FACTORY_LAYER;
  const floor = CreateBox("other floor", {}, scene);
  const factory = await createFactoryHall(
    scene,
    (path) =>
      "data:base64," +
      readFileSync(
        new URL("../../../../assets/runtime/factory/" + path, import.meta.url),
      ).toString("base64"),
  );
  try {
    const root = scene.getTransformNodeByName("factory hall")!;
    factory.update(0.1, false);
    expect(root.isEnabled()).toBe(false);
    for (let i = 0; i < 5000 && !factory.ready; i++) factory.update(0.02, true);
    expect(factory.ready).toBe(true);
    factory.update(0.1, true);
    expect(root.isEnabled()).toBe(true);
    const reading = factory.read();
    expect(reading).toMatchObject({ speed: 1, powered: true, shut: false });
    expect(reading.made.length).toBeGreaterThan(0);

    const deck = scene.getMeshByName("factory deck")!;
    const key = scene.getLightByName("factory key")!;
    expect(other.canAffectMesh(deck)).toBe(false);
    expect(other.canAffectMesh(floor)).toBe(true);
    expect(key.canAffectMesh(deck)).toBe(true);
    expect(key.canAffectMesh(floor)).toBe(false);
    const belts = scene.meshes.filter((m) => /:belt/.test(m.name));
    expect(belts.length).toBeGreaterThan(3);
    for (const m of [...belts, deck]) expect(m.parent).toBe(root);
    deck.computeWorldMatrix(true);
    expect(deck.getAbsolutePosition().x).toBe(hall.x + layout.bounds.x1 / 2);

    // Every item is still there after the controls were used.
    const { session } = factory;
    const { tick } = session.floor.state;
    factory.setSpeed(0);
    factory.update(1, true);
    expect(session.floor.state.tick).toBe(tick);
    factory.setSpeed(4);
    factory.setPower(false);
    factory.setShut(true);
    factory.update(0.5, true);
    expect(session.floor.state.tick).toBe(tick + 40);
    expect(factory.read()).toMatchObject({ powered: false, shut: true });
    factory.restart();
    factory.update(0.05, true);
    expect(factory.read()).toMatchObject({ powered: true, made: [] });
  } finally {
    factory.dispose();
    scene.dispose();
    engine.dispose();
  }
}, 30_000);
