import { canOccupyDeck, walkDeckCircle } from "./construction-collision";
import type { DeckCollisionFrame } from "./construction-collision";
import { StationWaysAlone } from "./station-ways-alone";
import { stationStructure } from "./station-structure";
import { stationDeckFrame } from "./station-walk";
import {
  BODY_RADIUS_M,
  settleStationPlace,
  type StationWalker,
} from "./station-ways";
import { stationWaysPassages } from "./station-ways-passages";
import type { StationWaysInput } from "./station-ways-step";

/** A station without a database, for tests and the review page: the real walls,
 * doors, stairs and lifts of the plan and the walking step of the server. Not
 * used by the game. The plan has one unturned wing. */
export class StationWaysDouble extends StationWaysAlone {
  people = new Map<string, StationWalker>();
  writes = 0;
  constructor() {
    super(stationStructure("keystone", 3)!);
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
    const changes = this.stepWays([...this.people.values()], micros, extra);
    this.writes += changes.doors.size + changes.lifts.size + changes.gates.size;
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
      person.link,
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
    const [x, y] = walkDeckCircle(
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
