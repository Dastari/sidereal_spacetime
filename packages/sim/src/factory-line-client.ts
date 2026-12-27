/** A production line on the screen (#565): the saved state from the server, run
 * by the same rules up to the server's time now. It never changes anything. */
import type { Product } from "@sidereal/content/industry-core";
import type { DeckObstacle } from "./construction-collision";
import type { FactoryLayout } from "./conveyor-layout";
import type { Floor } from "./factory-floor";
import {
  advanceFloor,
  loadLine,
  TICK_MICROS,
  ticksBetween,
  type LineStock,
} from "./factory-line";
import { lineBeamObjects, lineObstacles } from "./factory-line-designs";
import { stationDeckId } from "./station-structure";
import { createStationClock } from "./station-ways-client";

export interface FactoryLineRow {
  id: string;
  instanceId: string;
  deckId: string;
  designId: string;
  name: string;
  x: number;
  y: number;
  layoutJson: string;
  stateJson: string;
  stockJson: string;
  savedMicros: bigint;
  cratesJson: string;
  cranesJson?: string;
  mayOrder: boolean;
  /** False: may not open the crates, whose stock is `stockAtAGlance` then. */
  mayUse?: boolean;
}

const MINUTE_TICKS = 1200;
/** What a person sees of a floor: everything but the numbers of the goods. */
const picture = ({ state }: Floor) =>
  JSON.stringify([
    state.tick,
    state.powered,
    state.cooled,
    state.broken,
    state.health,
    state.status,
    state.faults,
    state.plants,
    state.orders,
    state.belts.loads.map((load) => load?.product),
  ]);

export function createLiveLine(
  catalog: ReadonlyMap<string, Product>,
  row: FactoryLineRow,
  nowMicros: bigint,
) {
  const layout = JSON.parse(row.layoutJson);
  let floor: Floor;
  let atMicros = 0n;
  let known: FactoryLineRow | undefined;
  /** Ticks at which each machine finished a batch, for the last minute. */
  const batches = new Map<string, number[]>();
  const knownFrom = new Map<string, number>();
  function run(target: Floor, from: bigint, to: bigint) {
    const { ticks, finished } = advanceFloor(target, ticksBetween(from, to));
    const since = target.state.tick - MINUTE_TICKS;
    for (const { machine, tick, every, count } of finished) {
      const list = batches.get(machine) ?? [];
      batches.set(machine, list);
      const first = every ? Math.max(0, Math.ceil((since - tick) / every)) : 0;
      for (let i = first; i < count; i++) list.push(tick + i * every);
    }
    for (const list of batches.values())
      while (list.length && list[0] <= since) list.shift();
    return from + BigInt(ticks) * TICK_MICROS;
  }
  /** True when the floor is another object than before. */
  function read(next: FactoryLineRow, now: bigint): boolean {
    if (
      next.savedMicros === known?.savedMicros &&
      next.stateJson === known.stateJson &&
      next.stockJson === known.stockJson
    )
      return false;
    const stock: LineStock = JSON.parse(next.stockJson);
    const fresh = loadLine(catalog, layout, next.stateJson, stock);
    // What was drawn after this moment was a forecast: it is worked out again.
    const { tick } = fresh.state;
    for (const [id, list] of batches)
      batches.set(
        id,
        list.filter((at) => at <= tick),
      );
    const first = !known;
    // Batches of the goods before a change of recipe say nothing about the new ones.
    for (const [id, { target }] of Object.entries(fresh.state.plants))
      if (first || floor.state.plants[id]?.target !== target) {
        batches.delete(id);
        knownFrom.set(id, tick);
      }
    const reached = run(fresh, next.savedMicros, now);
    known = next;
    // The server says what we have on the screen already: only the crates can
    // differ, and the goods on the belts go on without a jump.
    if (!first && reached === atMicros && picture(fresh) === picture(floor)) {
      floor.state.bins = fresh.state.bins;
      return false;
    }
    floor = fresh;
    atMicros = reached;
    return true;
  }
  read(row, nowMicros);
  return {
    get floor() {
      return floor;
    },
    /** Batches a machine finished in each of the last sixty seconds, the newest
     * last. Seconds before the first state we know of are left out. */
    lastMinute(machine: string): number[] {
      const { tick } = floor.state;
      const seconds = Math.min(
        60,
        Math.max(0, Math.floor((tick - (knownFrom.get(machine) ?? tick)) / 20)),
      );
      const out = new Array<number>(seconds).fill(0);
      for (const at of batches.get(machine) ?? []) {
        const i = seconds - 1 - Math.floor((tick - at) / 20);
        if (i >= 0) out[i]++;
      }
      return out;
    },
    /** Part of the next 50 ms step that has passed, 0..1. */
    ahead: 0,
    /** Bring it to `now`; true when `floor` is a new object. */
    update(next: FactoryLineRow, now: bigint): boolean {
      if (now > atMicros) atMicros = run(floor, atMicros, now);
      const changed = read(next, now);
      this.ahead = Math.min(
        1,
        Math.max(0, Number(now - atMicros) / Number(TICK_MICROS)),
      );
      return changed;
    },
  };
}
export type LiveLine = ReturnType<typeof createLiveLine>;

/** Lines a client was sent, all brought to one server time. */
export function createLiveLines(catalog: ReadonlyMap<string, Product>) {
  const clock = createStationClock();
  let serverNow = 0n;
  const rowOf = new Map<string, FactoryLineRow>();
  const lines = new Map<string, LiveLine>();
  return {
    now: () => serverNow,
    /** Once per picture. `localMs` is `Date.now()`. */
    update(
      rows: readonly FactoryLineRow[],
      localMs: number,
      seconds: number,
    ): ReadonlyMap<string, LiveLine> {
      for (const row of rows) {
        const before = rowOf.get(row.id)?.savedMicros;
        // A row that comes into view may be old; one that changed is not.
        if (before !== row.savedMicros)
          clock.sample(row.savedMicros, localMs, before !== undefined);
      }
      const now = (serverNow = clock.now(localMs, Math.min(seconds, 1)));
      for (const row of rows) {
        const live = lines.get(row.id);
        if (live && rowOf.get(row.id)?.layoutJson === row.layoutJson)
          live.update(row, now);
        else lines.set(row.id, createLiveLine(catalog, row, now));
        rowOf.set(row.id, row);
      }
      if (lines.size > rows.length)
        for (const id of lines.keys())
          if (!rows.some((row) => row.id === id)) {
            lines.delete(id);
            rowOf.delete(id);
          }
      return lines;
    },
  };
}

/** The floor that lines take up, for walking. The same function until a line is
 * built or taken away. */
export function factoryStanding() {
  const decks = factoryGround();
  let known: ((deck: number) => DeckObstacle[]) | undefined;
  let last: ReturnType<typeof decks>;
  return (stationId: string, rows?: readonly FactoryLineRow[]) => {
    const next = decks(rows);
    if (next !== last) {
      last = next;
      known =
        next && ((deck) => next.get(stationDeckId(stationId, deck)) ?? []);
    }
    return known;
  };
}
/** The same by deck id, for ships as well. The same map until something changes. */
export const factoryGround = () => linesByDeck(lineObstacles);
/** What of the lines stops a shot, by deck id. */
export const factoryCover = () => linesByDeck(lineBeamObjects);
function linesByDeck<T>(
  of: (id: string, layout: FactoryLayout, at: [number, number]) => T[],
) {
  let key = "";
  let last: readonly FactoryLineRow[] | undefined;
  let known: ReadonlyMap<string, T[]> | undefined;
  return (rows?: readonly FactoryLineRow[]) => {
    if (rows === last) return known;
    last = rows;
    const next = JSON.stringify(
      rows?.map(({ id, deckId, x, y, layoutJson }) => [
        id,
        deckId,
        x,
        y,
        layoutJson,
      ]),
    );
    if (next === key) return known;
    key = next ?? "";
    const decks = new Map<string, T[]>();
    for (const row of rows ?? [])
      decks.set(row.deckId, [
        ...(decks.get(row.deckId) ?? []),
        ...of(row.id, JSON.parse(row.layoutJson), [row.x, row.y]),
      ]);
    known = rows?.length ? decks : undefined;
    return known;
  };
}
