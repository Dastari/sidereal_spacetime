import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import {
  stationGuide,
  stationWays,
} from "@sidereal/content/station-wayfinding";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Constants } from "@babylonjs/core/Engines/constants";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import {
  STATION_CUT_WALL_M,
  WALL_FACE_M,
} from "@sidereal/sim/station-sign-shadow";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { createStationView } from "../station/station-view";
import { createStationVessel } from "../station/vessel";
import { attachStationSigns } from "./attach";
import { createStationSigns } from "./index";

/** A canvas that takes every call and draws nothing. */
const context = new Proxy({} as Record<PropertyKey, unknown>, {
  get: (target, key) =>
    Reflect.get(target, key) ??
    (/^create.*Gradient$/.test(String(key))
      ? () => ({ addColorStop() {} })
      : () => {}),
  set: (target, key, value) => Reflect.set(target, key, value),
});
let engine: NullEngine, scene: Scene;
beforeAll(() => {
  class Canvas {
    constructor(
      public width: number,
      public height: number,
    ) {}
    getContext = () => context;
  }
  vi.stubGlobal("OffscreenCanvas", Canvas);
  engine = new NullEngine();
  engine.createCanvas = (w, h) => new Canvas(w, h) as never;
  scene = new Scene(engine);
});
afterAll(() => {
  engine.dispose();
  vi.unstubAllGlobals();
});

it("builds every sign of Keystone in few draw calls", () => {
  const warn = vi.spyOn(console, "warn");
  const signs = createStationSigns(scene, plan);
  for (const turn of [0, 1, 2, 3]) {
    signs.setView((turn * Math.PI) / 2);
    for (const deck of [1, 2, 3]) {
      for (const r of plan.rooms) signs.setRoomVisible(r.id, r.deck === deck);
      signs.update(turn + deck, false);
    }
  }
  // Every glow and every letter found room in the two shared pictures.
  expect(warn).not.toHaveBeenCalled();
  // Signs and neon open around the player (#754), paint on floors never does.
  for (const { name, metadata } of scene.meshes)
    if (/^station-(signs|neon|paint)/.test(name))
      expect([name, !!metadata.seePlayer]).toEqual([
        name,
        !name.startsWith("station-paint"),
      ]);
  // What a player sees at once: the Atrium and all it opens on.
  const seen = ["atrium", "security", "arrivals", "promw", "row", "lobby"];
  signs.setView(0);
  for (const r of plan.rooms) signs.setRoomVisible(r.id, seen.includes(r.id));
  // One of paint and one of panels each, and two of neon in the shop streets.
  expect(signs.stats().meshes).toBeLessThanOrEqual(seen.length * 2 + 4);
  expect(signs.stats().triangles).toBeLessThan(60_000);
  const before = scene.meshes.length;
  const ways = stationWays(plan);
  signs.setGuide(
    stationGuide(
      ways,
      { wing: "main", deck: 2, room: "arrivals", at: [130, 123] },
      "counter",
    ),
  );
  signs.setAlarm(new Set(["atrium", "promw"]));
  signs.setRoofVisible(true);
  expect(scene.meshes.length).toBeGreaterThan(before);
  signs.setWays({
    doorShut: (door) => door === "promw--guns",
    gateShut: (gate) => gate === "scanner-gate-2",
  });
  signs.setBerths([{ berthId: "N2", state: "docked", shipName: "Wren" }]);
  signs.update(50, true);
  signs.dispose();
  expect(scene.meshes.length).toBe(0);
  expect(scene.materials.length).toBe(0);
});

/** The flat pieces of a mesh in station metres. A sign that is away is a point:
 * its pieces are left out. */
function pieces(mesh: Mesh) {
  const p = mesh.getVerticesData(VertexBuffer.PositionKind)!,
    index = mesh.getIndices()!;
  const out = new Map<number, [number, number, number][]>();
  for (let i = 0; i < index.length; i += 3) {
    const corners = [0, 1, 2].map((k): [number, number, number] => {
      const v = index[i + k]! * 3;
      return [p[v]!, -p[v + 2]!, p[v + 1]!];
    });
    if (new Set(corners.map(String)).size > 1) out.set(i, corners);
  }
  return out;
}
const SIGN_MESH = /^station-(paint|signs|neon)-/;
const signMeshes = (own: Scene) =>
  own.meshes.filter((m) => m.isEnabled() && SIGN_MESH.test(m.name)) as Mesh[];
/** Paint on the floor runs on through an open arch, under no wall. */
const onFloor = (z: number, deck: number) =>
  Math.abs(z - (deck - 2) * plan.deckPitchM) < 0.05;
/** The whole way round, not only the four quarters. */
const CIRCLE = Array.from({ length: 25 }, (_, i) => (i * Math.PI) / 12);

it("shows no print from behind, in any room, however the camera stands", () => {
  const own = new Scene(engine);
  own.useRightHandedSystem = true;
  const signs = createStationSigns(own, plan, {
    furnish: KEYSTONE_FURNISH,
    furnished: true,
  });
  for (const r of plan.rooms) signs.setRoomVisible(r.id, true);
  signs.update(0, true);
  const DOWN = (35.26 * Math.PI) / 180;
  const cameras = Array.from({ length: 8 }, (_, i) => {
    const turn = (i * Math.PI) / 4 + 0.1,
      [s, c] = [Math.sin(turn), Math.cos(turn)];
    return {
      right: [c, 0, s],
      up: [s * Math.sin(DOWN), Math.cos(DOWN), -c * Math.sin(DOWN)],
      to: [-s * Math.cos(DOWN), Math.sin(DOWN), c * Math.cos(DOWN)],
    };
  });
  const dot = (a: ArrayLike<number>, b: ArrayLike<number>) =>
    a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
  const mirrored = new Set<string>(),
    lost = new Set<string>(),
    rooms = new Set<string>();
  let drawn = 0,
    culled = 0;
  // The tubes of the neon are solid; all the rest is flat print.
  for (const mesh of signMeshes(own).filter((m) => !/tube/.test(m.name))) {
    const [p, n, uv] = [
      VertexBuffer.PositionKind,
      VertexBuffer.NormalKind,
      VertexBuffer.UVKind,
    ].map((kind) => mesh.getVerticesData(kind));
    const index = mesh.getIndices()!;
    const material = mesh.material!;
    // As the graphics card has it: which way round is the front?
    const front =
      (material.sideOrientation ?? mesh.sideOrientation) ===
      Constants.MATERIAL_CounterClockWiseSideOrientation
        ? 1
        : -1;
    for (let i = 0; i < index.length; i += 3) {
      const at = [0, 1, 2].map((k) => index[i + k]!);
      const [a, b, c] = at.map((v) => p!.slice(v * 3, v * 3 + 3));
      const [ta, tb, tc] = at.map((v) => uv!.slice(v * 2, v * 2 + 2));
      const [e, f] = [b!, c!].map((q) => [0, 1, 2].map((k) => q[k]! - a![k]!));
      const picture =
        (tb![0]! - ta![0]!) * (tc![1]! - ta![1]!) -
        (tc![0]! - ta![0]!) * (tb![1]! - ta![1]!);
      for (const { right, up, to } of cameras) {
        const round =
          dot(e!, right) * dot(f!, up) - dot(f!, right) * dot(e!, up);
        if (Math.abs(round) < 1e-9) continue;
        if (material.backFaceCulling && round * front < 0) {
          culled++;
          // What faces the camera is there.
          if (n && dot(n.slice(at[0]! * 3, at[0]! * 3 + 3), to) > 1e-3)
            lost.add(mesh.name);
          continue;
        }
        drawn++;
        rooms.add(mesh.name);
        if (Math.abs(picture) > 1e-12 && picture * round < 0)
          mirrored.add(mesh.name);
      }
    }
  }
  expect([...mirrored]).toEqual([]);
  expect([...lost]).toEqual([]);
  expect(rooms.size).toBeGreaterThan(60);
  expect(Math.min(drawn, culled)).toBeGreaterThan(10_000);
  signs.dispose();
  own.dispose();
}, 20_000);

it("changes no sign while the camera goes round", () => {
  const own = new Scene(engine);
  const signs = createStationSigns(own, plan, {
    furnish: KEYSTONE_FURNISH,
    furnished: true,
  });
  for (const r of plan.rooms) signs.setRoomVisible(r.id, true);
  signs.setView(0);
  signs.update(0, true);
  const now = () =>
    signMeshes(own).map((mesh) => ({
      mesh,
      data: [
        VertexBuffer.PositionKind,
        VertexBuffer.NormalKind,
        VertexBuffer.UVKind,
        VertexBuffer.ColorKind,
      ].map((kind) => Float32Array.from(mesh.getVerticesData(kind) ?? [])),
    }));
  const before = now();
  expect(before.length).toBeGreaterThan(100);
  for (const bearing of CIRCLE) {
    signs.setView(bearing);
    // Nothing is built, moved or written anew.
    expect(signs.update(bearing, true)).toBe(false);
  }
  const after = now();
  expect(after.length).toBe(before.length);
  after.forEach(({ mesh, data }, i) => {
    expect(mesh).toBe(before[i]!.mesh);
    data.forEach((list, k) =>
      expect(
        Buffer.compare(
          Buffer.from(list.buffer),
          Buffer.from(before[i]!.data[k]!.buffer),
        ),
        mesh.name,
      ).toBe(0),
    );
  });
  signs.dispose();
  own.dispose();
});

it("keeps signs in place, and out of the walls, while walls are cut for the camera", () => {
  const own = new Scene(engine),
    root = new TransformNode("root", own);
  const view = createStationView(own, root, {
    id: "keystone",
    planId: plan.id,
    planRevision: plan.revision,
  });
  const signs = attachStationSigns(own, root, view);
  const rects = new Map(plan.rooms.map((r) => [r.id, r]));
  let lowered = 0;
  // The gun shop, the Atrium, and between the shops of the promenade.
  for (const [x, y] of [
    [100, 12],
    [134, 90],
    [100, 82],
  ] as const) {
    const home = new Map<string, string>(),
      made = new Map<string, Mesh>(),
      looked = new Map<Mesh, { data: Float32Array; count: number }>();
    const drawn = CIRCLE.map((bearing) => {
      const frame = {
        deck: 2,
        player: [x, y] as [number, number],
        toCamera: [-Math.sin(bearing), -Math.cos(bearing)] as [number, number],
        people: [{ deck: 2, x, y }],
        dt: Infinity,
      };
      view.update(frame);
      signs.update(frame, 1, true);
      let count = 0;
      for (const mesh of signMeshes(own)) {
        expect(made.get(mesh.name) ?? mesh).toBe(mesh);
        made.set(mesh.name, mesh);
        const data = mesh.getVerticesData(
            VertexBuffer.PositionKind,
          ) as Float32Array,
          old = looked.get(mesh);
        // Not one number is other than when it was last looked at.
        if (old?.data.every((v, i) => v === data[i])) {
          count += old.count;
          continue;
        }
        const before = count;
        const id = mesh.name
          .replace(SIGN_MESH, "")
          .replace(/-(tube|halo)$/, "");
        const {
            deck,
            rect: [x0, y0, x1, y1],
          } = rects.get(id)!,
          cutAt = (deck - 2) * plan.deckPitchM + STATION_CUT_WALL_M;
        const faults = new Set<string>();
        // The glow of a neon fades out over the top of the wall under it.
        const soft = mesh.name.endsWith("-halo");
        for (const [i, corners] of pieces(mesh)) {
          count++;
          // Where it is drawn at all it is always drawn in the same place.
          const key = `${mesh.name}/${i}`,
            place = corners.map((c) => c.map((v) => v.toFixed(4))).join();
          if ((home.get(key) ?? place) !== place) faults.add("moved");
          home.set(key, place);
          for (const [px, py, pz] of corners) {
            if (onFloor(pz, deck)) continue;
            const inside = Math.min(px - x0, py - y0, x1 - px, y1 - py);
            // On or before a wall's face, or over a cut wall.
            if (inside < WALL_FACE_M - 1e-4 && pz < cutAt && !soft)
              faults.add("in a wall");
            else if (inside < WALL_FACE_M - 1e-4) lowered++;
          }
        }
        expect([mesh.name, bearing, ...faults]).toEqual([mesh.name, bearing]);
        looked.set(mesh, {
          data: Float32Array.from(data),
          count: count - before,
        });
      }
      return count;
    });
    // Full circle: the same signs again.
    expect(drawn.at(-1)).toBe(drawn[0]);
  }
  // Some walls were cut, and their small boards stood on top of them.
  expect(lowered).toBeGreaterThan(0);
  signs.dispose();
  view.dispose();
  own.dispose();
}, 20_000);

it("lays every board and print of a whole wall flat before it", () => {
  const own = new Scene(engine);
  const signs = createStationSigns(own, plan, { furnish: KEYSTONE_FURNISH });
  for (const r of plan.rooms) signs.setRoomVisible(r.id, true);
  signs.update(0, true);
  for (const mesh of signMeshes(own)) {
    const id = mesh.name.replace(SIGN_MESH, "").replace(/-(tube|halo)$/, "");
    const {
      deck,
      rect: [x0, y0, x1, y1],
    } = plan.rooms.find((r) => r.id === id)!;
    let nearest = Infinity;
    for (const corners of pieces(mesh).values())
      for (const [x, y, z] of corners)
        if (!onFloor(z, deck))
          nearest = Math.min(nearest, x - x0, y - y0, x1 - x, y1 - y);
    expect(nearest, mesh.name).toBeGreaterThanOrEqual(WALL_FACE_M - 1e-4);
  }
  signs.dispose();
  own.dispose();
});

it("puts the small board on a wall that is cut, and the large one back", () => {
  const own = new Scene(engine);
  const signs = createStationSigns(own, plan);
  signs.setRoomVisible("promw", true);
  const wall = plan.rooms.find((r) => r.id === "promw")!.rect[1];
  /** Height of the neon and boards on the south wall of the promenade. */
  const heights = (bearing: number) => {
    signs.setView(bearing);
    signs.update(0, true);
    return signMeshes(own)
      .filter((m) => /signs|tube/.test(m.name))
      .map((m) =>
        Math.min(
          ...[...pieces(m).values()]
            .flat()
            .filter(([, y]) => Math.abs(y - wall) < 1)
            .map(([, , z]) => z),
        ),
      );
  };
  const whole = heights(0);
  expect(Math.min(...whole)).toBeGreaterThan(2.4);
  signs.setWallLow("promw", [0, 1], true);
  const cut = heights(0);
  expect(Math.max(...cut)).toBeLessThan(2);
  expect(Math.min(...cut)).toBeGreaterThan(STATION_CUT_WALL_M);
  // Its back is never shown to a camera on the other side.
  expect(heights(Math.PI)).toEqual([Infinity, Infinity]);
  signs.setWallLow("promw", [0, 1], false);
  expect(heights(Math.PI)).toEqual(whole);
  signs.dispose();
  own.dispose();
});

it("says what doors, gates and berths really do, and draws only what changed", () => {
  const root = new TransformNode("root", scene);
  const view = createStationView(scene, root, {
    id: "keystone",
    planId: plan.id,
    planRevision: plan.revision,
  });
  const signs = attachStationSigns(scene, root, view);
  const look = (room: string, at: [number, number]) => {
    const frame = {
      deck: 2,
      player: at,
      toCamera: [0, -1] as [number, number],
      people: [],
      dt: Infinity,
    };
    view.update(frame);
    signs.update(frame, 1, true);
    const mesh = scene.meshes.find(
      (m) => m.name === `station-signs-${room}` && m.isEnabled(),
    )!;
    return { mesh, colors: [...mesh.getVerticesData(VertexBuffer.ColorKind)!] };
  };
  const gates = () => look("security", [130, 103]);
  const calm = gates();
  const gate = {
    gateId: "scanner-gate-2",
    closed: false,
    shows: "scan",
    sinceMicros: 1n,
  };
  // Somebody walks through: the arrow stays green, nothing is made again.
  signs.setNews({ gates: [gate] });
  expect(gates().mesh).toBe(calm.mesh);
  signs.setNews({ gates: [{ ...gate, closed: true }] });
  expect(gates().mesh).not.toBe(calm.mesh);
  expect(gates().colors).not.toEqual(calm.colors);
  // No row: the gate is open again.
  signs.setNews({});
  expect(gates().colors).toEqual(calm.colors);

  // A locked door says so where it keeps people out; from inside they may leave.
  const outside = () => look("lobby", [120, 56]).colors,
    inside = () => look("ready", [110, 48]).colors;
  const open = [outside(), inside()];
  signs.setNews({
    doors: [
      {
        wayId: "lobby--ready",
        open: false,
        fromOpen: 0,
        sinceMicros: 1n,
        locked: true,
        refused: false,
      },
    ],
  });
  expect(outside()).not.toEqual(open[0]);
  expect(inside()).toEqual(open[1]);
  signs.dispose();
  view.dispose();
});

it("comes to the player's station once the letters have loaded", async () => {
  let loaded = () => {};
  vi.stubGlobal("document", {
    fonts: { ready: new Promise<void>((done) => (loaded = done)) },
  });
  const own = new Scene(engine),
    root = new TransformNode("station", own);
  const vessel = createStationVessel(own, root, {
    id: "s",
    planId: plan.id,
    planRevision: plan.revision,
  });
  const camera = { alpha: Math.PI / 2 } as never,
    state = { constructionDeckId: "s/deck-2", reducedMotion: true },
    at = { localX: 134, localY: 80, heading: 0 };
  const signs = () =>
    own.meshes.filter((m) => m.name.startsWith("station-signs-"));
  vessel.update(state, at, camera, Infinity);
  expect(signs()).toHaveLength(0);
  loaded();
  await Promise.resolve();
  await Promise.resolve();
  // Attached late, they still learn the rooms in view and the walls cut low.
  expect(vessel.update(state, at, camera, 0.1)).toBe(true);
  expect(signs().some((m) => m.isEnabled())).toBe(true);
  expect(vessel.update(state, at, camera, 0.1)).toBe(false);
  // The way a kiosk lit comes and goes with the state of this player.
  const lit = stationGuide(
    stationWays(plan),
    { wing: "main", deck: 2, room: "atrium", at: [134, 80] },
    "arrivals",
  );
  const lines = () =>
    own.meshes.filter((m) => m.name.startsWith("station-guide-"));
  vessel.update({ ...state, stationGuide: lit }, at, camera, 0.1);
  expect(lines().length).toBeGreaterThan(1);
  vessel.update(state, at, camera, 0.1);
  expect(lines()).toHaveLength(0);
  vessel.dispose();
  expect(signs()).toHaveLength(0);
  own.dispose();
  vi.unstubAllGlobals();
});

it("numbers the lockers only where the furniture is drawn, in no extra mesh", () => {
  const count = (furnished: boolean) => {
    const signs = createStationSigns(scene, plan, {
      furnish: KEYSTONE_FURNISH,
      furnished,
    });
    signs.setRoomVisible("eva", true);
    const { meshes, triangles } = signs.stats();
    signs.dispose();
    return { meshes, triangles };
  };
  const [bare, full] = [count(false), count(true)];
  expect(full.meshes).toBe(bare.meshes);
  // Twelve pairs of lockers stand in the EVA ready room.
  expect(full.triangles).toBeGreaterThan(bare.triangles + 20 * 6);
});
