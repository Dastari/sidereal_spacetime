import type { SceneState } from "@sidereal/render";
import { expect, it, vi } from "vitest";
import { createFlightCues, type FlightInput } from "./flight-cues";
import { createWorldSound } from "./game-audio-events";
import { createGameAudio } from "./game-audio";

const helm: SceneState = {
  heading: 0,
  x: 0,
  y: 0,
  localX: 0,
  localY: 0,
  interior: true,
  inspect: false,
  grid: false,
  seated: true,
  selfCharacterId: "me",
  mountShipId: "ship",
};
it("hears the published wave and timed solid returns only, including a faint bearing through fog", () => {
  const play = vi.fn(),
    tick = createFlightCues({ play, cameraAlpha: () => Math.PI / 2 });
  const pulse = {
    id: "p",
    shipId: "ship",
    systemId: "system",
    x: 0,
    y: 0,
    startMicros: 1000000n,
    rangeM: 800,
    speedMs: 400,
    holdSeconds: 4,
  };
  const pulses: (typeof pulse)[] = [];
  const mark = {
    contactId: "a",
    channel: "Rock",
    x: -120,
    y: 0,
    pingedUntilMs: 5300,
  };
  const plot = {
    systemId: "system",
    echoes: [
      { ...mark, contactId: "box", channel: "Cargo", pingedUntilMs: 5100 },
      mark,
      { ...mark, contactId: "b", pingedUntilMs: 5350 },
      { ...mark, contactId: "c", pingedUntilMs: 6200 },
    ],
  };
  const find = vi.fn(() => plot);
  const db = {
    visibleSensorPings: { iter: () => pulses },
    ownScannerPlot: { sourceId: { find } },
  } as unknown as FlightInput["db"];
  const step = (at: number) => tick(helm, { db }, "system", 1, at);
  step(0);
  expect(find).not.toHaveBeenCalled();
  pulses.push(
    pulse,
    { ...pulse, id: "away", shipId: "other", systemId: "elsewhere" },
    { ...pulse, id: "right", shipId: "neighbour", x: 100 },
  );
  step(1000);
  step(1250);
  expect(play.mock.calls.map(([cue]) => cue)).toEqual([
    "ping-send",
    "ping-distant",
  ]);
  expect(play.mock.calls[1][2]).toBeGreaterThan(0.9);
  expect(play.mock.calls[1][5].muffle).toBeGreaterThan(0.5);
  step(1300);
  step(1350);
  step(2000);
  step(2200);
  step(2250);
  expect(play.mock.calls.slice(2).map(([cue]) => cue)).toEqual([
    "ping-return",
    "ping-return",
  ]);
  expect(play.mock.calls[2][2]).toBeLessThan(-0.9);
  tick(helm);
  step(2300);
  step(2310);
  expect(play).toHaveBeenCalledTimes(4);
});

it("keeps the quiet line and chip silent and plays once across the shield danger hysteresis", () => {
  const play = vi.fn(),
    tick = createFlightCues({ play, cameraAlpha: () => 0 });
  const db = {} as FlightInput["db"];
  const step = (failsInS: number) =>
    tick(
      helm,
      {
        db,
        notice: {
          kind: "hazard",
          title: "Field",
          stage: "fails",
          startsAtMs: 0,
          failsInS,
        },
      },
      "system",
    );
  step(100);
  step(55);
  step(21);
  expect(play).not.toHaveBeenCalled();
  step(20);
  step(22);
  step(18);
  step(19);
  expect(play.mock.calls).toEqual([["helm-danger", 0.62]]);
  step(31);
  step(14);
  expect(play).toHaveBeenCalledTimes(2);
});

it("hears a stripped gun ahead of lesser hits, and only boosts at achieved thrust on this hull", () => {
  const play = vi.fn(),
    update = vi.fn(),
    tick = createWorldSound({ ...createGameAudio(), play, update });
  const damage = (hp: number) => ({
    id: "id",
    objectId: "mount:left",
    hp,
    maxHp: 80,
    revision: 1n,
  });
  const step = (hp: number, boost: boolean) => {
    const shipSystems = {
      revision: 1n,
      shipId: "ship",
      damage: [
        { ...damage(hp + 1), id: "first", objectId: "mount:other" },
        damage(hp),
      ],
    } as SceneState["shipSystems"];
    const nozzle = {
      id: "r",
      placedObjectId: "ship:mount-bow#fore",
      nozzleX: 2,
      nozzleY: 8,
      exhaustX: 0,
      exhaustY: 1,
      height: 0,
      throttle: 0.8,
    };
    tick(
      {
        ...helm,
        shipSystems,
        flightActuators: [
          {
            ...nozzle,
            placedObjectId: "ship:mount-main#reverser",
            nozzleY: -10,
          },
          nozzle,
          { ...nozzle, placedObjectId: "other:mount-main", nozzleX: -500 },
        ],
      },
      {
        cruise: false,
        flight: { db: {} as FlightInput["db"], boost },
        systemId: "system",
        engineMounts: [],
        engineSlots: hp
          ? [{ mountId: "left", componentDefinitionId: "autocannon.sm" }]
          : [],
      },
    );
  };
  step(50, false);
  expect(update.mock.lastCall![0].retro).toBeUndefined();
  step(0, true);
  step(0, true);
  expect(play.mock.calls.map(([cue]) => cue)).toEqual(["gun-torn"]);
  expect(update.mock.lastCall![0].retro).toEqual({
    x: 2,
    z: -8,
    throttle: 0.8,
  });
});
