import { it, expect, vi } from "vitest";
import { createGameAudio, normalizeMix } from "./game-audio";
import { createWorldSound, firearm } from "./game-audio-events";
import type { SceneState } from "@sidereal/render";

const deck: SceneState = {
  heading: 0,
  x: 0,
  y: 0,
  localX: 0,
  localY: 0,
  inspect: false,
  grid: false,
  interior: true,
};

it("clamps saved controls and ignores malformed preferences", () => {
  expect(
    normalizeMix({
      master: 2,
      ui: -1,
      music: NaN,
      muted: "true",
      ambience: 0.4,
    }),
  ).toMatchObject({
    master: 1,
    ui: 0,
    music: 0.85,
    muted: false,
    ambience: 0.4,
  });
});
it("does not play old snapshots or repeat events on rerender and reconnect", () => {
  const play = vi.fn(),
    update = vi.fn();
  const tick = createWorldSound({ ...createGameAudio(), play, update });
  const state = {
    ...deck,
    selfCharacterId: "me",
    mountShipId: "ship",
    seated: true,
    localX: 0,
    localY: 0,
  };
  const now = BigInt(Date.now()) * 1000n;
  const frame = (time: bigint, cruise = false) => {
    const shot = {
      key: "gun",
      shipId: "ship",
      mountId: "a",
      sequence: 2n,
      componentId: "laser-cannon.sm",
      activatedMicros: time,
    };
    tick({ ...state, mountEvents: [shot] }, { cruise });
  };
  frame(now - 5n);
  expect(play).not.toHaveBeenCalled();
  frame(now, true);
  frame(now, true);
  expect(play.mock.calls.map((c) => c[0])).toEqual(["ship-laser", "cruise-on"]);
  tick(deck, { cruise: false });
  frame(now);
  expect(play).toHaveBeenCalledTimes(2);
  frame(now + 5000000n);
  expect(play).toHaveBeenCalledTimes(2);
});
it("plays one step on accepted travel and never for a teleport or standing still", () => {
  const play = vi.fn(),
    tick = createWorldSound({ ...createGameAudio(), play, update: vi.fn() });
  for (const localX of [0, 0.4, 0.8, 0.8, 8, 8])
    tick(
      {
        ...deck,
        selfCharacterId: "me",
        interior: true,
        localX,
        localY: 0,
      },
      { cruise: false },
    );
  expect(play.mock.calls.map((c) => c[0])).toEqual(["step"]);
  expect(
    ["compact-pistol", "beam-rifle", "long-rifle", "carbine", "shotgun"].map(
      firearm,
    ),
  ).toEqual(["pistol", "laser", "sniper", "rifle", "shotgun"]);
});
it("follows individual hatches across row reordering and skips view arrivals", () => {
  const play = vi.fn(),
    tick = createWorldSound({ ...createGameAudio(), play, update: vi.fn() });
  const frame = (f: number, reverse = false) => {
    const doors = [
      { openingId: "inner", fraction: 1 },
      { openingId: "outer", fraction: f },
    ];
    tick(
      {
        ...deck,
        selfCharacterId: "a",
        localX: 0,
        localY: 0,
        constructionDoors: reverse ? doors.reverse() : doors,
      },
      { cruise: false },
    );
  };
  frame(0);
  frame(0.1, true);
  frame(0.9);
  frame(1);
  frame(0.88, true);
  frame(0);
  expect(play.mock.calls.map((c) => c[0])).toEqual(["door-open", "door-close"]);
});
it("leaves exterior and cabin ballistics to the render clock without doubling reports", () => {
  const play = vi.fn();
  const tick = createWorldSound({
    ...createGameAudio(),
    play,
    update: vi.fn(),
  });
  const event = {
    key: "s/t",
    shipId: "s",
    mountId: "t",
    sequence: 1n,
    componentId: "point-defense.sm",
    activatedMicros: BigInt(Date.now()) * 1000n,
  };
  const state = {
    ...deck,
    selfCharacterId: "c",
    mountShipId: "s",
    interior: false,
    mountAudio: vi.fn(),
  };
  tick(state, { cruise: false });
  tick({ ...state, mountEvents: [event] }, { cruise: false });
  expect(play).not.toHaveBeenCalled();
  tick(
    {
      ...state,
      interior: true,
      mountEvents: [{ ...event, activatedMicros: event.activatedMicros + 1n }],
    },
    { cruise: false },
  );
  expect(play).not.toHaveBeenCalled();
});
