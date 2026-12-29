import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { KEYSTONE_PLAN, TUMBE_PLAN } from "@sidereal/content/station-plan";
import { stationStructure } from "@sidereal/sim/station-structure";
import { afterEach, describe, expect, it } from "vitest";
import {
  stationSpaceOpenings,
  stationSpacePits,
  stationSpaceRooms,
} from "./space-openings";
import { createWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import { createStationSurround } from "./surround";

const station = stationStructure(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!;
const none: ReadonlySet<string> = new Set();
const of = (rooms: string[], open: string[] = []) =>
  stationSpaceOpenings(station, new Set(rooms), new Set(open));

describe("where space can be seen from inside a station", () => {
  it("finds none in a street, upstairs or down, nor in a closed room", () => {
    for (const room of ["street", "belts", "eva", "ring"])
      expect(of([room]), room).toEqual([]);
  });
  it("finds the glass of the Wharf and the open mouth of a hangar", () => {
    const glass = of(["wharf"]);
    expect(glass.length).toBeGreaterThan(0);
    expect(glass.every(({ way }) => !way)).toBe(true);
    const mouths = of(["pad-bay-P1"]);
    expect(mouths).toHaveLength(1);
    expect(mouths[0]!.way).toBe(true);
  });
  it("counts a lock or collar only while it is open", () => {
    expect(of(["street"], ["EVA-S"]).map(({ id }) => id)).toEqual(["EVA-S"]);
    expect(of(["street"], ["EVA"])).toEqual([]);
    expect(of(["wharf"], ["N1"]).map(({ id }) => id)).toContain("N1");
  });
  it("has space to the right of every opening and the room to the left", () => {
    const all = [...station.rooms.keys()],
      berths = station.plan.berths.map(({ id }) => id);
    for (const { a, b, id } of of(all, berths)) {
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]),
        out = [(b[1] - a[1]) / length, -(b[0] - a[0]) / length],
        deck = [...station.decks.values()].find(
          ({ walls, openings }) =>
            walls.some((w) => w.id === id) || openings.some((o) => o.id === id),
        )!,
        at = (d: number) =>
          station.roomAt(
            deck.deck,
            (a[0] + b[0]) / 2 + out[0]! * d,
            (a[1] + b[1]) / 2 + out[1]! * d,
          )?.id;
      expect(at(0.5), id).toBeUndefined();
      expect(at(-0.5), id).toBeDefined();
    }
  });
  it("makes one box for each room in view, as large as the room", () => {
    const [street] = stationSpaceRooms(station, new Set(["street"]));
    expect(street).toMatchObject({ center: [59, 76], half: [5, 56], from: 0 });
    expect(stationSpaceRooms(station, none)).toEqual([]);
  });
});

describe("the pits one looks down into", () => {
  const pits = (...rooms: string[]) =>
    stationSpacePits(station, new Set(rooms));
  it("finds the stair and both lift shafts of the Atrium", () => {
    const found = pits("atrium");
    expect(found).toHaveLength(3);
    for (const { top, bottom } of found) expect([top, bottom]).toEqual([0, -5]);
    expect(found).toContainEqual({
      center: [144.5, 94.5],
      half: [1.5, 4.5],
      angle: 0,
      top: 0,
      bottom: -5,
    });
  });
  it("leaves them to the room below as soon as that is in view", () => {
    expect(pits("atrium", "wlobby")).toEqual([]);
    expect(pits("wlobby")).toEqual([]);
  });
  it("finds the opening of a landing pad, down to its hangar", () => {
    const tumbe = stationStructure(TUMBE_PLAN.id, TUMBE_PLAN.revision)!,
      pads = (...rooms: string[]) => stationSpacePits(tumbe, new Set(rooms));
    expect(pads("pad-bay-P1")).toMatchObject([
      { half: [23, 17], top: 0, bottom: -15 },
    ]);
    expect(pads("pad-bay-P1", "own-hangar-P1")).toEqual([]);
  });
  it("has room for every pit of the station at once", () => {
    const upper = [...station.rooms.values()].filter(({ deck }) => deck === 2);
    // No view holds more than a district of them.
    expect(pits(...upper.map(({ id }) => id)).length).toBeLessThanOrEqual(24);
  });
});

describe("plain black around the rooms in view", () => {
  const engine = new NullEngine();
  afterEach(() => engine.scenes.slice().forEach((scene) => scene.dispose()));
  const setup = () => {
    const scene = new Scene(engine),
      camera = new ArcRotateCamera("c", 1, 0.9, 20, Vector3.Zero(), scene),
      root = new TransformNode("station", scene),
      surround = createStationSurround(scene);
    const look = (
      rooms: string[] | undefined,
      dt: number,
      open: string[] = [],
      reduced = false,
    ) =>
      surround.update(
        rooms && { station, visible: visible(rooms), open: new Set(open) },
        root,
        camera,
        dt,
        reduced,
      );
    const sets = new Map<string, ReadonlySet<string>>();
    const visible = (rooms: string[]) =>
      sets.get(rooms.join()) ??
      sets.set(rooms.join(), new Set(rooms)).get(rooms.join())!;
    return { scene, surround, look, camera };
  };

  it("costs nothing away from stations", () => {
    const { scene, surround, look } = setup();
    expect(look(undefined, 0.016)).toBe(false);
    expect(surround.mesh).toBeUndefined();
    expect(surround.complete).toBe(false);
    expect(scene.meshes).toHaveLength(0);
  });
  it("is there at once on the first look, and space need not be drawn", () => {
    const { surround, look } = setup();
    look(["street"], Infinity);
    expect(surround.complete).toBe(true);
    expect(look(["street"], 0.016)).toBe(false);
  });
  it("covers the clip square with a single triangle", () => {
    const { surround, look } = setup();
    look(["street"], Infinity);
    const mesh = surround.mesh!;
    expect(Array.from(mesh.getIndices()!)).toEqual([0, 1, 2]);
    expect(Array.from(mesh.getVerticesData("position")!)).toEqual([
      -1, -1, 0, 3, -1, 0, -1, 3, 0,
    ]);
    mesh.computeWorldMatrix(true);
    expect(mesh.getBoundingInfo().boundingSphere.centerWorld).toEqual(
      Vector3.Zero(),
    );
  });
  it("fades in from outside and out again, and gives the background back", () => {
    const { scene, surround, look } = setup(),
      before = scene.clearColor.clone();
    look(["street"], 0.1);
    expect(surround.mesh!.isEnabled()).toBe(true);
    expect(surround.complete).toBe(false);
    for (let i = 0; i < 5; i++) look(["street"], 0.1);
    expect(surround.complete).toBe(true);
    expect(scene.clearColor.r).toBe(0);
    look(undefined, 0.1);
    expect(surround.complete).toBe(false);
    expect(surround.mesh!.isEnabled()).toBe(true);
    expect(scene.clearColor.equals(before)).toBe(true);
    for (let i = 0; i < 5; i++) look(undefined, 0.1);
    expect(surround.mesh!.isEnabled()).toBe(false);
  });
  it("draws space while a window, mouth or open lock is in view", () => {
    const { surround, look, camera } = setup(),
      glass = [...station.decks.values()]
        .flatMap(({ walls, elevationM }) =>
          walls.map((wall) => ({ ...wall, elevationM })),
        )
        .find(({ glass, rooms }) => glass && rooms.includes("wharf"))!;
    // The windows of the wharf are far out of the picture: a second later nothing outside is drawn.
    look(["wharf"], Infinity);
    expect(surround.complete).toBe(true);
    camera.setTarget(new Vector3(glass.a[0], glass.elevationM, -glass.a[1]));
    camera.getViewMatrix(true);
    look(["wharf"], 0.016);
    expect(surround.complete).toBe(false);
    camera.setTarget(Vector3.Zero());
    camera.getViewMatrix(true);
    look(["wharf"], 0.5);
    expect(surround.complete).toBe(false);
    look(["wharf"], 0.6);
    expect(surround.complete).toBe(true);
    look(["street"], 0.016);
    expect(surround.complete).toBe(true);
    look(["street"], 0.1, ["EVA-S"]);
    expect(surround.complete).toBe(false);
    // The lock shuts: its view fades, then space is off again.
    for (let i = 0; i < 6; i++) look(["street"], 0.1, []);
    expect(surround.complete).toBe(true);
  });
  it("does not fade with reduced motion", () => {
    const { surround, look } = setup();
    look(["street"], 0.016, [], true);
    expect(surround.complete).toBe(true);
    look(undefined, 0.016, [], true);
    expect(surround.mesh!.isEnabled()).toBe(false);
  });
  it("enqueues the surround cover for WebGPU pipeline prewarm on prepare()", () => {
    const { scene, surround } = setup();
    const prewarm = createWebGPUPipelinePrewarm(scene);
    Object.defineProperty(prewarm, "supported", { value: true });
    const enqueued: string[] = [];
    prewarm.enqueue = ((meshes: unknown) => {
      const list = Array.isArray(meshes) ? meshes : [meshes];
      for (const m of list) enqueued.push((m as { name: string }).name);
      return list.length;
    }) as typeof prewarm.enqueue;
    surround.prepare();
    expect(enqueued).toContain("station-surround");
    prewarm.dispose();
  });
});
