/** A production line on the screen (#565): the saved state from the server, run
 * by the same rules up to the server's time now. It never changes anything. */
import type { Product } from "@sidereal/content/industry-core";
import type { Floor } from "./factory-floor";
import {
  advanceFloor,
  loadLine,
  TICK_MICROS,
  ticksBetween,
  type LineStock,
} from "./factory-line";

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
}

/** What a person sees of a floor: everything but the numbers of the goods. */
const picture = ({ state }: Floor) =>
  JSON.stringify([
    state.tick,
    state.powered,
    state.broken,
    state.plants,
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
  const run = (target: Floor, from: bigint, to: bigint) =>
    from +
    BigInt(advanceFloor(target, ticksBetween(from, to)).ticks) * TICK_MICROS;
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
    const reached = run(fresh, next.savedMicros, now);
    const first = !known;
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
