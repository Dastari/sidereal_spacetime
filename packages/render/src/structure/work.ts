import type {
  StructureInput,
  BuiltStructure,
} from "@sidereal/sim/structure/build";
import type { ShipBuffers, ShipTask } from "./ship-buffers";
import type { Scene } from "@babylonjs/core/scene";
import type { Probe, locate, SurfaceMesh } from "../prefab-ship/hole-surface";
import type { RoomInput, buildPlate } from "../prefab-ship/room-plate";
import { workOn } from "../frame-share";

export type Request =
  | { kind: "surface"; probe: Probe }
  | { kind: "room"; room: RoomInput }
  | { kind: "ship"; task: ShipTask }
  | { kind: "plan"; input: StructureInput };
type Result = {
  ship: { ship: ShipBuffers };
  plan: { built: BuiltStructure };
  surface: {
    spot: ReturnType<typeof locate> extends Generator<void, infer P>
      ? P
      : never;
  };
  room: { plate: ReturnType<typeof buildPlate> };
};
type SentMesh =
  | SurfaceMesh
  | (Pick<SurfaceMesh, "matrix"> & { ref: number; source?: SurfaceMesh });
export interface Message {
  id: number;
  request:
    | Exclude<Request, { kind: "surface" }>
    | {
        kind: "surface";
        probe: Omit<Probe, "meshes"> & { meshes: SentMesh[] };
        drop: number[];
      };
}
// Immutable layered hulls use new position and index buffers on replacement.
// Keep a bounded FIFO of these only. Never reuse live joints or moving poses.
function meshSender() {
  const fixed = new WeakMap<
    Float32Array,
    { indices: SurfaceMesh["indices"]; ref: number; size: number }
  >();
  const order: { key: WeakRef<Float32Array>; ref: number; size: number }[] = [];
  let bytes = 0,
    serial = 0;
  return (probe: Probe) => {
    const meshes = probe.meshes.map((mesh): SentMesh => {
      const { positions, indices, matrix } = mesh;
      if (!mesh.fixed || positions.length < 1200) return mesh;
      const previous = fixed.get(positions);
      if (previous?.indices === indices) return { ref: previous.ref, matrix };
      // The index range of a section can change independently of its vertices.
      if (previous) return mesh;
      const ref = ++serial,
        size = positions.byteLength + indices.length * 4;
      fixed.set(positions, { indices, ref, size });
      order.push({ key: new WeakRef(positions), ref, size });
      bytes += size;
      return { ref, matrix, source: mesh };
    });
    const drop: number[] = [];
    while (bytes > 24 * 1024 * 1024) {
      const entry = order.shift()!;
      const positions = entry.key.deref();
      if (positions) fixed.delete(positions);
      bytes -= entry.size;
      drop.push(entry.ref);
    }
    return { kind: "surface" as const, probe: { ...probe, meshes }, drop };
  };
}
interface Ticket {
  done: boolean;
  wake?: () => void;
  value?: Result[keyof Result];
}
const sessions = new WeakMap<Scene, ReturnType<typeof start>>();
export const workerEnabled = () =>
  typeof Worker !== "undefined" &&
  typeof location !== "undefined" &&
  new URLSearchParams(location.search).get("structureWorker") === "1";

// A single thread per scene. A message can finish a ticket, never touch a
// mesh. Only the owner of the current generator can install its result.
function start(scene: Scene) {
  if (!workerEnabled()) return;
  let worker: Worker;
  try {
    worker = new Worker(new URL("./work-thread.ts", import.meta.url), {
      type: "module",
    });
  } catch {
    return;
  }
  let sequence = 0,
    closed = false;
  const pending = new Map<number, Ticket>();
  const send = meshSender();
  function close() {
    if (closed) return;
    closed = true;
    worker.terminate();
    for (const ticket of pending.values()) {
      ticket.done = true;
      ticket.wake?.();
    }
    pending.clear();
  }
  scene.onDisposeObservable.addOnce(close);
  worker.onmessage = ({
    data,
  }: {
    data: { id: number; value?: Ticket["value"] };
  }) => {
    const ticket = pending.get(data.id);
    if (!ticket) return;
    pending.delete(data.id);
    ticket.value = data.value;
    ticket.done = true;
    ticket.wake?.();
  };
  worker.onerror = worker.onmessageerror = close;
  return (request: Request) => {
    if (closed) return;
    const ticket: Ticket = { done: false },
      id = ++sequence;
    pending.set(id, ticket);
    try {
      worker.postMessage({
        request: request.kind === "surface" ? send(request.probe) : request,
        id,
      } satisfies Message);
    } catch {
      close();
    }
    return ticket;
  };
}

// Remember the last immutable design per view. Repeated ships often arrive
// together. Coalesce concurrent requests too, without sharing live geometry,
// cabin weights, room state or mutable Babylon index buffers between ships.
interface Design {
  key: string;
  ready: Promise<ShipBuffers | undefined>;
}
const designs = new WeakMap<Scene, Map<boolean, Design>>();
function fits(ship: ShipBuffers) {
  let bytes = 0;
  for (const p of ship.parts.values())
    bytes +=
      p.positions.byteLength +
      p.normals.byteLength +
      p.indices.byteLength +
      p.shades.byteLength +
      p.uvs.byteLength +
      (p.weights?.byteLength ?? 0);
  return bytes <= 12 * 1024 * 1024;
}
async function prepareDesign(scene: Scene, task: ShipTask) {
  if (!workerEnabled()) return;
  const run = async () =>
    (await sendPreparation(scene, { kind: "ship", task }))?.ship;
  // Split rooms may differ with visibility. Never reuse a partial deck.
  if ("layers" in task.source) return run();
  let byView = designs.get(scene);
  if (!byView) designs.set(scene, (byView = new Map()));
  const key = JSON.stringify(task);
  let entry = byView.get(task.inside);
  if (!entry || entry.key !== key) {
    entry = { key, ready: run() };
    byView.set(task.inside, entry);
  }
  const ship = await entry.ready;
  if ((!ship || !fits(ship)) && byView.get(task.inside) === entry)
    byView.delete(task.inside);
  return ship && structuredClone(ship);
}
/** Fittings and light maps can hide a worker round trip. Once the scene
 * is ready for these buffers, a cold or busy worker must not delay it.
 * A late reply may warm the design cache but never installs a second mesh. */
export function byInstallation<T>(work: Promise<T | undefined>) {
  let ready: T | undefined;
  void work.then(
    (value) => {
      ready = value;
    },
    () => {
      /* use the inline builder */
    },
  );
  return () => ready;
}
type Preparation = Extract<Request, { kind: "ship" | "plan" }>;
export function prepareStructure(
  scene: Scene,
  request: Extract<Preparation, { kind: "ship" }>,
): Promise<Result["ship"] | undefined>;
export function prepareStructure(
  scene: Scene,
  request: Extract<Preparation, { kind: "plan" }>,
): Promise<Result["plan"] | undefined>;
export async function prepareStructure(scene: Scene, request: Preparation) {
  if (request.kind === "plan") return sendPreparation(scene, request);
  const ship = await prepareDesign(scene, request.task);
  return ship && { ship };
}
async function sendPreparation<T extends Preparation>(
  scene: Scene,
  request: T,
) {
  const work = structureWork(scene, request);
  let result = work.next();
  if (!result.done) {
    const ticket = result.value;
    await new Promise<void>((wake) => {
      ticket.wake = wake;
    });
    result = work.next();
  }
  return result.done ? result.value : undefined;
}
export function* structureWork<T extends Request>(
  scene: Scene,
  request: T,
): Generator<Ticket, Result[T["kind"]] | undefined> {
  if (!sessions.has(scene)) sessions.set(scene, start(scene));
  const ticket = sessions.get(scene)?.(request);
  if (!ticket) return;
  if (!ticket.done) yield ticket;
  return ticket.value as Result[T["kind"]] | undefined;
}

export type Job = Generator<void | Ticket, void>;
const waiting = new WeakMap<Job, Ticket>();
/** Park an unfinished job without spinning through the shared frame budget. */
export function advance(scene: Scene, job: Job) {
  if (waiting.get(job)?.done === false) return false;
  waiting.delete(job);
  const done = workOn(scene, {
    next() {
      const step = job.next();
      if (step.value) {
        waiting.set(job, step.value);
        return { done: true, value: undefined };
      }
      return { done: !!step.done, value: undefined };
    },
  });
  return done && !waiting.has(job);
}
