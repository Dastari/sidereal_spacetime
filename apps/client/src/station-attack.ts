/** What the pilot reads after a shot near a station (#490). The server keeps the
 * marks; this only says when its guns may shoot and for how long. */
import type { StationWayNotice } from "@sidereal/canvas-ui/station-lift";
import type { DbConnection } from "@sidereal/net";
import { hostedStation } from "@sidereal/sim/station-structure";
import { serverSeconds } from "./station-docking";

type Db = Pick<DbConnection["db"], "ownStationWarnings" | "visibleStations">;

/** The warning that lasts longest, if there is more than one. */
export function stationAttackNotice(
  db: Db,
  nowMs = performance.now(),
): StationWayNotice | undefined {
  const rows = [...db.ownStationWarnings.iter()];
  if (!rows.length) return;
  const server = serverSeconds(rows.map(({ markMicros }) => markMicros)),
    here = (micros: bigint) => nowMs + (Number(micros) / 1e6 - server) * 1000,
    row = rows.reduce((a, b) => (b.untilMicros > a.untilMicros ? b : a));
  const untilMs = here(row.untilMicros);
  if (untilMs <= nowMs) return;
  const host = [...db.visibleStations.iter()].find(
    ({ stationId }) => stationId === row.stationId,
  );
  return {
    kind: "attacker",
    station: (host && hostedStation(host)?.plan.name) || "The station",
    armed: row.armed,
    hostileAtMs: here(row.hostileMicros),
    untilMs,
  };
}
