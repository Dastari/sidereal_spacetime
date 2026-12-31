/** What comes to the picture bit by bit: the first look at a station, the rooms
 * next door and the outside. */
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { stationStructure } from "@sidereal/sim/station-structure";
import { visibleStationRooms } from "@sidereal/sim/station-visibility";
import { afterEach, expect, it, vi } from "vitest";
import { QUALITY, setSceneQuality } from "../quality-presets";
import { stationIdleInput } from "../render-quality";
import { shaderFrameBusy } from "../shader-budget";
import { createStationExteriors } from "./exterior";
import { createFadeIn } from "./fade";
import { stationRoomsAhead } from "./near-rooms";
import { createStationView } from "./station-view";
import { createStationAhead } from "./ahead";
import type { StationVessel } from "./vessel";
import { berthDoorDeck, berthDoorstep } from "@sidereal/sim/station-doorstep";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { berthFrame } from "@sidereal/sim/station-docking";

const KEYSTONE = { id: "k", planId: "keystone", planRevision: 3 };
const station = stationStructure("keystone", 3)!;
const hq = station.plan.rooms.find(({ id }) => id === "hq")!;
const inHq: [number, number] = [
  (hq.rect[0] + hq.rect[2]) / 2,
  (hq.rect[1] + hq.rect[3]) / 2,
];
function setup() {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  return { engine, scene, root: new TransformNode("ship", scene) };
}
afterEach(() => void vi.restoreAllMocks());

const atrium = {
  deck: 2,
  player: [134, 90] as [number, number],
  toCamera: [-0.9, 0.43] as [number, number],
  people: [{ deck: 2, x: 134, y: 90 }],
};

it("builds the first look room by room and ends with the same picture", () => {
  const whole = setup(),
    sliced = setup();
  const all = createStationView(whole.scene, whole.root, KEYSTONE);
  all.update({ ...atrium, dt: Infinity });
  expect(all.settled()).toBe(true);

  const view = createStationView(sliced.scene, sliced.root, KEYSTONE);
  let frames = 0;
  do view.update({ ...atrium, dt: Infinity, sliceMs: 0 });
  while (!view.settled() && ++frames < 20000);
  expect(frames).toBeGreaterThan(1);
  expect(frames).toBeLessThan(20000);
  expect([...view.rooms.visible].sort()).toEqual([...all.rooms.visible].sort());
  const shown = (scene: Scene) =>
    scene.meshes
      .filter((mesh) => mesh.isEnabled())
      .map(({ name }) => name)
      .sort();
  expect(shown(sliced.scene)).toEqual(shown(whole.scene));

  // The rooms next door follow bit by bit, out of sight.
  const before = sliced.scene.meshes.length;
  for (let i = 0; i < 200; i++) view.update({ ...atrium, dt: 0.1 });
  expect(sliced.scene.meshes.length).toBeGreaterThan(before);
  expect(shown(sliced.scene)).toEqual(shown(whole.scene));
  whole.engine.dispose();
  sliced.engine.dispose();
});

it("shows a room when its parts are there, and asks for all of them at once", () => {
  const whole = setup(),
    { engine, scene, root } = setup(),
    asked = new Set<string>();
  const all = createStationView(whole.scene, whole.root, KEYSTONE);
  all.update({ ...atrium, dt: Infinity });
  let late: string | undefined = "";
  const view = createStationView(scene, root, KEYSTONE, {
    ready: (_, id) => {
      asked.add(id);
      return late !== undefined && id !== late;
    },
  });
  const look = () => view.update({ ...atrium, dt: Infinity, sliceMs: 1000 });
  late = undefined;
  look();
  expect(view.settled()).toBe(false);
  expect([...asked].sort()).toEqual([...all.rooms.visible].sort());
  expect(view.rooms.visible.size).toBe(0);

  // One room is missing: the others are there, and in play it comes in later.
  late = [...all.rooms.visible].at(-1)!;
  // A slow computer needs more than one of these looks for the rest.
  const others = all.rooms.visible.size - 1;
  for (let i = 0; i < 100 && view.rooms.visible.size < others; i++) look();
  expect(view.settled()).toBe(false);
  view.update({ ...atrium, dt: 0.1 });
  expect(view.settled()).toBe(false);
  expect(view.rooms.visible.has(late)).toBe(false);
  expect(view.rooms.node(late)).toBeUndefined();
  expect(view.rooms.visible.size).toBe(all.rooms.visible.size - 1);
  const missing = late;
  late = "";
  // Nobody stands in it, so it is built over some frames and then shown.
  for (let i = 0; i < 1000 && !view.rooms.visible.has(missing); i++) {
    view.update({ ...atrium, dt: 0.1 });
    expect(view.rooms.visible.size).toBeGreaterThanOrEqual(
      all.rooms.visible.size - 1,
    );
  }
  expect(view.rooms.node(missing)?.isEnabled()).toBe(true);
  expect(view.settled()).toBe(true);
  whole.engine.dispose();
  engine.dispose();
});

/** What the station has ready for somebody at this place. */
function ahead(deck: number, at: [number, number]) {
  const steps = stationRoomsAhead(
    station,
    deck,
    at,
    visibleStationRooms(station, deck, ...at, new Set()),
  );
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
  }
}
/** Stands at a place until everything near it is built and the rest is gone. */
function stand(
  view: ReturnType<typeof createStationView>,
  player: [number, number],
  deck = 2,
  seconds = 30,
) {
  const people = [{ deck, x: player[0], y: player[1] }];
  for (let i = 0; i < seconds * 10; i++)
    view.update({ ...atrium, deck, player, people, dt: 0.1 });
}
const roomsOf = (scene: Scene) =>
  new Set(
    scene.transformNodes
      .map(({ name }) => /^station-room:([^:]+)$/.exec(name)?.[1])
      .filter((id) => id !== undefined),
  );

it("prepares a bounded set of hidden rooms only after five seconds in the same view", () => {
  vi.spyOn(performance, "now").mockReturnValue(0);
  const { engine, scene, root } = setup();
  const camera = new FreeCamera("deck", new Vector3(134, 37, -54), scene);
  let blocked = false;
  const stop = stationIdleInput(scene, () => !blocked);
  const view = createStationView(scene, root, KEYSTONE);
  const player: [number, number] = [134, 80];
  const frame = { ...atrium, player, people: [{ deck: 2, x: 134, y: 80 }] };
  view.update({ ...frame, dt: Infinity });
  stand(view, player, 2, 4.9);
  const initial = roomsOf(scene),
    picture = view.stats();
  expect(initial.has("lounge")).toBe(true); // Within the normal 20 m.
  expect(initial.has("ring")).toBe(false); // Across the lift, over 23 m away.
  camera.position.y++;
  stand(view, player, 2, 4.9);
  expect(roomsOf(scene)).toEqual(initial);
  blocked = true;
  stand(view, player, 2, 6);
  expect(roomsOf(scene)).toEqual(initial);
  blocked = false;
  setSceneQuality(scene, QUALITY.low);
  stand(view, player, 2, 6);
  expect(roomsOf(scene)).toEqual(initial);
  setSceneQuality(scene, QUALITY.medium);
  stand(view, player, 2, 4.9);
  expect(roomsOf(scene)).toEqual(initial);
  stand(view, player, 2, 6);
  const ready = view.rooms.node("ring");
  expect(ready?.isEnabled()).toBe(false);
  expect(roomsOf(scene).size).toBe(initial.size + 8);
  expect(view.stats()).toEqual(picture);
  view.update({
    ...frame,
    deck: 3,
    rooms: new Set(["ring"]),
    sudden: true,
    dt: 0.1,
  });
  expect(view.rooms.node("ring")).toBe(ready);
  expect(ready?.isEnabled()).toBe(true);
  // A parked deck stays alive when boarding. Only ordinary rooms remain.
  root.setEnabled(false);
  expect(roomsOf(scene)).toEqual(new Set([...initial, "ring"]));
  stop();
  view.dispose();
  engine.dispose();
});

it("releases the rooms the player has left, and builds them again in time", () => {
  const { engine, scene, root } = setup();
  const view = createStationView(scene, root, KEYSTONE);
  view.update({ ...atrium, dt: Infinity });
  stand(view, [134, 90]);
  const home = roomsOf(scene),
    inView = [...view.rooms.visible].sort();
  const triangles = () =>
    [...view.rooms.visible]
      .flatMap((id) => view.rooms.node(id)?.getChildMeshes() ?? [])
      .reduce((sum, mesh) => sum + mesh.getTotalIndices() / 3, 0);
  const full = triangles();
  expect(home.size).toBeGreaterThan(inView.length);
  for (const id of inView) expect(home.has(id), id).toBe(true);

  // Far away on the same station: only what can be near from there stays.
  stand(view, inHq, hq.deck);
  const near = ahead(hq.deck, inHq);
  for (const id of inView) expect(!!view.rooms.node(id), id).toBe(near.has(id));
  expect(inView.filter((id) => near.has(id)).length).toBeLessThan(3);
  expect(roomsOf(scene).size).toBeLessThan(home.size);
  const geometries = scene.geometries.length;

  // Back again: the same rooms, whole, and nothing is left over.
  stand(view, [134, 90]);
  expect([...view.rooms.visible].sort()).toEqual(inView);
  expect(roomsOf(scene)).toEqual(home);
  expect(triangles()).toBe(full);
  stand(view, inHq, hq.deck);
  expect(scene.geometries.length).toBeLessThanOrEqual(geometries);

  // Leaving the station releases all of it.
  view.dispose();
  expect(roomsOf(scene).size).toBe(0);
  engine.dispose();
});

it("keeps a room for a while, so a step back does not build it again", () => {
  const { engine, scene, root } = setup();
  const view = createStationView(scene, root, KEYSTONE);
  view.update({ ...atrium, dt: Infinity });
  stand(view, [134, 90]);
  const node = view.rooms.node("atrium");
  stand(view, inHq, hq.deck, 5);
  expect(view.rooms.node("atrium")).toBe(node);
  engine.dispose();
});

it("knows the rooms ahead before they come into view", () => {
  // Whatever a player sees after a walk was known before it.
  const rooms = ahead(2, [134, 90]);
  expect([...rooms.values()]).toEqual(
    [...rooms.values()].sort((a, b) => a - b),
  );
  for (const id of visibleStationRooms(station, 2, 140, 90, new Set()))
    expect(rooms.has(id), id).toBe(true);
  expect(rooms.has("hq")).toBe(false);
  // A lift leads to the rooms of the other decks.
  const decks = new Set(
    [...rooms.keys()].map(
      (id) => station.plan.rooms.find((room) => room.id === id)!.deck,
    ),
  );
  expect(decks.size).toBeGreaterThan(1);
});

function outside(options?: Parameters<typeof createStationExteriors>[1]) {
  const { scene, engine } = setup();
  const camera = new FreeCamera("c", new Vector3(110, 200, -70), scene);
  const exteriors = createStationExteriors(scene, options);
  const pose = { ...KEYSTONE, x: 0, y: 0, heading: 0 };
  return {
    engine,
    shell: () => scene.getMeshByName("station-exterior:shell"),
    show: (inside?: string, opened?: boolean) =>
      exteriors.update(
        [pose],
        { x: 0, y: 0 },
        inside,
        camera,
        720,
        undefined,
        opened,
      ),
  };
}

it("leaves the outside until the first picture when walking inside a station", async () => {
  const pieces = vi.fn(() => Promise.resolve({}));
  const { show, shell, engine } = outside({ pieces });
  expect(show("k", false)).toBe(false);
  // Its files are not even asked for.
  expect(pieces).not.toHaveBeenCalled();
  expect(shell()).toBeNull();
  show("k");
  expect(pieces).toHaveBeenCalledOnce();
  await vi.waitFor(() => pieces.mock.results[0]!.value);
  // Then it is built a little in each frame while the player is inside.
  let frames = 0;
  while (!shell() && ++frames < 5000) show("k");
  expect(frames).toBeGreaterThan(1);
  expect(shell()!.isEnabled()).toBe(false);
  // Stepping out shows it at once: it did not just arrive.
  show();
  expect(shell()!.isEnabled()).toBe(true);
  expect(shell()!.visibility).toBe(1);
  engine.dispose();
});

it("builds between covered draws, then shows the whole station at the latest origin", () => {
  const { scene, engine } = setup();
  const camera = new FreeCamera("c", new Vector3(0, 200, 0), scene);
  const exterior = createStationExteriors(scene, { fadeInMs: 600 });
  const pose = { ...KEYSTONE, x: 5, y: 7, heading: 0 };
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => (now += 0.2));
  try {
    exterior.prepareEntry([pose], pose);
    vi.advanceTimersToNextTimer();
    const root = exterior.root("k")!;
    expect(root.isEnabled()).toBe(false);
    expect(exterior.readyForEntry(50, 100)).toBe(false);
    vi.runAllTimers();
    expect(root.isEnabled()).toBe(false);
    expect(exterior.readyForEntry(50, 200)).toBe(false);
    exterior.update(
      [pose],
      { x: 3, y: 2 },
      undefined,
      camera,
      720,
      pose,
      false,
    );
    expect(exterior.readyForEntry(50, 300)).toBe(true);
    expect(root.position.asArray()).toEqual([2, 0, -5]);
    expect(root.isEnabled()).toBe(true);
    expect(exterior.assembling("k")).toBe(false);
    expect(scene.getMeshByName("station-exterior:shell")!.visibility).toBe(1);
    exterior.prepareEntry([{ ...pose, planRevision: 1000001 }], pose);
    expect(exterior.readyForEntry(50, 400)).toBe(false);
    exterior.prepareEntry([], pose);
    expect(exterior.readyForEntry(50, 401)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    exterior.dispose();
    vi.useRealTimers();
    engine.dispose();
  }
});

it("waits only for nearby or docked stations, never past four seconds from entry", () => {
  const { scene, engine } = setup();
  const pieces = vi.fn(() => new Promise<{}>(() => {}));
  const exterior = createStationExteriors(scene, { pieces });
  const pose = { ...KEYSTONE, x: 100000, y: 0, heading: 0 };
  const viewer = { x: 0, y: 0 };
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    exterior.prepareEntry([pose], viewer);
    expect(exterior.readyForEntry(10, 20)).toBe(true);
    expect(pieces).not.toHaveBeenCalled();
    exterior.prepareEntry([pose], viewer, pose.id);
    vi.advanceTimersByTime(100);
    expect(pieces).toHaveBeenCalledOnce();
    expect(exterior.readyForEntry(10, 4009)).toBe(false);
    expect(exterior.readyForEntry(10, 4010)).toBe(true);
    exterior.stopLoading();
    expect(vi.getTimerCount()).toBe(0);
    exterior.prepareEntry([pose], pose);
    exterior.dispose();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
    engine.dispose();
  }
});

it("drops an interrupted build and cancels the retry's rock jobs if the row goes away", async () => {
  const { PINNED_STATION_PLANS } =
    await import("@sidereal/sim/station-structure");
  const { plan } = PINNED_STATION_PLANS.find(({ plan }) => plan.rock)!;
  const pose = {
    id: "one",
    planId: plan.id,
    planRevision: plan.revision,
    x: 0,
    y: 0,
    heading: 0,
  };
  const { scene, engine } = setup();
  const camera = new FreeCamera("c", new Vector3(0, 200, 0), scene);
  const onError = vi.fn(),
    terminate = vi.fn();
  const exterior = createStationExteriors(scene, { fadeInMs: 600, onError });
  let attempts = 0,
    posted = 0,
    now = 0;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.spyOn(performance, "now").mockImplementation(
    () => (now += posted ? 55 : 0.1),
  );
  vi.stubGlobal(
    "Worker",
    class {
      private id = ++attempts;
      postMessage() {
        if (this.id === 1) throw new Error("rock worker post failed");
        posted++;
      }
      terminate = terminate;
    },
  );
  try {
    exterior.prepareEntry([pose], pose);
    vi.runAllTimers();
    expect(onError).toHaveBeenCalledOnce();
    expect(exterior.root(pose.id)).toBeUndefined();
    expect(exterior.readyForEntry(0, 100)).toBe(true);
    terminate.mockClear();
    exterior.stopLoading();
    for (let i = 0; !posted && i < 5000; i++)
      exterior.update([pose], pose, undefined, camera, 720);
    expect(attempts).toBe(2);
    expect(posted).toBe(2);
    expect(exterior.assembling(pose.id)).toBe(true);
    exterior.update([], pose, undefined, camera, 720);
    expect(terminate).toHaveBeenCalledOnce();
  } finally {
    exterior.dispose();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    engine.dispose();
  }
});

it("keeps a failed kit off the first picture until the late file retry", async () => {
  const { scene, engine } = setup();
  const pieces = vi
    .fn()
    .mockRejectedValueOnce(new Error("missing"))
    .mockResolvedValue({});
  const exterior = createStationExteriors(scene, { pieces, fadeInMs: 600 });
  const pose = { ...KEYSTONE, x: 0, y: 0, heading: 0 };
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    exterior.prepareEntry([pose], pose);
    await vi.runAllTimersAsync();
    expect(exterior.readyForEntry(0, 100)).toBe(true);
    expect(exterior.root(pose.id)).toBeUndefined();
    exterior.stopLoading();
    exterior.askAgain();
    expect(pieces).toHaveBeenCalledTimes(2);
  } finally {
    exterior.dispose();
    vi.useRealTimers();
    engine.dispose();
  }
});

it("lets a station fade in for somebody in space", () => {
  let now = 5000;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const { show, shell, engine } = outside({ fadeInMs: 600 });
  expect(show()).toBe(true);
  expect(shell()!.visibility).toBe(0);
  now += 300;
  expect(show()).toBe(true);
  expect(shell()!.visibility).toBe(0.5);
  now += 300;
  expect(show()).toBe(true);
  expect(shell()!.visibility).toBe(1);
  expect(show()).toBe(false);
  engine.dispose();
});

it("takes the outside along to the same station at the other end of a jump (#1637)", () => {
  const { scene, engine } = setup(),
    camera = new FreeCamera("c", new Vector3(110, 200, -70), scene),
    exteriors = createStationExteriors(scene),
    at = { x: 0, y: 0 },
    show = (id: string, covered: boolean) =>
      exteriors.update(
        [{ ...KEYSTONE, id, ...at, heading: 0 }],
        ...([at, undefined, camera, 720, undefined, true, covered] as const),
      ),
    shell = () => scene.getMeshByName("station-exterior:shell")!;
  show("here", false);
  const built = shell();
  show("there", true);
  expect(shell()).toBe(built);
  expect(built.isEnabled()).toBe(false);
  show("there", false);
  expect(built.isEnabled()).toBe(true);
  expect(exteriors.root("there")!.name).toBe("station-exterior:there");
  // Flying away from one to the next is no jump.
  show("next", false);
  expect(built.isDisposed()).toBe(true);
  engine.dispose();
});

it("builds a station far away a little in each frame, and at once when the player is near (#1637)", () => {
  const { scene, engine } = setup(),
    camera = new FreeCamera("c", new Vector3(110, 200, -70), scene),
    exteriors = createStationExteriors(scene),
    from = (x: number) =>
      exteriors.update(
        [{ ...KEYSTONE, x: 0, y: 0, heading: 0 }],
        ...([{ x, y: 0 }, undefined, camera, 720] as const),
      ),
    root = () => exteriors.root("k")!;
  from(800_000);
  expect(root().getChildMeshes()).toHaveLength(0);
  expect(root().isEnabled()).toBe(false);
  from(500);
  expect(root().isEnabled()).toBe(true);
  expect(scene.getMeshByName("station-exterior:shell")).toBeTruthy();
  engine.dispose();
});

it("is there at once when no time is given", () => {
  const mesh = { visibility: 0 };
  const fade = createFadeIn(() => [mesh]);
  expect(fade(0)).toBe(true);
  expect(mesh.visibility).toBe(1);
  expect(fade(16)).toBe(false);
});

/** On the way between a docked ship and its hatch, in no room. */
const inTube = (berth: string, metres: number): [number, number] => {
  const { at, out } = berthFrame(
    station.plan,
    station.plan.berths.find(({ id }) => id === berth)!,
  );
  return [at[0] + out[0] * metres, at[1] + out[1] * metres];
};

it("shows the room behind the hatch to somebody in the tube of a docked ship", () => {
  const player = inTube("N2", 5);
  expect(station.roomAt(2, ...player)).toBeUndefined();
  for (const rooms of [undefined, new Set<string>()]) {
    const { engine, scene, root } = setup(),
      view = createStationView(scene, root, KEYSTONE);
    const people = [{ deck: 2, x: player[0], y: player[1] }];
    view.update({ ...atrium, player, people, rooms, dt: Infinity });
    expect([...view.rooms.visible]).toContain("wharf");
    expect(view.rooms.node("wharf")?.isEnabled()).toBe(true);
    engine.dispose();
  }
});

it("knows the place inside every berth, and none for somebody in space", () => {
  for (const { id, room, hangar } of station.plan.berths) {
    const at = berthDoorstep(station, id),
      deck = berthDoorDeck(station, id);
    if (at) expect(station.roomAt(deck, ...at)?.id, id).toBe(hangar ?? room);
  }
  expect(berthDoorstep(station, "N2")).toBeDefined();
  expect(berthDoorstep(station, "none")).toBeUndefined();
  const { engine, scene, root } = setup(),
    view = createStationView(scene, root, KEYSTONE);
  view.update({ ...atrium, player: inTube("N2", 90), dt: Infinity });
  expect(view.rooms.visible.size).toBe(0);
  engine.dispose();
});

it("gets the rooms at a berth ready out of view, a little in each frame", () => {
  const { engine, scene, root } = setup(),
    view = createStationView(scene, root, KEYSTONE);
  root.setEnabled(false);
  const looks: number[] = [];
  const vessel = {
    station: view,
    begin() {},
    settled: () => view.settled(),
    update(
      _state: unknown,
      at: { localX: number; localY: number },
      _camera: unknown,
      dt: number,
      sliceMs: number,
    ) {
      looks.push(dt);
      const player: [number, number] = [at.localX, at.localY],
        people = [{ deck: 2, x: player[0], y: player[1] }];
      return view.update({ ...atrium, player, people, dt, sliceMs });
    },
  } as unknown as StationVessel;
  const ahead = createStationAhead(vessel, root),
    camera = new ArcRotateCamera("c", 0, 0, 1, Vector3.Zero(), scene);
  const [x, y] = berthDoorstep(station, "N2")!,
    at = { deck: 2, x, y, heading: 0 };
  let steps = 1,
    now = 0;
  // Slice construction deterministically, then spend a full shader budget
  // on the first probe even on a fast machine.
  vi.spyOn(performance, "now").mockImplementation(() => (now += 0.1));
  const asked = new Set<Mesh>(),
    ready = new Set<Mesh>();
  vi.spyOn(Mesh.prototype, "isReady").mockImplementation(function (this: Mesh) {
    if (!asked.size) now += 2;
    if (asked.has(this)) {
      ready.add(this);
      return true;
    }
    asked.add(this);
    return false;
  });
  // The null scene has no render loop to renew the per-frame shader budget.
  let frame = 0;
  vi.spyOn(scene, "getFrameId").mockImplementation(() => frame);
  const step = () => {
    frame++;
    const firstProbe = !asked.size;
    const done = ahead.step(at, camera, 0.1);
    if (firstProbe && asked.size) expect(shaderFrameBusy(scene)).toBe(true);
    return done;
  };
  while (!step() && steps < 800) steps++;
  expect(view.settled()).toBe(true);
  expect(steps).toBeLessThan(800);
  // Per-room batching merges static solid parts, so far fewer meshes need warm-up.
  expect(asked.size).toBeGreaterThanOrEqual(view.rooms.visible.size * 2);
  expect(ready.size).toBe(asked.size);
  expect(looks.length).toBeGreaterThan(1);
  expect(looks.every((dt) => dt === Infinity)).toBe(true);
  expect([...view.rooms.visible]).toContain("wharf");
  expect(scene.meshes.some((mesh) => mesh.isEnabled())).toBe(false);
  // Then it goes on with the rooms next door, seldom.
  const before = roomsOf(scene).size;
  looks.length = 0;
  for (let i = 0; i < 600; i++) step();
  expect(looks.length).toBe(100);
  expect(looks[1]).toBeCloseTo(0.6);
  expect(roomsOf(scene).size).toBeGreaterThan(before);
  // The player goes through: the same rooms, at once.
  view.update({
    ...atrium,
    player: [x, y],
    people: [{ deck: 2, x, y }],
    dt: Infinity,
    sliceMs: 0,
  });
  expect(view.settled()).toBe(true);
  engine.dispose();
});

it("shows a room to a camera without showing it to the player", () => {
  const { engine, scene, root } = setup(),
    view = createStationView(scene, root, KEYSTONE),
    room = "medical",
    inside = {
      deck: 3,
      player: inHq,
      toCamera: [0, -1] as [number, number],
      people: [],
    },
    /** Points of its walls: whole ones, and those cut low when it has them. */
    wallPoints = () =>
      (view.rooms.node(room)?.getChildMeshes() ?? [])
        .filter(({ metadata }) => metadata?.role === "wall")
        .reduce((sum, mesh) => sum + mesh.getTotalVertices(), 0);
  view.update({ ...inside, dt: Infinity });
  const drawn = () =>
    scene.meshes
      .filter((mesh) => mesh.isEnabled() && mesh.isVisible)
      .map(({ name }) => name);
  expect(view.withRoom(room, () => {})).toBe(false);
  view.keepForScreens(new Map([[room, [[90, 14, -90]]]]));
  // Far longer than a room that nobody needs stays.
  for (let i = 0; i < 300; i++) view.update({ ...inside, dt: 0.1 });
  const before = drawn();
  let seen: string[] = [];
  expect(
    view.withRoom(room, (meshes) => {
      seen = meshes.map(({ name }) => name);
      expect(meshes.every((mesh) => mesh.isEnabled())).toBe(true);
    }),
  ).toBe(true);
  // A room is a few large batches: floor and walls, and the leaves of its doors.
  expect(seen.some((name) => name.includes(`station:${room}:full`))).toBe(true);
  expect(seen.some((name) => name.startsWith("station-door:"))).toBe(true);
  expect(view.rooms.visible.has(room)).toBe(false);
  expect(drawn()).toEqual(before);
  const wholeOnly = wallPoints();
  // A cut drops a remote room without waiting for ten seconds of capped steps.
  view.keepForScreens(new Map());
  expect(view.rooms.node(room)).toBeUndefined();
  view.keepForScreens(new Map([[room, [[90, 14, -90]]]]));
  for (let i = 0; i < 100; i++) view.update({ ...inside, dt: 0.1 });
  const remote = view.rooms.node(room);
  expect(remote).toBeDefined();
  view.update({ ...inside, rooms: new Set([room]), dt: Infinity });
  expect(remote!.isDisposed()).toBe(true);
  expect(wallPoints()).toBeGreaterThan(wholeOnly);
  engine.dispose();
});

it("patches a newly visible visitor room without replacing the deck underfoot", async () => {
  const { registerPublishedStationPlan, forgetPublishedStationPlan } =
    await import("@sidereal/sim/station-structure");
  const { STATION_BLUEPRINT_SCHEMA, parseStationPlanBlueprint, visitorRooms } =
    await import("@sidereal/sim/station-blueprint");
  const revision = 1_007_966;
  const plan = parseStationPlanBlueprint(
    JSON.stringify({
      schema: STATION_BLUEPRINT_SCHEMA,
      baseRevision: station.plan.revision,
      visitor: true,
      plan: { ...station.plan, revision },
    }),
  );
  registerPublishedStationPlan(plan);
  const { engine, scene, root } = setup();
  try {
    const received = visitorRooms(plan)!;
    received.add("atrium");
    const view = createStationView(scene, root, {
      ...KEYSTONE,
      planRevision: revision,
    });
    const rooms = new Set(["atrium", "wharf"]);
    view.update({ ...atrium, rooms, dt: Infinity });
    const before = view.rooms.node("atrium");
    expect(before?.isEnabled()).toBe(true);
    expect(view.rooms.node("wharf")).toBeUndefined();
    received.add("wharf");
    let frames = 0;
    do view.update({ ...atrium, rooms, dt: 0.05 });
    while (!view.settled() && ++frames < 200);
    expect(view.rooms.node("wharf")?.isEnabled()).toBe(true);
    expect(view.rooms.node("atrium")).toBe(before);
    expect(before?.isDisposed()).toBe(false);
  } finally {
    engine.dispose();
    forgetPublishedStationPlan(plan.id + "@" + revision);
  }
});

it.each([false, true])(
  "continues a cold plan when live rows overtake its preview (kit pending: %s)",
  async (pending) => {
    const { registerStationPlanDocument, forgetPublishedStationPlan } =
      await import("@sidereal/sim/station-structure");
    const plan = { ...station.plan, revision: pending ? 1_007_967 : 1_007_968 };
    registerStationPlanDocument({ plan });
    const { scene, engine } = setup();
    const camera = new FreeCamera("c", new Vector3(0, 200, 0), scene);
    const ready = vi.fn(() => true);
    const exterior = createStationExteriors(scene, {
      fadeInMs: 600,
      ready,
      pieces: pending ? () => new Promise(() => {}) : undefined,
    });
    const pose = {
      ...KEYSTONE,
      planRevision: plan.revision,
      x: 0,
      y: 0,
      heading: 0,
    };
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (now += 0.1));
    const draw = () => exterior.update([pose], pose, undefined, camera, 720);
    try {
      expect(exterior.prepare([pose], 2)).toBe(false);
      draw();
      expect(ready).not.toHaveBeenCalled();
      expect(exterior.assembling(pose.id)).toBe(true);
      expect(exterior.root(pose.id)).toBeUndefined();
      for (let frame = 0; !ready.mock.calls.length && frame < 1000; frame++)
        draw();
      expect(ready).toHaveBeenCalledWith(expect.objectContaining({ plan }));
      if (pending) expect(exterior.root(pose.id)).toBeUndefined();
      else expect(exterior.root(pose.id)?.isEnabled()).toBe(false);
    } finally {
      exterior.dispose();
      engine.dispose();
      forgetPublishedStationPlan(plan.id + "@" + plan.revision);
    }
  },
);

it("shares a longer frame with incoming stations up to the eight millisecond cap", () => {
  const pose = { ...KEYSTONE, x: 0, y: 0, heading: 0 };
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => (now += 0.25));
  const pictures = (ms: number) => {
    const { scene, engine } = setup();
    const camera = new FreeCamera("c", new Vector3(0, 200, 0), scene);
    const exterior = createStationExteriors(scene, { fadeInMs: 600 });
    vi.spyOn(engine, "getDeltaTime").mockReturnValue(ms);
    let frames = 0;
    try {
      do {
        exterior.update([pose], pose, undefined, camera, 720);
        frames++;
      } while (exterior.assembling("k") && frames < 5000);
      return frames;
    } finally {
      exterior.dispose();
      engine.dispose();
    }
  };
  const fast = pictures(16),
    slow = pictures(80);
  expect(slow).toBeLessThan(fast);
  expect(pictures(250)).toBe(slow);
});

it("keeps late gear hidden even if the visibility row missed every transit frame", () => {
  const { scene, engine } = setup();
  const camera = new FreeCamera("c", new Vector3(0, 200, 0), scene);
  const exterior = createStationExteriors(scene, { fadeInMs: 600 });
  const pose = { ...KEYSTONE, x: 0, y: 0, heading: 0 };
  let now = 0;
  const clock = vi
    .spyOn(performance, "now")
    .mockImplementation(() => (now += 0.25));
  try {
    exterior.update([pose], pose, undefined, camera, 720);
    expect(exterior.assembling("k")).toBe(true);
    expect(exterior.root("k")!.isEnabled()).toBe(false);
  } finally {
    clock.mockRestore();
    exterior.dispose();
    engine.dispose();
  }
});

it("finishes arrival exteriors behind a disabled root even when the jump ends early", () => {
  const { scene, engine } = setup();
  const camera = new FreeCamera("c", new Vector3(0, 200, 0), scene);
  const exterior = createStationExteriors(scene, { fadeInMs: 600 });
  const pose = { ...KEYSTONE, x: 0, y: 0, heading: 0 };
  let now = 1000;
  vi.spyOn(performance, "now").mockImplementation(() => (now += 0.25));
  const draw = (hidden = false) =>
    exterior.update(
      [pose],
      pose,
      undefined,
      camera,
      720,
      undefined,
      true,
      hidden,
    );
  try {
    draw(true);
    const root = exterior.root("k")!;
    expect(root.isEnabled()).toBe(false);
    draw();
    expect(root.isEnabled()).toBe(false);
    expect(exterior.assembling("k")).toBe(true);
    let partial = false,
      frames = 0;
    const cargoCounts = new Set<number>();
    while (!root.isEnabled() && ++frames < 5000) {
      const children = root.getChildMeshes();
      const cargo = children.filter((m) => m.name.startsWith("station:cargo:"));
      if (cargo.length) cargoCounts.add(cargo.length);
      if (children.length) partial = true;
      expect(children.some((m) => m.isEnabled())).toBe(false);
      draw();
    }
    expect(frames).toBeLessThan(5000);
    expect(partial).toBe(true);
    // The cargo hall itself must yield between meshes, under the hidden root.
    expect(cargoCounts.size).toBeGreaterThan(1);
    expect(exterior.assembling("k")).toBe(false);
    const shell = scene.getMeshByName("station-exterior:shell")!;
    expect(shell.visibility).toBe(0);
    now += 601;
    draw();
    expect(shell.visibility).toBe(1);
    const reference = createStationExteriors(scene);
    reference.update(
      [{ ...pose, id: "immediate" }],
      pose,
      undefined,
      camera,
      720,
    );
    const describe = (id: string, owner: typeof exterior) =>
      owner
        .root(id)!
        .getChildMeshes()
        .map((m) => [
          m.name,
          m.getTotalVertices(),
          m.getTotalIndices(),
          m.isEnabled(),
        ]);
    expect(describe("k", exterior)).toEqual(describe("immediate", reference));
    reference.dispose();
  } finally {
    exterior.dispose();
    engine.dispose();
  }
});

it("never draws a staged shell until admitted and reuses its geometry", () => {
  const { scene, engine } = setup();
  const camera = new FreeCamera("c", new Vector3(0, 200, 0), scene);
  const pose = { ...KEYSTONE, x: 0, y: 0, heading: 0 };
  const exterior = createStationExteriors(scene);
  try {
    exterior.prepare([pose], Infinity);
    const root = exterior.root(pose.id)!;
    const shell = scene.getMeshByName("station-exterior:shell")!;
    expect(shell).toBeDefined();
    exterior.update(
      [],
      pose,
      undefined,
      camera,
      720,
      pose,
      true,
      false,
      "background",
      Date.now(),
      false,
      true,
      [pose],
    );
    expect(shell.isEnabled()).toBe(false);
    exterior.update([pose], pose, undefined, camera, 720);
    expect(exterior.root(pose.id)).toBe(root);
    expect(shell.isEnabled()).toBe(true);
    exterior.update(
      [],
      pose,
      undefined,
      camera,
      720,
      pose,
      true,
      false,
      "background",
      Date.now(),
      false,
      true,
      [pose],
    );
    expect(shell.isEnabled()).toBe(false);
    exterior.update([], pose, undefined, camera, 720);
    expect(exterior.root(pose.id)).toBeUndefined();
  } finally {
    exterior.dispose();
    engine.dispose();
  }
});

it("reveals arriving stations immediately when no visible stand-in exists, even while WebGPU pipelines are pending", async () => {
  const { TUMBE_PLAN } = await import("@sidereal/content/station-plan");
  const { scene, engine } = setup();
  const camera = new FreeCamera("c", new Vector3(0, 200, 0), scene);
  let now = 5000;
  const nowSpy = vi.spyOn(performance, "now").mockImplementation(() => now);
  const { createWebGPUPipelinePrewarm } =
    await import("../webgpu-pipeline-prewarm");
  const prewarm = createWebGPUPipelinePrewarm(scene);
  Object.defineProperty(prewarm, "supported", { value: true });
  prewarm.enqueue = vi.fn(() => 1);
  prewarm.enqueueShadowCasters = vi.fn(() => 1);
  prewarm.ensureMeshReady = vi.fn(() => false);
  const exterior = createStationExteriors(scene, { fadeInMs: 600 });
  const a = { ...KEYSTONE, id: "a", x: 0, y: 0, heading: 0 };
  const b = { ...KEYSTONE, id: "b", x: 530, y: 0, heading: 0 };
  const c = {
    id: "c",
    planId: TUMBE_PLAN.id,
    planRevision: TUMBE_PLAN.revision,
    x: 530,
    y: 0,
    heading: 0,
  };
  try {
    // No worker -> no visible quickFar stand-in: both stations reveal immediately and fade in.
    for (let i = 0; i < 120; i++) {
      exterior.update([a, b], { x: 0, y: 0 }, undefined, camera, 720);
      if (!exterior.assembling("a") && !exterior.assembling("b")) break;
    }
    expect(exterior.root("a")!.isEnabled(false)).toBe(true);
    expect(exterior.root("b")!.isEnabled(false)).toBe(true);
    now += 300;
    exterior.update([a, b], { x: 0, y: 0 }, undefined, camera, 720);
    expect(
      exterior
        .root("a")!
        .getChildMeshes()
        .filter((m) => m.isEnabled() && m.visibility > 0).length,
    ).toBeGreaterThan(0);
    expect(
      exterior
        .root("b")!
        .getChildMeshes()
        .filter((m) => m.isEnabled() && m.visibility > 0).length,
    ).toBeGreaterThan(0);

    // Replacing the second station with Tumbe reveals immediately too, without hiding the first.
    for (let i = 0; i < 120; i++) {
      exterior.update([a, c], { x: 0, y: 0 }, undefined, camera, 720);
      if (!exterior.assembling("c")) break;
    }
    expect(exterior.root("a")!.isEnabled(false)).toBe(true);
    expect(exterior.root("c")!.isEnabled(false)).toBe(true);
  } finally {
    nowSpy.mockRestore();
    prewarm.dispose();
    exterior.dispose();
    engine.dispose();
  }
});

it("waits behind a visible quickFar stand-in for WebGPU arrival pipelines, bounded by 1.5 s at low frame rate", async () => {
  const { TUMBE_PLAN } = await import("@sidereal/content/station-plan");
  const { compileStation, pinnedStationPlan } =
    await import("@sidereal/sim/station-structure");
  const { buildExteriorPacked, buildExteriorQuickFar } =
    await import("./exterior-build");
  const { createExteriorWorkerClient } =
    await import("./exterior-worker-client");
  const { createStationPieces } = await import("./pieces");
  const { createWebGPUPipelinePrewarm } =
    await import("../webgpu-pipeline-prewarm");
  const { notifyFramePassed } = await import("../mesh-readiness");
  const doc = pinnedStationPlan(TUMBE_PLAN.id, TUMBE_PLAN.revision)!;
  const compiled = compileStation(doc.plan, doc.furnish);
  const pieces = createStationPieces();
  const quick = buildExteriorQuickFar(compiled);
  const { near } = buildExteriorPacked(compiled, pieces);
  const pose = {
    id: "outpost-standin",
    planId: TUMBE_PLAN.id,
    planRevision: TUMBE_PLAN.revision,
    x: 0,
    y: 200,
    heading: 0,
  };

  const runWorkerArrival = async (releaseByReady: boolean) => {
    const { scene, engine } = setup();
    const camera = new FreeCamera("c", new Vector3(0, 200, 0), scene);
    let now = 1000;
    const nowSpy = vi.spyOn(performance, "now").mockImplementation(() => now);
    let ready = false;
    const prewarm = createWebGPUPipelinePrewarm(scene);
    Object.defineProperty(prewarm, "supported", { value: true });
    const enqueue = vi.fn(() => 1);
    const enqueueShadowCasters = vi.fn(() => 1);
    const ensureMeshReady = vi.fn(() => ready);
    prewarm.enqueue = enqueue;
    prewarm.enqueueShadowCasters = enqueueShadowCasters;
    prewarm.ensureMeshReady = ensureMeshReady;
    const posted: number[] = [];
    let onMsg: ((ev: MessageEvent) => void) | null = null;
    const fakeWorker = {
      set onmessage(fn: ((ev: MessageEvent) => void) | null) {
        onMsg = fn;
      },
      get onmessage() {
        return onMsg;
      },
      onerror: null,
      onmessageerror: null,
      postMessage(msg: { kind: string; request?: { id: number } }) {
        if (msg.kind === "build" && msg.request) posted.push(msg.request.id);
      },
      terminate: vi.fn(),
    };
    const exterior = createStationExteriors(scene, {
      worker: true,
      workerClient: createExteriorWorkerClient({
        createWorker: () => fakeWorker as unknown as Worker,
      }),
      pieces,
      fadeInMs: 600,
    });
    try {
      exterior.update([pose], { x: 0, y: 0 }, undefined, camera, 720);
      expect(posted).toHaveLength(1);
      const id = posted[0]!;
      fakeWorker.onmessage?.({
        data: { kind: "quickFar", id, data: quick },
      } as MessageEvent);
      fakeWorker.onmessage?.({
        data: { kind: "near", id, data: near },
      } as MessageEvent);
      for (let i = 0; i < 64; i++) {
        now += 10;
        exterior.update([pose], { x: 0, y: 0 }, undefined, camera, 720);
        if (!exterior.assembling(pose.id)) break;
      }
      // Let warmEntry's shader pass finish so waitingShaders clears and only waitingPipelines holds near.
      for (let i = 0; i < 300 && enqueue.mock.calls.length === 0; i++) {
        notifyFramePassed(scene);
        await Promise.resolve();
        await Promise.resolve();
      }
      exterior.update([pose], { x: 0, y: 0 }, undefined, camera, 720);
      const root = exterior.root(pose.id)!;
      const quickMesh = scene.getMeshByName("station-exterior:far:quick")!;
      const shell = scene.getMeshByName("station-exterior:shell")!;
      // Root stays enabled so quickFar holds the view while near waits for WebGPU pipelines.
      expect(enqueue).toHaveBeenCalled();
      expect(enqueueShadowCasters).toHaveBeenCalled();
      expect(ensureMeshReady).toHaveBeenCalled();
      expect(root.isEnabled(false)).toBe(true);
      expect(quickMesh.isEnabled()).toBe(true);
      expect(shell.isEnabled()).toBe(false);

      if (releaseByReady) {
        ready = true;
        now += 16;
        exterior.update([pose], { x: 0, y: 0 }, undefined, camera, 720);
        expect(shell.isEnabled()).toBe(true);
        // Once shown, never hide again even if ensureMeshReady returns false.
        ready = false;
        now += 16;
        exterior.update([pose], { x: 0, y: 0 }, undefined, camera, 720);
        expect(shell.isEnabled()).toBe(true);
      } else {
        // Low frame rate (~1 fps): still reveals via the 1.5 s wall-clock cap.
        now += 800;
        exterior.update([pose], { x: 0, y: 0 }, undefined, camera, 720);
        expect(shell.isEnabled()).toBe(false);
        now += 800;
        exterior.update([pose], { x: 0, y: 0 }, undefined, camera, 720);
        expect(shell.isEnabled()).toBe(true);
      }
    } finally {
      nowSpy.mockRestore();
      prewarm.dispose();
      exterior.dispose();
      engine.dispose();
    }
  };

  await runWorkerArrival(true);
  await runWorkerArrival(false);
});
