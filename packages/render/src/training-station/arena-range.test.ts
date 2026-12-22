import { LAB_WEAPONS } from "@sidereal/content/weapons";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { expect, it, vi } from "vitest";
import { createArenaCrew } from "../crew-arena";
import { createRange, type Reading } from "./arena-range";
import { cover, dummies, spawn } from "./crew-arena";

vi.mock("../crew-displays", () => ({
  createCrewDisplay: async (scene: Scene, model: string) => {
    const root = new TransformNode(model, scene);
    return { root, dispose: () => root.dispose() };
  },
}));
vi.mock("../crew-arena", () => ({
  createArenaCrew: async () => ({
    setAppearance: vi.fn(),
    update: vi.fn(),
    dispose: vi.fn(),
  }),
}));

const look = { equipmentItem: "scanner", outfit: "captain" as const };

it("renders moving dummy meshes and bars at the collision coordinates between readouts", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const report = vi.fn<(reading: Reading) => void>();
  const range = createRange(scene, look, report);
  try {
    expect(await range.ready).toBe(true);
    const p = spawn("Range");
    const models = scene.transformNodes.filter(
      (node) => node.name === "practice-dummy",
    );
    const bars = scene.meshes.filter((mesh) => mesh.name === "target health");
    range.update(p, "", 0);
    for (const time of [16, 32, 48, 64]) {
      const obstacles = range.advance(p, 0.016, 1);
      range.update(p, "", time);
      dummies.forEach((dummy, i) => {
        const { x, y } = obstacles[cover.length + i];
        expect(x).not.toBe(dummy.x);
        expect(models[i].position).toMatchObject({ x, z: -y });
        expect(bars[i].position).toMatchObject({ x, z: -y });
      });
    }
    expect(report).toHaveBeenCalledTimes(1);
    range.reset(true, p);
    range.update(p, "", 80);
    expect(models[1].position.x).toBe(0);
    expect(bars[1].position.x).toBe(0);
  } finally {
    range.dispose();
    engine.dispose();
  }
});

it("keeps the armour choice in sync with both sides of a locker exchange", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const readings: Reading[] = [];
  const range = createRange(scene, look, (value) => readings.push(value));
  try {
    expect(await range.ready).toBe(true);
    const actor = await createArenaCrew(scene, look);
    const p = spawn("Lockers");
    range.wear(actor, look, "t2");
    range.update(p, "", 0);
    const swap = () => range.use(actor, p, "", look, "use", vi.fn());
    swap();
    range.update(p, "", 100);
    expect(readings[1].outfit).toContain("T2");
    swap();
    range.update(p, "", 200);
    range.wear(actor, look, "original");
    range.update(p, "", 300);
    expect(readings.map((r) => r.worn)).toEqual([
      "t2",
      "engineer",
      "t2",
      "original",
    ]);
    expect(actor.setAppearance).toHaveBeenLastCalledWith(
      expect.objectContaining(look),
    );
    actor.dispose();
  } finally {
    range.dispose();
    engine.dispose();
  }
});

it("calls a gun spent once its last shot is gone and until the reload is done", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const range = createRange(scene, look, vi.fn());
  const id = "legend-hr12-bailiff";
  let now = 1000;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  try {
    expect(await range.ready).toBe(true);
    const actor = {
      ...(await createArenaCrew(scene, look)),
      fire: vi.fn(),
      reload: vi.fn(),
      muzzle: vi.fn(),
      recoil: vi.fn(),
    } as unknown as Awaited<ReturnType<typeof createArenaCrew>>;
    const { capacity, shotCost, reloadMs } = LAB_WEAPONS[id];
    const rounds = Math.floor(capacity / shotCost);
    for (let shot = 0; shot < rounds; shot++) {
      expect(range.spent(id, now)).toBe(false);
      range.fire(actor, spawn("Range"), id, { x: 0, y: -1 }, 0);
      now += 5000;
    }
    expect(range.spent(id, now)).toBe(true);
    range.reload(actor, id);
    expect(range.spent(id, now)).toBe(true);
    now += reloadMs!;
    expect(range.spent(id, now)).toBe(false);
    expect(range.spent("scanner", now)).toBe(false);
  } finally {
    clock.mockRestore();
    range.dispose();
    engine.dispose();
  }
});
