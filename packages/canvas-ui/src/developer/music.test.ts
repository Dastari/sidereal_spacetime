import { afterEach, expect, it, vi } from "vitest";
import { kitFixture } from "../kit/test-fixture";
import {
  createDeveloperMusic,
  formatMusicTime,
  type DeveloperMusicProps,
} from "./music";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("formats elapsed and total music times as m:ss", () => {
  expect(formatMusicTime(0)).toBe("0:00");
  expect(formatMusicTime(5)).toBe("0:05");
  expect(formatMusicTime(65.9)).toBe("1:05");
  expect(formatMusicTime(-3)).toBe("0:00");
});

it("triggers play and stop buttons in the music room view", () => {
  const f = kitFixture(1200, 700),
    view = createDeveloperMusic(f.ui, "music"),
    onPlay = vi.fn(),
    onStop = vi.fn();
  let state: DeveloperMusicProps = {
    outliner: {
      title: "Music",
      icon: "music",
      nodes: [],
      total: 1,
      select: vi.fn(),
      goTo: vi.fn(),
    },
    selected: {
      id: "theme-1",
      title: "BOSONA DRIFT",
      tag: "space",
      seconds: 185,
      playing: false,
      groups: [],
    },
    onPlay,
    onStop,
  };
  f.ui.draw = () => view.draw({ x: 0, y: 0, w: 1200, h: 700 }, state);
  f.paint();
  f.click("music-play-top");
  expect(onPlay).toHaveBeenCalledWith("theme-1");

  state = {
    ...state,
    playing: {
      id: "theme-1",
      title: "BOSONA DRIFT",
      tag: "space",
      elapsedSeconds: 42,
      totalSeconds: 185,
    },
    selected: { ...state.selected!, playing: true },
  };
  f.paint();
  f.click("music-stop");
  expect(onStop).toHaveBeenCalledTimes(1);
});
