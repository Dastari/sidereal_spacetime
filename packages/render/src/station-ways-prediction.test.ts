import { expect, it } from "vitest";
import { every } from "@sidereal/content/test-every";
import { StationWaysDouble } from "@sidereal/sim/station-ways-double";
import {
  createStationClock,
  createStationDoorGuess,
  createStationFooting,
} from "@sidereal/sim/station-ways-client";
import { stationHeight, stationStairPace } from "@sidereal/sim/station-ways";
import { createWalkPrediction } from "./crew/walk-prediction";

/** The player's own body as the client draws it, 60 times a second, while the
 * server is `delay` seconds away in both directions. */
function played(
  start: [deck: number, x: number, y: number],
  heading: (at: { x: number; y: number }) => [number, number],
  seconds: number,
  delay: number,
  sprint = false,
) {
  const speed = sprint ? 6.72 : 4.8;
  const world = new StationWaysDouble();
  world.add("me", ...start);
  const prediction = createWalkPrediction(),
    footing = createStationFooting(),
    guess = createStationDoorGuess();
  const shown = { localX: start[1], localY: start[2] };
  type Sent = { at: number; command: [number, number] };
  const sent: Sent[] = [];
  /** What the client has received: position, deck and live state of a moment ago. */
  const history: {
    at: number;
    x: number;
    y: number;
    deck: number;
    now: bigint;
    answers: number;
    live: ReturnType<typeof snapshot>;
  }[] = [];
  const snapshot = () => {
    const doors = new Map(world.doors),
      lifts = new Map(world.lifts),
      gates = new Map(world.gates);
    return {
      door: (id: string) => doors.get(id),
      lift: (id: string) => lifts.get(id),
      gate: (id: string) => gates.get(id),
      openRows: [...doors.keys()],
    };
  };
  let answers = 0;
  const drawn: { t: number; x: number; y: number; z: number; deck: number }[] =
    [];
  const save = (at: number) => {
    const { x, y, deck } = world.people.get("me")!;
    history.push({ at, x, y, deck, now: world.now, answers, live: snapshot() });
  };
  save(-1);
  let server = 0;
  for (let frame = 0; frame / 60 < seconds; frame++) {
    const t = frame / 60;
    const command = heading({ x: shown.localX, y: shown.localY });
    sent.push({ at: t, command });
    while (server <= t) {
      const arrived = sent.filter((s) => s.at <= server - delay).at(-1);
      const [dx, dy] = arrived?.command ?? [0, 0];
      world.step({ me: [dx * speed, dy * speed] });
      if (dx || dy) answers++;
      save(server);
      server += 0.05;
    }
    const got = history.filter((h) => h.at <= t - delay).at(-1) ?? history[0]!;
    const now = got.now + BigInt(Math.round((t - delay - got.at) * 1e6));
    const visit = "me/keystone/1";
    const { deck: deckNow } = footing.settle(
      world.station,
      got.live,
      visit,
      got,
      { x: shown.localX, y: shown.localY },
      now,
      1 / 60,
    );
    const live = guess(
      world.station,
      got.live,
      { deck: deckNow, x: shown.localX, y: shown.localY },
      now,
    );
    prediction.advance(shown, {
      place: visit,
      accepted: got,
      answers: got.answers,
      settled: false,
      command: { dx: command[0], dy: command[1], sprint },
      speedMps: speed,
      frame: footing.frame(world.station, "station", live, now, 1 / 60)!,
      seconds: 1 / 60,
    });
    const feet = footing.settle(
      world.station,
      live,
      visit,
      got,
      { x: shown.localX, y: shown.localY },
      now,
    );
    drawn.push({
      t,
      x: shown.localX,
      y: shown.localY,
      z: feet.z,
      deck: feet.deck,
    });
  }
  return { world, drawn };
}

it("climbs a stair without a stutter or a jump, walking and sprinting, near the server and far", () =>
  every(
    [
      [0.03, false],
      [0.1, false],
      [0.2, false],
      [0.03, true],
      [0.2, true],
    ],
    (delay, sprint) => {
      const { drawn, world } = played(
        [2, 118, 60.8],
        ({ y }) => (y < 74 ? [0, 1] : [0, 0]),
        5,
        delay,
        sprint,
      );
      const stair = world.ways.stairs.get("l1-stair-1")!;
      // Steady walking begins once the first answers are in.
      const steady = drawn.filter((d) => d.t > 0.8 && d.y > 62 && d.y < 73.5);
      expect(steady.length).toBeGreaterThan(60);
      for (let i = 1; i < steady.length; i++) {
        const [a, b] = [steady[i - 1]!, steady[i]!];
        const pace = (b.y - a.y) * 60;
        const expected =
          (sprint ? 6.72 : 4.8) * stationStairPace(stair, 118, (a.y + b.y) / 2);
        // A correction on the way takes or gives 0.2 m/s, which nobody sees.
        expect(Math.abs(pace - expected), `pace at ${b.y}`).toBeLessThan(0.25);
        expect(b.z - a.z, `height at ${b.y}`).toBeGreaterThanOrEqual(0);
        expect(b.z - a.z, `height at ${b.y}`).toBeLessThan(0.08);
      }
      // Two decks, changed once, although the server says so later.
      const decks = drawn
        .map((d) => d.deck)
        .filter((d, i, all) => d !== all[i - 1]);
      expect(decks).toEqual([2, 3]);
      expect(drawn.at(-1)!.z).toBeCloseTo(5, 6);
      expect(world.people.get("me")!.deck).toBe(3);
    },
  ));

it("does not stop at a sliding door", () =>
  every(
    [
      [134, 0.03],
      [134, 0.2],
      [130, 0.1],
      [129, 0.1],
      [129, 0.2],
    ],
    (x, delay) => {
      const { drawn } = played([2, x, 52.5], () => [0, 1], 3, delay);
      const steady = drawn.filter((d) => d.t > 0.7);
      for (let i = 1; i < steady.length; i++)
        expect(
          (steady[i]!.y - steady[i - 1]!.y) * 60,
          `pace at ${steady[i]!.y}`,
        ).toBeGreaterThan(4.3);
      expect(steady.at(-1)!.y).toBeGreaterThan(62);
    },
  ));

it("guesses only doors that must open for anybody", () => {
  const world = new StationWaysDouble(),
    rows = { ...world.live, openRows: [] };
  const guessed = (door: string, off = 1.2) => {
    const way = world.ways.doorways.get(door)!,
      { rect } = world.ways.rooms.get(
        way.inner === way.door.a ? way.door.b : way.door.a,
      )!;
    const at = [(way.a[0] + way.b[0]) / 2, (way.a[1] + way.b[1]) / 2],
      across = 1 - way.axis;
    at[across]! += rect[across]! < at[across]! - 0.1 ? -off : off;
    const live = createStationDoorGuess()(
      world.station,
      rows,
      { deck: way.door.deck, x: at[0]!, y: at[1]! },
      world.now,
    );
    return live.openRows.includes(door);
  };
  expect(guessed("atrium--lobby")).toBe(true);
  expect(guessed("inspect--exchange")).toBe(false);
  expect(guessed("refitgal--refit")).toBe(false);
  world.doors.set("atrium--lobby", {
    open: false,
    from: 0,
    since: 0n,
    clearedAt: 0n,
    locked: true,
    refused: false,
  });
  expect(guessed("atrium--lobby")).toBe(false);
});

it("keeps the server's deck when its own guess was wrong", () => {
  const world = new StationWaysDouble(),
    footing = createStationFooting();
  const at = { x: 134, y: 70 };
  const settle = (deck: number, seconds = 0) =>
    footing.settle(
      world.station,
      world.live,
      "me/keystone/1",
      { deck },
      at,
      world.now,
      seconds,
    ).deck;
  expect(settle(2)).toBe(2);
  expect(settle(1, 0.1)).toBe(2);
  for (let i = 0; i < 20; i++) settle(1, 0.1);
  expect(settle(1)).toBe(1);
});

it("tells the server's time from late messages and never runs backwards", () => {
  const clock = createStationClock();
  // This computer is 40 s behind the server; messages take 60 to 300 ms.
  const server = (localMs: number) => BigInt((localMs + 40_000) * 1000);
  let last = clock.now(1000, 0.016);
  for (let i = 0; i < 200; i++) {
    const local = 1000 + i * 16;
    if (i % 9 === 0) clock.sample(server(local - 60 - ((i * 37) % 240)), local);
    const now = clock.now(local, 0.016);
    expect(now).toBeGreaterThanOrEqual(last);
    last = now;
  }
  const late = Number(server(1000 + 199 * 16) - last) / 1000;
  expect(late).toBeGreaterThan(40);
  expect(late).toBeLessThan(130);
  // Ordinary jitter afterwards moves it by a few milliseconds a second at most.
  clock.sample(server(4300 - 40), 4300);
  const before = clock.now(4300, 0.016),
    after = clock.now(4316, 0.016);
  expect(Number(after - before)).toBeLessThan(20_000);
});
