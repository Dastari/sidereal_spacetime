export { createMixer } from "@sidereal/render/audio-mixer";
export { defaults, normalizeMix } from "./audio-session";
import {
  createEntryAudio,
  entryAudio,
  type EntryAudioSession,
  type Mix,
} from "./audio-session";
import {
  createSoundscape,
  listMusic,
  type MountAudio,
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
  "port-terminal",
  "screen-wake",
  "screen-page",
  "terminal-seek",
  "text-start",
  "text-key",
  "text-line",
  "panel-key",
  "hologram-open",
  "core-deploy",
  "impact-armour",
  "impact-frame",
  "impact-composite",
]);
const menu: SoundState = {
  scene: "menu",
  powered: false,
  thrust: 0,
  speed: 0,
  cruise: false,
};

export function createGameAudio(
  session: EntryAudioSession = createEntryAudio(),
) {
  /** The weapon in hand; its sounds are prepared before the first shot. */
  let armed = "";
  let previewMusicTrack: string | undefined;
  let questMusicTrack: string | undefined;
  let talkStep: TalkStep | undefined;
  const talkMusic = () => (session.talkMusicAllowed() ? talkStep : undefined);
  let state = menu;

  function activeOverride() {
    return (
      previewMusicTrack ??
      (state.scene === "menu" || state.jump ? undefined : questMusicTrack)
    );
  }
  function syncMusicOverride() {
    const sound = bridge.graph()?.sound;
    if (!sound) return;
    const active = activeOverride();
    if (active) sound.playMusic(active, !previewMusicTrack);
    else sound.stopMusic();
  }

  function audible() {
    return session.isAudible() ? bridge.graph()?.sound : undefined;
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
    if (cue === "click" && session.isTouch()) cue = "touch-glass";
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

  const bridge = session.attachWorld(
    (ctx, mixer, mix, inherited) => {
      const sound = createSoundscape(ctx, mixer.buses, mixer.wave, inherited);
      function applyWorld(currentMix: Mix, output: typeof mixer.output) {
        sound.setRinging(currentMix.ringing);
        sound.lightning.configure({ ...currentMix, channels: output() });
        sound.enableMusic(
          !currentMix.muted && currentMix.master > 0 && currentMix.music > 0,
        );
      }
      applyWorld(mix, mixer.output);
      sound.update(state);
      const active = activeOverride();
      if (active) sound.playMusic(active, !previewMusicTrack);
      sound.talkMusic(talkMusic());
      if (armed) sound.warmWeapon(armed);
      return {
        sound,
        apply: applyWorld,
        onHide() {
          sound.lightning.stop();
          sound.clearRounds();
        },
        clearRounds() {
          sound.clearRounds();
        },
        playConfirm() {
          play("confirm");
        },
        onTouch() {
          audible()?.prepare("touch-glass");
        },
        dispose() {
          sound.dispose();
        },
      };
    },
    () => {
      previewMusicTrack = undefined;
      questMusicTrack = undefined;
      talkStep = undefined;
      state = menu;
    },
  );

  const weapon = (cue: WeaponCue, place?: WeaponPlace) => {
    if (
      place &&
      !place.own &&
      (place.muffle ?? 0) >= 1 &&
      cue.kind !== "impact"
    )
      return;
    if (session.mix().effects > 0) audible()?.weapon(cue, place);
  };
  let cameraAlpha = Math.PI / 2;
  const mountAudio: MountAudio = (x, y, camera) => {
    cameraAlpha = camera.alpha;
    // The listener also positions engines on the independent ambience bus.
    const emit = audible()?.mountAudio(x, y, camera);
    return session.mix().effects > 0 ? emit : undefined;
  };
  return {
    storm(frame?: ThunderFrame) {
      if (!frame) bridge.graph()?.sound.lightning.stop();
      else audible()?.lightning.moment(frame);
    },
    listMusic,
    playMusic(id: string) {
      if (!listMusic().some((track) => track.id === id)) return false;
      previewMusicTrack = id;
      session.wake(true);
      return bridge.graph()?.sound.playMusic(id) ?? false;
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
      bridge.graph()?.sound.talkMusic(talkMusic());
    },
    talkMusicAllowed: session.talkMusicAllowed,
    allowTalkMusic(on: boolean) {
      session.setTalkMusicAllowed(on);
      bridge.graph()?.sound.talkMusic(talkMusic());
    },
    combatMusic: (active = true) => audible()?.combatMusic(active),
    install: session.install,
    mix: session.mix,
    set: session.set,
    play,
    prepare(...cues: SoundCue[]) {
      audible()?.prepare(...cues);
    },
    /** Fades a long clip out whose cause is gone. */
    stop(cue: SoundCue) {
      bridge.graph()?.sound.stop(cue);
    },
    /** A strike that still waits for its moment does not come. */
    callOff(cue: SoundCue) {
      bridge.graph()?.sound.callOff(cue);
    },
    weapon,
    arm(profile: string) {
      armed = profile;
      if (profile) bridge.graph()?.sound.warmWeapon(profile);
    },
    /** Break off a reload or charge, for example when the weapon is put away. */
    cancelWeapon: (characterId: string) =>
      bridge.graph()?.sound.cancelWeapon(characterId),
    cameraAlpha: () => cameraAlpha,
    mountAudio,
    update(next: SoundState = menu) {
      const storyAllowed = state.scene !== "menu" && !state.jump;
      state = next;
      bridge.graph()?.sound.update(next);
      if (
        storyAllowed !== (next.scene !== "menu" && !next.jump) &&
        !previewMusicTrack
      )
        syncMusicOverride();
    },
  };
}
export const gameAudio = createGameAudio(entryAudio);
