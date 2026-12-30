import type { Scene } from "@babylonjs/core/scene";
import type { DbConnection } from "@sidereal/net";
import {
  audioDecodeWork,
  jumpWork,
  observeJumpDraws,
  type JumpDraws,
  rockWork,
} from "@sidereal/render/interface-work";
import { activeCharacter } from "./character-roster";

const phases = ["charging", "opening", "transit", "exit"] as const;
function jumpPhase(db: DbConnection["db"]) {
  const aboard = activeCharacter(db)?.shipId;
  if (!aboard) return;
  for (const row of db.visibleTransitGates.iter()) {
    if (row.activeShipId !== aboard) continue;
    const phase = phases.find((p) => p === row.phase);
    if (phase) return "gate-" + phase;
  }
  const drive = db.visibleShipJumpDrives.shipId.find(aboard);
  const phase = phases.find((p) => p === drive?.phase);
  if (phase) return "drive-" + phase;
  for (const row of db.ownSupercruise.iter())
    if (row.shipId === aboard && !row.reason)
      return row.ending ? "cruise-drop" : "cruise";
}

const heap = () =>
  (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory
    ?.usedJSHeapSize;
const scenery = new Set([
  "visibleStations",
  "visibleTransitGates",
  "visibleShipJumpDrives",
  "visibleBodyDescriptions",
  "visibleBodyMotion",
  "nearbyFieldAsteroids",
  "nearbyFieldRockVeins",
  "nearbyRockShapes",
  "admittedSystemScapes",
  "ownStarSystems",
  "ownStarLanes",
  "ownArrivalScenery",
]);
const counts = () => ({
  tables: {} as Record<string, { rows: number; ms: number }>,
  meshesAdded: 0,
  meshesRemoved: 0,
  texturesAdded: 0,
  textureLoadElapsedMs: 0,
  rockWorkerMs: 0,
  rockUploadMs: 0,
  pipelines: {} as JumpDraws,
  shaders: 0,
  shaderMs: 0,
  audioDecodeElapsedMs: 0,
  environmentMs: 0,
  stationsMs: 0,
  gatesMs: 0,
  shipsMs: 0,
  preloadMs: 0,
});

/** One scene, one clock. Keep detail bounded even for an indefinitely long cruise. */
export function jumpProfile(scene: Scene, db: DbConnection["db"]) {
  const engine = scene.getEngine();
  let work = counts(),
    shaderAt: number | undefined,
    previousHeap = heap(),
    start: number | undefined,
    arrived: number | undefined;
  const samples: object[] = [];
  const stopDraws = observeJumpDraws(engine, () => work.pipelines);
  let scope: Parameters<NonNullable<ReturnType<typeof jumpWork.get>>>[0] =
      "other",
    at = 0;
  jumpWork.set(scene, (next) => {
    const now = performance.now();
    if (scope !== "other") work[`${scope}Ms`] += now - at;
    scope = next;
    at = now;
  });
  const added = scene.onNewMeshAddedObservable.add(() => work.meshesAdded++);
  const removed = scene.onMeshRemovedObservable.add(() => work.meshesRemoved++);
  const texture = scene.onNewTextureAddedObservable.add(
    () => work.texturesAdded++,
  );
  const listening = new Set<() => void>();
  const loading = engine.onBeforeTextureInitObservable.add((image) => {
    const began = performance.now();
    const observer = image.onLoadObservable.addOnce(() => {
      work.textureLoadElapsedMs += performance.now() - began;
      listening.delete(stop);
    });
    const stop = () => image.onLoadObservable.remove(observer);
    listening.add(stop);
  });
  rockWork.set(scene, (workerMs, uploadMs) => {
    work.rockWorkerMs += workerMs;
    work.rockUploadMs += uploadMs;
  });
  const shader = engine.onBeforeShaderCompilationObservable.add(() => {
    shaderAt = performance.now();
    work.shaders++;
  });
  const compiled = engine.onAfterShaderCompilationObservable.add(() => {
    if (shaderAt !== undefined) work.shaderMs += performance.now() - shaderAt;
    shaderAt = undefined;
  });
  const decode = (ms: number) => {
    work.audioDecodeElapsedMs += ms;
  };
  audioDecodeWork.add(decode);
  return {
    samples,
    rows(name: string, rows: number, ms: number) {
      const table = (work.tables[scenery.has(name) ? name : "other"] ??= {
        rows: 0,
        ms: 0,
      });
      table.rows += rows;
      table.ms += ms;
    },
    get armed() {
      return start === undefined;
    },
    record(end: number, frame: Record<string, number>) {
      const phase = jumpPhase(db);
      const previous = work,
        bytes = heap(),
        last = previousHeap;
      work = counts();
      previousHeap = bytes;
      if (start === undefined && !phase) return;
      start ??= end - frame.frameMs!;
      if (!phase || phase.endsWith("-exit")) arrived ??= end;
      else arrived = undefined;
      samples.push({
        atMs: end - start,
        phase: phase ?? "after",
        ...frame,
        ...previous,
        heapDropBytes:
          last !== undefined && bytes !== undefined
            ? Math.max(0, last - bytes)
            : undefined,
      });
      return (
        (arrived !== undefined && end - arrived >= 5000) ||
        samples.length >= 36000
      );
    },
    dispose() {
      stopDraws?.();
      jumpWork.delete(scene);
      rockWork.delete(scene);
      engine.onBeforeTextureInitObservable.remove(loading);
      for (const stop of listening) stop();
      listening.clear();
      audioDecodeWork.delete(decode);
      scene.onNewMeshAddedObservable.remove(added);
      scene.onMeshRemovedObservable.remove(removed);
      scene.onNewTextureAddedObservable.remove(texture);
      engine.onBeforeShaderCompilationObservable.remove(shader);
      engine.onAfterShaderCompilationObservable.remove(compiled);
    },
  };
}
