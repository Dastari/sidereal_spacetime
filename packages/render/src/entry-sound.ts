import type { Buses } from "./audio-mixer";
import { createBeds } from "./game-sound-bed";
import { sampleBank } from "./sample-bank";

export type MenuCue =
  "click" | "open" | "close" | "confirm" | "error" | "notify";

const MENU_TAKES: Record<MenuCue, number> = {
  click: 4,
  open: 1,
  close: 1,
  confirm: 1,
  error: 1,
  notify: 1,
};
const MENU_INTERVALS: Partial<Record<MenuCue, number>> = {
  error: 0.221,
  notify: 0.22,
};
const UI_VOICE_LIMIT = 20;
const SAME_CUE_LIMIT = 4;
const menuUrl = (cue: MenuCue) => `/audio/ship/r002/${cue}.opus`;

/** Lightweight sign-in and entry audio: intro music bed plus menu UI cues,
 * without loading world, ship, weapon, lightning or ambient sound banks. */
export function createEntrySound(
  ctx: BaseAudioContext,
  buses: Buses,
  musicInput: AudioNode,
) {
  const beds = createBeds(ctx, musicInput);
  const bank = sampleBank(ctx);
  let disposed = false;
  let bedsOwned = true;
  const lastTake = new Map<MenuCue, number>();
  const lastPlayed = new Map<MenuCue, number>();
  const playing = new Map<AudioBufferSourceNode, MenuCue>();
  const held = new Map<AudioBufferSourceNode, () => void>();

  // Interface clips are a few kilobytes each and share the AudioContext sample bank
  // with the world soundscape once it attaches.
  for (const cue of Object.keys(MENU_TAKES) as MenuCue[])
    void bank.preload(menuUrl(cue));

  function play(cue: MenuCue, level = 1, pan = 0, stillActive?: () => boolean) {
    if (disposed || !(level > 0.002) || !Number.isFinite(level)) return;
    const now = ctx.currentTime;
    if (
      now - (lastPlayed.get(cue) ?? -Infinity) <
      (MENU_INTERVALS[cue] ?? 0.041)
    )
      return;
    if (playing.size >= UI_VOICE_LIMIT) return;
    let count = 0;
    for (const other of playing.values()) if (other === cue) count++;
    if (count >= SAME_CUE_LIMIT) return;
    const url = menuUrl(cue);
    const buffer = bank.get(url);
    if (!buffer) {
      const pending = bank.preload(url, false, "play");
      if (stillActive)
        void pending.then(() => {
          if (!disposed && stillActive() && bank.get(url, false))
            play(cue, level, pan);
        });
      return;
    }
    const takes = MENU_TAKES[cue];
    const prev = lastTake.get(cue) ?? -1;
    const takeIndex =
      prev < 0
        ? Math.floor(Math.random() * takes)
        : takes === 1
          ? 0
          : (prev + 1 + Math.floor(Math.random() * (takes - 1))) % takes;
    lastTake.set(cue, takeIndex);
    lastPlayed.set(cue, now);
    const duration = buffer.duration / takes;
    const offset = duration * takeIndex;
    const release = bank.hold(buffer);
    const voice = ctx.createBufferSource();
    const volume = ctx.createGain();
    const position = ctx.createStereoPanner();
    voice.buffer = buffer;
    volume.gain.value = Math.min(1, level) / Math.sqrt(1 + count * 0.74);
    position.pan.value = Number.isFinite(pan)
      ? Math.max(-1, Math.min(1, pan))
      : 0;
    voice.connect(volume).connect(position).connect(buses.ui);
    playing.set(voice, cue);
    held.set(voice, release);
    voice.onended = () => {
      release();
      held.delete(voice);
      playing.delete(voice);
      voice.disconnect();
      volume.disconnect();
      position.disconnect();
    };
    voice.start(now, offset, duration);
  }

  return {
    play,
    enableMusic: beds.enable,
    /** Hand the running music bed to the world soundscape without interrupting playback. */
    takeBeds() {
      bedsOwned = false;
      return beds;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (bedsOwned) {
        beds.dispose();
        for (const source of playing.keys()) {
          source.stop();
          source.disconnect();
        }
        for (const release of held.values()) release();
        held.clear();
        playing.clear();
      }
      lastPlayed.clear();
    },
  };
}

export type EntrySound = ReturnType<typeof createEntrySound>;
