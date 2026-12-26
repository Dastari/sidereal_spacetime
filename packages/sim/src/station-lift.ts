/** Lifts, goods lifts and hoists. Like the doors, a state says when a phase began.
 * Where the cabin is follows from the time, so a ride is written twice: when it
 * starts and when it arrives. After a server restart the ride has simply gone on. */
export type StationLiftPhase =
  "idle" | "opening" | "open" | "closing" | "moving";
export interface StationLiftState {
  phase: StationLiftPhase;
  since: bigint;
  /** Deck the cabin stands at, or left. */
  from: number;
  /** Deck it goes to; the same as `from` while it stands. */
  to: number;
  /** The way it went last. It finishes that way before it turns round. */
  up: boolean;
  /** One bit for each deck somebody asked for, and above those the goods errands. */
  calls: number;
}
export interface StationLiftSpec {
  /** Decks it stops at, lowest first. */
  decks: readonly number[];
  deckPitchM: number;
  /** The deck whose floor is at height 0. */
  zeroDeck: number;
  speedMps: number;
  accelerationMps2: number;
  doorOpenS: number;
  doorCloseS: number;
  /** How long the doors stay open. */
  dwellS: number;
  /** People it carries; 0 for a goods hoist. */
  capacity: number;
}
export interface StationLiftSense {
  /** Bodies in the doorway at the deck where the cabin stands. */
  blocked: boolean;
  /** People and things in the cabin. */
  riders: number;
  /** No power. Its own cell takes it to the next deck, where it stays open. */
  dead?: boolean;
}
const S = 1_000_000;
const micros = (seconds: number) => BigInt(Math.round(seconds * S));
const bit = (deck: number) => 1 << deck;
/** An errand waits in `calls` until the cabin has been where the goods are. */
const ERRAND_DECKS = 4;
const errand = (spec: StationLiftSpec, from: number, to: number) =>
  1 << (8 + spec.decks.indexOf(from) * ERRAND_DECKS + spec.decks.indexOf(to));
/** At a deck: errands that begin here become calls for the deck they go to. */
function pickUp(spec: StationLiftSpec, calls: number, deck: number) {
  for (const to of spec.decks)
    if (to !== deck && calls & errand(spec, deck, to))
      calls = (calls & ~errand(spec, deck, to)) | bit(to);
  return calls;
}

export function stationLiftSpec(
  kind: "lift" | "goods-lift" | "hoist",
  decks: readonly number[],
  deckPitchM: number,
  zeroDeck = 1,
): StationLiftSpec {
  const common = {
    decks: [...decks].sort((a, b) => a - b),
    deckPitchM,
    zeroDeck,
  };
  if (kind === "lift")
    return {
      ...common,
      speedMps: 2.4,
      accelerationMps2: 1.6,
      doorOpenS: 0.7,
      doorCloseS: 0.9,
      // Long enough to look up from the button and walk in; a choice in the cabin ends it.
      dwellS: 5,
      capacity: 10,
    };
  if (kind === "goods-lift")
    return {
      ...common,
      speedMps: 1.2,
      accelerationMps2: 0.8,
      doorOpenS: 1.4,
      doorCloseS: 1.8,
      dwellS: 5,
      capacity: 24,
    };
  return {
    ...common,
    speedMps: 1,
    accelerationMps2: 1,
    doorOpenS: 0.8,
    doorCloseS: 0.8,
    dwellS: 1.5,
    capacity: 0,
  };
}

/** A lift nobody has used yet stands shut at `deck`. */
export const restingLift = (deck: number): StationLiftState => ({
  phase: "idle",
  since: 0n,
  from: deck,
  to: deck,
  up: true,
  calls: 0,
});

const seconds = (state: StationLiftState, now: bigint) =>
  Math.max(0, Number(now - state.since)) / S;

/** Speeding up, cruising and braking over a distance, from rest to rest. */
function ride(spec: StationLiftSpec, distance: number) {
  const a = spec.accelerationMps2;
  const top = Math.min(spec.speedMps, Math.sqrt(distance * a));
  const ramp = top / a;
  const cruise = (distance - top * ramp) / top;
  return { a, top, ramp, cruise, total: 2 * ramp + cruise };
}
export function stationLiftRideSeconds(
  spec: StationLiftSpec,
  from: number,
  to: number,
) {
  const distance = Math.abs(to - from) * spec.deckPitchM;
  return distance ? ride(spec, distance).total : 0;
}
/** Metres of cabin floor above the floor of the zero deck. */
export function stationLiftHeight(
  spec: StationLiftSpec,
  state: StationLiftState,
  now: bigint,
): number {
  const start = (state.from - spec.zeroDeck) * spec.deckPitchM;
  if (state.phase !== "moving" || state.from === state.to)
    return (state.to - spec.zeroDeck) * spec.deckPitchM;
  const distance = Math.abs(state.to - state.from) * spec.deckPitchM,
    { a, top, ramp, cruise, total } = ride(spec, distance);
  const t = Math.min(seconds(state, now), total);
  const moved =
    t < ramp
      ? (a * t * t) / 2
      : t < ramp + cruise
        ? (top * ramp) / 2 + top * (t - ramp)
        : distance - (a * (total - t) ** 2) / 2;
  return start + Math.sign(state.to - state.from) * moved;
}
/** How far the landing door at `deck` and the cabin door are open, 0..1. */
export function stationLiftDoor(
  spec: StationLiftSpec,
  state: StationLiftState,
  deck: number,
  now: bigint,
): number {
  if (state.from !== deck || state.to !== deck) return 0;
  if (state.phase === "open") return 1;
  const t = seconds(state, now);
  if (state.phase === "opening") return Math.min(1, t / spec.doorOpenS);
  if (state.phase === "closing") return Math.max(0, 1 - t / spec.doorCloseS);
  return 0;
}

/** The nearest asked deck in the direction of travel, else the nearest the other way. */
export function nextLiftStop(
  spec: StationLiftSpec,
  state: Pick<StationLiftState, "to" | "up" | "calls">,
): number | undefined {
  const asked = spec.decks.filter(
    (d) => state.calls & bit(d) && d !== state.to,
  );
  const above = asked.filter((d) => d > state.to),
    below = asked.filter((d) => d < state.to);
  const nearestUp = above[0],
    nearestDown = below.at(-1);
  return state.up ? (nearestUp ?? nearestDown) : (nearestDown ?? nearestUp);
}

/** Somebody presses a button: on a landing, or in the cabin with `inside`. */
export function callStationLift(
  spec: StationLiftSpec,
  state: StationLiftState,
  deck: number,
  inside: boolean,
  now: bigint,
): StationLiftState {
  if (!spec.decks.includes(deck)) return state;
  const here = state.phase !== "moving" && state.to === deck;
  if (here) {
    if (state.phase === "idle")
      return { ...state, phase: "opening", since: now };
    if (state.phase === "closing") return reopen(spec, state, now);
    return state;
  }
  const calls = state.calls | bit(deck);
  if (calls === state.calls) return state;
  const next = { ...state, calls };
  // A choice in the cabin shuts the doors soon; nobody likes to wait for them.
  if (inside && state.phase === "open") {
    const soon = now - micros(Math.max(0, spec.dwellS - 0.8));
    if (soon < next.since) next.since = soon;
  }
  return next;
}
/** The server sends a goods lift: fetch at one deck, bring to another. Whatever else
 * was asked, the cabin comes to the second deck after the first. */
export function sendStationLift(
  spec: StationLiftSpec,
  state: StationLiftState,
  from: number,
  to: number,
  now: bigint,
): StationLiftState | undefined {
  if (
    from === to ||
    spec.decks.length > ERRAND_DECKS ||
    !spec.decks.includes(from) ||
    !spec.decks.includes(to)
  )
    return undefined;
  if (state.phase !== "moving" && state.to === from)
    return callStationLift(spec, state, to, false, now);
  const calls = state.calls | bit(from) | errand(spec, from, to);
  return calls === state.calls ? state : { ...state, calls };
}
function reopen(
  spec: StationLiftSpec,
  state: StationLiftState,
  now: bigint,
): StationLiftState {
  const open = stationLiftDoor(spec, state, state.to, now);
  return {
    ...state,
    phase: "opening",
    since: now - micros(open * spec.doorOpenS),
  };
}

/** One look at a lift. The same object comes back when nothing has to be written.
 * `arrived` is the deck the riders are on from now. */
export function stepStationLift(
  spec: StationLiftSpec,
  state: StationLiftState,
  sense: StationLiftSense,
  now: bigint,
): { state: StationLiftState; arrived?: number } {
  const t = seconds(state, now);
  const go = (next: Partial<StationLiftState>) => ({
    state: { ...state, since: now, ...next },
  });
  if (sense.dead) {
    if (state.phase === "moving") {
      const { up, from, to } = state;
      // Every deck on the way counts as asked for; the first one it can still
      // brake for wins. Then the buttons go dark.
      const way = spec.decks.filter((d) => (up ? d > from : d < from));
      const { ramp, cruise } = ride(
        spec,
        Math.abs(to - from) * spec.deckPitchM,
      );
      const near = (up ? way : way.reverse()).find((d) => {
        if (d === to) return true;
        const part = ride(spec, Math.abs(d - from) * spec.deckPitchM);
        return t < Math.min(ramp + cruise, part.ramp + part.cruise);
      });
      const calls = bit(near ?? to);
      if (near !== undefined && (near !== to || state.calls !== calls))
        return { state: { ...state, to: near, calls } };
    } else if (state.calls) return { state: { ...state, calls: 0 } };
    else if (state.phase === "open") return { state };
    else if (state.phase === "closing" && sense.riders)
      return { state: reopen(spec, state, now) };
  }
  switch (state.phase) {
    case "idle": {
      if (nextLiftStop(spec, state) !== undefined)
        return depart(spec, state, now);
      // Somebody is in there and no button is pressed: let them out.
      if (sense.riders && spec.capacity) return go({ phase: "opening" });
      return { state };
    }
    case "opening":
      return t >= spec.doorOpenS ? go({ phase: "open" }) : { state };
    case "open": {
      if (t < spec.dwellS || sense.blocked) return { state };
      if (spec.capacity && sense.riders > spec.capacity) return { state };
      // Nobody chose a deck: an occupied cabin stays open, an empty one shuts.
      if (!state.calls && sense.riders && spec.capacity) return { state };
      return go({ phase: "closing" });
    }
    case "closing":
      if (sense.blocked) return { state: reopen(spec, state, now) };
      if (t < spec.doorCloseS) return { state };
      return nextLiftStop(spec, state) === undefined
        ? go({ phase: "idle" })
        : depart(spec, state, now);
    case "moving": {
      const total = stationLiftRideSeconds(spec, state.from, state.to);
      if (t >= total)
        return {
          state: {
            ...state,
            phase: "opening",
            since: now,
            from: state.to,
            calls: pickUp(spec, state.calls & ~bit(state.to), state.to),
          },
          arrived: state.to,
        };
      // A call on the way: both rides are the same until the shorter one brakes.
      const between = spec.decks.filter(
        (d) =>
          state.calls & bit(d) &&
          (state.up
            ? d > state.from && d < state.to
            : d < state.from && d > state.to),
      );
      const stop = state.up ? between[0] : between.at(-1);
      if (stop === undefined) return { state };
      const { ramp, cruise } = ride(
        spec,
        Math.abs(stop - state.from) * spec.deckPitchM,
      );
      return t < ramp + cruise ? { state: { ...state, to: stop } } : { state };
    }
  }
}
function depart(
  spec: StationLiftSpec,
  state: StationLiftState,
  now: bigint,
): { state: StationLiftState } {
  const to = nextLiftStop(spec, state)!;
  return {
    state: {
      ...state,
      phase: "moving",
      since: now,
      from: state.to,
      to,
      up: to > state.to,
    },
  };
}
