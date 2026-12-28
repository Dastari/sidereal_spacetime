import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { describe, expect, it } from "vitest";
import { canOccupyDeck, walkDeckCircle } from "./construction-collision";
import { overheadBlockers, stationGantries } from "./gantry";
import { LINE_DESIGNS, lineObstacles, lineRoom } from "./factory-line-designs";
import { CLOSED_PASSAGES, stationStructure } from "./station-structure";
import { stationDeckFrame } from "./station-walk";
import { BODY_RADIUS_M, joinsDecks } from "./station-ways";
import { settleStationWalk, stationWaysOf } from "./station-ways-passages";

const station = stationStructure("keystone", 3)!,
  live = {
    door: () => undefined,
    lift: () => undefined,
    gate: () => undefined,
  };
type Spot = { x: number; y: number; link: string; z: number };
const settle = (deck: number, x: number, y: number, link: string): Spot => {
  const { linkId, z } = settleStationWalk(
    station,
    live,
    { deck, x, y },
    0n,
    link,
  );
  return { x, y, link: linkId, z };
};
/** One step by the rules of the server, or nothing when something is in the way. */
function step(deck: number, from: Spot, dx: number, dy: number) {
  const frame = stationDeckFrame(
      station,
      "s",
      deck,
      CLOSED_PASSAGES,
      from,
      from.link,
    )!,
    start = {
      shipId: "s",
      deckId: frame.deckId,
      position: [from.x, from.y] as [number, number],
    };
  expect(
    canOccupyDeck(frame, start, BODY_RADIUS_M),
    `stuck at ${JSON.stringify(from)}`,
  ).toBe(true);
  // Where one can go, not how fast.
  const [x, y] = walkDeckCircle(
    { ...frame, pace: undefined },
    start,
    [dx, dy],
    BODY_RADIUS_M,
  ).position;
  return Math.hypot(x - from.x - dx, y - from.y - dy) < 1e-6
    ? settle(deck, x, y, from.link)
    : undefined;
}
const STEP = 0.25;

describe("gantries of the test station", () => {
  for (const model of stationGantries(KEYSTONE_PLAN).values()) {
    const { id, deck, stairs, heightM } = model.gantry,
      floorM = (deck - stationWaysOf(station).zeroDeck) * 5;
    it(`${id}: from the first stairs one gets everywhere, and down by every other`, () => {
      const feet = stairs.map(({ rect: [x0, y0, x1, y1], up }) => ({
        x: up === "e" ? x0 - 0.5 : up === "w" ? x1 + 0.5 : (x0 + x1) / 2,
        y: up === "n" ? y0 - 0.5 : up === "s" ? y1 + 0.5 : (y0 + y1) / 2,
      }));
      const first = settle(deck, feet[0]!.x, feet[0]!.y, "");
      expect(first).toMatchObject({ link: "", z: floorM });
      const seen = new Map<string, Spot>(),
        ways = [first],
        key = (s: Spot) =>
          `${Math.round(s.x / STEP)},${Math.round(s.y / STEP)},${s.link}`;
      while (ways.length) {
        const from = ways.pop()!;
        for (const [dx, dy] of [
          [STEP, 0],
          [-STEP, 0],
          [0, STEP],
          [0, -STEP],
        ] as const) {
          const to = step(deck, from, dx, dy);
          if (!to || seen.has(key(to))) continue;
          // No step is higher than the stairs are steep.
          expect(Math.abs(to.z - from.z)).toBeLessThan(STEP * 3.01);
          seen.set(key(to), to);
          // On the floor of the room it goes on only near the stairs.
          if (
            to.link === id ||
            feet.some((f) => Math.hypot(f.x - to.x, f.y - to.y) < 1)
          )
            ways.push(to);
        }
      }
      const spots = [...seen.values()];
      for (const [x, y] of model.tiles)
        expect(
          spots.some(
            (s) =>
              s.link === id &&
              s.z === floorM + heightM &&
              Math.abs(s.x - x - 0.5) < 0.5 &&
              Math.abs(s.y - y - 0.5) < 0.5,
          ),
          `tile ${x},${y}`,
        ).toBe(true);
      for (const { x, y } of feet)
        expect(
          spots.some(
            (s) => s.link === "" && Math.hypot(s.x - x, s.y - y) < 0.4,
          ),
          `foot at ${x},${y}`,
        ).toBe(true);
    });
  }

  it("climbs a ladder hand over hand, however the time is cut into steps", () => {
    const [ring] = [...stationGantries(KEYSTONE_PLAN).values()].filter(
        ({ gantry }) => gantry.stairs.some(({ kind }) => kind === "ladder"),
      ),
      { id, deck, stairs } = ring!.gantry,
      { rect } = stairs.find(({ kind }) => kind === "ladder")!;
    const seconds = [0.02, 0.05, 0.1].map((dt) => {
      let at = settle(deck, rect[2] + 0.1, (rect[1] + rect[3]) / 2, ""),
        t = 0;
      const foot = at.z;
      for (; at.z < foot + 2.99 && t < 9; t += dt) {
        const frame = stationDeckFrame(
          station,
          "s",
          deck,
          CLOSED_PASSAGES,
          at,
          at.link,
        )!;
        const [x, y] = walkDeckCircle(
          frame,
          { shipId: "s", deckId: frame.deckId, position: [at.x, at.y] },
          [-4.8 * dt, 0],
          BODY_RADIUS_M,
        ).position;
        at = settle(deck, x, y, at.link);
      }
      expect(at.link).toBe(id);
      return t;
    });
    for (const t of seconds) {
      expect(t).toBeGreaterThan(1.5);
      expect(t).toBeLessThan(2.6);
    }
    expect(Math.max(...seconds) - Math.min(...seconds)).toBeLessThan(0.15);
  });

  it("passes over people: from below nobody gets onto it but by the stairs", () => {
    expect(settle(1, 110, 44, "")).toMatchObject({ link: "", z: -5 });
    expect(settle(1, 110, 44, "factory-ring")).toMatchObject({
      link: "factory-ring",
      z: -2,
    });
    expect(joinsDecks(stationWaysOf(station), "factory-ring")).toBe(false);
  });
  it("puts who was on a gantry that is gone back on the floor", () => {
    expect(settle(1, 110, 44, "a-gantry-that-was")).toMatchObject({
      link: "",
      z: -5,
    });
  });
  it("stands clear of machines and belts", () => {
    const boxes = LINE_DESIGNS.filter(
      ({ id }) => lineRoom(id) === "factory",
    ).flatMap(({ id, layout, origin }) => lineObstacles(id, layout, origin));
    for (const { id, boxes: legs } of overheadBlockers(KEYSTONE_PLAN))
      for (const {
        rect: [x0, y0, x1, y1],
      } of legs)
        for (const { id: line, vertices } of boxes) {
          const [xs, ys] = [0, 1].map((k) => vertices.map((v) => v[k]!)) as [
            number[],
            number[],
          ];
          expect(
            x1 <= Math.min(...xs) ||
              x0 >= Math.max(...xs) ||
              y1 <= Math.min(...ys) ||
              y0 >= Math.max(...ys),
            `${id} at ${x0},${y0} stands in ${line}`,
          ).toBe(true);
        }
  });
});
