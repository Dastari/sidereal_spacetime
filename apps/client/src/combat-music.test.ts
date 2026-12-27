import type { SceneState } from "@sidereal/render";
import { expect, it, vi } from "vitest";
import { exchange, stillHere } from "./combat-music";
import { createGameAudio } from "./game-audio";
import { createWorldSound } from "./game-audio-events";

const helm: SceneState = {
  x: 0,
  y: 0,
  heading: 0,
  localX: 0,
  localY: 0,
  inspect: false,
  grid: false,
  interior: false,
  selfCharacterId: "me",
  mountShipId: "us",
  seated: true,
};
const ship = { id: "other", x: 0, y: -50, heading: 0, hostile: true };
const shot = {
  key: "gun",
  shipId: "us",
  mountId: "a",
  componentId: "laser-cannon.sm",
  sequence: 1n,
  activatedMicros: 0n,
  localHeading: 0,
  distanceM: 100,
};

it("keeps the shot and hurt sounds, reserves combat for a nearby enemy and releases on loss of sight", () => {
  const combatMusic = vi.fn(),
    play = vi.fn();
  const tick = createWorldSound({
    ...createGameAudio(),
    combatMusic,
    play,
    update: vi.fn(),
  });
  const fire = (sequence: bigint, ships: (typeof ship)[] = []) =>
    tick(
      {
        ...helm,
        mountEvents: [
          {
            ...shot,
            sequence,
            hit: true,
            activatedMicros: BigInt(Date.now()) * 1000n,
          },
        ],
      },
      { cruise: false, ships, health: 90 },
    );
  tick(helm, { cruise: false, health: 100 });
  fire(1n);
  fire(2n, [{ ...ship, hostile: false }]);
  fire(3n, [{ ...ship, y: -150 }]);
  expect(play.mock.calls.map(([cue]) => cue)).toEqual(
    expect.arrayContaining(["ship-laser", "hurt"]),
  );
  expect(combatMusic).not.toHaveBeenCalled();
  fire(4n, [ship]);
  expect(combatMusic).toHaveBeenCalledOnce();
  tick(helm, { cruise: false, ships: [] });
  expect(combatMusic).toHaveBeenLastCalledWith(false);
});

it("requires sight and aim before a miss can warn the pilot, but a weapon hit speaks for itself", () => {
  const from = { ...shot, shipId: ship.id },
    info = { ships: [ship], radius: 5 };
  const scene = { ...helm, mountEvents: [from] };
  expect(exchange(scene, helm, {}, {}, 0)).toBeUndefined();
  expect(exchange(scene, helm, info, {}, 0)).toBe(ship.id);
  for (const change of [{ distanceM: 10 }, { localHeading: 1 }])
    expect(
      exchange(
        { ...helm, mountEvents: [{ ...from, ...change }] },
        helm,
        info,
        {},
        0,
      ),
    ).toBeUndefined();
  const flash = {
    ...shot,
    localX: 0,
    localY: 1,
    absorbed: 1,
    strength: 1,
    sector: 0,
    offsetM: 0,
  };
  const hit = (kind: string) =>
    exchange({ ...helm, shieldImpacts: [{ ...flash, kind }] }, helm, {}, {}, 0);
  expect(hit("energy")).toBeUndefined();
  expect(hit("kinetic")).toBe("");
});

it("counts the first aimed arena burst, never a dead drone or a repeat snapshot", () => {
  const drone = {
    id: "arena",
    deck: 1,
    droneType: "test",
    x: 0,
    y: 3,
    yaw: 0,
    aim: 0,
    ducked: false,
    intent: "fire",
    health: 10,
    maxHealth: 10,
    guard: 0,
    shotSequence: 1,
    hitSequence: 0,
    raysJson: "[[0,0,1]]",
  };
  const before = {
    ...helm,
    interior: true,
    drones: [{ ...drone, shotSequence: 0 }],
  };
  const attack = { ...before, drones: [drone] };
  const dead = { ...before, drones: [{ ...drone, health: 0 }] };
  expect(exchange(attack, before, {}, {}, 0)).toBe("arena");
  expect(exchange(attack, attack, {}, {}, 0)).toBeUndefined();
  expect(exchange(dead, before, {}, {}, 0)).toBeUndefined();
  expect(stillHere("arena", dead, {})).toBe(false);
});
