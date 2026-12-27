import { createMixer } from "@sidereal/render/game-sound";
export { createMixer } from "@sidereal/render/game-sound";
import {
  createSoundscape,
  listMusic,
  type MountAudio,
  type SoundOutput,
  type ThunderFrame,
  type SoundCue,
  type SoundFrom,
  type SoundState,
  type TalkStep,
  type WeaponCue,
  type WeaponPlace,
} from "@sidereal/render/game-sound";

const localEdges = new Set<SoundCue>([
  "helmet-seat",
  "suit-fasten",
  "body-fall",
  "sleeve",
  "lock-pins",
  "probe-data",
  "touch-glass",
  "trade-change",
  "chat-arrival",
  "bearing",
  "screen-broken",
  "ping-send",
  "ping-return",
  "ping-distant",
  "helm-danger",
  "gun-torn",
  "plate-torn",
  "breach-wind",
  "port-terminal",
  "screen-wake",
  "screen-page",
  "terminal-seek",
  "text-start",
  "text-key",
  "terminal-type",
  "charge-rise",
  "charge-full",
  "start-t1",
  "start-t2",
  "start-t3",
  "start-t4",
  "start-t5",
  "hoist-load",
  "rotor-small",
  "rotor-large",
  "text-line",
  "panel-key",
  "hologram-open",
  "core-deploy",
  "impact-armour",
  "impact-frame",
  "impact-composite",
]);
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
  output: "automatic" as SoundOutput,
};
type Mix = typeof defaults;
const channels = ["music", "ambience", "effects", "ui"] as const;
export function normalizeMix(value: unknown, base = defaults) {
  const mix = { ...base };
  if (!value || typeof value !== "object") return mix;
  const patch = value as Partial<Mix>;
  switch (patch.output) {
    case "automatic":
    case "speakers":
    case "headphones":
    case "surround":
      mix.output = patch.output;
  }
  if (typeof patch.ringing === "boolean") mix.ringing = patch.ringing;
  if (typeof patch.muted === "boolean") mix.muted = patch.muted;
  for (const id of ["master", ...channels] as const) {
    const n = patch[id];
    if (typeof n === "number" && Number.isFinite(n))
      mix[id] = Math.max(0, Math.min(1, n));
  }
  return mix;
}
const menu: SoundState = {
  scene: "menu",
  powered: false,
  thrust: 0,
  speed: 0,
  cruise: false,
};
export function createGameAudio() {
  /** The weapon in hand; its sounds are prepared before the first shot. */
  let armed = "";
  let previewMusicTrack: string | undefined;
  let questMusicTrack: string | undefined;
  let talkStep: TalkStep | undefined;
  let talkAllowed = false;
  const talkMusic = () => (talkAllowed ? talkStep : undefined);
  let mix = defaults,
    state = menu;
  let touch = false;
  let graph: ReturnType<typeof connect> | undefined;
  function activeOverride() {
    return (
      previewMusicTrack ??
      (state.scene === "menu" || state.jump ? undefined : questMusicTrack)
    );
  }
  function syncMusicOverride() {
    if (!graph) return;
    const active = activeOverride();
    if (active) graph.sound.playMusic(active, !previewMusicTrack);
    else graph.sound.stopMusic();
  }
  function connect(ctx: AudioContext) {
    const { master, buses, wave, output } = createMixer(ctx);
    const sound = createSoundscape(ctx, buses, wave);
    function apply() {
      sound.setRinging(mix.ringing);
      sound.lightning.configure({ ...mix, output: output(mix.output) });
      sound.enableMusic(!mix.muted && mix.master > 0 && mix.music > 0);
      const t = ctx.currentTime;
      master.gain.setTargetAtTime(mix.muted ? 0 : mix.master, t, 0.018);
      wave.output.gain.setTargetAtTime(mix.effects, t, 0.018);
      for (const id of channels)
        buses[id].gain.setTargetAtTime(mix[id], t, 0.018);
    }
    master.gain.value = 0;
    apply();
    sound.update(state);
    const active = activeOverride();
    if (active) sound.playMusic(active, !previewMusicTrack);
    sound.talkMusic(talkMusic());
    if (armed) sound.warmWeapon(armed);
    return { ctx, sound, apply };
  }
  function wake() {
    if (document.hidden || mix.muted || typeof AudioContext === "undefined")
      return;
    if (!graph) {
      let ctx: AudioContext | undefined;
      try {
        ctx = new AudioContext();
        graph = connect(ctx);
      } catch {
        void ctx?.close().catch(() => {});
        return;
      }
    }
    if (graph.ctx.state !== "running") void graph.ctx.resume().catch(() => {});
  }
  function visibility() {
    if (!graph) return;
    if (document.hidden) {
      graph.sound.lightning.stop();
      graph.sound.clearRounds();
      void graph.ctx.suspend().catch(() => {});
    } else wake();
  }
  function audible() {
    return graph &&
      !mix.muted &&
      !document.hidden &&
      graph.ctx.state === "running"
      ? graph.sound
      : undefined;
  }
  function play(
    cue: SoundCue,
    level?: number,
    pan?: number,
    delay?: number,
    rate?: number,
    from?: SoundFrom,
  ) {
    // A shut compartment must not disclose a walker on the other side.
    if (from?.who && (from.muffle ?? 0) >= 1) return;
    const sound = audible();
    if (!sound) return;
    if (cue === "click" && touch) cue = "touch-glass";
    // A first local interaction can still sound as its animation begins.
    // Never queue a remote actor, a later scene or a background tab.
    if (!from?.who && !from?.stillActive && localEdges.has(cue)) {
      const until = performance.now() + 120,
        scene = state.scene;
      from = {
        ...from,
        stillActive: () =>
          audible() === sound &&
          state.scene === scene &&
          performance.now() < until,
      };
    }
    sound.play(cue, level, pan, delay, rate, from);
  }
  const weapon = (cue: WeaponCue, place?: WeaponPlace) => {
    if (
      place &&
      !place.own &&
      (place.muffle ?? 0) >= 1 &&
      cue.kind !== "impact"
    )
      return;
    if (mix.effects > 0) audible()?.weapon(cue, place);
  };
  let cameraAlpha = Math.PI / 2;
  const mountAudio: MountAudio = (x, y, camera) => {
    cameraAlpha = camera.alpha;
    // The listener also positions engines on the independent ambience bus.
    const emit = audible()?.mountAudio(x, y, camera);
    return mix.effects > 0 ? emit : undefined;
  };
  return {
    storm(frame?: ThunderFrame) {
      if (!frame) graph?.sound.lightning.stop();
      else audible()?.lightning.moment(frame);
    },
    listMusic,
    playMusic(id: string) {
      if (!listMusic().some((track) => track.id === id)) return false;
      previewMusicTrack = id;
      wake();
      return graph?.sound.playMusic(id) ?? false;
    },
    stopMusic() {
      previewMusicTrack = undefined;
      syncMusicOverride();
    },
    /** Play a quest step's optional music track, or return to the game's own choice when undefined.
     * A Music room preview (`playMusic`) always wins while active. */
    setQuestMusic(trackId: string | undefined) {
      const next =
        trackId && listMusic().some((track) => track.id === trackId)
          ? trackId
          : undefined;
      if (next === questMusicTrack) return;
      questMusicTrack = next;
      if (!previewMusicTrack) syncMusicOverride();
    },
    questMusic: () => questMusicTrack,
    /** The music of a conversation: call it once for every new page, and without a step when the
     * talk ends. The same cue again lets its part go on. A piece the library does not have leaves
     * the place its own music. */
    setTalkMusic(step: TalkStep | undefined) {
      talkStep =
        step && listMusic().some((track) => track.id === step.music)
          ? step
          : undefined;
      graph?.sound.talkMusic(talkMusic());
    },
    talkMusicAllowed: () => talkAllowed,
    allowTalkMusic(on: boolean) {
      talkAllowed = on;
      try {
        if (on) localStorage.setItem(talkKey, "on");
        else localStorage.removeItem(talkKey);
      } catch {}
      graph?.sound.talkMusic(talkMusic());
    },
    combatMusic: (active = true) => audible()?.combatMusic(active),
    install() {
      try {
        talkAllowed = localStorage.getItem(talkKey) === "on";
        mix = normalizeMix(JSON.parse(localStorage.getItem(key) ?? "null"));
      } catch {}
      const events = new AbortController(),
        options = { capture: true, signal: events.signal };
      window.addEventListener(
        "pointerdown",
        (event) => {
          touch = event.pointerType === "touch";
          wake();
          if (touch) audible()?.prepare("touch-glass");
        },
        options,
      );
      window.addEventListener(
        "keydown",
        () => {
          touch = false;
          wake();
        },
        options,
      );
      window.addEventListener("pointerup", wake, options);
      document.addEventListener("visibilitychange", visibility, options);
      return () => {
        events.abort();
        graph?.sound.dispose();
        void graph?.ctx.close().catch(() => {});
        graph = undefined;
        previewMusicTrack = undefined;
        questMusicTrack = undefined;
        talkStep = undefined;
        state = menu;
      };
    },
    mix: () => mix,
    set(patch: Partial<Mix>) {
      mix = normalizeMix(patch, mix);
      try {
        localStorage.setItem(key, JSON.stringify(mix));
      } catch {}
      if (!graph && !mix.muted) wake();
      if (mix.muted || !mix.effects) graph?.sound.clearRounds();
      graph?.apply();
      if (patch.muted === false) play("confirm");
    },
    play,
    prepare(...cues: SoundCue[]) {
      audible()?.prepare(...cues);
    },
    /** Fades a long clip out whose cause is gone. */
    stop(cue: SoundCue) {
      graph?.sound.stop(cue);
    },
    /** A strike that still waits for its moment does not come. */
    callOff(cue: SoundCue) {
      graph?.sound.callOff(cue);
    },
    weapon,
    arm(profile: string) {
      armed = profile;
      if (profile) graph?.sound.warmWeapon(profile);
    },
    /** Break off a reload or charge, for example when the weapon is put away. */
    cancelWeapon: (characterId: string) =>
      graph?.sound.cancelWeapon(characterId),
    cameraAlpha: () => cameraAlpha,
    mountAudio,
    update(next: SoundState = menu) {
      const storyAllowed = state.scene !== "menu" && !state.jump;
      state = next;
      graph?.sound.update(next);
      if (
        storyAllowed !== (next.scene !== "menu" && !next.jump) &&
        !previewMusicTrack
      )
        syncMusicOverride();
    },
  };
}
export const gameAudio = createGameAudio();
