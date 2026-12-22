import type { EffectStatus } from "@sidereal/canvas-ui/effect-status";
import { isItemEffect, type ItemEffect } from "@sidereal/content/item-effects";

/** A `visible_active_effects` row. */
export interface ActiveEffectRow {
  id: string;
  targetId: string;
  effect: string;
  startedMicros: bigint;
  untilMicros: bigint;
  shieldLeft: number;
}
export type TimedEffect = EffectStatus & {
  /** Another one for each start. */
  key: string;
  targetId: string;
  effect: ItemEffect;
};

/**
 * Turns accepted server times into moments on this device's clock. A start seen live is timed from
 * its arrival, so that a device clock that is wrong still shows the right time left. Only what was
 * already there on arrival has to trust the device clock.
 */
export function createEffectClock(
  now = () => performance.now(),
  wallMicros = () => BigInt(Date.now()) * 1000n,
) {
  let primed = false;
  const starts = new Map<string, number>();
  const ms = (micros: bigint) => Number(micros) / 1000;
  return (
    rows: Iterable<ActiveEffectRow> | undefined,
  ): readonly TimedEffect[] => {
    if (!rows) {
      primed = false;
      starts.clear();
      return [];
    }
    const at = now(),
      here = new Set<string>(),
      out: TimedEffect[] = [];
    for (const row of rows) {
      if (!isItemEffect(row.effect)) continue;
      const key = `${row.id}@${row.startedMicros}`;
      here.add(key);
      let startedAt = starts.get(key);
      if (startedAt === undefined) {
        startedAt = primed
          ? at
          : at - Math.max(0, ms(wallMicros() - row.startedMicros));
        starts.set(key, startedAt);
      }
      // A row stays while the effect pauses, and a shield can end early.
      const endsAt = startedAt + ms(row.untilMicros - row.startedMicros);
      if (endsAt > at)
        out.push({
          key,
          targetId: row.targetId,
          effect: row.effect,
          startedAt,
          endsAt,
          shieldLeft: row.shieldLeft,
        });
    }
    for (const key of starts.keys()) if (!here.has(key)) starts.delete(key);
    primed = true;
    return out;
  };
}
