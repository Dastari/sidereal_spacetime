import type { Rect } from "./layout";
import type { CanvasUI } from "./toolkit";
export type AudioMix = Record<
  "master" | "music" | "ambience" | "effects" | "ui",
  number
> & { muted: boolean };
export function drawAudioMenu(
  ui: CanvasUI,
  r: Rect,
  mix?: AudioMix,
  set?: (patch: Partial<AudioMix>) => void,
) {
  if (!mix || !set) return;
  ui.toggle(
    "audio-mute",
    "Mute all sound",
    mix.muted,
    { ...r, h: 36 },
    (muted) => set({ muted }),
  );
  const channels = [
    ["master", "Master volume"],
    ["music", "Music"],
    ["ambience", "Space and engines"],
    ["effects", "Sound effects"],
    ["ui", "Interface"],
  ] as const;
  channels.forEach(([key, label], i) =>
    ui.slider(
      "audio-" + key,
      label,
      mix[key],
      { ...r, y: r.y + 48 + i * 60, h: 53 },
      (v) => set({ [key]: v }),
    ),
  );
}
