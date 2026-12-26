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
  function reset() {
    generation++;
    detach?.();
    detach = undefined;
    pending = undefined;
    remaining = 0;
    status = "";
  }
  async function copy(json: string) {
    const id = generation;
    status = "Copying…";
    try {
      await navigator.clipboard.writeText(json);
      if (id === generation) {
        status = "Copied 300 frames";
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
      return remaining > 0;
    },
    app(ms: number) {
      current.appMs += ms;
      current.appRenders++;
    },
    label: () =>
      remaining
        ? `Recording · ${remaining} left`
        : status || "Copy frame report",
    start(scene: Scene, connection: DbConnection, allowed: () => boolean) {
      if (!allowed() || scene.isDisposed || remaining || status === "Copying…")
        return false;
      if (pending) {
        void copy(pending);
        return false;
      }
      reset();
      const engine = scene.getEngine();
      const columns: Record<string, number[]> = { cardMs: [] };
      let last: number | undefined,
        previous: InterfaceWork | undefined,
        gpuCount = 0;
      const stopRows = observeRowWork(
        connection,
        getSharedWorldBinding(connection)?.store,
        (rows, ms, storeMs, updates) => {
          current.rows += rows;
          current.netMs += ms;
          current.storesMs += storeMs;
          current.storeUpdates += updates;
        },
      );
      const disposed = scene.onDisposeObservable.add(reset);
      document.addEventListener("visibilitychange", reset);
      detach = () => {
        stopRows();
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
          const delta = (key: keyof InterfaceWork) =>
            Math.max(0, (hud?.[key] ?? 0) - (previous?.[key] ?? 0));
          const hudMs = delta("paintMs");
          const frame = {
            ...current,
            frameMs,
            hudMs,
            uploadBytes: delta("uploadedBytes"),
            panelPaints: delta("repaints"),
            markPaints: delta("markPaints"),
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
          for (const [key, value] of Object.entries(frame))
            (columns[key] ??= []).push(value);
          if (
            counter &&
            counter.count > gpuCount &&
            Number.isFinite(counter.current) &&
            counter.current > 0
          )
            columns.cardMs!.push(counter.current / 1e6);
          remaining--;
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
            frames: length,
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
