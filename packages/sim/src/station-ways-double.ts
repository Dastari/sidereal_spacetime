import {
  canOccupyDeck,
  sweepDeckCircle,
  type DeckCollisionFrame,
} from "./construction-collision";
import type { StationGateState } from "./station-checkpoint";
import type { StationDoorState } from "./station-door";
import type { StationLiftState } from "./station-lift";
import { stationStructure } from "./station-structure";
import { stationDeckFrame } from "./station-walk";
import {
  BODY_RADIUS_M,
  settleStationPlace,
  type StationLive,
  type StationWalker,
} from "./station-ways";
import { stationWaysOf, stationWaysPassages } from "./station-ways-passages";
import { stepStationWays, type StationWaysInput } from "./station-ways-step";

/** A station without a database, for tests and the review page: the real walls,
 * doors, stairs and lifts of the plan and the walking step of the server. Not
 * used by the game. The plan has one unturned wing. */
export class StationWaysDouble {
  now = 1_000_000_000n;
  people = new Map<string, StationWalker>();
  doors = new Map<string, StationDoorState>();
  lifts = new Map<string, StationLiftState>();
  gates = new Map<string, StationGateState>();
  writes = 0;
  readonly station = stationStructure("keystone", 1)!;
  readonly ways = stationWaysOf(this.station);
  live: StationLive = {
    door: (id) => this.doors.get(id),
    lift: (id) => this.lifts.get(id),
    gate: (id) => this.gates.get(id),
  };
  /** What the server would send: a row for everything that is not at rest. */
  rows() {
    return {
      doors: [...this.doors].map(([wayId, d]) => ({
        wayId,
        open: d.open,
        fromOpen: d.from,
        sinceMicros: d.since,
        locked: d.locked,
        refused: d.refused,
      })),
      lifts: [...this.lifts].map(([liftId, l]) => ({
        liftId,
        phase: l.phase as string,
        sinceMicros: l.since,
        fromDeck: l.from,
        toDeck: l.to,
        goingUp: l.up,
        calls: l.calls,
      })),
      gates: [...this.gates].map(([gateId, g]) => ({
        gateId,
        closed: g.closed,
        shows: g.shows as string,
        sinceMicros: g.since,
      })),
    };
  }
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
        gates: [...this.gates.keys()],
        ...extra,
      },
      this.now,
    );
    this.writes += changes.doors.size + changes.lifts.size + changes.gates.size;
    for (const [id, state] of changes.doors)
      if (state) this.doors.set(id, state);
      else this.doors.delete(id);
    for (const [id, state] of changes.gates)
      if (state) this.gates.set(id, state);
      else this.gates.delete(id);
    for (const [id, state] of changes.lifts) this.lifts.set(id, state);
    for (const { lift, deck } of changes.arrivals)
      for (const [id, person] of this.people)
        if (person.link === lift) this.people.set(id, { ...person, deck });
    for (const [id, [vx, vy]] of Object.entries(moves))
      this.walk(id, vx * 0.05, vy * 0.05);
    return changes;
  }
  frame(person: StationWalker): DeckCollisionFrame {
    return stationDeckFrame(
      this.station,
      "station",
      person.deck,
      stationWaysPassages(this.station, this.live, this.doors.keys(), this.now),
      person,
    )!;
  }
  walk(id: string, dx: number, dy: number) {
    const person = this.people.get(id)!;
    const frame = this.frame(person);
    const start = {
      shipId: "station",
      deckId: frame.deckId,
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
