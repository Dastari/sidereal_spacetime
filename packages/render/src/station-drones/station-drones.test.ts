import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, describe, expect, test } from "vitest";
import { DRONE_TYPES, DRONES } from "@sidereal/sim/drones";
import { crewItem } from "@sidereal/content/crew-items";
import { droneActions } from "./actions";
import { PAINT_SLOTS, standInModel } from "./model";
import { createDroneMotion, shortTurn, type DroneRow } from "./motion";
import { createStationDrones } from "./view";

const row = (change: Partial<DroneRow> = {}): DroneRow => ({
  id: "a",
  droneType: "trooper",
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
  ...change,
});
/** Runs 60 frames a second with a new row every 100 ms. */
function play(
  motion: ReturnType<typeof createDroneMotion>,
  rowAt: (tick: number) => DroneRow,
  seconds: number,
  each?: (p: ReturnType<typeof motion.step>[number]) => void,
) {
  let now = 1000,
    last = rowAt(0),
    tick = 0;
  for (let f = 0; f < seconds * 60; f++) {
    now += 1000 / 60;
    if (Math.floor((now - 1000) / 100) > tick) last = rowAt(++tick);
    const [p] = motion.step([last], now, 1 / 60);
    each?.(p!);
  }
  return motion.step([last], now, 0)[0]!;
}

describe("motion", () => {
  test("walks evenly between rows and leans the way it goes", () => {
    const xs: number[] = [];
    const end = play(
      createDroneMotion(),
      (n) => row({ x: 10 + n * 0.3, yaw: Math.PI / 2 }),
      2,
      (p) => xs.push(p.x),
    );
    const steps = xs.slice(30).map((x, i) => x - xs[29 + i]!);
    expect(Math.min(...steps)).toBeGreaterThan(0.02);
    // 3 m/s at 60 frames a second is 0.05 m a frame.
    expect(Math.max(...steps)).toBeLessThan(0.09);
    expect(end.pitch).toBeGreaterThan(0.1);
    expect(Math.abs(end.roll)).toBeLessThan(0.05);
  });
  test("turns the short way round north", () => {
    expect(shortTurn(2 * Math.PI - 0.1)).toBeCloseTo(-0.1);
    let widest = 0;
    play(
      createDroneMotion(),
      (n) => row({ yaw: n % 2 ? 0.1 : 2 * Math.PI - 0.1 }),
      1,
      (p) => (widest = Math.max(widest, Math.abs(shortTurn(p.yaw)))),
    );
    expect(widest).toBeLessThan(0.11);
  });
  test("ducks, loses its shell when hurt, and falls to the floor", () => {
    const hover = DRONES.trooper.hoverM;
    expect(play(createDroneMotion(), () => row(), 1).z).toBeCloseTo(hover, 1);
    const low = play(createDroneMotion(), () => row({ ducked: true }), 1);
    expect(low.z).toBeLessThan(hover * 0.6);
    expect(play(createDroneMotion(), () => row({ health: 40 }), 1).hurt).toBe(
      true,
    );
    const down = play(
      createDroneMotion(),
      (n) => row(n > 5 ? { intent: "dead", health: 0 } : {}),
      3,
    );
    expect(down.z).toBeLessThan(0.4);
    expect(down).toMatchObject({ light: "off", wreck: true });
  });
  test("warns before it shoots, and only the Sniper draws a line", () => {
    for (const [intent, light] of [
      ["calm", "calm"],
      ["aim", "aim"],
      ["lock", "fire"],
      ["fire", "fire"],
    ])
      for (const droneType of ["sniper", "trooper"])
        expect(
          play(createDroneMotion(), () => row({ droneType, intent }), 0.2),
        ).toMatchObject({
          light,
          line: droneType === "sniper" && ["aim", "lock"].includes(intent!),
        });
  });
});

describe("the warning reads without colour", () => {
  const glows = (rowAt: (n: number) => DroneRow, seconds: number) => {
    const list: number[] = [];
    play(createDroneMotion(), rowAt, seconds, (p) => list.push(p.glow));
    return list;
  };
  test("steady when calm, a slow blink when aiming, one flash before the shot", () => {
    expect(new Set(glows(() => row(), 1)).size).toBe(1);
    const aiming = glows(() => row({ intent: "aim" }), 4);
    const rises = aiming.filter((g, i) => i && g > aiming[i - 1]! + 0.3);
    // Three flashes a second is the limit that is safe for everybody.
    expect(rises.length / 4).toBeGreaterThan(1.5);
    expect(rises.length / 4).toBeLessThan(3);
    const shot = glows(
      (n) => row({ intent: n < 6 ? "aim" : n < 8 ? "lock" : "fire" }),
      3,
    ).slice(60);
    expect(
      Math.max(...glows((n) => row({ intent: n < 6 ? "aim" : "lock" }), 1)),
    ).toBeGreaterThan(2);
    expect(shot.every((g, i) => !i || g <= shot[i - 1]!)).toBe(true);
  });
});

describe("view", () => {
  let engine: NullEngine | undefined;
  afterEach(() => engine?.dispose());
  function stage() {
    engine = new NullEngine();
    const scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    const station = new TransformNode("station", scene);
    return { scene, view: createStationDrones(scene, station) };
  }
  const shown = (scene: Scene) =>
    (scene.meshes as Mesh[]).filter((m) => m.isEnabled());
  const matrix = (m: Mesh, i = 0) =>
    Matrix.FromArray(
      (
        m as unknown as {
          _thinInstanceDataStorage: { matrixData: Float32Array };
        }
      )._thinInstanceDataStorage.matrixData,
      i * 16,
    );

  test("twenty drones draw as few meshes as one", () => {
    const { scene, view } = stage();
    view.update([row()], 0, 0.016);
    const one = shown(scene).length;
    view.update(
      Array.from({ length: 20 }, (_, i) => row({ id: `d${i}`, x: i })),
      16,
      0.016,
    );
    expect(shown(scene)).toHaveLength(one);
    expect(shown(scene)[0]!.thinInstanceCount).toBe(20);
    view.update([], 32, 0.016);
    expect(shown(scene)).toHaveLength(0);
    // All five types at once stay far inside the station's 300 draw calls.
    view.update(
      DRONE_TYPES.map((droneType) =>
        row({ id: droneType, droneType, guard: 160, intent: "aim" }),
      ),
      48,
      0.016,
    );
    expect(shown(scene).length).toBeLessThan(90);
    view.dispose();
    expect(scene.meshes).toHaveLength(0);
    expect(scene.materials).toHaveLength(0);
  });
  test("the front looks where the server says: north, then east", () => {
    const { view } = stage();
    const ahead = (yaw: number) => {
      const id = `y${yaw}`;
      view.update([row({ id, yaw, aim: yaw })], 0, 0);
      return view.body(id, "rifle")!.held.muzzle();
    };
    const north = ahead(0);
    expect(
      north.direction.subtract(new Vector3(0, 0, -1)).length(),
    ).toBeLessThan(1e-5);
    expect(north.position.z).toBeLessThan(-20.5);
    const east = ahead(Math.PI / 2);
    expect(east.direction.subtract(new Vector3(1, 0, 0)).length()).toBeLessThan(
      1e-5,
    );
    expect(east.position.x).toBeGreaterThan(10.5);
  });
  test("nose and right side go down for a positive lean", () => {
    const { scene, view } = stage();
    for (let i = 0; i < 40; i++)
      view.update([row({ y: 20 + i * 0.05 })], i * 16, 0.016);
    const body = scene.meshes.find((m) => m.name.endsWith("body.body")) as Mesh;
    expect(
      Vector3.TransformNormal(new Vector3(0, 0, -1), matrix(body)).y,
    ).toBeLessThan(-0.02);
  });
  test("shell, plates and lights follow the state", () => {
    const { scene, view } = stage();
    const has = (name: string) =>
      shown(scene).some((m) => m.name.includes(name));
    const show = (change: Partial<DroneRow>) =>
      view.update([row({ droneType: "shield", guard: 160, ...change })], 0, 0);
    show({});
    expect([has("top.body"), has("guard.c.body")]).toEqual([true, true]);
    show({ health: 30, guard: 0 });
    expect([has("top.body"), has("guard.c.body")]).toEqual([false, false]);
  });
});

describe("parts", () => {
  test("every type has a gun, a light, a front and parents before children", () => {
    for (const type of DRONE_TYPES) {
      const { parts, muzzle } = standInModel(type);
      expect(parts[muzzle.part]!.tags).toContain("gun");
      expect(parts.some((p) => p.light)).toBe(true);
      parts.forEach((p, i) => expect(p.parent).toBeLessThan(Math.max(1, i)));
    }
  });
  test("the light slot is where the model exporter puts it", () => {
    const exporter = readFileSync(
      "scripts/art_library/station_drones/export.py",
      "utf8",
    );
    expect(exporter).toContain(
      `SLOTS = [${PAINT_SLOTS.map((s) => `"${s}"`).join(", ")}]`,
    );
  });
  test("shots use a real item of the game", () => {
    for (const droneType of DRONE_TYPES) {
      const [a] = droneActions([
        row({ droneType, shotSequence: 3, raysJson: "[[1,2,1],[3,4,0]]" }),
      ]);
      expect(crewItem(a!.crewItemId!)).toBeTruthy();
      expect(a).toMatchObject({ shotSequence: 3n, mode: "beam" });
      expect(a!.points[0]).toEqual([1, 2, 1, 1.3]);
    }
  });
});
