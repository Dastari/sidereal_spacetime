import { describe, expect, it, test } from "vitest";
import { SPRINT_SPEED_MPS, WALK_SPEED_MPS } from "@sidereal/sim";
import {
  canOccupyDeck,
  sweepDeckCircle,
  type DeckCollisionFrame,
} from "@sidereal/sim/construction-collision";
import {
  intentWalk,
  stepWalk,
  WALK_FRESH_MICROS,
} from "@sidereal/sim/walking-catch-up";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabWalkFrame } from "@sidereal/sim/prefab-construction";
import {
  createWalkPrediction,
  nearby,
  type WalkCommand,
} from "./walk-prediction";
import { every } from "@sidereal/content/test-every";

type Point = [number, number];
/** A deck 80 m by 80 m, with extra walls as needed. */
function deck(walls: [Point, Point][] = []): DeckCollisionFrame {
  const corners: Point[] = [
    [-40, -40],
    [40, -40],
    [40, 40],
    [-40, 40],
  ];
  return {
    shipId: "ship",
    deckId: "deck",
    fingerprint: "test",
    elevationM: 0,
    floors: [corners],
    obstacles: [],
    segments: [
      ...corners.map((a, i): [Point, Point] => [a, corners[(i + 1) % 4]]),
      ...walls,
    ].map(([a, b], i) => ({ id: `wall-${i}`, a, b, halfWidthM: 0.05 })),
  };
}
const OPEN = deck();
const FORWARD: WalkCommand = { dx: 0, dy: 1, sprint: false };

/** The server's walk step: 20 Hz, the newest received command and the module's own rules
 * for late steps, lapsed commands and owed time. Stalls stop its steps and its
 * replies, and its inbox waits. */
function session(options: {
  fps: number;
  frame?: (seconds: number) => DeckCollisionFrame;
  /** What the client believes, when it differs from the server. */
  clientFrame?: (seconds: number) => DeckCollisionFrame;
  command: (seconds: number) => WalkCommand | undefined;
  /** Server standstill as [start, length] in seconds. */
  gaps?: [number, number][];
  /** Replies held back in the network, with the server running normally. */
  holds?: [number, number][];
  /** Client frames that take this long. */
  hitches?: [number, number][];
  offline?: number;
  /** The client's repeats do not get out during a stall either. The server then
   * repays the owed time slowly, with the repeats that follow. */
  quiet?: boolean;
  /** After a stall the waiting world step runs before the waiting commands. */
  stepFirst?: boolean;
  speed?: (seconds: number, command: WalkCommand) => number;
  clientSpeed?: (seconds: number, command: WalkCommand) => number;
  start?: Point;
  jitter?: number;
}) {
  const nominal = (_: number, c: WalkCommand) =>
    c.sprint ? SPRINT_SPEED_MPS : WALK_SPEED_MPS;
  const {
    fps,
    frame = () => OPEN,
    clientFrame = frame,
    gaps = [],
    holds = [],
    hitches = [],
    offline = Infinity,
    stepFirst = false,
    quiet = false,
    speed = nominal,
    clientSpeed = speed,
    jitter = 0,
  } = options;
  const during = (list: [number, number][], at: number) =>
    list.find(([start, length]) => at >= start && at < start + length);
  const UP = 0.03,
    DOWN = 0.03;
  let body: Point = options.start ?? [0, 0];
  let received: { command?: WalkCommand; at: number } = { at: 0 };
  let owed = 0n;
  let lastStep = 0,
    nextTick = 0.013,
    order = 0;
  const inbox: { at: number; command?: WalkCommand; order: number }[] = [];
  const outbox: { at: number; body?: Point; answer?: () => void }[] = [];
  const prediction = createWalkPrediction();
  const shown = { localX: body[0], localY: body[1] };
  let view = body,
    answers = 0,
    settled = true;
  let sent = -9,
    sentKey = "",
    random = 7;
  const noise = () => (random = (random * 16807) % 2147483647) / 2147483647;
  const samples: {
    at: number;
    dt: number;
    shown: Point;
    speed: number;
    back: boolean;
    server: Point;
    truth: Point;
    predicted: boolean;
  }[] = [];
  let clock = 0;
  const micros = (at: number) => BigInt(Math.round(at * 1e6));
  const walk = (due: bigint) => {
    const c = received.command;
    if (!c) return;
    for (let left = Number(due) / 1e6; left > 1e-9; left -= 0.05) {
      const seconds = Math.min(0.05, left),
        norm = Math.max(1, Math.hypot(c.dx, c.dy)),
        v = speed(clock, c) / norm;
      body = sweepDeckCircle(
        frame(clock),
        { shipId: "ship", deckId: "deck", position: body },
        [c.dx * v * seconds, c.dy * v * seconds],
        0.3,
      ).position;
    }
  };
  const receive = () => {
    while (inbox.length && inbox[0].at <= clock) {
      const { command, order: answered } = inbox.shift()!;
      const pay = intentWalk(
        micros(lastStep),
        micros(received.at),
        owed,
        micros(clock),
        command?.dx === received.command?.dx &&
          command?.dy === received.command?.dy,
      );
      walk(pay.walk);
      owed = command && received.command ? pay.owed : 0n;
      received = { command, at: clock };
      outbox.push({
        at: clock + DOWN,
        answer: () => {
          if (command) answers++;
          else if (answered === order) settled = true;
        },
      });
      // The page hands the position over a little after the answer.
      outbox.push({ at: clock + DOWN + 0.04, body });
    }
  };
  const step = () => {
    if (clock < nextTick) return;
    const pay = stepWalk(
      micros(lastStep),
      micros(received.at),
      owed,
      micros(clock),
      micros(clock) - micros(received.at) < WALK_FRESH_MICROS,
    );
    walk(pay.walk);
    owed = received.command ? pay.owed : 0n;
    lastStep = clock;
    nextTick = Math.max(nextTick + 0.05, clock);
    outbox.push({ at: clock + DOWN + noise() * jitter, body });
  };
  const server = (until: number) => {
    // One millisecond at a time, so receipts and steps keep their true order.
    for (; clock < until; clock += 0.001) {
      if (during(gaps, clock) || clock >= offline) continue;
      if (stepFirst) step();
      receive();
      step();
    }
  };
  return {
    samples,
    run(seconds: number) {
      let at = samples.at(-1)?.at ?? 0;
      while (at < seconds) {
        const hitch = during(hitches, at);
        const dt = hitch ? hitch[1] : 1 / fps;
        at += dt;
        server(at);
        const command = options.command(at);
        const key = JSON.stringify(command);
        const silent = quiet && during(gaps, at) && key === sentKey;
        if (!silent && (key !== sentKey || (command && at - sent >= 0.1))) {
          inbox.push({ at: at + UP, command, order: ++order });
          if (command) settled = false;
          sent = at;
          sentKey = key;
        }
        if (!during(holds, at))
          while (outbox.length && outbox[0].at <= at) {
            const { body, answer } = outbox.shift()!;
            answer?.();
            if (body) view = body;
          }
        const before: Point = [shown.localX, shown.localY];
        const predicted = prediction.advance(shown, {
          place: "me",
          accepted: { x: view[0], y: view[1] },
          answers,
          settled,
          command,
          speedMps: command ? clientSpeed(at, command) : 0,
          frame: clientFrame(at),
          seconds: dt,
        });
        samples.push({
          at,
          dt,
          shown: [shown.localX, shown.localY],
          speed:
            Math.hypot(shown.localX - before[0], shown.localY - before[1]) / dt,
          back: prediction.steppingBack(),
          server: view,
          truth: body,
          predicted,
        });
      }
      return samples;
    },
  };
}
type Sample = ReturnType<ReturnType<typeof session>["run"]>[number];
const between = (samples: Sample[], from: number, to: number) =>
  samples.filter((s) => s.at > from && s.at <= to);
const apart = (s: Sample) =>
  Math.hypot(s.shown[0] - s.server[0], s.shown[1] - s.server[1]);
/** Constant speed and no backward frame while the key is held. */
function expectSteady(
  samples: Sample[],
  speed = WALK_SPEED_MPS,
  within = 0.05,
) {
  expect(samples.length).toBeGreaterThan(5);
  for (const s of samples) {
    expect(s.speed, `at ${s.at.toFixed(3)} s`).toBeGreaterThan(
      speed * (1 - within),
    );
    expect(s.speed, `at ${s.at.toFixed(3)} s`).toBeLessThan(
      speed * (1 + within),
    );
  }
  for (let i = 1; i < samples.length; i++)
    expect(samples[i].shown[1]).toBeGreaterThan(samples[i - 1].shown[1]);
}
/** After the stop: never far off, no jump, and on the server position in the end. */
function expectSettled(samples: Sample[], stopAt: number, off = 0.5) {
  // Below 0.3 m/s the legs stand still: only a few centimetres may pass that way.
  let slid = 0;
  for (const s of between(samples, stopAt + 0.02, 99)) {
    expect(s.speed * s.dt).toBeLessThan(0.12);
    if (s.speed < 0.3) slid += s.speed * s.dt;
  }
  expect(slid).toBeLessThan(0.09);
  const rest = samples.at(-1)!;
  expect(apart(rest)).toBeLessThan(0.01);
  const reached = samples.find((s) => s.at > stopAt)!;
  expect(
    Math.hypot(
      reached.shown[0] - rest.shown[0],
      reached.shown[1] - rest.shown[1],
    ),
  ).toBeLessThan(off);
}

describe.each([30, 60, 144])("held walking at %i fps", (fps) => {
  const held = (seconds: number) => (seconds < 5 ? FORWARD : undefined);
  it("starts on the key press and keeps one speed", () => {
    const samples = session({ fps, command: held }).run(8);
    expect(samples[1].speed).toBeCloseTo(WALK_SPEED_MPS, 5);
    expectSteady(between(samples, 0.05, 5 - 1 / fps));
    expectSettled(samples, 5);
  });
  it("walks through every server gap", () =>
    every(
      [
        [0.1, false],
        [0.2, false],
        [0.5, false],
        [0.8, false],
        [0.2, true],
        [0.5, true],
        [0.8, true],
      ],
      (gap, stepFirst) => {
        const samples = session({
          fps,
          command: held,
          stepFirst,
          gaps: [
            [1.51, gap],
            [3.27, gap],
          ],
          jitter: 0.02,
        }).run(8);
        expectSteady(between(samples, 0.05, 5 - 1 / fps));
        expectSettled(samples, 5);
      },
    ));
  it("keeps the pace while the server slowly repays a gap", () =>
    every([0.2, 0.5, 0.8], (gap) => {
      for (const jitter of [0, 0.05, 0.12]) {
        const samples = session({
          fps,
          command: (s) =>
            s < 2.6 + gap
              ? FORWARD
              : s < 6.5
                ? { dx: 0, dy: -1, sprint: false }
                : undefined,
          gaps: [
            [1.51, gap],
            [4.1, gap],
          ],
          quiet: true,
          jitter,
        }).run(10);
        expectSteady(between(samples, 0.05, 2.6 + gap - 1 / fps));
        const back = between(samples, 2.6 + gap + 1 / fps, 6.5 - 1 / fps);
        for (const s of back)
          expect(
            Math.abs(s.speed / WALK_SPEED_MPS - 1),
            `${jitter} at ${s.at.toFixed(3)} s`,
          ).toBeLessThan(0.05);
        for (let i = 1; i < back.length; i++)
          expect(back[i].shown[1]).toBeLessThan(back[i - 1].shown[1]);
        expectSettled(samples, 6.5, 0.7);
      }
    }));
  it("ignores a burst of replies", () =>
    every([0.1, 0.2, 0.5, 0.8], (gap) => {
      const samples = session({ fps, command: held, holds: [[2, gap]] }).run(8);
      expectSteady(between(samples, 0.05, 5 - 1 / fps));
      expectSettled(samples, 5);
    }));
  it("keeps the distance of a slow frame", () =>
    every([0.1, 0.25], (hitch) => {
      const samples = session({
        fps,
        command: held,
        hitches: [[2, hitch]],
      }).run(8);
      expectSteady(between(samples, 0.05, 5 - 1 / fps));
      expectSettled(samples, 5);
    }));
  it("walks on without a pull after a frame too slow for the server (#477)", () =>
    every([0.5, 0.8], (hitch) => {
      const samples = session({
        fps,
        command: held,
        hitches: [[2, hitch]],
      }).run(8);
      const steady = between(samples, 0.05, 5 - 1 / fps);
      expectSteady(steady.filter((s) => s.dt !== hitch));
      expectSettled(samples, 5);
    }));
  it("stops when released inside a gap", () =>
    every([0.2, 0.5, 0.8], (gap) => {
      for (const into of [0.1, gap / 2, gap - 0.05])
        for (const stepFirst of [true, false]) {
          const samples = session({
            fps,
            command: (s) => (s < 2 + into ? FORWARD : undefined),
            gaps: [[2, gap]],
            stepFirst,
          }).run(6);
          expectSteady(between(samples, 0.05, 2 + into - 1 / fps));
          // The server may have walked up to 0.2 s further than the key was held.
          expectSettled(samples, 2 + into, 1.05);
        }
    }));
  it("stops, turns back and changes to a sprint without a jump", () => {
    const samples = session({
      fps,
      command: (s) =>
        s < 2
          ? FORWARD
          : s < 4
            ? { dx: 0, dy: -1, sprint: false }
            : s < 5
              ? { dx: 0, dy: -1, sprint: true }
              : undefined,
    }).run(8);
    for (const s of between(samples, 0.05, 2 - 1 / fps))
      expect(s.speed).toBeCloseTo(WALK_SPEED_MPS, 0);
    for (const s of between(samples, 2 + 1 / fps, 4 - 1 / fps)) {
      expect(Math.abs(s.speed / WALK_SPEED_MPS - 1)).toBeLessThan(0.05);
    }
    for (const s of between(samples, 4 + 1 / fps, 5 - 1 / fps))
      expect(Math.abs(s.speed / SPRINT_SPEED_MPS - 1)).toBeLessThan(0.05);
    const back = between(samples, 2 + 1 / fps, 5 - 1 / fps);
    for (let i = 1; i < back.length; i++)
      expect(back[i].shown[1]).toBeLessThan(back[i - 1].shown[1]);
    expectSettled(samples, 5, 0.6);
  });
});

test("slides along a wall like the server and never crosses it", () => {
  const frame = deck([
    [
      [3, -40],
      [3, 40],
    ],
  ]);
  const samples = session({
    fps: 60,
    frame: () => frame,
    command: (s) =>
      s < 3 ? { dx: Math.SQRT1_2, dy: Math.SQRT1_2, sprint: false } : undefined,
    gaps: [[0.7, 0.5]],
  }).run(5);
  for (const s of samples) expect(s.shown[0]).toBeLessThan(3 - 0.35 + 1e-6);
  const sliding = between(samples, 1.6, 2.9);
  for (const s of sliding)
    expect(s.speed).toBeCloseTo(WALK_SPEED_MPS * Math.SQRT1_2, 0);
  expectSettled(samples, 3);
});

test("a door that closes in front of the body stops it there", () => {
  const door: [Point, Point] = [
    [-2, 6],
    [2, 6],
  ];
  const closed = deck([door]);
  const samples = session({
    fps: 60,
    frame: (s) => (s > 1 ? closed : OPEN),
    clientFrame: (s) => (s > 1.06 ? closed : OPEN),
    command: (s) => (s < 3 ? FORWARD : undefined),
  }).run(5);
  for (const s of samples) expect(s.shown[1]).toBeLessThan(6 - 0.35 + 1e-6);
  expect(between(samples, 2, 3).every((s) => s.speed < 0.01)).toBe(true);
  expect(apart(samples.at(-1)!)).toBeLessThan(0.01);
});

test("something only the server knows stops the body near it and lets it turn away", () => {
  const hidden = deck([
    [
      [-40, 6],
      [40, 6],
    ],
  ]);
  const samples = session({
    fps: 60,
    frame: () => hidden,
    clientFrame: () => OPEN,
    command: (s) =>
      s < 4 ? FORWARD : s < 5 ? { dx: 0, dy: -1, sprint: false } : undefined,
  }).run(7);
  expect(Math.max(...samples.map((s) => s.shown[1]))).toBeLessThan(5.65 + 2.3);
  const waiting = between(samples, 3.3, 3.95);
  expect(waiting.every((s) => apart(s) < 0.05 && s.speed < 0.1)).toBe(true);
  const turned = between(samples, 4.05, 4.9);
  for (const s of turned)
    expect(Math.abs(s.speed / WALK_SPEED_MPS - 1)).toBeLessThan(0.05);
  expect(apart(samples.at(-1)!)).toBeLessThan(0.01);
});

test("losing gravity changes the pace once and stays with the server", () => {
  const samples = session({
    fps: 60,
    speed: (s) => (s > 2 ? 0.625 : WALK_SPEED_MPS),
    // The row that says so arrives with the next positions.
    clientSpeed: (s) => (s > 2.06 ? 0.625 : WALK_SPEED_MPS),
    command: (s) => (s < 5 ? FORWARD : undefined),
  }).run(7);
  expect(Math.max(...between(samples, 2.06, 9).map(apart))).toBeLessThan(1.3);
  expect(between(samples, 3.5, 5).every((s) => apart(s) < 0.4)).toBe(true);
  expect(apart(samples.at(-1)!)).toBeLessThan(0.01);
});

test("an unexplained slow server ends prediction instead of running ahead", () => {
  const samples = session({
    fps: 60,
    speed: (s) => (s > 2 ? 1.2 : WALK_SPEED_MPS),
    clientSpeed: () => WALK_SPEED_MPS,
    command: (s) => (s < 6 ? FORWARD : undefined),
  }).run(7);
  expect(samples.some((s) => !s.predicted && s.at > 2)).toBe(true);
  expect(Math.max(...samples.map(apart))).toBeLessThan(4);
});

test("a dead connection brings the body to a natural stop", () => {
  const samples = session({
    fps: 60,
    offline: 2,
    command: () => FORWARD,
  }).run(6);
  const stopped = samples.find((s) => s.at > 2 && s.speed < 0.05)!;
  expect(stopped.at).toBeLessThan(4);
  expect(stopped.shown[1] - 2 * WALK_SPEED_MPS).toBeLessThan(6.5);
  const slowing = between(samples, 2.9, stopped.at);
  for (let i = 1; i < slowing.length; i++)
    expect(slowing[i].speed).toBeLessThan(slowing[i - 1].speed + 0.01);
  expect(
    between(samples, stopped.at + 0.2, 6).every((s) => s.speed < 0.05),
  ).toBe(true);
});

test("a parked ship settles the body as soon as the server has answered the release", () => {
  for (const fps of [30, 60, 144]) {
    const samples = session({
      fps,
      command: (s) => (s < 3 ? FORWARD : undefined),
      // The last positions and the answer arrive late and at once.
      holds: [[2.8, 0.7]],
      hitches: [[2.95, 0.3]],
    }).run(5);
    for (const s of between(samples, 4.3, 5))
      expect(apart(s)).toBeLessThan(0.01);
  }
});
test("a release inside a stall ends in one short step, facing the way it walked", () => {
  const ends: number[] = [];
  for (let k = 0; k < 48; k++) {
    const stop = 3 + (k >> 1) * 0.0137,
      fps = k % 2 ? 30 : 144;
    const samples = session({
      fps,
      command: (s) => (s < stop ? FORWARD : undefined),
      gaps: [[2.8, 0.5]],
    }).run(6);
    const rest = between(samples, stop + 0.02, 6),
      moving = rest.filter((s) => s.speed > 0.3);
    expectSettled(samples, stop, 0.7);
    if (!moving.length) continue;
    const end = samples.at(-1)!.shown[1] - rest[0].shown[1];
    ends.push(end);
    expect(moving.length / fps).toBeLessThan(0.6);
    // Only the way back is a step backwards, and it stays one to its end.
    expect(new Set(moving.map((s) => s.back))).toEqual(new Set([end < 0]));
  }
  expect(Math.min(...ends)).toBeLessThan(-0.1);
  expect(Math.max(...ends)).toBeGreaterThan(0.1);
});
test("a relocation is shown at once, not walked", () => {
  const prediction = createWalkPrediction();
  const shown = { localX: 0, localY: 0 };
  const base = {
    frame: OPEN,
    speedMps: 0,
    seconds: 1 / 60,
    answers: 0,
    settled: true,
  };
  prediction.advance(shown, { ...base, place: "a", accepted: { x: 0, y: 0 } });
  // Another deck, ship or character: the accepted replay places the body.
  expect(
    prediction.advance(shown, {
      ...base,
      place: "b",
      accepted: { x: 9, y: 4 },
    }),
  ).toBe(false);
  shown.localX = 9;
  shown.localY = 4;
  prediction.advance(shown, { ...base, place: "b", accepted: { x: 9, y: 4 } });
  prediction.advance(shown, {
    ...base,
    place: "b",
    accepted: { x: -12, y: 4 },
  });
  expect(shown).toEqual({ localX: -12, localY: 4 });
});

test("testing only the walls near the body gives the same walk as the whole ship", () => {
  const frame = prefabWalkFrame(
    PREFAB_SHIPS.find((p) => p.id === "fed.m.wayfarer")!,
    defaultPrefabComponentCatalog(),
  );
  let random = 11;
  const pick = (from: number, to: number) =>
    from +
    ((random = (random * 16807) % 2147483647) / 2147483647) * (to - from);
  const all = frame.floors.flat();
  const range = (axis: 0 | 1) =>
    [
      Math.min(...all.map((p) => p[axis])),
      Math.max(...all.map((p) => p[axis])),
    ] as const;
  let checked = 0,
    slid = 0;
  for (let i = 0; i < 4000 && checked < 150; i++) {
    const centre: Point = [pick(...range(0)), pick(...range(1))];
    const at: Point = [centre[0] + pick(-2, 2), centre[1] + pick(-2, 2)];
    const start = { shipId: frame.shipId, deckId: frame.deckId, position: at };
    if (!canOccupyDeck(frame, start, 0.3)) continue;
    checked++;
    const local = nearby(frame, centre);
    expect(canOccupyDeck(local, start, 0.3)).toBe(true);
    const delta: Point = [pick(-1.5, 1.5), pick(-1.5, 1.5)];
    const whole = sweepDeckCircle(frame, start, delta, 0.3).position;
    expect(sweepDeckCircle(local, start, delta, 0.3).position).toEqual(whole);
    if (
      Math.hypot(whole[0] - at[0] - delta[0], whole[1] - at[1] - delta[1]) >
      0.01
    )
      slid++;
  }
  expect(checked).toBe(150);
  expect(slid).toBeGreaterThan(20);
});

test("the drawn body is nearer to where the server will aim from than the last accepted position", () => {
  // The aim angle is measured on the drawn body and the server fires from its own.
  const samples = session({ fps: 60, command: () => FORWARD }).run(4);
  const uplink = 0.03;
  const walking = between(samples, 1, 3.5);
  const error = (from: (s: Sample) => Point) =>
    walking.reduce((sum, s) => {
      const then = samples.find((other) => other.at >= s.at + uplink)!;
      return sum + Math.abs(from(s)[1] - then.truth[1]);
    }, 0) / walking.length;
  expect(error((s) => s.shown)).toBeLessThan(error((s) => s.server));
});
