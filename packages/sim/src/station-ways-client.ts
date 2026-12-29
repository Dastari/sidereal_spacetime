import type { DeckCollisionFrame } from "./construction-collision";
import type { StationGateState } from "./station-checkpoint";
import { withBerthPassages, type BerthPassages } from "./station-berth-floor";
import { stationDoorFraction, type StationDoorState } from "./station-door";
import type { StationLiftPhase, StationLiftState } from "./station-lift";
import {
  withStationObstacles,
  type CompiledStation,
} from "./station-structure";
import { stationDeckFrame } from "./station-walk";
import { senseStationDoors, type StationLive } from "./station-ways";
import {
  settleStationWalk,
  stationWaysOf,
  stationWaysPassages,
  wingPlace,
} from "./station-ways-passages";

/** What a client does with the rows of station ways: the server's time, the live
 * state, and where its own feet are before the server has answered. No rendering
 * and no connection in here. */

export interface StationDoorRow {
  wayId: string;
  open: boolean;
  fromOpen: number;
  sinceMicros: bigint;
  locked: boolean;
  refused: boolean;
}
export interface StationLiftRow {
  liftId: string;
  phase: string;
  sinceMicros: bigint;
  fromDeck: number;
  toDeck: number;
  goingUp: boolean;
  calls: number;
}
export interface StationGateRow {
  gateId: string;
  closed: boolean;
  shows: string;
  sinceMicros: bigint;
}
export const stationDoorOfRow = (row: StationDoorRow): StationDoorState => ({
  open: row.open,
  from: row.fromOpen,
  since: row.sinceMicros,
  clearedAt: 0n,
  locked: row.locked,
  refused: row.refused,
});
export const stationLiftOfRow = (row: StationLiftRow): StationLiftState => ({
  phase: row.phase as StationLiftPhase,
  since: row.sinceMicros,
  from: row.fromDeck,
  to: row.toDeck,
  up: row.goingUp,
  calls: row.calls,
});
export const stationGateOfRow = (row: StationGateRow): StationGateState => ({
  closed: row.closed,
  shows: row.shows as StationGateState["shows"],
  since: row.sinceMicros,
});
export function stationLiveOfRows(rows: {
  doors: Iterable<StationDoorRow>;
  lifts: Iterable<StationLiftRow>;
  gates: Iterable<StationGateRow>;
}): StationLive & { openRows: readonly string[] } {
  const doors = new Map(
      [...rows.doors].map((r) => [r.wayId, stationDoorOfRow(r)]),
    ),
    lifts = new Map(
      [...rows.lifts].map((r) => [r.liftId, stationLiftOfRow(r)]),
    ),
    gates = new Map(
      [...rows.gates].map((r) => [r.gateId, stationGateOfRow(r)]),
    );
  return {
    door: (id) => doors.get(id),
    lift: (id) => lifts.get(id),
    gate: (id) => gates.get(id),
    openRows: [...doors.keys()],
  };
}

/** Server time as this client sees it: late by the usual delay of a message, like
 * the people it draws. Starts from the computer's own clock and corrects it with
 * every new row that says when it was written. */
export function createStationClock() {
  /** Server minus local, microseconds. */
  let offset = 0,
    known = false,
    last = 0;
  const samples: number[] = [];
  return {
    /** The time in a row that came just now. `fresh`: it surely was written just
     * now. One that only came into view can be old, and is used when it fits. */
    sample(serverMicros: bigint, localMs: number, fresh = true) {
      const found = Number(serverMicros) - localMs * 1000;
      if (!fresh && found < (known ? Math.max(...samples) : 0) - 1e6) return;
      samples.push(found);
      if (samples.length > 12) samples.shift();
      // The quickest message tells most: any other one was held up on the way.
      known = true;
    },
    /** `localMs` is `Date.now()`. Never runs backwards. */
    now(localMs: number, seconds: number): bigint {
      const goal = known ? Math.max(...samples) : 0,
        miss = goal - offset;
      // Small corrections are spread out, so doors do not jump.
      offset =
        Math.abs(miss) > 500_000
          ? goal
          : offset + Math.sign(miss) * Math.min(Math.abs(miss), seconds * 1e5);
      const now = localMs * 1000 + offset;
      // After a large correction backwards it starts again from there.
      last = now > last || last - now > 500_000 ? now : last;
      return BigInt(Math.round(last));
    },
  };
}

/** A guess at a door gives way to the server after this long. */
const GUESS_MICROS = 2_000_000n;

/** The player reaches a door before the server's answer does. Where nothing can
 * speak against it, the leaves start to open here at once, as they will on the
 * server when the body gets there. Never for staff doors, locks, airlocks, blast
 * doors, or a door the server has refused. The server still decides who passes. */
export function createStationDoorGuess() {
  const guesses = new Map<string, bigint>();
  return (
    station: CompiledStation,
    live: StationLive & { openRows: readonly string[] },
    at: { deck: number; x: number; y: number },
    now: bigint,
    /** Doors that no longer open by themselves: no power. */
    byHand: (id: string) => boolean = () => false,
  ): StationLive & { openRows: readonly string[] } => {
    const ways = stationWaysOf(station),
      place = wingPlace(station, at);
    const near = new Set<string>();
    if (place)
      for (const [id, { way }] of senseStationDoors(ways, [
        { ...place, id: "me", staff: false },
      ])) {
        const row = live.door(id);
        if (
          way.timing.mode !== "auto" ||
          way.pair ||
          way.staffOnly ||
          row?.locked ||
          row?.refused ||
          byHand(id)
        )
          continue;
        near.add(id);
        if (!guesses.has(id) && !row?.open) guesses.set(id, now);
      }
    if (!guesses.size) return live;
    const ahead = new Map<string, StationDoorState>();
    for (const [id, since] of guesses) {
      const row = live.door(id),
        { timing } = ways.doorways.get(id)!,
        guess: StationDoorState = {
          open: true,
          from: 0,
          since,
          clearedAt: 0n,
          locked: false,
          refused: false,
        };
      if (
        row?.locked ||
        row?.refused ||
        now - since > GUESS_MICROS ||
        // Caught up, or turned round before the server ever saw us there.
        (row?.open &&
          stationDoorFraction(row, timing, now) >=
            stationDoorFraction(guess, timing, now)) ||
        (!row && !near.has(id))
      ) {
        // While still in front of it, one guess is enough.
        if (!near.has(id) || row?.open) guesses.delete(id);
        continue;
      }
      ahead.set(id, guess);
    }
    if (!ahead.size) return live;
    return {
      ...live,
      door: (id) => ahead.get(id) ?? live.door(id),
      openRows: [...new Set([...live.openRows, ...ahead.keys()])],
    };
  };
}

/** How long the server may still name the deck we have already left. */
const LAG_S = 1.5;

/** The predicted feet of the player's own body: deck, height and link where the
 * body is drawn, not where the server saw it last. Going up a stair changes the
 * deck in the middle of a step; neither the height nor the prediction notices. */
export type StationStanding = Parameters<typeof withStationObstacles>[1];
export function createStationFooting() {
  let place = "",
    deck = 0,
    /** The gantry the feet are on, or another link. */
    link = "",
    ahead = 0;
  let kept:
    | {
        key: string;
        live: StationLive["door"];
        berths?: BerthPassages;
        standing?: StationStanding;
        until: number;
        frame: DeckCollisionFrame;
      }
    | undefined;
  let clock = 0;
  return {
    /** Call for each frame with the drawn position, before and after walking it. */
    settle(
      station: CompiledStation,
      live: StationLive,
      /** `character/station/visit`: another one is a relocation. */
      visit: string,
      accepted: { deck: number; linkId?: string },
      shown: { x: number; y: number },
      now: bigint,
      seconds = 0,
    ) {
      if (place !== visit) {
        place = visit;
        deck = accepted.deck;
        link = accepted.linkId ?? "";
        ahead = 0;
      }
      if (deck === accepted.deck && link === (accepted.linkId ?? link))
        ahead = 0;
      else if ((ahead += seconds) > LAG_S) {
        // Corrections of position still settle at either end of the flight.
        // A stale link alone cannot move feet through the metal between them.
        const ways = stationWaysOf(station);
        const steps = (id: string) =>
          ways.stairs.has(id) || ways.gantries.has(id);
        if (
          link === accepted.linkId ||
          !(steps(link) || steps(accepted.linkId ?? ""))
        ) {
          deck = accepted.deck;
          link = accepted.linkId ?? link;
        }
        ahead = 0;
      }
      const next = settleStationWalk(
        station,
        live,
        { deck, ...shown },
        now,
        link,
      );
      deck = next.deck;
      link = next.linkId;
      return next;
    },
    /** Walls and doors for `createWalkPrediction`, for the whole deck. The same
     * object until something in it has changed. */
    frame(
      station: CompiledStation,
      stationId: string,
      live: StationLive & { openRows: readonly string[] },
      now: bigint,
      seconds: number,
      /** Collars and ships in the bays; the same object while nothing changes. */
      berths?: BerthPassages,
      /** Things on the floor that are not in the plan. */
      standing?: StationStanding,
      load: import("./station-stairs").StairLoad = "standing",
    ): DeckCollisionFrame | undefined {
      clock += seconds;
      const key = `${stationId}:${deck}:${link}:${load}`;
      if (
        kept?.key === key &&
        kept.live === live.door &&
        kept.berths === berths &&
        kept.standing === standing &&
        clock < kept.until
      )
        return kept.frame;
      const ways = withBerthPassages(
        stationWaysPassages(station, live, live.openRows, now),
        berths,
      );
      const frame = stationDeckFrame(
        station,
        stationId,
        deck,
        standing ? withStationObstacles(ways, standing) : ways,
        undefined,
        link,
        load,
      );
      if (!frame) return undefined;
      // Leaves may be moving while a row exists; without rows nothing moves.
      const moving =
        live.openRows.length > 0 ||
        [...stationWaysOf(station).shafts.keys()].some((id) => {
          const phase = live.lift(id)?.phase;
          return phase === "opening" || phase === "closing";
        });
      kept = {
        key,
        live: live.door,
        berths,
        standing,
        until: moving ? clock + 0.05 : Infinity,
        frame,
      };
      return frame;
    },
  };
}
