import { ENTRY_BEAM_MS } from "./entry-beam";
import { FIND_KEY, RECOMMENDATION_KEY } from "./quality-presets";
import { deviceQuality } from "./render-quality";
import type {
  CharacterStage,
  StageCharacter,
  StageOptions,
  StageStatus,
} from "./character-stage";
import type {
  ActorStatus,
  StageWorkerIn,
  StageWorkerOut,
} from "./character-stage.worker";

export type WorkerStageHandle = Pick<
  CharacterStage,
  | "canvas"
  | "offscreen"
  | "qualityStatus"
  | "status"
  | "error"
  | "stats"
  | "setCharacters"
  | "characterStatus"
  | "characterError"
  | "retry"
  | "depart"
  | "cancelDeparture"
  | "setBusy"
  | "portrait"
  | "start"
  | "stop"
  | "dispose"
>;

export type WorkerStageOptions = Pick<
  StageOptions,
  | "layout"
  | "onInvalidate"
  | "reducedMotion"
  | "adaptive"
  | "maxPixels"
  | "measure"
> & {
  /** Called if the worker fails before becoming ready so the host can fall back. */
  onWorkerFailure?: (reason: string) => void;
};

export function supportsOffscreenCharacterStage(): boolean {
  return (
    typeof Worker === "function" &&
    typeof HTMLCanvasElement !== "undefined" &&
    typeof HTMLCanvasElement.prototype.transferControlToOffscreen === "function"
  );
}

function snapshotMeasureStorage(
  storage: Storage | undefined,
): Record<string, string | null> | undefined {
  if (!storage) return undefined;
  try {
    return {
      [RECOMMENDATION_KEY]: storage.getItem(RECOMMENDATION_KEY),
      [FIND_KEY]: storage.getItem(FIND_KEY),
      "sidereal.graphics.modest": storage.getItem("sidereal.graphics.modest"),
    };
  } catch {
    return undefined;
  }
}

function paintPortraitCanvas(
  width: number,
  height: number,
  pixels: Uint8Array,
): HTMLCanvasElement | undefined {
  const target = document.createElement("canvas");
  target.width = width;
  target.height = height;
  const ctx = target.getContext("2d");
  if (!ctx) return undefined;
  const image = ctx.createImageData(width, height);
  const row = width * 4;
  for (let y = 0; y < height; y++) {
    image.data.set(
      pixels.subarray((height - 1 - y) * row, (height - y) * row),
      y * row,
    );
  }
  ctx.putImageData(image, 0, 0);
  return target;
}

/** Runs the 3D character stage and departure beam in a dedicated Web Worker
 * backed by OffscreenCanvas so main-thread world loading cannot stall the beam. */
export function createWorkerCharacterStage({
  layout,
  onInvalidate,
  reducedMotion = () => false,
  adaptive = true,
  maxPixels,
  measure,
  onWorkerFailure,
}: WorkerStageOptions): WorkerStageHandle {
  const canvas = document.createElement("canvas");
  const offscreen = canvas.transferControlToOffscreen();
  const worker = new Worker(
    new URL("./character-stage.worker.ts", import.meta.url),
    { type: "module" },
  );
  const coarse =
    typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

  let disposed = false;
  let status: StageStatus = "loading";
  let error: string | undefined;
  let qualityStatus: string | undefined;
  let stats = {
    frames: 0,
    quality: 1,
    width: 0,
    height: 0,
    characters: 0,
    meshes: 0,
    materials: 0,
    textures: 0,
    geometries: 0,
    skeletons: 0,
  };
  const actorStates = new Map<
    string,
    { status: ActorStatus; error?: string }
  >();
  const portraits = new Map<string, HTMLCanvasElement>();
  let releaseTimer: ReturnType<typeof setTimeout> | undefined;

  const post = (msg: StageWorkerIn, transfer?: Transferable[]) => {
    if (disposed) return;
    worker.postMessage(msg, transfer ?? []);
  };

  const readEnv = () => ({
    w: Math.max(
      1,
      canvas.clientWidth || globalThis.innerWidth || layout.viewport.w,
    ),
    h: Math.max(
      1,
      canvas.clientHeight || globalThis.innerHeight || layout.viewport.h,
    ),
    dpr: globalThis.devicePixelRatio || 1,
    hidden: typeof document !== "undefined" && document.hidden,
    reduced: reducedMotion(),
  });

  const syncEnv = () => {
    post({ type: "env", ...readEnv() });
  };

  const onResize = () => syncEnv();
  const onVisibility = () => syncEnv();
  if (typeof window !== "undefined")
    window.addEventListener("resize", onResize);
  if (typeof document !== "undefined")
    document.addEventListener("visibilitychange", onVisibility);
  const resizeObserver =
    typeof ResizeObserver === "function"
      ? new ResizeObserver(onResize)
      : undefined;
  resizeObserver?.observe(canvas);

  const fail = (reason: string) => {
    if (disposed) return;
    const wasLoading = status === "loading";
    status = "error";
    error = reason;
    onInvalidate?.();
    if (wasLoading) onWorkerFailure?.(reason);
  };

  worker.onmessage = ({ data }: MessageEvent<StageWorkerOut>) => {
    if (data.type === "released") {
      clearTimeout(releaseTimer);
      worker.terminate();
      return;
    }
    if (disposed) return;
    if (data.type === "fatal") {
      fail(data.error);
      return;
    }
    if (data.type === "storage") {
      try {
        if (data.op === "set") measure?.setItem(data.key, data.value);
        else measure?.removeItem(data.key);
      } catch {
        /* Storage unavailable. */
      }
      return;
    }
    if (data.type === "portrait") {
      const painted = paintPortraitCanvas(data.width, data.height, data.pixels);
      if (painted) {
        portraits.set(data.id, painted);
        onInvalidate?.();
      }
      return;
    }
    if (data.type === "state") {
      status = data.status;
      error = data.error;
      qualityStatus = data.qualityStatus;
      stats = data.stats;
      const keep = new Set<string>();
      for (const [id, st, err] of data.actors) {
        keep.add(id);
        actorStates.set(id, { status: st, error: err });
      }
      for (const id of actorStates.keys()) {
        if (!keep.has(id)) {
          actorStates.delete(id);
          portraits.delete(id);
        }
      }
      onInvalidate?.();
    }
  };

  worker.onerror = (event) => {
    fail(event.message || "Character stage worker failed");
  };

  post(
    {
      type: "init",
      canvas: offscreen,
      coarse,
      adaptive,
      maxPixels,
      quality: deviceQuality(),
      storage: snapshotMeasureStorage(measure),
      env: readEnv(),
    },
    [offscreen],
  );

  const stopLayout = layout.onCommand((cmd) => {
    post({ type: "layout", cmd });
  });

  function finishDispose() {
    worker.postMessage({ type: "dispose" } satisfies StageWorkerIn);
    releaseTimer = setTimeout(() => worker.terminate(), 3000);
  }

  return {
    canvas,
    offscreen: true,
    get qualityStatus() {
      return qualityStatus;
    },
    get status(): StageStatus {
      return disposed ? "disposed" : status;
    },
    get error() {
      return error;
    },
    get stats() {
      return stats;
    },
    setCharacters(list: readonly StageCharacter[]) {
      if (disposed) return;
      for (const entry of list) {
        if (!actorStates.has(entry.id))
          actorStates.set(entry.id, { status: "loading" });
      }
      for (const id of actorStates.keys()) {
        if (!list.some((entry) => entry.id === id)) {
          actorStates.delete(id);
          portraits.delete(id);
        }
      }
      post({ type: "characters", list });
    },
    characterStatus(id: string) {
      return actorStates.get(id)?.status ?? "loading";
    },
    characterError(id: string) {
      return actorStates.get(id)?.error;
    },
    retry(id: string) {
      if (disposed) return;
      actorStates.set(id, { status: "loading" });
      post({ type: "retry", id });
    },
    depart(id: string) {
      if (
        disposed ||
        status !== "ready" ||
        actorStates.get(id)?.status !== "ready" ||
        reducedMotion()
      )
        return 0;
      syncEnv();
      post({
        type: "depart",
        id,
        epochMs: performance.timeOrigin + performance.now(),
      });
      return ENTRY_BEAM_MS;
    },
    cancelDeparture(reverse = false) {
      if (disposed) return;
      syncEnv();
      post({ type: "cancelDeparture", reverse });
    },
    setBusy(value: boolean) {
      post({ type: "busy", value });
    },
    portrait(id: string) {
      return portraits.get(id);
    },
    start() {
      if (disposed) return;
      syncEnv();
      post({ type: "start" });
    },
    stop() {
      if (disposed) return;
      post({ type: "stop" });
    },
    dispose(moving?: () => boolean) {
      if (disposed) return;
      disposed = true;
      stopLayout();
      resizeObserver?.disconnect();
      if (typeof window !== "undefined")
        window.removeEventListener("resize", onResize);
      if (typeof document !== "undefined")
        document.removeEventListener("visibilitychange", onVisibility);
      canvas.remove();
      if (!moving) {
        finishDispose();
        return;
      }
      const check = () => {
        if (moving() && !document.hidden) setTimeout(schedule, 250);
        else finishDispose();
      };
      const schedule = () => {
        if (typeof requestIdleCallback === "function")
          requestIdleCallback(check, { timeout: 1000 });
        else check();
      };
      setTimeout(schedule, 50);
    },
  };
}
