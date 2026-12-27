/** Sensor pings as the renderer and the chart show them (`visible_sensor_pings`). A ping begins when its row comes, by
 * the clock of this computer, and runs to its end here even when the row goes earlier. */
import {
  pingAt,
  pingEndsS,
  type SensorPing,
} from "@sidereal/render/sensor-ping/wave";
import { serverSeconds } from "./station-docking";

export interface SensorPingRow {
  readonly id: string;
  readonly shipId: string;
  readonly systemId: string;
  readonly x: number;
  readonly y: number;
  readonly startMicros: bigint;
  readonly rangeM: number;
  readonly speedMs: number;
  readonly holdSeconds: number;
}
/** What was told and is not over. */
export function createSensorPingView() {
  const running = new Map<string, SensorPing & { systemId: string }>(),
    done = new Set<string>();
  return {
    read(
      rows: Iterable<SensorPingRow>,
      systemId: string | undefined,
      nowMs = Date.now(),
      serverS = (start: bigint) => serverSeconds([start]),
    ): readonly SensorPing[] {
      const told = new Set<string>();
      for (const { startMicros, ...row } of rows) {
        told.add(row.id);
        if (running.has(row.id) || done.has(row.id)) continue;
        // The clock is read once: a later message must not make the front jump.
        const age = Math.max(
          0,
          serverS(startMicros) - Number(startMicros) / 1e6,
        );
        running.set(row.id, { ...row, startMs: nowMs - age * 1000 });
      }
      for (const [id, ping] of running)
        if (nowMs - ping.startMs > pingEndsS(ping) * 1000) {
          running.delete(id);
          done.add(id);
        }
      for (const id of done) if (!told.has(id)) done.delete(id);
      return running.size
        ? [...running.values()].filter((ping) => ping.systemId === systemId)
        : NONE;
    },
    /** For the chart: where each front is now. */
    fronts: (systemId: string | undefined, nowMs = Date.now()) =>
      [...running.values()].flatMap((ping) => {
        const now = ping.systemId === systemId && pingAt(ping, nowMs);
        return now && now.light > 0
          ? [{ x: ping.x, y: ping.y, front: now.front, light: now.light }]
          : [];
      }),
  };
}
const NONE: readonly SensorPing[] = [];
/** Of the connection: the view of the pings. */
export interface SensorPingDb {
  readonly visibleSensorPings?: { iter(): Iterable<SensorPingRow> };
}
/** Ships that the scanner marks as enemies. */
export const hostileContacts = (contacts: {
  iter(): Iterable<{ shipId: string; hostile: boolean }>;
}): ReadonlySet<string> =>
  new Set([...contacts.iter()].flatMap((c) => (c.hostile ? [c.shipId] : [])));
