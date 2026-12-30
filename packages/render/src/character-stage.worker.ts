import {
  createCharacterStage,
  type StageCharacter,
  type StageStatus,
} from "./character-stage";
import {
  createStageLayout,
  type StageLayoutCommand,
} from "./character-stage-layout";
import type { RenderQuality } from "./quality-presets";

export type StageWorkerIn =
  | {
      type: "init";
      canvas: OffscreenCanvas;
      coarse: boolean;
      adaptive: boolean;
      maxPixels?: number;
      quality: Readonly<RenderQuality>;
      storage?: Record<string, string | null>;
      env: {
        w: number;
        h: number;
        dpr: number;
        hidden: boolean;
        reduced: boolean;
      };
    }
  | { type: "layout"; cmd: StageLayoutCommand }
  | {
      type: "env";
      w: number;
      h: number;
      dpr: number;
      hidden: boolean;
      reduced: boolean;
    }
  | { type: "characters"; list: readonly StageCharacter[] }
  | { type: "depart"; id: string; epochMs: number }
  | { type: "cancelDeparture"; reverse: boolean }
  | { type: "busy"; value: boolean }
  | { type: "retry"; id: string }
  | { type: "start" }
  | { type: "stop" }
  | { type: "dispose" };

export type ActorStatus = "loading" | "ready" | "error";

export type StageWorkerOut =
  | {
      type: "state";
      status: StageStatus;
      error?: string;
      qualityStatus?: string;
      actors: readonly (readonly [string, ActorStatus, string | undefined])[];
      stats: {
        frames: number;
        quality: number;
        width: number;
        height: number;
        characters: number;
        meshes: number;
        materials: number;
        textures: number;
        geometries: number;
        skeletons: number;
      };
    }
  | {
      type: "portrait";
      id: string;
      width: number;
      height: number;
      pixels: Uint8Array;
    }
  | { type: "storage"; op: "set"; key: string; value: string }
  | { type: "storage"; op: "remove"; key: string }
  | { type: "released" }
  | { type: "fatal"; error: string };

const workerScope = self as unknown as {
  postMessage(msg: StageWorkerOut, transfer?: Transferable[]): void;
  close(): void;
};
const post = (msg: StageWorkerOut, transfer?: Transferable[]) => {
  workerScope.postMessage(msg, transfer ?? []);
};

let stage: ReturnType<typeof createCharacterStage> | undefined;
const layout = createStageLayout();
const env = { w: 1280, h: 720, dpr: 1, hidden: false, reduced: false };
let knownIds: string[] = [];
let stateQueued = false;

function pushState() {
  if (!stage) return;
  const actors = knownIds.map(
    (id) =>
      [id, stage!.characterStatus(id), stage!.characterError(id)] as const,
  );
  post({
    type: "state",
    status: stage.status,
    error: stage.error,
    qualityStatus: stage.qualityStatus,
    actors,
    stats: stage.stats,
  });
}

function scheduleState() {
  if (stateQueued) return;
  stateQueued = true;
  queueMicrotask(() => {
    stateQueued = false;
    pushState();
  });
}

function makeStorageShim(initial: Record<string, string | null>): Storage {
  const map = new Map<string, string>();
  for (const [k, v] of Object.entries(initial)) {
    if (v !== null) map.set(k, v);
  }
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
      post({ type: "storage", op: "remove", key });
    },
    setItem(key: string, value: string) {
      map.set(key, value);
      post({ type: "storage", op: "set", key, value });
    },
  };
}

function applyLayout(cmd: StageLayoutCommand) {
  if (cmd.type === "arrange") layout.arrange(cmd.next);
  else if (cmd.type === "aim") layout.aim(cmd.size, cmd.next, cmd.framing);
  else if (cmd.type === "turn") layout.turn(cmd.id, cmd.delta);
  else if (cmd.type === "resetTurn") layout.resetTurn(cmd.id);
}

self.onmessage = ({ data }: MessageEvent<StageWorkerIn>) => {
  if (data.type === "init") {
    Object.assign(env, data.env);
    try {
      stage = createCharacterStage({
        layout,
        canvas: data.canvas,
        coarse: data.coarse,
        adaptive: data.adaptive,
        maxPixels: data.maxPixels,
        quality: data.quality,
        measure: data.storage ? makeStorageShim(data.storage) : undefined,
        clientSize: () => ({ w: env.w, h: env.h, dpr: env.dpr }),
        hidden: () => env.hidden,
        reducedMotion: () => env.reduced,
        onInvalidate: scheduleState,
        onPortraitPixels(id, width, height, pixels) {
          post({ type: "portrait", id, width, height, pixels }, [
            pixels.buffer,
          ]);
          scheduleState();
        },
        onReleased() {
          post({ type: "released" });
          self.close();
        },
        onFrame(frames) {
          if (frames <= 12) scheduleState();
        },
      });
      pushState();
    } catch (error) {
      post({
        type: "fatal",
        error: error instanceof Error ? error.message : String(error),
      });
      self.close();
    }
    return;
  }
  if (data.type === "layout") {
    applyLayout(data.cmd);
    return;
  }
  if (data.type === "env") {
    Object.assign(env, data);
    return;
  }
  if (!stage) return;
  if (data.type === "characters") {
    knownIds = data.list.map((c) => c.id);
    stage.setCharacters(data.list);
    scheduleState();
  } else if (data.type === "depart") {
    const localStart = Math.max(0, data.epochMs - performance.timeOrigin);
    stage.depart(data.id, localStart);
    scheduleState();
  } else if (data.type === "cancelDeparture") {
    stage.cancelDeparture(data.reverse);
    scheduleState();
  } else if (data.type === "busy") {
    stage.setBusy(data.value);
  } else if (data.type === "retry") {
    stage.retry(data.id);
    scheduleState();
  } else if (data.type === "start") {
    stage.start();
    scheduleState();
  } else if (data.type === "stop") {
    stage.stop();
  } else if (data.type === "dispose") {
    const closing = stage;
    stage = undefined;
    closing.dispose();
  }
};
