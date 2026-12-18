import { it, expect, vi } from "vitest";
import { drawAudioMenu } from "./audio-menu";
import type { CanvasUI } from "./toolkit";
it("isolates each audio channel and retains mute as a separate switch", () => {
  const slider = vi.fn(),
    toggle = vi.fn(),
    set = vi.fn();
  drawAudioMenu(
    { slider, toggle } as unknown as CanvasUI,
    { x: 0, y: 0, w: 228, h: 364 },
    {
      music: 0.1,
      master: 0.8,
      effects: 0.8,
      ui: 1,
      ambience: 0.4,
      muted: true,
    },
    set,
  );
  expect(slider.mock.calls.map((c) => c[2])).toEqual([0.8, 0.1, 0.4, 0.8, 1]);
  toggle.mock.calls[0][4](false);
  slider.mock.calls[2][4](0.3);
  expect(set.mock.calls).toEqual([[{ muted: false }], [{ ambience: 0.3 }]]);
});
