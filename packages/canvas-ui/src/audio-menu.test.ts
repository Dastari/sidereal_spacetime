import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { drawAudioMenu } from "./audio-menu";
import { kitFixture } from "./kit/test-fixture";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const mix = {
  music: 0.1,
  master: 0.8,
  effects: 0.8,
  ui: 1,
  ambience: 0.4,
  muted: true,
};
let f: ReturnType<typeof kitFixture>;
beforeEach(() => (f = kitFixture(400, 600)));

it("isolates each audio channel and keeps mute as a separate switch", () => {
  const set = vi.fn();
  let used = 0;
  f.ui.draw = () => {
    used = drawAudioMenu(f.ui, { x: 10, y: 10, w: 300 }, mix, set);
  };
  f.paint();
  for (const id of ["master", "music", "ambience", "effects", "ui"]) {
    const { rect } = f.find("audio-" + id);
    expect(rect.y + rect.h).toBeLessThanOrEqual(10 + used);
  }
  f.click("audio-mute");
  expect(set).toHaveBeenLastCalledWith({ muted: false });
  // Levels can still be set in silence, one at a time.
  f.find("audio-ambience");
  f.ui.focus = "audio-ambience";
  f.ui.keyboard = true;
  f.key("ArrowLeft");
  expect(set).toHaveBeenLastCalledWith({ ambience: 0.39 });
  expect(set).toHaveBeenCalledTimes(2);
});
it("says so when the browser has no sound", () => {
  const text = vi.spyOn(f.ui, "paragraph");
  f.ui.draw = () => {
    drawAudioMenu(f.ui, { x: 10, y: 10, w: 300 });
  };
  f.paint();
  expect(text.mock.calls[0][0]).toContain("not available");
  expect(f.ui.hits.some((h) => h.id.startsWith("audio-"))).toBe(false);
});
