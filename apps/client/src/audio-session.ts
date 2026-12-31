import { createMixer, type Mixer } from "@sidereal/render/audio-mixer";
import type { EntrySound } from "@sidereal/render/entry-sound";

const key = "sidereal.audio.v1";
/** Off until the owner has decided about the music of conversations. The Music room turns it on. */
const talkKey = "sidereal.talk-music.v1";

export const defaults = {
  master: 0.75,
  music: 0.85,
  ambience: 0.6,
  effects: 0.95,
  ui: 0.8,
  muted: false,
  ringing: true,
};
export type Mix = typeof defaults;
const channels = ["music", "ambience", "effects", "ui"] as const;

export function normalizeMix(value: unknown, base = defaults) {
  const mix = { ...base };
  if (!value || typeof value !== "object") return mix;
  const patch = value as Partial<Mix>;
  if (typeof patch.ringing === "boolean") mix.ringing = patch.ringing;
  if (typeof patch.muted === "boolean") mix.muted = patch.muted;
  for (const id of ["master", ...channels] as const) {
    const n = patch[id];
    if (typeof n === "number" && Number.isFinite(n))
      mix[id] = Math.max(0, Math.min(1, n));
  }
  return mix;
}

export interface InheritedEntryAudio {
  readonly beds: ReturnType<EntrySound["takeBeds"]>;
  readonly musicInput: GainNode;
}

export interface WorldAudioGraph<T = unknown> {
  readonly sound: T;
  apply(mix: Mix, output: Mixer["output"]): void;
  onHide(): void;
  clearRounds(): void;
  playConfirm(): void;
  onTouch(): void;
  dispose(): void;
}

export type WorldAudioFactory<T = unknown> = (
  ctx: AudioContext,
  mixer: Mixer,
  mix: Mix,
  inherited?: InheritedEntryAudio,
) => WorldAudioGraph<T>;

export interface EntryAudioOptions {
  /** Overrides the dynamic entry-sound module loader in tests. */
  loadEntrySound?: () => Promise<typeof import("@sidereal/render/entry-sound")>;
}

/** Lightweight sign-in/entry audio session. Owns preferences, AudioContext
 * lifecycle, gesture recovery, first-landing intro wake and seamless handoff
 * into the world soundscape when gameplay or training loads. */
export function createEntryAudio(options: EntryAudioOptions = {}) {
  const loadEntrySound =
    options.loadEntrySound ?? (() => import("@sidereal/render/entry-sound"));
  let mix = defaults;
  let talkAllowed = false;
  let touch = false;
  let ctx: AudioContext | undefined;
  let mixer: Mixer | undefined;
  let musicInput: GainNode | undefined;
  let entrySound: EntrySound | undefined;
  let entryLoading = false;
  let generation = 0;
  let pendingConfirmUntil = 0;
  let worldFactory: WorldAudioFactory | undefined;
  let worldGraph: WorldAudioGraph | undefined;
  let resetWorld: (() => void) | undefined;

  const musicEnabled = () => !mix.muted && mix.master > 0 && mix.music > 0;
  const isAudible = () =>
    !!ctx && !mix.muted && !document.hidden && ctx.state === "running";

  function apply() {
    if (!ctx || !mixer) return;
    worldGraph?.apply(mix, mixer.output);
    entrySound?.enableMusic(musicEnabled());
    const t = ctx.currentTime;
    mixer.master.gain.setTargetAtTime(mix.muted ? 0 : mix.master, t, 0.018);
    mixer.wave.output.gain.setTargetAtTime(mix.effects, t, 0.018);
    for (const id of channels)
      mixer.buses[id].gain.setTargetAtTime(mix[id], t, 0.018);
  }

  function flushPendingConfirm() {
    if (!pendingConfirmUntil || !entrySound || !isAudible()) return;
    const until = pendingConfirmUntil;
    pendingConfirmUntil = 0;
    if (performance.now() < until)
      entrySound.play(
        "confirm",
        1,
        0,
        () => isAudible() && performance.now() < until,
      );
  }

  function ensureEngine(fromGesture: boolean) {
    if (!ctx || !mixer || !musicInput) return;
    if (worldFactory) {
      if (!worldGraph) {
        generation++;
        entryLoading = false;
        let inherited: InheritedEntryAudio | undefined;
        if (entrySound) {
          const beds = entrySound.takeBeds();
          entrySound.dispose();
          entrySound = undefined;
          inherited = { beds, musicInput };
        } else {
          musicInput.disconnect();
        }
        worldGraph = worldFactory(ctx, mixer, mix, inherited);
        apply();
      }
      return;
    }
    if (entrySound || entryLoading) return;
    // Wait until autoplay is permitted or the player interacts before fetching
    // the entry music module.
    if (ctx.state !== "running" && !fromGesture) return;
    entryLoading = true;
    const gen = ++generation;
    void loadEntrySound().then(
      ({ createEntrySound }) => {
        if (gen !== generation || !ctx || !mixer || !musicInput || worldGraph)
          return;
        entryLoading = false;
        entrySound = createEntrySound(ctx, mixer.buses, musicInput);
        apply();
        flushPendingConfirm();
      },
      () => {
        if (gen === generation) entryLoading = false;
      },
    );
  }

  function onStateChange() {
    if (!ctx || document.hidden || mix.muted) return;
    if (ctx.state === "running") {
      ensureEngine(false);
      // Re-apply so createBeds re-evaluates even in environments whose
      // resume() resolves without dispatching a native statechange event.
      apply();
      flushPendingConfirm();
    }
  }

  function wake(fromGesture = true) {
    if (document.hidden || mix.muted || typeof AudioContext === "undefined")
      return;
    if (!ctx) {
      let nextCtx: AudioContext | undefined;
      try {
        nextCtx = new AudioContext();
        const nextMixer = createMixer(nextCtx);
        const nextMusicInput = nextCtx.createGain();
        nextMusicInput.connect(nextMixer.buses.music);
        nextMixer.master.gain.value = 0;
        ctx = nextCtx;
        mixer = nextMixer;
        musicInput = nextMusicInput;
        ctx.addEventListener?.("statechange", onStateChange);
        apply();
      } catch {
        void nextCtx?.close().catch(() => {});
        return;
      }
    }
    if (ctx.state !== "running")
      void ctx
        .resume()
        .then(onStateChange)
        .catch(() => {});
    ensureEngine(fromGesture);
  }

  function visibility() {
    if (!ctx) return;
    if (document.hidden) {
      worldGraph?.onHide();
      void ctx.suspend().catch(() => {});
    } else wake(false);
  }

  function playConfirm() {
    if (worldGraph) {
      worldGraph.playConfirm();
      return;
    }
    if (mix.muted || document.hidden) return;
    const until = performance.now() + 400;
    if (entrySound && isAudible()) {
      entrySound.play(
        "confirm",
        1,
        0,
        () => isAudible() && performance.now() < until,
      );
      return;
    }
    pendingConfirmUntil = until;
    wake(true);
  }

  return {
    install() {
      try {
        talkAllowed = localStorage.getItem(talkKey) === "on";
        mix = normalizeMix(JSON.parse(localStorage.getItem(key) ?? "null"));
      } catch {}
      const events = new AbortController(),
        listenerOptions = { capture: true, signal: events.signal };
      window.addEventListener(
        "pointerdown",
        (event) => {
          touch = (event as PointerEvent).pointerType === "touch";
          wake(true);
          if (touch && isAudible()) worldGraph?.onTouch();
        },
        listenerOptions,
      );
      window.addEventListener(
        "keydown",
        (event) => {
          if ((event as KeyboardEvent).repeat) return;
          touch = false;
          wake(true);
        },
        listenerOptions,
      );
      window.addEventListener("pointerup", () => wake(true), listenerOptions);
      document.addEventListener(
        "visibilitychange",
        visibility,
        listenerOptions,
      );
      // The theme belongs to the very first page. A browser that knows the player lets it start
      // by itself; any other keeps it silent until the first click or key, which wakes it.
      const first = setTimeout(() => wake(false), 300);
      return () => {
        clearTimeout(first);
        events.abort();
        generation++;
        entryLoading = false;
        pendingConfirmUntil = 0;
        ctx?.removeEventListener?.("statechange", onStateChange);
        worldGraph?.dispose();
        entrySound?.dispose();
        musicInput?.disconnect();
        void ctx?.close().catch(() => {});
        ctx = undefined;
        mixer = undefined;
        musicInput = undefined;
        entrySound = undefined;
        worldGraph = undefined;
        resetWorld?.();
      };
    },
    mix: () => mix,
    set(patch: Partial<Mix>) {
      mix = normalizeMix(patch, mix);
      try {
        localStorage.setItem(key, JSON.stringify(mix));
      } catch {}
      if (!ctx && !mix.muted) wake(true);
      if (mix.muted || !mix.effects) worldGraph?.clearRounds();
      apply();
      if (patch.muted === false) playConfirm();
    },
    talkMusicAllowed: () => talkAllowed,
    setTalkMusicAllowed(on: boolean) {
      talkAllowed = on;
      try {
        if (on) localStorage.setItem(talkKey, "on");
        else localStorage.removeItem(talkKey);
      } catch {}
    },
    isTouch: () => touch,
    isAudible,
    wake,
    context: () => ctx,
    /** Upgrade this session to the full world soundscape, handing over the live
     * AudioContext and playing intro music bed without interrupting playback. */
    attachWorld<T>(factory: WorldAudioFactory<T>, onReset: () => void) {
      worldFactory = factory;
      resetWorld = onReset;
      if (ctx && mixer && musicInput) ensureEngine(true);
      return {
        graph: () => worldGraph as WorldAudioGraph<T> | undefined,
      };
    },
  };
}

export type EntryAudioSession = ReturnType<typeof createEntryAudio>;
export const entryAudio = createEntryAudio();
