import { describe, expect, test, vi } from "vitest";
import type { Scene } from "@sidereal/scripting/rules";
import { createScenePlayer } from "./scene-player";

const demoScene: Scene = {
  name: "Keystone greeting",
  station: "keystone",
  room: "atrium",
  durationMs: 6_000,
  music: "27-story-v01",
  cast: [
    { id: "host", person: "keystone.general", x: 1, y: 2, deck: 0, facing: 0 },
    { id: "visitor", person: "player", x: 1, y: 4, deck: 0, facing: Math.PI },
  ],
  cues: [
    {
      id: "cam",
      atMs: 0,
      kind: "camera",
      x: 1,
      y: 3,
      distance: 8,
      pitch: 0.72,
      durationMs: 0,
      ease: "cut",
    },
    {
      id: "talk-1",
      atMs: 500,
      kind: "say",
      actor: "host",
      text: "Welcome to Keystone, Vega.",
      mood: "friendly",
      durationMs: 2_000,
    },
    {
      id: "bubble-1",
      atMs: 3_000,
      kind: "say",
      actor: "visitor",
      text: "Good to be here.",
      durationMs: 2_000,
      bubble: true,
    },
  ],
};

describe("createScenePlayer", () => {
  test("uses the approved piano for an unscored scene and respects a music stop", () => {
    let clock = 0;
    const setMusic = vi.fn();
    const player = createScenePlayer({
      connection: () => null,
      spot: () => undefined,
      guide: () => {},
      playerName: () => "Visitor",
      playerOrigin: () => undefined,
      reducedMotion: () => false,
      setMusic,
      failed: vi.fn(),
      changed: vi.fn(),
      nowMs: () => clock,
    });
    player.playLocal({
      ...demoScene,
      music: undefined,
      cues: [{ id: "stop", kind: "music", atMs: 1000, track: "" }],
    });
    player.tick();
    clock = 1100;
    player.tick();
    player.skip();
    expect(setMusic.mock.calls).toEqual([
      ["06-theme-finale-v02b"],
      [undefined],
    ]);
    player.dispose();
  });
  test("drives TalkWindow, speech bubbles, music, local player puppet, and calls endScene once on skip", () => {
    let clock = 1000;
    const endScene = vi.fn(async () => {});
    const setMusic = vi.fn();
    let rows = [
      {
        playId: "play-1",
        sceneId: "welcome",
        stationId: "st-1",
        payloadJson: JSON.stringify(demoScene),
        startedMicros: 1_000_000n,
        durationMs: 6_000,
      },
    ];
    const connection = {
      isActive: true,
      db: { ownScene: { iter: () => rows } },
      reducers: { endScene },
    } as any;

    const player = createScenePlayer({
      connection: () => connection,
      spot: () => undefined,
      guide: () => {},
      playerName: () => "Vega",
      playerOrigin: () => ({ x: 10, y: 10, deck: 0, facing: 0 }),
      reducedMotion: () => false,
      setMusic,
      failed: () => {},
      changed: () => {},
      nowMs: () => clock,
    });

    expect(player.active()).toBe(true);
    clock = 2_000; // elapsed = 1000 ms (during talk-1)
    const render = player.renderState();
    expect(render?.camera.y).toBe(3);
    expect(render?.playerActor?.y).toBe(4);
    expect(setMusic).toHaveBeenCalledWith("27-story-v01");
    expect(player.talkView()?.parts[0]).toBe("Welcome to Keystone, Vega.");

    clock = 4_500; // elapsed = 3500 ms (during bubble-1)
    player.tick();
    expect(player.talkView()).toBeUndefined();
    const bubbles = player.speechBubbles(() => ({ x: 400, y: 300 }));
    expect(bubbles).toHaveLength(1);
    expect(bubbles[0]!.name).toBe("Vega");
    expect(bubbles[0]!.text).toBe("Good to be here.");

    // Skip sends endScene once and restores music.
    player.skip();
    expect(endScene).toHaveBeenCalledTimes(1);
    expect(endScene).toHaveBeenCalledWith({ playId: "play-1", skipped: true });
    expect(setMusic).toHaveBeenLastCalledWith(undefined);
    rows = [];
    expect(player.active()).toBe(false);
  });
});
