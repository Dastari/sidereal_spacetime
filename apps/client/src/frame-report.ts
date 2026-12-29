import type { ObserveGap } from "@sidereal/render/diagnostics";
import { jumpProfile } from "./jump-profile";
import type { Scene } from "@babylonjs/core/scene";
import {
  getSharedWorldBinding,
  observeRowWork,
  type DbConnection,
} from "@sidereal/net";
import {
  frameWork,
  interfaceWork,
  type InterfaceWork,
} from "@sidereal/render/interface-work";

const length = 300;
const empty = () => ({
  rows: 0,
  netMs: 0,
  storeUpdates: 0,
  storesMs: 0,
  appRenders: 0,
  appMs: 0,
});
const round = (n: number) => Math.round(n * 1000) / 1000;

function stats(values: number[]) {
  const sorted = values.sort((a, b) => a - b);
  const n = sorted.length;
  if (!n) return null;
  return {
    samples: n,
    mean: round(sorted.reduce((a, b) => a + b, 0) / n),
    median: round(
      (sorted[Math.floor((n - 1) / 2)]! + sorted[Math.floor(n / 2)]!) / 2,
    ),
    max: round(sorted[n - 1]!),
    p99: round(sorted[Math.ceil(n * 0.99) - 1]!),
    p95: round(sorted[Math.ceil(n * 0.95) - 1]!),
  };
}

/** Only whitelisted numbers cross the clipboard boundary. No raw diagnostic
 * snapshots, row data, coordinates, URLs, timestamps or adapter strings. */
export function createFrameReport() {
  let current = empty(),
    remaining = 0;
  let detach: (() => void) | undefined;
  let pending: string | undefined;
  let status = "";
  let generation = 0;
  let jump: ReturnType<typeof jumpProfile> | undefined;
  // The admin report and F3 can overlap. Install one SDK observer until
  // both have stopped, so that restoring one never leaves a stale wrapper.
  let gap: Parameters<ObserveGap>[0] | undefined;
  let stopRows: (() => void) | undefined;
  function listen(connection: DbConnection) {
    stopRows ??= observeRowWork(
      connection,
      getSharedWorldBinding(connection)?.store,
      (rows, ms, storeMs, updates) => {
        if (remaining) {
          current.rows += rows;
          current.netMs += ms;
          current.storesMs += storeMs;
          current.storeUpdates += updates;
        }
        gap?.({ gapRows: rows, gapNetMs: ms, gapStoresMs: storeMs });
      },
      (...args) => {
        if (remaining) jump?.rows(...args);
      },
    );
  }
  function unlisten() {
    if (gap || remaining) return;
    stopRows?.();
    stopRows = undefined;
  }
  function reset() {
    generation++;
    detach?.();
    detach = undefined;
    jump = undefined;
    pending = undefined;
    remaining = 0;
    status = "";
    unlisten();
  }
  async function copy(json: string) {
    const id = generation;
    status = "Copying…";
    try {
      await navigator.clipboard.writeText(json);
      if (id === generation) {
        status = jump ? "Copied jump report" : "Copied 300 frames";
        pending = undefined;
      }
    } catch {
      // Some browsers require another user gesture after a long capture.
      if (id === generation) {
        status = "Copy ready report";
        pending = json;
      }
    }
  }
  return {
    reset,
    get active() {
      return remaining > 0 || !!gap;
    },
    observe(connection: DbConnection): ObserveGap {
      return (add) => {
        gap = add;
        listen(connection);
        return () => {
          if (gap === add) gap = undefined;
          unlisten();
        };
      };
    },
    get gap() {
      return gap;
    },
    app(ms: number) {
      gap?.({ gapAppMs: ms });
      current.appMs += ms;
      current.appRenders++;
    },
    jumpLabel: () =>
      jump && remaining
        ? jump.armed
          ? "Cancel · waiting for jump"
          : "Cancel · recording jump"
        : "Record next jump or supercruise",
    label: () =>
      remaining && jump
        ? "Jump profile active"
        : remaining
          ? `Recording · ${remaining} left`
          : status || "Copy frame report",
    start(
      scene: Scene,
      connection: DbConnection,
      allowed: () => boolean,
      travel = false,
    ) {
      if (travel && jump && remaining) {
        reset();
        return false;
      }
      if (!allowed() || scene.isDisposed || remaining || status === "Copying…")
        return false;
      if (pending) {
        void copy(pending);
        return false;
      }
      reset();
      current = empty();
      const engine = scene.getEngine();
      if (travel) jump = jumpProfile(scene, connection.db);
      const columns: Record<string, number[]> = { cardMs: [] };
      let last: number | undefined,
        previous: InterfaceWork | undefined,
        gpuCount = 0;
      listen(connection);
      const disposed = scene.onDisposeObservable.add(reset);
      document.addEventListener("visibilitychange", reset);
      detach = () => {
        unlisten();
        jump?.dispose();
        frameWork.delete(scene);
        scene.onDisposeObservable.remove(disposed);
        document.removeEventListener("visibilitychange", reset);
      };
      remaining = length;
      frameWork.set(scene, (end, worldMs, interpolationMs, drawMs) => {
        if (!allowed()) return reset();
        const hud = interfaceWork.get(scene)?.();
        const counter = engine.getCaps().timerQuery
          ? engine.getGPUFrameTimeCounter?.()
          : undefined;
        // Discard the panel-closing frame. GPU replies are asynchronous, so
        // report only new samples as a separate series, never as CPU time.
        if (last !== undefined) {
          const frameMs = end - last;
          const delta = (key: Exclude<keyof InterfaceWork, "causes">) =>
            Math.max(0, (hud?.[key] ?? 0) - (previous?.[key] ?? 0));
          const hudMs = delta("paintMs");
          const frame = {
            ...current,
            frameMs,
            hudMs,
            uploadBytes: delta("uploadedBytes"),
            panelPaints: delta("repaints"),
            markPaints: delta("markPaints"),
            partPaints: delta("pieces"),
            panelPixels: delta("panelPixels"),
            markPixels: delta("markPixels"),
            interpolationMs,
            sceneMs: Math.max(0, worldMs - interpolationMs - drawMs),
            renderMs: Math.max(0, drawMs - hudMs),
            waitMs: Math.max(
              0,
              frameMs -
                worldMs -
                current.netMs -
                current.storesMs -
                current.appMs,
            ),
          };
          const cardMs =
            counter &&
            counter.count > gpuCount &&
            Number.isFinite(counter.current) &&
            counter.current > 0
              ? counter.current / 1e6
              : undefined;
          const done = jump?.record(
            end,
            cardMs === undefined ? frame : { ...frame, cardMs },
          );
          if (!jump || done !== undefined) {
            for (const [key, value] of Object.entries(frame))
              (columns[key] ??= []).push(value);
            if (cardMs !== undefined) columns.cardMs!.push(cardMs);
            if (jump) remaining = done ? 0 : 1;
            else remaining--;
          }
        }
        current = empty();
        previous = hud;
        last = end;
        gpuCount = counter?.count ?? 0;
        if (remaining) return;
        detach?.();
        detach = undefined;
        void copy(
          JSON.stringify({
            version: 1,
            frames: jump?.samples.length ?? length,
            ...(jump
              ? {
                  jump: jump.samples,
                  timing:
                    "Completed frames. Scopes overlap scene and render. Card samples are asynchronous. Audio and texture load times include asynchronous waits. Heap drops hint at GC, whose duration browsers do not expose.",
                }
              : {}),
            backend: engine.isWebGPU ? "webgpu" : "webgl",
            width: engine.getRenderWidth(),
            height: engine.getRenderHeight(),
            waitIncludes: "pacing and unmeasured work",
            ...Object.fromEntries(
              Object.entries(columns).map(([key, values]) => [
                key,
                stats(values),
              ]),
            ),
          }),
        );
      });
      return true;
    },
  };
}
