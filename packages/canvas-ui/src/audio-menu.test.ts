import { afterEach, expect, it, vi } from "vitest";
import { drawAudioMenu, type AudioMix } from "./audio-menu";
import { mount } from "./kit/choices/test-mount";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("changes storm output without touching mute or any level", () => {
  const mix: AudioMix = {
    master: 0.7,
    music: 0.2,
    ambience: 0.4,
    effects: 0.9,
    ui: 0.8,
    muted: true,
  };
  const change = vi.fn((patch: Partial<AudioMix>) => Object.assign(mix, patch));
  const f = mount((ui) => (r) => drawAudioMenu(ui, r, mix, change), {
    w: 880,
    h: 600,
  });
  f.click("audio-output-headphones");
  f.click("audio-output-surround");
  expect(change.mock.calls).toEqual([
    [{ output: "headphones" }],
    [{ output: "surround" }],
  ]);
  f.click("audio-ringing");
  expect(change).toHaveBeenLastCalledWith({ ringing: false });
  expect(mix.muted).toBe(true);
});
