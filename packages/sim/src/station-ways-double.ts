import type { StationPoint, StationRect } from "@sidereal/content/station-plan";
import {
  canOccupyDeck,
  sweepDeckCircle,
  type DeckColliderSegment,
  type DeckCollisionFrame,
} from "./construction-collision";
import type { StationDoorState } from "./station-door";
import type { StationLiftState } from "./station-lift";
import {
  BODY_RADIUS_M,
  settleStationPlace,
  stationWayCollision,
  stationWayGaps,
  type StationLive,
  type StationWalker,
  type StationWays,
} from "./station-ways";
import { stepStationWays, type StationWaysInput } from "./station-ways-step";

/** Stands in for the station hosting of the core lane in tests and in the review
 * page: plain room walls, floors and one walking step. Not used by the game. */
const WALL_HALF_M = 0.1;

type Deck = { segments: DeckColliderSegment[]; floors: StationRect[] };
export function doubleDeck(ways: StationWays, deck: number): Deck {
  const { plan } = ways;
  const rooms = plan.rooms.filter((r) => r.deck === deck);
  const gaps: [StationPoint, StationPoint][] = plan.doors
    .filter((d) => d.deck === deck)
    .map((d) =>
      d.axis === "x"
        ? [
            [d.at[0] - d.width / 2, d.at[1]],
            [d.at[0] + d.width / 2, d.at[1]],
          ]
        : [
            [d.at[0], d.at[1] - d.width / 2],
            [d.at[0], d.at[1] + d.width / 2],
          ],
    );
  const rails = stationWayGaps(ways, "main", deck).map(
    ({ a, b }) => [a, b] as [StationPoint, StationPoint],
  );
  const segments: DeckColliderSegment[] = [];
  for (const room of rooms) {
    const [x0, y0, x1, y1] = room.rect;
    const edges: [StationPoint, StationPoint][] = [
      [
        [x0, y0],
        [x1, y0],
      ],
      [
        [x0, y1],
        [x1, y1],
      ],
      [
        [x0, y0],
        [x0, y1],
      ],
      [
        [x1, y0],
        [x1, y1],
      ],
    ];
    edges.forEach(([a, b], i) => {
      const along = i < 2 ? 0 : 1,
        across = 1 - along;
      const cuts = [...gaps, ...(room.kind === "void" ? rails : [])]
        .filter(([p, q]) => p[across] === a[across] && q[across] === a[across])
        .map(([p, q]) => [p[along]!, q[along]!] as const)
        .filter(([p, q]) => q > a[along]! && p < b[along]!)
        .sort((p, q) => p[0] - q[0]);
      let from = a[along]!;
      const put = (to: number) => {
        if (to - from > 1e-6) {
          const p: StationPoint = [...a],
            q: StationPoint = [...a];
          p[along] = from;
          q[along] = to;
          segments.push({
            id: `${room.id}:${i}:${from}`,
            a: p,
            b: q,
            halfWidthM: WALL_HALF_M,
          });
        }
      };
      for (const [p, q] of cuts) {
        put(p);
        from = Math.max(from, q);
      }
      put(b[along]!);
    });
  }
  return {
    segments,
    floors: rooms.filter((r) => r.kind !== "void").map((r) => r.rect),
  };
}

export class StationWaysDouble {
  now = 1_000_000_000n;
  people = new Map<string, StationWalker>();
  doors = new Map<string, StationDoorState>();
  lifts = new Map<string, StationLiftState>();
  writes = 0;
  private decks = new Map<number, Deck>();
  live: StationLive = {
    door: (id) => this.doors.get(id),
    lift: (id) => this.lifts.get(id),
  };
  constructor(readonly ways: StationWays) {}
  add(id: string, deck: number, x: number, y: number, staff = false) {
    this.people.set(
      id,
      Object.assign(
        settleStationPlace(this.ways, this.live, {
          wing: "main",
          deck,
          x,
          y,
          link: "",
        }),
        { id, staff },
      ),
    );
    return this.people.get(id)!;
  }
  /** One world step of 50 ms: doors and lifts first, then the walkers. */
  step(
    moves: Record<string, readonly [number, number]> = {},
    extra: Partial<StationWaysInput> = {},
    micros = 50_000n,
  ) {
    this.now += micros;
    const changes = stepStationWays(
      this.ways,
      this.live,
      {
        people: [...this.people.values()],
        doors: [...this.doors.keys()],
        lifts: [...this.lifts.keys()],
        ...extra,
      },
      this.now,
    );
    this.writes += changes.doors.size + changes.lifts.size;
    for (const [id, state] of changes.doors)
      if (state) this.doors.set(id, state);
      else this.doors.delete(id);
    for (const [id, state] of changes.lifts) this.lifts.set(id, state);
    for (const { lift, deck } of changes.arrivals)
      for (const [id, person] of this.people)
        if (person.link === lift) this.people.set(id, { ...person, deck });
    for (const [id, [vx, vy]] of Object.entries(moves))
      this.walk(id, vx * 0.05, vy * 0.05);
    return changes;
  }
  frame(person: StationWalker): DeckCollisionFrame {
    let deck = this.decks.get(person.deck);
    if (!deck)
      this.decks.set(person.deck, (deck = doubleDeck(this.ways, person.deck)));
    const mine = stationWayCollision(this.ways, this.live, person, this.now);
    return {
      shipId: "station",
      deckId: String(person.deck),
      fingerprint: "",
      elevationM: 0,
      floors: [...deck.floors, ...mine.floors].map(([x0, y0, x1, y1]) => [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ]),
      obstacles: [],
      segments: [...deck.segments, ...mine.segments],
    };
  }
  walk(id: string, dx: number, dy: number) {
    const person = this.people.get(id)!;
    const frame = this.frame(person);
    const start = {
      shipId: "station",
      deckId: String(person.deck),
      position: [person.x, person.y] as [number, number],
    };
    if (!canOccupyDeck(frame, start, BODY_RADIUS_M))
      throw Error(`${id} is stuck at ${person.deck}: ${person.x},${person.y}`);
    const [x, y] = sweepDeckCircle(
      frame,
      start,
      [dx, dy],
      BODY_RADIUS_M,
    ).position;
    this.people.set(id, {
      ...person,
      ...settleStationPlace(this.ways, this.live, { ...person, x, y }),
    });
  }
  /** Walk straight to a point. Returns the ticks it took. */
  walkTo(
    id: string,
    x: number,
    y: number,
    opts: { speed?: number; ticks?: number; each?: () => void } = {},
  ) {
    const speed = opts.speed ?? 4.8;
    for (let tick = 0; tick < (opts.ticks ?? 400); tick++) {
      const p = this.people.get(id)!;
      const dx = x - p.x,
        dy = y - p.y,
        left = Math.hypot(dx, dy);
      if (left < 0.02) return tick;
      const v = Math.min(speed, left / 0.05);
      this.step({ [id]: [(dx / left) * v, (dy / left) * v] });
      opts.each?.();
    }
    const p = this.people.get(id)!;
    throw Error(
      `${id} did not get to ${x},${y}; is at ${p.deck}: ${p.x},${p.y}`,
    );
  }
}
