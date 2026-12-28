import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import {
  cameraEyes,
  cameraHead,
  cameraWatcher,
} from "@sidereal/sim/station-cameras";
import { stationStructure } from "@sidereal/sim/station-structure";
import { stationBeamModel } from "@sidereal/sim/station-walk";
import { SIGHT, type Watcher } from "@sidereal/sim/watch-sight";
import { expect, test } from "vitest";
import { quietMeshes } from "../shader-keeping";
import type { DronePose } from "../station-drones/motion";
import { stationSections } from "@sidereal/sim/station-sections";
import {
  createStationGeometry,
  STATION_PALETTE_COLUMNS,
  STATION_SLOTS,
  STATION_TABLE_ROWS,
} from "../station/geometry";
import { createStationMaterials, stationRoomRow } from "../station/materials";
import { createStationKit, readStationKitFile } from "../station-kit/kit-file";
import { areaColour } from "./areas";
import { CAMERA_SLOTS, createCameraModels } from "./models";
import { attachStationCameras, droneEye, type WatchFrame } from "./index";
import {
  fanLight,
  isNews,
  noticedNow,
  seenMask,
  shownAreas,
  softMask,
  type OwnNotice,
  type StationWatchState,
} from "./shown";

const station = stationStructure(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!,
  eyes = cameraEyes(station),
  street = eyes.get("cam-street-1")!;
const notice = (more: Partial<OwnNotice> = {}): OwnNotice => ({
  id: "n",
  group: "security",
  level: 0,
  rate: 0.5,
  atMs: 1_000,
  seen: true,
  alerted: false,
  watcherId: "far",
  watcherKind: "camera",
  ...more,
});
const watch = (more: Partial<StationWatchState> = {}): StationWatchState => ({
  notices: [],
  broken: [],
  conduct: {},
  ...more,
});
const cam = (id: string, x: number): Watcher => ({
  id,
  kind: "camera",
  x,
  y: 0,
  yaw: 0,
});

test("a floor stays calm until the player sneaks or is being noticed", () => {
  const all = [cam("near", 5), cam("far", 60)],
    ids = (state: StationWatchState, now = 1_500) =>
      shownAreas(all, state, { x: 0, y: 0 }, now).map(
        ({ watcher }) => watcher.id,
      );
  expect(ids(watch())).toEqual([]);
  // Sneaking shows the eyes near by, and how little they see now.
  expect(ids(watch({ conduct: { crouched: true } }))).toEqual(["near"]);
  const [area] = shownAreas(
    all,
    watch({ conduct: { crouched: true } }),
    { x: 0, y: 0 },
    0,
  );
  expect(area!.reachM).toBeCloseTo(SIGHT.camera.rangeM / 2);
  // Who notices is always shown, first, and only while it looks.
  expect(ids(watch({ notices: [notice()] }))).toEqual(["far"]);
  expect(ids(watch({ notices: [notice({ seen: false, level: 1 })] }))).toEqual(
    [],
  );
  expect(
    ids(watch({ notices: [notice()], conduct: { crouched: true } })),
  ).toEqual(["far", "near"]);
});

test("an open fight in the arena paints no red floor", () => {
  const seen = notice({ group: "arena", level: 1, alerted: true }),
    count = (conduct: StationWatchState["conduct"], n = seen) =>
      shownAreas(
        [cam("far", 60)],
        watch({ notices: [n], conduct }),
        { x: 0, y: 0 },
        1_000,
      ).length;
  expect(count({})).toBe(0);
  expect(count({ crouched: true })).toBe(1);
  expect(count({}, { ...seen, group: "security" })).toBe(1);
  const glance = { ...seen, level: 0.4, alerted: false };
  expect(count({}, glance)).toBe(1);
  // "Nobody looks now" is of no use in a practice fight.
  const lost = { ...glance, seen: false };
  expect(isNews(lost, noticedNow(lost, 1_000), {})).toBe(false);
  expect(isNews(lost, noticedNow(lost, 1_000), { crouched: true })).toBe(true);
});

test("attention runs on between two messages, and a slow clock hides nothing", () => {
  expect(noticedNow(notice(), 2_000).level).toBeCloseTo(0.5);
  expect(noticedNow(notice(), 2_000).stage).toBe("suspicious");
  expect(noticedNow(notice({ level: 0.4 }), 0).level).toBeCloseTo(0.4);
  const blue = areaColour({ level: 0, stage: "unaware" }),
    amber = areaColour({ level: 1, stage: "suspicious" }),
    red = areaColour({ level: 1, stage: "alerted" });
  expect(blue[2]).toBeGreaterThan(blue[0]);
  expect(amber[1]).toBeGreaterThan(red[1]);
});

test("the light ends where the eye ends, and right below a camera", () => {
  const p = SIGHT.camera;
  expect(fanLight(p, 14, 0, 0.5)).toBeGreaterThan(0.2);
  expect(fanLight(p, 14, 1, 0.5)).toBe(0);
  expect(fanLight(p, 14, 0, 1)).toBe(0);
  expect(fanLight(p, 14, 0, (p.blindM - 0.05) / 14)).toBe(0);
});

test("walls cut the seen area of a camera", () => {
  const beam = stationBeamModel(station, street.deck, { doors: new Set() })!,
    mask = seenMask(
      beam,
      { ...street, kind: "camera" },
      { from: street.yaw - 1.4, to: street.yaw + 1.4 },
      14,
      1.3,
    );
  const lit = mask.data.reduce((n, v) => n + v, 0) / mask.data.length;
  expect(lit).toBeGreaterThan(0.2);
  expect(lit).toBeLessThan(1);
  // Softened, but what is well inside stays as it was.
  const soft = softMask(mask);
  expect(soft).toHaveLength(mask.data.length);
  expect(Math.max(...soft)).toBe(255);
  expect(soft.reduce((n, v) => n + v / 255, 0) / soft.length).toBeCloseTo(
    lit,
    1,
  );
});

const cameraKit = () => {
  const bytes = readFileSync(
    new URL(
      "../../../../assets/runtime/station/cameras-r001/cameras.glb",
      import.meta.url,
    ),
  );
  return createStationKit(
    readStationKitFile(
      bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      ) as ArrayBuffer,
    ),
  );
};

test("cameras of rooms that look the same share their draws until the power of one fails", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    { plan } = station,
    kit = cameraKit(),
    materials = createStationMaterials(scene, plan, [], "federation"),
    models = createCameraModels(
      scene,
      new TransformNode("station", scene),
      kit,
      plan,
      materials,
    );
  // The pieces wear nothing but the paints that are compared.
  for (const part of ["arm", "head"])
    for (const lod of [0, 1]) {
      const geometry = createStationGeometry(0);
      kit.stamp(geometry, `camera.${part}`, 0, 0, 0, 0, { lod });
      const paint = geometry.build(part, scene)!.getVerticesData("uv2")!;
      for (let i = 0; i < paint.length; i += 2) {
        const slot =
          STATION_SLOTS[Math.floor(paint[i]! * STATION_PALETTE_COLUMNS)]!;
        expect(CAMERA_SLOTS).toContain(slot);
        expect(Math.floor(paint[i + 1]! * STATION_TABLE_ROWS)).toBe(0);
      }
    }
  scene.meshes.slice().forEach((mesh) => mesh.dispose());
  const at = (room: string) =>
    [...eyes.values()].find((eye) => eye.room === room)!;
  const cameras = ["street", "inspect", "atrium", "promw"].map((room) => ({
    eye: at(room),
    yaw: 0,
    lamp: [0, 1, 0] as const,
  }));
  const rows = cameras.map(({ eye }) =>
      stationRoomRow(
        plan,
        plan.rooms.find(({ id }) => id === eye.room)!,
      ),
    ),
    draws = () =>
      scene.meshes
        .filter((mesh) => mesh.isEnabled())
        .map((mesh) => [mesh.name, (mesh as Mesh).thinInstanceCount]);
  expect(new Set(rows).size).toBe(3);
  const drawn = models.update(cameras, 0, 0);
  // Works and public rooms are painted differently; the two public rows are not.
  expect(draws()).toEqual([
    ["station camera arm", 2],
    ["station camera head", 2],
    ["station camera lamp", 4],
    ["station camera arm", 2],
    ["station camera head", 2],
  ]);
  const section = stationSections(plan)!.ofRoom.get("promw")!;
  materials.light(section, "emergency");
  expect(models.update(cameras, 0, 0)).not.toBe(drawn);
  expect(draws()).toHaveLength(7);
  materials.light(section, "mains");
  expect(models.update(cameras, 0, 0)).toBe(drawn);
  models.dispose();
  materials.dispose();
  scene.dispose();
  engine.dispose();
});

test("the quiet camera batches stay hidden until the first camera, then draw in place", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    materials = createStationMaterials(scene, station.plan),
    models = createCameraModels(
      scene,
      new TransformNode("place", scene),
      cameraKit(),
      station.plan,
      materials,
      street,
    );
  try {
    const parent = scene.getTransformNodeByName("place")!;
    parent.setEnabled(false);
    expect(quietMeshes(scene)).toEqual([]);
    parent.setEnabled(true);
    const samples = quietMeshes(scene) as Mesh[];
    expect(samples.map((m) => m.name)).toEqual([
      "station camera arm",
      "station camera lamp",
    ]);
    expect(samples.every((m) => !m.isEnabled() && m.hasThinInstances)).toBe(
      true,
    );
    expect(quietMeshes(scene)).toEqual(samples);
    models.update([{ eye: street, yaw: 0, lamp: [1, 1, 1] }], 0, 0);
    expect(
      samples.every((m) => m.isEnabled() && m.thinInstanceCount === 1),
    ).toBe(true);
    expect(quietMeshes(scene)).toEqual([]);
    models.dispose();
    expect(samples.every((m) => m.isDisposed())).toBe(true);
    expect(quietMeshes(scene)).toEqual([]);
  } finally {
    materials.dispose();
    scene.dispose();
    engine.dispose();
  }
});

test("cameras turn, go dark without power, hang when broken, and cost few draws", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const root = new TransformNode("station", scene),
    kit = cameraKit(),
    cameras = attachStationCameras(
      scene,
      root,
      { station, materials: createStationMaterials(scene, station.plan) },
      kit,
      ({ kind }) => faults.push(kind),
    );
  const faults: string[] = [];
  const frame = (more: Partial<WatchFrame> = {}): WatchFrame => ({
    deck: street.deck,
    floorM: 0,
    at: { x: street.x + 3, y: street.y },
    rooms: new Set([street.room]),
    drones: [],
    passages: () => ({ doors: new Set<string>() }),
    nowMs: 1_000,
    dt: 1,
    far: false,
    ...more,
  });
  const mesh = (name: string) =>
      scene.meshes.find((m) => m.name === name && m.isEnabled()) as
        Mesh | undefined,
    areas = () =>
      scene.meshes.filter((m) => m.name.startsWith("seen-area:")).length,
    lamp = () => [
      ...mesh(
        "station camera lamp",
      )!._thinInstanceDataStorage.instancesCount.toString(),
    ];
  expect(cameras.update(frame())).toBe(true);
  const inRoom = [...eyes.values()].filter(({ room }) => room === street.room);
  expect(lamp().join("")).toBe(String(inRoom.length));
  expect(scene.meshes.filter((m) => m.isEnabled())).toHaveLength(3);
  // Nothing new appears while they only turn.
  expect(cameras.update(frame({ nowMs: 5_000 }))).toBe(false);
  expect(cameraWatcher(street, 1_000).yaw).not.toBeCloseTo(
    cameraWatcher(street, 5_000).yaw,
  );
  // Only selected cameras need outline parts. Keep following the active
  // meshes across detail changes and reuse the original ones on return.
  expect(cameras.parts(street.id)).toBeUndefined();
  cameras.update(frame());
  const near = cameras.parts(street.id)!.map((part) => part.mesh);
  expect(near).toEqual([
    mesh("station camera arm"),
    mesh("station camera head"),
  ]);
  expect(cameras.update(frame({ far: true }))).toBe(true);
  expect(near.every((m) => !m.isEnabled())).toBe(true);
  expect(cameras.parts(street.id)!.every((part) => part.mesh.isEnabled())).toBe(
    true,
  );
  expect(cameras.update(frame())).toBe(true);
  expect(cameras.parts(street.id)!.map((part) => part.mesh)).toEqual(near);
  cameras.update(frame({ rooms: new Set() }));
  expect(cameras.parts(street.id)).toBeUndefined();
  expect(areas()).toBe(0);
  // Sneaking: light on the floor, one mesh for each eye near by.
  const sneaking = watch({ conduct: { crouched: true } });
  cameras.update(frame({ watch: sneaking }));
  expect(areas()).toBe(1);
  // A broken one sees nothing, so its light fades away.
  const broken = watch({ conduct: { crouched: true }, broken: [street.id] });
  cameras.update(frame({ watch: broken }));
  cameras.update(frame({ watch: broken }));
  expect(areas()).toBe(0);
  // It broke once, with sparks, and its wires go on; the laser passes it then.
  expect(faults[0]).toBe("break");
  const front = new Vector3(street.x, 1.3, -street.y),
    up = new Vector3(0, 1, 0);
  expect(cameras.cursor(front, up)).toMatchObject({
    id: street.id,
    broken: true,
  });
  expect(cameras.beamClip(front, up, 9)).toBeUndefined();
  cameras.update(frame());
  expect(cameras.beamClip(front, up, 9)).toBeCloseTo(1.2);
  expect(cameras.beamClip(front, up, 1)).toBeUndefined();
  // One that comes into view in pieces has nothing left to break.
  faults.length = 0;
  cameras.update(frame({ rooms: new Set() }));
  cameras.update(frame({ watch: broken }));
  expect(faults).toEqual([]);
  // A drone on its round shows where it looks as well.
  const drone = {
    id: "d",
    type: "trooper",
    signal: "patrol",
    x: street.x + 4,
    y: street.y + 1,
    yaw: 1,
    wreck: false,
    light: "calm",
  } as DronePose;
  expect(droneEye(drone)).toBe("patrol");
  cameras.update(frame({ watch: broken, drones: [drone] }));
  expect(areas()).toBe(1);
  // The window hears of the strongest attention.
  cameras.update(
    frame({
      watch: watch({
        notices: [
          notice(),
          notice({ id: "m", level: 0.6, watcherKind: "patrol" }),
        ],
      }),
    }),
  );
  expect(cameras.noticed()).toMatchObject({ by: "drone", seen: true });
  cameras.update(frame({ deck: undefined }));
  expect(cameras.noticed()).toBeUndefined();
  cameras.dispose();
  expect(areas()).toBe(0);
  engine.dispose();
});

test("a camera that follows somebody turns at a believable speed, not in a jump", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    cameras = attachStationCameras(scene, new TransformNode("root", scene), {
      station,
      materials: createStationMaterials(scene, station.plan),
    });
  const c = street,
    away = cameraWatcher(c, 1_000).yaw > c.wallYaw ? -1.2 : 1.2,
    at = {
      x: c.x + Math.sin(c.wallYaw + away) * 6,
      y: c.y + Math.cos(c.wallYaw + away) * 6,
    };
  const yaws: number[] = [];
  for (let i = 0; i < 40; i++) {
    cameras.update({
      deck: c.deck,
      floorM: 0,
      at,
      rooms: new Set([c.room]),
      drones: [],
      passages: () => ({ doors: new Set<string>() }),
      person: () => at,
      watch: watch({
        watching: i
          ? [
              {
                cameraId: c.id,
                characterId: "me",
                fromYaw: cameraHead(c, 1_000),
                goalYaw: away,
                atMs: 1_000,
                seen: true,
              },
            ]
          : [],
      }),
      nowMs: 1_000 + i * 100,
      dt: 0.1,
      far: false,
    });
    yaws.push(cameras.yawOf(c.id)!);
  }
  const steps = yaws.slice(1).map((yaw, i) => Math.abs(yaw - yaws[i]!));
  expect(Math.max(...steps)).toBeLessThan(SIGHT.camera.turnRate * 0.17);
  expect(yaws.at(-1)! - c.wallYaw).toBeCloseTo(away);
  cameras.dispose();
  engine.dispose();
});
