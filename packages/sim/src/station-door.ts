import type { StationDoorKind } from "@sidereal/content/station-plan";

/** Station doors. The state says when a movement began, not where the leaves are,
 * so a door writes only when it changes its mind and nothing while it moves or
 * stands. No state at all means: shut, unlocked, nobody near. */
export interface StationDoorState {
  /** The way the leaves are going, or have gone. */
  open: boolean;
  /** How far open they were when this movement began, 0..1. */
  from: number;
  /** Server time when it began, in microseconds. */
  since: bigint;
  /** When the last person walked away from an open door; 0 while somebody is near. */
  clearedAt: bigint;
  locked: boolean;
  /** Somebody without permission stands in front of it. */
  refused: boolean;
}
export type StationDoorMode = "auto" | "button" | "none";
export interface StationDoorTiming {
  mode: StationDoorMode;
  openS: number;
  closeS: number;
  /** How long it stays open after the last person. */
  holdS: number;
  /** How far in front of the wall it notices people. */
  senseM: number;
}
/** What the door can feel this tick. */
export interface StationDoorSense {
  /** Somebody who may pass is in front of it. */
  welcome: boolean;
  /** Somebody who may not pass is right in front of it. */
  unwelcome: boolean;
  /** Any body stands where the leaves run. */
  blocked: boolean;
  /** Its button was pressed by somebody who may use it. */
  pressed?: boolean;
  /** Held shut, by a fight or by the other door of an airlock. */
  sealed?: boolean;
  /** Everybody leaves by it: it opens, locked or not, and stays so. */
  standsOpen?: boolean;
  /** No power and its own cell is empty: it moves only when somebody turns the
   * crank, which is what `pressed` means then, and stays where they leave it. */
  crank?: boolean;
}
const S = 1_000_000;
/** Collision runs this far ahead of closing leaves, so they never reach a body
 * that has not been noticed yet. Three world steps. */
export const DOOR_LEAD_MICROS = 150_000n;

/** Wide doors have longer leaves and take longer, but never long enough to stop
 * a running person: a body needs only the first 0.8 m. */
export function stationDoorTiming(
  kind: StationDoorKind,
  widthM: number,
): StationDoorTiming {
  const leaf = widthM / 2;
  const timing = (
    mode: StationDoorMode,
    base: number,
    perM: number,
    holdS: number,
    senseM: number,
  ): StationDoorTiming => ({
    mode,
    openS: base + perM * leaf,
    closeS: (base + perM * leaf) * 1.3,
    holdS,
    senseM,
  });
  switch (kind) {
    case "glass":
      return timing("auto", 0.4, 0.06, 0.8, 2.2 + widthM / 8);
    case "sliding":
      // The leaves part in the middle of up to 12 m: a body near a jamb needs them
      // nearly open, so a wide door also looks further ahead.
      return timing("auto", 0.4, 0.06, 0.8, 2.5 + widthM / 8);
    case "staff":
      return timing("auto", 0.45, 0.12, 0.4, 1.8);
    case "cargo":
      return timing("auto", 0.8, 0.25, 2, 3.5);
    case "airlock":
      return timing("auto", 0.9, 0.2, 0.6, 1.8);
    case "blast":
      return timing("button", 1.2, 0.3, 6, 0);
    default:
      return timing("none", 0, 0, 0, 0);
  }
}

/** 0 shut, 1 fully open. */
export function stationDoorFraction(
  door: StationDoorState | undefined,
  timing: StationDoorTiming,
  now: bigint,
): number {
  if (timing.mode === "none") return 1;
  if (!door) return 0;
  const seconds = Math.max(0, Number(now - door.since)) / S;
  return door.open
    ? Math.min(1, door.from + seconds / timing.openS)
    : Math.max(0, door.from - seconds / timing.closeS);
}

/** How far open the doorway is for walking. */
export const stationDoorClearance = (
  door: StationDoorState | undefined,
  timing: StationDoorTiming,
  now: bigint,
) =>
  stationDoorFraction(
    door,
    timing,
    door && !door.open ? now + DOOR_LEAD_MICROS : now,
  );

/** For the visibility rules: a door lets sight through from the first moment it
 * opens until it is completely shut. Needs no clock, because database views have
 * none: `stepStationDoor` settles a door the moment its leaves have met. */
export const stationDoorOpen = (door: StationDoorState | undefined) =>
  !!door && (door.open || door.from > 0);

const IDLE: StationDoorState = {
  open: false,
  from: 0,
  since: 0n,
  clearedAt: 0n,
  locked: false,
  refused: false,
};

/** One look at a door. Returns the same object when nothing has to be written and
 * undefined when the door is shut, unlocked and alone, so its row can go. */
export function stepStationDoor(
  door: StationDoorState | undefined,
  timing: StationDoorTiming,
  sense: StationDoorSense,
  now: bigint,
): StationDoorState | undefined {
  if (timing.mode === "none") return undefined;
  const before = door ?? IDLE;
  const fraction = stationDoorFraction(door, timing, now);
  const locked = before.locked;
  let { open, from, since, clearedAt } = before;
  const turn = (to: boolean) => {
    if (open === to) return;
    open = to;
    from = fraction;
    since = now;
  };

  const stands = !!sense.standsOpen && !sense.crank;
  const byHand = timing.mode === "button" || !!sense.crank;
  // In a fight a dead blast door stays as it is: a power cut is no way in.
  const held = !!sense.crank && !!sense.sealed;
  const asked =
    stands || (byHand ? !!sense.pressed && !open && !held : sense.welcome);
  const keep =
    stands ||
    sense.blocked ||
    !!sense.crank ||
    (timing.mode === "auto" && sense.welcome);
  // A body between the leaves always wins, also over a lock or a fight.
  if (sense.blocked && fraction > 0) turn(true);
  else if (sense.sealed && !sense.crank) turn(false);
  else if (asked) turn(true);
  else if (open && byHand && sense.pressed && !held) turn(false);

  if (!open) clearedAt = 0n;
  else if (keep) clearedAt = 0n;
  else if (!clearedAt) clearedAt = now;
  else if (
    now - clearedAt >= BigInt(Math.round(timing.holdS * S)) &&
    fraction >= 1
  ) {
    turn(false);
    clearedAt = 0n;
  }
  const refused =
    !open && (sense.unwelcome || (!!sense.pressed && !!sense.sealed));
  if (!open && fraction === 0) {
    if (!locked && !refused) return undefined;
    if (from > 0) {
      from = 0;
      since = now;
    }
  }
  if (
    door &&
    open === door.open &&
    since === door.since &&
    clearedAt === door.clearedAt &&
    refused === door.refused
  )
    return door;
  return { open, from, since, clearedAt, locked, refused };
}

/** An airlock is two sets of leaves with a lock between them. */
export interface StationAirlockSide {
  /** How far open it is now. */
  open: number;
  /** Somebody who may pass waits outside, or stands in this half of the lock. */
  wanted: boolean;
  /** A body stands between its leaves. */
  blocked: boolean;
  /** It has been held open longer than a queue may hold it, or it closes already. */
  tired: boolean;
  /** When it moved last. */
  since: bigint;
}
/** Which side may be open now? While one is not shut, the other never moves. */
export function stationAirlockTurn(
  a: StationAirlockSide,
  b: StationAirlockSide,
): "a" | "b" | undefined {
  const stay = (here: StationAirlockSide, there: StationAirlockSide) =>
    here.blocked || (here.wanted && !(here.tired && there.wanted));
  if (a.open > 0) return stay(a, b) ? "a" : undefined;
  if (b.open > 0) return stay(b, a) ? "b" : undefined;
  if (a.wanted && b.wanted) return a.since > b.since ? "b" : "a";
  return a.wanted ? "a" : b.wanted ? "b" : undefined;
}
