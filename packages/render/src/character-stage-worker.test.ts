import { afterEach, describe, expect, it, vi } from "vitest";
import { createStageLayout } from "./character-stage-layout";
import { ENTRY_BEAM_MS } from "./entry-beam";
import { createWorkerCharacterStage } from "./character-stage-worker";
import type { StageWorkerIn, StageWorkerOut } from "./character-stage.worker";

describe("createWorkerCharacterStage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("transfers OffscreenCanvas, mirrors layout and portraits, and supports depart/cancel/fallback", () => {
    const sent: StageWorkerIn[] = [];
    let workerInstance:
      | {
          onmessage: ((ev: MessageEvent<StageWorkerOut>) => void) | null;
          onerror: ((ev: ErrorEvent) => void) | null;
          terminate: ReturnType<typeof vi.fn>;
        }
      | undefined;

    class FakeWorker {
      onmessage: ((ev: MessageEvent<StageWorkerOut>) => void) | null = null;
      onerror: ((ev: ErrorEvent) => void) | null = null;
      terminate = vi.fn();
      constructor() {
        workerInstance = this;
      }
      postMessage(msg: StageWorkerIn) {
        sent.push(msg);
      }
    }

    const fakeCtx = {
      createImageData: (w: number, h: number) => ({
        width: w,
        height: h,
        data: new Uint8ClampedArray(w * h * 4),
      }),
      putImageData: vi.fn(),
    };
    const fakeOffscreen = { width: 1, height: 1 } as unknown as OffscreenCanvas;
    const makeCanvas = () =>
      ({
        style: {},
        clientWidth: 1280,
        clientHeight: 720,
        width: 0,
        height: 0,
        transferControlToOffscreen: () => fakeOffscreen,
        getContext: () => fakeCtx,
        remove: vi.fn(),
      }) as unknown as HTMLCanvasElement;

    vi.stubGlobal("Worker", FakeWorker);
    vi.stubGlobal("document", {
      hidden: false,
      createElement: () => makeCanvas(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    vi.stubGlobal("window", {
      innerWidth: 1280,
      innerHeight: 720,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });

    const storageMap = new Map<string, string>();
    const storage = {
      get length() {
        return storageMap.size;
      },
      clear: () => storageMap.clear(),
      getItem: (k: string) => storageMap.get(k) ?? null,
      key: () => null,
      removeItem: (k: string) => void storageMap.delete(k),
      setItem: (k: string, v: string) => void storageMap.set(k, v),
    } as Storage;

    const layout = createStageLayout();
    layout.arrange({ ids: ["c1"], selected: "c1" });
    const onInvalidate = vi.fn();
    const onWorkerFailure = vi.fn();

    const stage = createWorkerCharacterStage({
      layout,
      measure: storage,
      onInvalidate,
      onWorkerFailure,
    });
    expect(stage.offscreen).toBe(true);
    expect(sent[0]?.type).toBe("init");
    expect(
      sent.some((m) => m.type === "layout" && m.cmd.type === "arrange"),
    ).toBe(true);

    // Not ready yet: depart returns 0 synchronously.
    expect(stage.depart("c1")).toBe(0);

    // Worker reports ready + portrait pixels + storage recommendation.
    workerInstance!.onmessage!({
      data: {
        type: "state",
        status: "ready",
        actors: [["c1", "ready", undefined]],
        stats: {
          frames: 12,
          quality: 1,
          width: 1280,
          height: 720,
          characters: 1,
          meshes: 10,
          materials: 5,
          textures: 3,
          geometries: 4,
          skeletons: 1,
        },
      },
    } as unknown as MessageEvent<StageWorkerOut>);
    expect(stage.status).toBe("ready");
    expect(stage.characterStatus("c1")).toBe("ready");
    expect(stage.depart("c1")).toBe(ENTRY_BEAM_MS);
    expect(sent.some((m) => m.type === "depart" && m.id === "c1")).toBe(true);

    stage.cancelDeparture(true);
    expect(
      sent.some((m) => m.type === "cancelDeparture" && m.reverse === true),
    ).toBe(true);

    workerInstance!.onmessage!({
      data: {
        type: "portrait",
        id: "c1",
        width: 2,
        height: 2,
        pixels: new Uint8Array(16).fill(255),
      },
    } as unknown as MessageEvent<StageWorkerOut>);
    expect(stage.portrait("c1")).toBeDefined();
    expect(fakeCtx.putImageData).toHaveBeenCalledOnce();

    workerInstance!.onmessage!({
      data: {
        type: "storage",
        op: "set",
        key: "sidereal.graphics.modest",
        value: "no",
      },
    } as unknown as MessageEvent<StageWorkerOut>);
    expect(storageMap.get("sidereal.graphics.modest")).toBe("no");

    stage.dispose();
    expect(sent.some((m) => m.type === "dispose")).toBe(true);
    workerInstance!.onmessage!({
      data: { type: "released" },
    } as unknown as MessageEvent<StageWorkerOut>);
    expect(workerInstance!.terminate).toHaveBeenCalledOnce();
    expect(onWorkerFailure).not.toHaveBeenCalled();
  });

  it("triggers onWorkerFailure when the worker fails before becoming ready", () => {
    let workerInstance:
      | {
          onmessage: ((ev: MessageEvent<StageWorkerOut>) => void) | null;
          onerror: ((ev: ErrorEvent) => void) | null;
          terminate: ReturnType<typeof vi.fn>;
        }
      | undefined;

    class FakeWorker {
      onmessage: ((ev: MessageEvent<StageWorkerOut>) => void) | null = null;
      onerror: ((ev: ErrorEvent) => void) | null = null;
      terminate = vi.fn();
      constructor() {
        workerInstance = this;
      }
      postMessage() {}
    }

    vi.stubGlobal("Worker", FakeWorker);
    vi.stubGlobal("document", {
      hidden: false,
      createElement: () => ({
        style: {},
        clientWidth: 1280,
        clientHeight: 720,
        transferControlToOffscreen: () => ({}),
        remove: vi.fn(),
      }),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    vi.stubGlobal("window", {
      innerWidth: 1280,
      innerHeight: 720,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });

    const onWorkerFailure = vi.fn();
    const stage = createWorkerCharacterStage({
      layout: createStageLayout(),
      onWorkerFailure,
    });
    workerInstance!.onmessage!({
      data: { type: "fatal", error: "WebGL2 unavailable in worker" },
    } as unknown as MessageEvent<StageWorkerOut>);
    expect(stage.status).toBe("error");
    expect(onWorkerFailure).toHaveBeenCalledWith(
      "WebGL2 unavailable in worker",
    );
    stage.dispose();
  });
});
