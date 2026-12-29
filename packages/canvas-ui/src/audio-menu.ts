import { drawSlider, sliderHeight } from "./kit/choices/sliders";
import { drawSwitch } from "./kit/choices/toggles";
import type { Rect } from "./layout";
import type { CanvasUI } from "./toolkit";

export type AudioMix = Record<
  "master" | "music" | "ambience" | "effects" | "ui",
  number
> & {
  muted: boolean;
  ringing?: boolean;
};
const channels = [
  ["master", "Master volume"],
  ["music", "Music"],
  ["ambience", "Space and engines"],
  ["effects", "Sound effects"],
  ["ui", "Interface"],
] as const;

/** Returns the height used. */
export function drawAudioMenu(
  ui: CanvasUI,
  r: Pick<Rect, "x" | "y" | "w">,
  mix?: AudioMix,
  set?: (patch: Partial<AudioMix>) => void,
) {
  if (!mix || !set) {
    ui.paragraph("Sound is not available in this browser.", { ...r, h: 40 });
    return 40;
  }
  let y =
    r.y +
    drawSwitch(
      ui,
      "audio-mute",
      // Its text lines up with the sliders; the wash reaches past them.
      { x: r.x - 8, y: r.y, w: r.w + 16, h: 40 },
      {
        label: "Mute all sound",
        on: mix.muted,
        change: (muted) => set({ muted }),
      },
    ) +
    14;
  y +=
    drawSwitch(
      ui,
      "audio-ringing",
      { x: r.x - 8, y, w: r.w + 16, h: 40 },
      {
        label: "Ringing after blasts",
        on: mix.ringing ?? true,
        change: (ringing) => set({ ringing }),
      },
    ) + 14;
  for (const [key, label] of channels) {
    const slider = {
      label,
      value: mix[key] * 100,
      unit: "%",
      step: 1,
      // Levels stay adjustable while muted, so they can be set in silence.
      format: (v: number) => Math.round(v) + "%",
      change: (v: number) => set({ [key]: v / 100 }),
    };
    drawSlider(
      ui,
      "audio-" + key,
      { ...r, y, h: sliderHeight(ui, slider) },
      slider,
    );
    y += sliderHeight(ui, slider) + 12;
  }
  return y - r.y;
}
