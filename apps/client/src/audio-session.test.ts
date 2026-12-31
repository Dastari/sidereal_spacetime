import { afterEach, expect, it, vi } from "vitest";
import musicCatalogue from "@sidereal/render/music-catalogue.json";
import { createEntryAudio, defaults } from "./audio-session";
import { createGameAudio } from "./game-audio";

function fakeBrowser({
  initialState = "running",
  allowAutoplay = initialState === "running",
  saved = {},
}: {
  initialState?: "running" | "suspended";
  allowAutoplay?: boolean;
  saved?: Record<string, string>;
} = {}) {
  const fetched: string[] = [];
  const contexts: FakeContext[] = [];
  const startedSources: {
    buffer?: { url?: string };
    stop: ReturnType<typeof vi.fn>;
  }[] = [];
  const storage = new Map<string, string>(Object.entries(saved));

  const param = () => ({
    value: 1,
    setTargetAtTime: vi.fn(),
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    cancelScheduledValues: vi.fn(),
  });

  const makeNode = () => {
    const n: Record<string, unknown> = {
      numberOfInputs: 1,
      outputs: [] as unknown[],
    };
    for (const k of [
      "gain",
      "frequency",
      "Q",
      "pan",
      "delayTime",
      "detune",
      "playbackRate",
      "threshold",
      "knee",
      "ratio",
      "attack",
      "release",
    ])
      n[k] = param();
    n.connect = vi.fn((out: unknown) => {
      (n.outputs as unknown[]).push(out);
      return out;
    });
    n.disconnect = vi.fn(() => {
      (n.outputs as unknown[]).length = 0;
    });
    n.setPeriodicWave = vi.fn();
    n.stop = vi.fn();
    n.start = vi.fn(() => {
      if (n.buffer)
        startedSources.push(
          n as unknown as {
            buffer?: { url?: string };
            stop: ReturnType<typeof vi.fn>;
          },
        );
    });
    return n;
  };

  class FakeContext extends EventTarget {
    state: "running" | "suspended" | "closed" = initialState;
    currentTime = 0;
    sampleRate = 48000;
    destination = Object.assign(makeNode(), {
      maxChannelCount: 2,
      channelCount: 2,
    });
    resumeCalls = 0;
    suspendCalls = 0;
    closeCalls = 0;
    constructor() {
      super();
      contexts.push(this);
    }
    createGain = makeNode;
    createOscillator = makeNode;
    createBiquadFilter = makeNode;
    createBufferSource = makeNode;
    createStereoPanner = makeNode;
    createDelay = makeNode;
    createDynamicsCompressor = makeNode;
    createWaveShaper = makeNode;
    createPeriodicWave = vi.fn();
    createBuffer(channels: number, length: number, sampleRate: number) {
      const data = Array.from(
        { length: channels },
        () => new Float32Array(length),
      );
      return {
        length,
        sampleRate,
        numberOfChannels: channels,
        getChannelData: (c: number) => data[c],
      };
    }
    decodeAudioData = async (bytes: ArrayBuffer) => ({
      url: new TextDecoder().decode(bytes),
      duration: 1,
      length: 48000,
      numberOfChannels: 1,
    });
    resume = vi.fn(async () => {
      this.resumeCalls++;
      if (allowAutoplay) {
        this.state = "running";
        this.dispatchEvent(new Event("statechange"));
      }
    });
    suspend = vi.fn(async () => {
      this.suspendCalls++;
      this.state = "suspended";
      this.dispatchEvent(new Event("statechange"));
    });
    close = vi.fn(async () => {
      this.closeCalls++;
      this.state = "closed";
    });
  }

  const doc = Object.assign(new EventTarget(), { hidden: false });
  const win = new EventTarget();
  const localStorageStub = {
    getItem: vi.fn((k: string) => storage.get(k) ?? null),
    setItem: vi.fn((k: string, v: string) => {
      storage.set(k, v);
    }),
    removeItem: vi.fn((k: string) => {
      storage.delete(k);
    }),
  };

  vi.stubGlobal("AudioContext", FakeContext);
  vi.stubGlobal("document", doc);
  vi.stubGlobal("window", win);
  vi.stubGlobal("localStorage", localStorageStub);
  vi.stubGlobal("fetch", async (url: string) => {
    fetched.push(url);
    return new Response(new TextEncoder().encode(url), { status: 200 });
  });

  return {
    fetched,
    contexts,
    startedSources,
    storage,
    doc,
    win,
    allowResume() {
      allowAutoplay = true;
    },
  };
}

// The release may replace the title score while keeping the same entry flow.
function expectTitleRequest(fetched: string[]) {
  const themes = musicCatalogue.filter((track) => track.tag === "Main theme");
  expect(themes).toHaveLength(1);
  expect(fetched).toContain(`/music/${themes[0]!.score}`);
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("starts first-landing intro playback after 300 ms when autoplay is permitted", async () => {
  vi.useFakeTimers();
  const env = fakeBrowser({ initialState: "running" });
  const loadEntrySound = vi.fn(() => import("@sidereal/render/entry-sound"));
  const session = createEntryAudio({ loadEntrySound });
  const remove = session.install();
  try {
    expect(env.contexts).toHaveLength(0);
    expect(loadEntrySound).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(300);
    expect(env.contexts).toHaveLength(1);
    expect(loadEntrySound).toHaveBeenCalledOnce();

    await vi.waitFor(() => expectTitleRequest(env.fetched));
  } finally {
    remove();
  }
  expect(env.contexts[0]!.closeCalls).toBe(1);
});

it("recovers from blocked autoplay on first pointer or key gesture without eager loading", async () => {
  vi.useFakeTimers();
  const env = fakeBrowser({ initialState: "suspended", allowAutoplay: false });
  const loadEntrySound = vi.fn(() => import("@sidereal/render/entry-sound"));
  const session = createEntryAudio({ loadEntrySound });
  const remove = session.install();
  try {
    await vi.advanceTimersByTimeAsync(300);
    expect(env.contexts).toHaveLength(1);
    expect(env.contexts[0]!.state).toBe("suspended");
    // While autoplay is blocked, do not load entry audio or fetch music yet.
    expect(loadEntrySound).not.toHaveBeenCalled();
    expect(env.fetched).toHaveLength(0);

    // Held-key repeats do not spam resume/wake on every repeat event.
    const repeatEvent = Object.assign(new Event("keydown"), { repeat: true });
    const beforeRepeats = env.contexts[0]!.resumeCalls;
    env.win.dispatchEvent(repeatEvent);
    expect(env.contexts[0]!.resumeCalls).toBe(beforeRepeats);

    // User gesture synchronously calls ctx.resume() and starts intro playback.
    env.allowResume();
    env.win.dispatchEvent(new Event("keydown"));
    expect(env.contexts[0]!.resumeCalls).toBeGreaterThanOrEqual(2);
    expect(loadEntrySound).toHaveBeenCalledOnce();

    await vi.waitFor(() => expectTitleRequest(env.fetched));
  } finally {
    remove();
  }
});

it("persists sound settings on entry pages and plays confirm on unmute without world audio", async () => {
  const env = fakeBrowser({
    initialState: "running",
    saved: {
      "sidereal.audio.v1": JSON.stringify({
        ...defaults,
        muted: true,
        music: 0.4,
      }),
      "sidereal.talk-music.v1": "on",
    },
  });
  const session = createEntryAudio();
  const remove = session.install();
  try {
    expect(session.mix()).toMatchObject({ muted: true, music: 0.4 });
    expect(session.talkMusicAllowed()).toBe(true);
    expect(env.contexts).toHaveLength(0);

    // Unmuting wakes the entry session, persists preferences, and confirms via UI bus.
    session.set({ muted: false, music: 0.65 });
    expect(session.mix()).toMatchObject({ muted: false, music: 0.65 });
    expect(JSON.parse(env.storage.get("sidereal.audio.v1")!)).toMatchObject({
      muted: false,
      music: 0.65,
    });
    expect(env.contexts).toHaveLength(1);

    await vi.waitFor(() =>
      expect(
        env.startedSources.some(
          (s) => s.buffer?.url === "/audio/ship/r002/confirm.opus",
        ),
      ).toBe(true),
    );

    // Visibility hide suspends and show resumes.
    env.doc.hidden = true;
    env.doc.dispatchEvent(new Event("visibilitychange"));
    expect(env.contexts[0]!.suspendCalls).toBe(1);
    env.doc.hidden = false;
    env.doc.dispatchEvent(new Event("visibilitychange"));
    expect(env.contexts[0]!.resumeCalls).toBeGreaterThanOrEqual(1);
  } finally {
    remove();
  }
});

it("hands over the live AudioContext and playing intro bed seamlessly to world audio", async () => {
  const env = fakeBrowser({ initialState: "running" });
  const disposeBeds = vi.fn();
  const updateBeds = vi.fn();
  const enableBeds = vi.fn();
  const fakeBeds = {
    update: updateBeds,
    enable: enableBeds,
    playMusic: vi.fn(() => true),
    stopMusic: vi.fn(),
    talkMusic: vi.fn(),
    combat: vi.fn(),
    duck: vi.fn(),
    dispose: disposeBeds,
  };
  const takeBeds = vi.fn(() => fakeBeds);
  const disposeEntry = vi.fn();
  const loadEntrySound = vi.fn(async () => ({
    createEntrySound: () => ({
      play: vi.fn(),
      enableMusic: enableBeds,
      takeBeds,
      dispose: disposeEntry,
    }),
  })) as unknown as NonNullable<
    Parameters<typeof createEntryAudio>[0]
  >["loadEntrySound"];

  const session = createEntryAudio({ loadEntrySound });
  const remove = session.install();
  try {
    env.win.dispatchEvent(new Event("pointerdown"));
    await vi.waitFor(() => expect(enableBeds).toHaveBeenCalledWith(true));
    const ctx = env.contexts[0]!;
    expect(env.contexts).toHaveLength(1);

    // World audio loads and attaches to the same session.
    const audio = createGameAudio(session);
    expect(env.contexts).toHaveLength(1);
    expect(ctx.closeCalls).toBe(0);
    expect(takeBeds).toHaveBeenCalledOnce();
    expect(disposeEntry).toHaveBeenCalledOnce();
    // Playing intro bed was transferred, NOT disposed or restarted.
    expect(disposeBeds).not.toHaveBeenCalled();
    expect(updateBeds).toHaveBeenCalledWith(
      expect.objectContaining({ scene: "menu" }),
    );

    // Entering world and training updates the handed-over bed without recreating AudioContext.
    audio.update({
      scene: "deck",
      musicZone: "station",
      powered: true,
      thrust: 0,
      speed: 0,
      cruise: false,
    });
    expect(updateBeds).toHaveBeenLastCalledWith(
      expect.objectContaining({ scene: "deck", musicZone: "station" }),
    );

    audio.update({
      scene: "training",
      powered: true,
      thrust: 0,
      speed: 0,
      cruise: false,
    });
    expect(updateBeds).toHaveBeenLastCalledWith(
      expect.objectContaining({ scene: "training" }),
    );
    expect(env.contexts).toHaveLength(1);
  } finally {
    remove();
  }
  expect(disposeBeds).toHaveBeenCalledOnce();
  expect(env.contexts[0]!.closeCalls).toBe(1);
});

it("ignores an in-flight entry-sound load if world audio attaches first", async () => {
  const env = fakeBrowser({ initialState: "running" });
  const createEntrySound = vi.fn();
  let resolveEntry!: (mod: {
    createEntrySound: typeof createEntrySound;
  }) => void;
  const loadEntrySound = vi.fn(
    () =>
      new Promise<{ createEntrySound: typeof createEntrySound }>((resolve) => {
        resolveEntry = resolve;
      }),
  ) as unknown as NonNullable<
    Parameters<typeof createEntryAudio>[0]
  >["loadEntrySound"];

  const session = createEntryAudio({ loadEntrySound });
  const remove = session.install();
  try {
    env.win.dispatchEvent(new Event("pointerdown"));
    expect(loadEntrySound).toHaveBeenCalledOnce();

    // World attaches before entry-sound finishes loading.
    const audio = createGameAudio(session);
    audio.update({
      scene: "training",
      powered: true,
      thrust: 0,
      speed: 0,
      cruise: false,
    });

    resolveEntry({ createEntrySound });
    await Promise.resolve();
    await Promise.resolve();

    expect(createEntrySound).not.toHaveBeenCalled();
    expect(env.contexts).toHaveLength(1);
  } finally {
    remove();
  }
});
