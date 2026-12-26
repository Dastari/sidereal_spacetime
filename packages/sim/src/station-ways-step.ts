import {
  stationAirlockTurn,
  stationDoorFraction,
  stepStationDoor,
  type StationDoorState,
} from "./station-door";
import { stepStationGate, type StationGateState } from "./station-checkpoint";
import { stepStationLift, type StationLiftState } from "./station-lift";
import {
  liftOf,
  senseStationDoors,
  senseStationGates,
  stationShaftBlocked,
  type StationDoorCrowd,
  type StationGate,
  type StationLive,
  type StationWalker,
  type StationWays,
} from "./station-ways";

export interface StationWaysInput {
  people: readonly StationWalker[];
  /** Doors and lifts that have a stored state. */
  doors: Iterable<string>;
  lifts: Iterable<string>;
  gates: Iterable<string>;
  /** The rules of this station's checkpoint. Everybody may pass without them. */
  mayPass?: (person: StationWalker, gate: StationGate) => boolean;
  /** Doors whose button was pressed by somebody who may. */
  pressed?: ReadonlySet<string>;
  /** Doors that stand open for everybody, locked or not: people leave by them. */
  held?: ReadonlySet<string>;
  /** Rooms with a fight in them: their blast doors stay shut. */
  fights?: ReadonlySet<string>;
  /** What moves a door, and whether a lift has power. Without it all have. */
  power?: {
    door(id: string): "mains" | "cell" | "crank";
    lift(id: string): boolean;
  };
  /** Loose things standing in cabins, by lift. */
  loose?: ReadonlyMap<string, number>;
}
export interface StationWaysChanges {
  /** Only what has to be written. undefined: remove the state. */
  doors: Map<string, StationDoorState | undefined>;
  lifts: Map<string, StationLiftState>;
  gates: Map<string, StationGateState | undefined>;
  /** Everybody and everything in this cabin is on this deck now. */
  arrivals: { lift: string; deck: number }[];
}
/** People may hold one side of an airlock this long while others wait. */
const AIRLOCK_PATIENCE_MICROS = 8_000_000n;

/** One look at every way of a station. The work grows with the people and with
 * the doors that are doing something, not with the size of the station. */
export function stepStationWays(
  ways: StationWays,
  live: StationLive,
  input: StationWaysInput,
  now: bigint,
): StationWaysChanges {
  const changes: StationWaysChanges = {
    doors: new Map(),
    lifts: new Map(),
    gates: new Map(),
    arrivals: [],
  };
  const crowds = senseStationDoors(ways, input.people);
  const due = new Set<string>([
    ...crowds.keys(),
    ...input.doors,
    ...(input.held ?? []),
    ...(input.pressed ?? []),
  ]);
  const write = (id: string, next: StationDoorState | undefined) => {
    if (next !== live.door(id)) changes.doors.set(id, next);
  };
  const crank = (id: string) => input.power?.door(id) === "crank";
  const locks = new Set<string>();
  for (const id of due) {
    const way = ways.doorways.get(id);
    if (!way) {
      // A state for a door this plan does not have.
      changes.doors.set(id, undefined);
      continue;
    }
    if (way.pair) {
      locks.add(way.door.id);
      continue;
    }
    const state = live.door(id);
    write(
      id,
      stepStationDoor(
        state,
        way.timing,
        {
          ...sense(crowds.get(id), state),
          standsOpen: input.held?.has(id),
          pressed: input.pressed?.has(id) ?? false,
          crank: crank(id),
          sealed:
            way.door.kind === "blast" &&
            !!input.fights &&
            (input.fights.has(way.door.a) || input.fights.has(way.door.b)),
        },
        now,
      ),
    );
  }
  for (const id of locks) {
    const sides = [id, `${id}~b`].map((side) => {
      const way = ways.doorways.get(side)!,
        state = live.door(side),
        felt = sense(crowds.get(side), state);
      let shut = false;
      // By hand one side stays open until somebody turns the other crank.
      if (crank(id)) {
        shut = !!input.pressed?.has(side === id ? `${id}~b` : id);
        felt.welcome = !!input.pressed?.has(side) || (!!state?.open && !shut);
      }
      const open = stationDoorFraction(state, way.timing, now);
      return {
        way,
        state,
        felt,
        shut,
        open,
        wanted: felt.welcome,
        blocked: felt.blocked,
        // Once it closes for those who wait at the other side, it does not turn round again.
        tired: state?.open
          ? now - state.since > AIRLOCK_PATIENCE_MICROS
          : open > 0,
        since: state?.since ?? 0n,
      };
    });
    const turn = stationAirlockTurn(sides[0]!, sides[1]!);
    sides.forEach((side, i) => {
      const mine = turn === (i ? "b" : "a");
      const next = stepStationDoor(
        side.state,
        side.way.timing,
        {
          ...side.felt,
          welcome: mine,
          sealed: side.shut || (!mine && turn !== undefined),
        },
        now,
      );
      // While anybody waits, remember which side moved last.
      if (!next && side.state && sides.some((s) => s.wanted)) return;
      write(side.way.id, next);
    });
  }

  const queues = senseStationGates(
    ways,
    input.people,
    input.mayPass ?? (() => true),
  );
  for (const id of new Set([...queues.keys(), ...input.gates])) {
    const state = live.gate(id);
    const next = ways.gates.has(id)
      ? stepStationGate(
          state,
          queues.get(id) ?? { scanning: false, refused: false },
          now,
        )
      : undefined;
    if (next !== state) changes.gates.set(id, next);
  }

  const riders = new Map<string, StationWalker[]>();
  for (const person of input.people)
    if (ways.shafts.has(person.link)) {
      const list = riders.get(person.link) ?? [];
      list.push(person);
      riders.set(person.link, list);
    }
  for (const id of new Set([...input.lifts, ...riders.keys()])) {
    const shaft = ways.shafts.get(id);
    if (!shaft) continue;
    const state = liftOf(shaft, live);
    const { state: next, arrived } = stepStationLift(
      shaft.spec,
      state,
      {
        blocked:
          (state.phase === "open" || state.phase === "closing") &&
          shaft.link.kind !== "hoist" &&
          stationShaftBlocked(shaft, state.to, input.people),
        riders: (riders.get(id)?.length ?? 0) + (input.loose?.get(id) ? 1 : 0),
        dead: input.power ? !input.power.lift(id) : false,
      },
      now,
    );
    if (next !== state) changes.lifts.set(id, next);
    if (arrived !== undefined)
      changes.arrivals.push({ lift: id, deck: arrived });
  }
  return changes;
}
function sense(
  crowd: StationDoorCrowd | undefined,
  state: StationDoorState | undefined,
) {
  const locked = !!state?.locked;
  return {
    welcome: !!crowd && (locked ? crowd.free : crowd.welcome),
    unwelcome: !!crowd?.stranger && (locked || crowd.way.staffOnly),
    blocked: !!crowd?.blocked,
  };
}
