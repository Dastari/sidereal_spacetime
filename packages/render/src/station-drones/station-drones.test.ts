import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Material } from "@babylonjs/core/Materials/material";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import "@babylonjs/loaders/glTF";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import { DRONE_TYPES, DRONES } from "@sidereal/sim/drones";
import { crewItem } from "@sidereal/content/crew-items";
import { droneActions } from "./actions";
import { boardLines } from "./board";
import {
  loadDroneModel,
  PAINT_SLOTS,
  standInModel,
  type DronePart,
} from "./model";
import { createDroneMotion, shortTurn, type DroneRow } from "./motion";
import { droneModelUrl } from "./scene";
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
  test("throws its warning colour on the floor, and a wreck throws none", () => {
    const { scene, view } = stage();
    const pool = () =>
      shown(scene).find((m) => m.name === "station-drone:pool");
    const colour = () =>
      [
        ...(
          pool() as unknown as {
            _userThinInstanceBuffersStorage: {
              data: Record<string, Float32Array>;
            };
          }
        )._userThinInstanceBuffersStorage.data.instanceColor!,
      ].slice(0, 3);
    view.update([row(), row({ id: "b", droneType: "brute" })], 0, 0.016);
    expect(pool()!.thinInstanceCount).toBe(2);
    expect(matrix(pool()!).m[0]!).toBeLessThan(matrix(pool()!, 1).m[0]!);
    const calm = colour();
    expect(calm[2]!).toBeGreaterThan(calm[0]!);
    view.update([row({ intent: "fire" })], 100, 0.1);
    const fire = colour();
    expect(fire[0]!).toBeGreaterThan(10 * fire[2]!);
    expect(fire[0]!).toBeGreaterThan(2 * calm[2]!);
    view.update([row({ intent: "dead", health: 0 })], 200, 0.1);
    expect(pool()).toBeUndefined();
  });
  test("shows the outside of every part, as glTF winds it", () => {
    const { scene, view } = stage();
    view.update([row()], 0, 0.016);
    const parts = shown(scene).filter((m) => /\.(body|light)/.test(m.name));
    expect(parts.length).toBeGreaterThan(3);
    for (const m of parts)
      expect(m.sideOrientation, m.name).toBe(
        Material.CounterClockWiseSideOrientation,
      );
  });
  test("a mesh no drone uses yet still knows its copies have colours", () => {
    const { scene, view } = stage();
    view.update([row()], 0, 0.016);
    view.update([], 16, 0.016);
    for (const m of scene.meshes as Mesh[]) {
      expect(m.isEnabled()).toBe(false);
      expect(m.hasThinInstances, m.name).toBe(true);
    }
  });
  test("a lift fan all rings share is drawn once, for every ring of 20 Brutes", () => {
    const { scene, view } = stage();
    view.update(
      Array.from({ length: 20 }, (_, i) =>
        row({ id: `d${i}`, x: i, droneType: "brute" }),
      ),
      0,
      0.016,
    );
    const fans = shown(scene).filter((m) => m.name.includes(":fan."));
    expect(fans).toHaveLength(1);
    expect(fans[0]!.thinInstanceCount).toBe(80);
  });
  test("stands on the arena's floor and stops an aim line", () => {
    const { scene, view } = stage();
    view.update([row({ x: 10, y: 20 })], 0, 0, { floorM: 4.5 });
    const body = scene.meshes.find((m) => m.name.endsWith("body.body")) as Mesh;
    expect(matrix(body).getTranslation().y).toBeGreaterThan(5.2);
    expect(view.body("a")!.root.position.y).toBe(4.5);
    // From the south, looking north, then just past its side.
    expect(view.beam(10, 0, 0, 1, 45)).toBeCloseTo(20 - 0.42);
    expect(view.beam(11, 0, 0, 1, 45)).toBeUndefined();
    expect(view.beam(10, 0, 0, 1, 15)).toBeUndefined();
    expect(view.at(10.5, 20)).toBe(true);
    expect(view.at(12, 20)).toBe(false);
  });
  test("the finished models load, and the far ones cost a fraction", async () => {
    engine = new NullEngine();
    const scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    // The build copies only what this list names.
    const folder = droneModelUrl("scout").slice("/assets/".length, -10);
    expect(readFileSync("scripts/prepare_app.py", "utf8")).toContain(
      `"${folder}",`,
    );
    for (const type of DRONE_TYPES) {
      const file = readFileSync(
          droneModelUrl(type).replace("/assets/", "assets/runtime/"),
        ),
        model = await loadDroneModel(
          scene,
          `data:model/gltf-binary;base64,${file.toString("base64")}`,
        );
      const triangles = (level: (p: DronePart) => DronePart["far"]) =>
        model.parts.reduce(
          (n, p) =>
            n +
            ((level(p)?.body?.indices?.length ?? 0) +
              (level(p)?.light?.indices?.length ?? 0)) /
              3,
          0,
        );
      const near = triangles((p) => p),
        far = triangles((p) => p.far);
      // Twenty of the heaviest are a third of the station's 600,000 at most.
      expect(near, type).toBeLessThan(10_000);
      expect(far, type).toBeGreaterThan(100);
      expect(far / near, type).toBeLessThan(0.4);
      const stand = standInModel(type);
      // The view draws counter-clockwise faces as the outside of a drone.
      const outward = (data: VertexData) => {
        const { positions: p, normals: n, indices: at } = data;
        const v = (list: ArrayLike<number>, i: number) =>
          new Vector3(list[i * 3], list[i * 3 + 1], list[i * 3 + 2]);
        let sum = 0;
        for (let i = 0; i < at!.length; i += 3) {
          const a = v(p!, at![i]!);
          const cross = v(p!, at![i + 1]!)
            .subtract(a)
            .cross(v(p!, at![i + 2]!).subtract(a));
          sum += Math.sign(Vector3.Dot(cross, v(n!, at![i]!)));
        }
        return sum / (at!.length / 3);
      };
      for (const p of [...stand.parts, ...model.parts])
        for (const data of [p.body, p.light, p.far?.body, p.far?.light])
          if (data) expect(outward(data), p.name).toBeGreaterThan(0.95);
      expect(model.parts[model.muzzle.part]!.tags).toContain("gun");
      expect(model.parts.filter((p) => p.light && p.far?.light).length).toBe(
        model.parts.filter((p) => p.light).length,
      );
      for (const tag of ["gun", "head", "spin", "guard", "brace"])
        expect(
          model.parts.some((p) => p.tags.includes(tag)),
          `${type} ${tag}`,
        ).toBe(stand.parts.some((p) => p.tags.includes(tag)));
    }
    expect(scene.meshes).toHaveLength(0);
  });
  test("the front looks where the server says: north, then east", () => {
    const { view } = stage();
    const ahead = (yaw: number) => {
      const id = `y${yaw}`;
      view.update([row({ id, yaw, aim: yaw })], 0, 0);
      return view.body(id)!.held.muzzle();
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
  test("a guard alone and far away is the same drone in a third of the draws", () => {
    /** Every corner of drone "a": place, normal, paint and colour. */
    const corners = (others: number, change: Partial<DroneRow>) => {
      const { scene, view } = stage();
      for (let i = 0; i < 30; i++)
        view.update(
          Array.from({ length: others + 1 }, (_, n) =>
            row({
              id: n ? `d${n}` : "a",
              x: 10 + n * 50,
              y: 20 + i * 0.04,
              yaw: 0.4,
              aim: 1.2,
              ...change,
            }),
          ),
          i * 16,
          0.016,
          { far: true },
        );
      const meshes = shown(scene).filter((m) => !m.name.endsWith(":pool")),
        out: string[] = [];
      for (const mesh of meshes) {
        const [at, way, uv] = ["position", "normal", "uv"].map((kind) =>
            mesh.getVerticesData(kind)!,
          ),
          { matrixData, instancesCount } = mesh._thinInstanceDataStorage,
          colours = mesh._userThinInstanceBuffersStorage.data.instanceColor!;
        for (let n = 0; n < instancesCount; n++) {
          const m = Matrix.FromArray(matrixData!, n * 16);
          if (m.m[12]! > 30) continue;
          const read = (list: ArrayLike<number>, i: number) =>
            new Vector3(list[i * 3], list[i * 3 + 1], list[i * 3 + 2]);
          for (const i of mesh.getIndices()!)
            // What came off a whole drone is a point without a front.
            if (read(way!, i).length() > 0.5)
              out.push(
                [
                  ...Vector3.TransformCoordinates(read(at!, i), m).asArray(),
                  ...Vector3.TransformNormal(read(way!, i), m).asArray(),
                  uv![i * 2]!,
                  ...colours.slice(n * 4, n * 4 + 3),
                ]
                  .map((v) => (Math.round(v * 1e3) / 1e3 || 0).toFixed(3))
                  .join(),
              );
        }
      }
      return { draws: meshes.length, corners: out.sort() };
    };
    for (const change of [{}, { health: 20 }, { droneType: "shield" }]) {
      const whole = corners(0, change),
        parts = corners(2, change);
      expect(whole.draws).toBeLessThanOrEqual(3);
      expect(parts.draws).toBeGreaterThan(5);
      expect(whole.corners.length).toBe(parts.corners.length);
      // Rounded, so a few of them fall to the other side.
      const known = new Set(parts.corners),
        off = whole.corners.filter((corner) => !known.has(corner));
      expect(off.length / whole.corners.length).toBeLessThan(0.05);
    }
  });
  test("a drone drawn whole is sent again only when a part of it moved", () => {
    const { scene, view } = stage();
    let sent = 0;
    const fly = (frames: number, change: (i: number) => Partial<DroneRow>) => {
      const before = sent;
      for (let i = 0; i < frames; i++)
        view.update(
          [row({ x: 10, y: 20, yaw: 0.4, aim: 0.4, ...change(i) })],
          (now += 16),
          0.016,
          { far: true },
        );
      return sent - before;
    };
    let now = 0;
    fly(1, () => ({}));
    const body = shown(scene).find((m) => m.name.includes("whole.body"))!,
      update = body.updateVerticesData.bind(body);
    body.updateVerticesData = (...args) => {
      sent++;
      return update(...args);
    };
    fly(90, () => ({}));
    // It hovers and its fans turn, but no part moves against another.
    expect(fly(60, () => ({}))).toBe(0);
    expect(fly(30, (i) => ({ x: 10 + i * 0.1 }))).toBeGreaterThan(0);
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

test("the wall board lists the best player first, in whole numbers", () => {
  const score = {
    name: "Somebody with a long name",
    own: false,
    damage: 1234.4,
    shots: 66,
    hits: 45,
    kills: 3,
    farthestM: 33.4,
    bestDps: 31.3,
  };
  const lines = boardLines({
    standing: 0,
    wave: 0,
    scores: [
      { ...score, name: "Slow", bestDps: 2, shots: 0, hits: 0 },
      { ...score, own: true },
    ],
  });
  expect(lines[0]).toEqual({
    own: true,
    cells: ["Somebody with a…", "31", "1,234", "68%", "33 m", "3"],
  });
  expect(lines[1]!.cells[3]).toBe("0%");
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

describe("webgpu pipeline prewarm", () => {
  let engine: NullEngine | undefined;
  afterEach(() => engine?.dispose());
  test("holds drone batches disabled while WebGPU pipeline prewarm is pending and shows them once ready or after 500 ms", () => {
    engine = new NullEngine();
    const scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    const prewarm = createWebGPUPipelinePrewarm(scene);
    Object.defineProperty(prewarm, "supported", { value: true });
    let ready = false;
    prewarm.ensureMeshReady = vi.fn(() => ready);
    const station = new TransformNode("station", scene);
    const view = createStationDrones(scene, station);
    try {
      view.update([row()], 1000, 0.016);
      expect(
        (scene.meshes as Mesh[]).filter((m) => m.isEnabled()),
      ).toHaveLength(0);
      expect(prewarm.ensureMeshReady).toHaveBeenCalled();

      // Still warming before 500 ms deadline
      view.update([row()], 1499, 0.016);
      expect(
        (scene.meshes as Mesh[]).filter((m) => m.isEnabled()),
      ).toHaveLength(0);

      // Ready flips batches on immediately
      ready = true;
      view.update([row()], 1500, 0.016);
      expect(
        (scene.meshes as Mesh[]).filter((m) => m.isEnabled()).length,
      ).toBeGreaterThan(0);
    } finally {
      view.dispose();
      prewarm.dispose();
    }
  });
});
