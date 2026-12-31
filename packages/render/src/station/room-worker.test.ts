/** Rooms whose number work is done by a worker: what is drawn is the same, the
 * player's own room does not wait for it, and without it all goes on here. */
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import type { RoomWorkerRequest } from "./room-worker";
import { createRoomWorkerClient, setRoomWorker } from "./room-worker-client";
import { createStationView } from "./station-view";

const KEYSTONE = { id: "k", planId: "keystone", planRevision: 3 },
  WHARF = {
    deck: 2,
    player: [134, 90] as [number, number],
    toCamera: [-0.9, 0.43] as [number, number],
    people: [{ deck: 2, x: 134, y: 90 }],
  },
  HALL = {
    ...WHARF,
    player: [198, 83] as [number, number],
    people: [{ deck: 2, x: 198, y: 83 }],
  };

type Port = {
  onmessage?: (event: { data: unknown }) => void;
  postMessage: (data: unknown, options?: StructuredSerializeOptions) => void;
};
/** The other side of the worker, loaded once. */
const inside: Port = { postMessage: () => undefined };
beforeAll(async () => {
  vi.stubGlobal("self", inside);
  await import("./room-worker");
});
afterAll(() => void vi.unstubAllGlobals());
afterEach(() => void vi.restoreAllMocks());

/** A worker in this thread. It answers when `turn` is called. */
function fakeWorker() {
  let waiting: unknown[] = [];
  /** What it keeps for later jobs: drawings and lightings. */
  const kept = new Set<number>();
  const worker = {
    postMessage(data: RoomWorkerRequest, options?: StructuredSerializeOptions) {
      if (data.kind === "job") {
        kept.add(data.lighting.id);
        for (const { id, once } of data.parts) if (!once) kept.add(id);
      } else if (data.kind === "forget")
        for (const id of [...data.parts, ...data.lightings]) kept.delete(id);
      waiting.push(structuredClone(data, options));
    },
    terminate: vi.fn(),
  } as unknown as Worker;
  const answer = (data: unknown) =>
    worker.onmessage!({ data } as MessageEvent<unknown>);
  return {
    ...{ worker, answer, kept },
    turn() {
      inside.postMessage = (data, options) =>
        answer(structuredClone(data, options));
      for (const data of waiting.splice(0)) inside.onmessage!({ data });
    },
    /** What was sent and has no answer yet. */
    get jobs() {
      return waiting.filter(
        (data) => (data as { kind: string }).kind === "job",
      ) as { id: number }[];
    },
  };
}
function setup(withWorker = true) {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    fake = fakeWorker();
  scene.useRightHandedSystem = true;
  if (withWorker) {
    setRoomWorker(
      scene,
      createRoomWorkerClient(() => fake.worker),
    );
    fake.answer({ id: 0, ready: true });
  }
  const view = createStationView(
    scene,
    new TransformNode("station", scene),
    KEYSTONE,
  );
  return { engine, scene, view, ...fake, fake };
}
const drawn = (scene: Scene) =>
  scene.meshes
    .filter((mesh) => mesh instanceof Mesh)
    .filter((mesh) => mesh.isEnabled() && mesh.geometry)
    .map((mesh) => {
      const { minimum, maximum } = mesh.getBoundingInfo();
      return {
        name: mesh.name,
        material: mesh.material?.name,
        box: [minimum.asArray(), maximum.asArray()],
        corners: Array.from(mesh.getIndices()!),
        ...Object.fromEntries(
          mesh
            .getVerticesDataKinds()
            .map((kind) => [kind, Array.from(mesh.getVerticesData(kind)!)]),
        ),
      };
    })
    .sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));

it("draws the same rooms with a worker as without", () => {
  const here = setup(false),
    there = setup();
  here.view.update({ ...WHARF, dt: Infinity });
  let frames = 0,
    jobs = 0;
  do {
    there.view.update({ ...WHARF, dt: Infinity, sliceMs: 5 });
    jobs += there.fake.jobs.length;
    there.turn();
  } while (!there.view.settled() && ++frames < 5_000);
  expect(there.view.settled()).toBe(true);
  expect(jobs).toBeGreaterThan(5);
  expect(drawn(there.scene)).toEqual(drawn(here.scene));
  here.engine.dispose();
  there.engine.dispose();
});

it("does not wait for the worker with the room the player stands in", () => {
  const { engine, view, fake } = setup();
  view.update({ ...WHARF, dt: Infinity, sliceMs: 5 });
  for (let i = 0; i < 50; i++) view.update({ ...WHARF, dt: 0.016 });
  // The worker says nothing. Then a teleporter: the player stands in the hall.
  expect(fake.jobs.length).toBeGreaterThan(0);
  view.update({ ...HALL, dt: 0.016 });
  expect(view.rooms.visible.has("hall")).toBe(true);
  expect(view.rooms.node("hall")!.isEnabled()).toBe(true);
  engine.dispose();
});

it("leaves nothing in the worker of rooms that are given up", () => {
  const { engine, view, fake } = setup();
  view.update({ ...WHARF, dt: Infinity, sliceMs: 5 });
  // More rooms are begun than the worker takes at once.
  for (let i = 0; i < 200; i++) view.update({ ...WHARF, dt: 0.016 });
  expect(fake.kept.size).toBeGreaterThan(0);
  view.dispose();
  // It goes on with what it has, and is sent what still waits.
  while (fake.jobs.length) fake.turn();
  expect([...fake.kept]).toEqual([]);
  engine.dispose();
});

it.each([
  ["cannot be loaded", ({ worker }) => worker.onerror!({} as ErrorEvent)],
  [
    "fails at a room",
    ({ answer, jobs }) => answer({ id: jobs[0]!.id, error: "broken" }),
  ],
  [
    "never answers",
    () => {
      let now = performance.now();
      vi.spyOn(performance, "now").mockImplementation(() => (now += 1));
    },
  ],
] as [string, (fake: ReturnType<typeof fakeWorker>) => void][])(
  "goes on without a worker that %s",
  (_, breaks) => {
    const { engine, view, fake } = setup();
    view.update({ ...WHARF, dt: Infinity, sliceMs: 5 });
    for (let i = 0; i < 500 && !fake.jobs.length; i++)
      view.update({ ...WHARF, dt: Infinity, sliceMs: 5 });
    expect(view.settled()).toBe(false);
    breaks(fake);
    let frames = 0;
    do view.update({ ...WHARF, dt: Infinity, sliceMs: 50 });
    while (!view.settled() && ++frames < 5_000);
    expect(view.settled()).toBe(true);
    expect(fake.worker.terminate).toHaveBeenCalled();
    engine.dispose();
  },
);
