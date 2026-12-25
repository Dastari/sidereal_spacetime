/** What the pilot reads after a shot near a station (#490). The server keeps the
 * marks; this only says when its guns may shoot and for how long. */
import type { StationWayNotice } from "@sidereal/canvas-ui/station-lift";
import type { DbConnection } from "@sidereal/net";
import { hostedStation } from "@sidereal/sim/station-structure";
import { serverSeconds } from "./station-docking";

type Db = Pick<
  DbConnection["db"],
  "ownStationWarnings" | "ownStationCautions" | "visibleStations"
>;
/** Long enough to read what a stray shot does the next time. */
const STRAY_MS = 9_000;
const nameOf = (db: Db, id: string) => {
  const host = [...db.visibleStations.iter()].find(
    ({ stationId }) => stationId === id,
  );
  return host && hostedStation(host)?.plan.name;
};
/** A stray shot that is forgiven. */
function strayNotice(db: Db, nowMs: number): StationWayNotice | undefined {
  const rows = [...db.ownStationCautions.iter()];
  if (!rows.length) return;
  const last = rows.reduce((a, b) => (b.warnedMicros > a.warnedMicros ? b : a)),
    sinceS =
      serverSeconds(rows.map((row) => row.warnedMicros)) -
      Number(last.warnedMicros) / 1e6,
    untilMs = nowMs + STRAY_MS - sinceS * 1000;
  return untilMs > nowMs
    ? {
        kind: "stray",
        station: nameOf(db, last.stationId) ?? "the station",
        untilMs,
      }
    : undefined;
}

/** The warning that lasts longest, if there is more than one. */
export function stationAttackNotice(
  db: Db,
  nowMs = performance.now(),
): StationWayNotice | undefined {
  const rows = [...db.ownStationWarnings.iter()];
  if (!rows.length) return strayNotice(db, nowMs);
  const server = serverSeconds(rows.map(({ markMicros }) => markMicros)),
    here = (micros: bigint) => nowMs + (Number(micros) / 1e6 - server) * 1000,
    row = rows.reduce((a, b) => (b.untilMicros > a.untilMicros ? b : a));
  const untilMs = here(row.untilMicros);
  if (untilMs <= nowMs) return;
  return {
    kind: "attacker",
    station: nameOf(db, row.stationId) || "The station",
    armed: row.armed,
    hostileAtMs: here(row.hostileMicros),
    untilMs,
  };
}
