import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DeveloperMusicProps } from "@sidereal/canvas-ui/developer";
import {
  createMusicRoom,
  type DeveloperMusicPlayer,
  type MusicTrack,
} from "./music";

vi.mock("@sidereal/canvas-ui/developer", async (actual) => {
  const real = await actual<typeof import("@sidereal/canvas-ui/developer")>();
  return {
    ...real,
    createDeveloperMusic: (ui: Record<string, unknown>) => ({
      outliner: {},
      draw: (_r: unknown, props: unknown) => {
        ui.view = props;
      },
    }),
  };
});

const TRACKS: readonly MusicTrack[] = [
  { id: "bosona-drift", title: "Bosona Drift", tag: "space", seconds: 192 },
  { id: "red-alert", title: "Red Alert", tag: "combat", seconds: 145 },
  { id: "keystone-hum", title: "Keystone Hum", tag: "station", seconds: 210 },
  { id: "deep-veil", title: "Deep Veil", tag: "space", seconds: 164 },
];

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function bench(tracks: readonly MusicTrack[] = TRACKS) {
  let clock = 1000;
  const player: DeveloperMusicPlayer = {
    listMusic: vi.fn(() => tracks),
    playMusic: vi.fn(),
    stopMusic: vi.fn(),
  };
  const ui = { invalidate: vi.fn() } as unknown as {
    invalidate: ReturnType<typeof vi.fn>;
    view: DeveloperMusicProps;
  };
  const room = createMusicRoom(ui as never, {
    may: () => true,
    player,
    now: () => clock,
  });
  const draw = () => {
    room.draw({ x: 0, y: 0, w: 1200, h: 700 });
    return ui.view;
  };
  return {
    room,
    player,
    ui,
    draw,
    advance(ms: number) {
      clock += ms;
      vi.advanceTimersByTime(ms);
    },
  };
}

it("groups pieces by tag, plays with live elapsed time, stops on demand, and stops when leaving the room", () => {
  const b = bench();
  b.room.open();
  let view = b.draw();
  expect(view.outliner.nodes.map((n) => n.id)).toEqual([
    "tag:combat",
    "tag:space",
    "tag:station",
  ]);
  expect(view.outliner.nodes[1]!.children).toHaveLength(2);
  expect(view.playing).toBeUndefined();

  // Play a track and advance time by 37 seconds.
  view.onPlay("bosona-drift");
  expect(b.player.playMusic).toHaveBeenCalledWith("bosona-drift");
  b.advance(37_000);
  view = b.draw();
  expect(view.playing).toMatchObject({
    id: "bosona-drift",
    title: "BOSONA DRIFT",
    elapsedSeconds: 37,
    totalSeconds: 192,
  });
  expect(b.room.status()[0]?.value).toContain("0:37 / 3:12");

  // Leaving the room (`rest`) stops preview and returns to game's own music choice.
  b.room.rest();
  expect(b.player.stopMusic).toHaveBeenCalledTimes(1);
  view = b.draw();
  expect(view.playing).toBeUndefined();

  // Playing again then closing developer mode (`close`) also stops preview.
  view.onPlay("red-alert");
  b.room.close();
  expect(b.player.stopMusic).toHaveBeenCalledTimes(2);
});

it("shows an empty state cleanly when no pieces are listed yet", () => {
  const b = bench([]);
  b.room.open();
  const view = b.draw();
  expect(view.empty?.title).toBe("No music pieces listed");
  expect(view.outliner.total).toBe(0);
});

it("turns the music of conversations on and off at its own piece only", () => {
  const b = bench([
    ...TRACKS,
    { id: "crates", title: "Crates", tag: "Conversations", seconds: 240 },
  ]);
  let on = false;
  b.player.talkMusicAllowed = () => on;
  b.player.allowTalkMusic = (value) => void (on = value);
  b.room.open();
  const field = (id: string) => {
    b.draw().outliner.select(`track:${id}`);
    const fields = b.draw().selected!.groups[0]!.fields;
    return fields.find(({ kind }) => kind === "toggle");
  };
  expect(field("red-alert")).toBeUndefined();
  const change = field("crates") as { onChange(value: boolean): void };
  change.onChange(true);
  expect(field("crates")).toMatchObject({ value: true });
});
