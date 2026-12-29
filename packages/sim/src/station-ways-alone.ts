import type { StationGateState } from "./station-checkpoint";
import type { StationDoorState } from "./station-door";
import type { StationLiftState } from "./station-lift";
import type { CompiledStation } from "./station-structure";
import type { StationLive, StationWalker } from "./station-ways";
import { stationWaysOf } from "./station-ways-passages";
import { stepStationWays, type StationWaysInput } from "./station-ways-step";

/** The doors, stairs and lifts of a station that is not in the world: the rules of the
 * server, kept in memory. For drafts that somebody walks through (#876) and for tests. */
export class StationWaysAlone {
  now = 1_000_000_000n;
  doors = new Map<string, StationDoorState>();
  lifts = new Map<string, StationLiftState>();
  gates = new Map<string, StationGateState>();
  readonly ways;
  private liveRevision = 0;
  readonly live: StationLive;
  constructor(readonly station: CompiledStation) {
    this.ways = stationWaysOf(station);
    const self = this;
    this.live = {
      get revision() {
        return self.liveRevision;
      },
      door: (id) => this.doors.get(id),
      lift: (id) => this.lifts.get(id),
      gate: (id) => this.gates.get(id),
    };
  }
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
  /** One world step for the doors, lifts and gates. */
  stepWays(
    people: readonly StationWalker[],
    micros: bigint,
    extra: Partial<StationWaysInput> = {},
  ) {
    this.now += micros;
    const changes = stepStationWays(
      this.ways,
      this.live,
      {
        people,
        doors: [...this.doors.keys()],
        lifts: [...this.lifts.keys()],
        gates: [...this.gates.keys()],
        ...extra,
      },
      this.now,
    );
    for (const [id, state] of changes.doors)
      if (state) this.doors.set(id, state);
      else this.doors.delete(id);
    for (const [id, state] of changes.gates)
      if (state) this.gates.set(id, state);
      else this.gates.delete(id);
    for (const [id, state] of changes.lifts) this.lifts.set(id, state);
    if (changes.doors.size || changes.gates.size || changes.lifts.size)
      this.liveRevision++;
    return changes;
  }
}
