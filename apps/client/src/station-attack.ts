/** What the pilot reads after hitting a station or a jump gate (#490). The server keeps the
 * marks; this only says when its guns may shoot and for how long. */
import type { StationWayNotice } from "@sidereal/canvas-ui/station-lift";
import { STAR_SYSTEMS } from "@sidereal/content/star-systems";
import { gateLookOfPlan } from "@sidereal/content/jump-gates";
import type { DbConnection } from "@sidereal/net";
import { hostedStation } from "@sidereal/sim/station-structure";
import { serverSeconds } from "./station-docking";

type Db = Pick<
  DbConnection["db"],
  "ownStationWarnings" | "ownStationCautions" | "visibleStations"
> &
  Partial<Pick<DbConnection["db"], "visibleOwnStations">>;
/** Long enough to read. */
const WORD_MS = 9_000;
const hostOf = (db: Db, id: string) =>
  [...db.visibleStations.iter()].find(({ stationId }) => stationId === id);
const nameOf = (db: Db, id: string) => {
  const host = hostOf(db, id);
  return host
    ? hostedStation(host)?.plan.name
    : (db.visibleOwnStations?.shipId.find(id)?.name ??
        STAR_SYSTEMS.find(({ depot }) => depot.id === id)?.depot.name);
};
/** The last thing a station said. */
function wordNotice(db: Db, nowMs: number): StationWayNotice | undefined {
  const rows = [...db.ownStationCautions.iter()];
  if (!rows.length) return;
  const last = rows.reduce((a, b) => (b.saidMicros > a.saidMicros ? b : a)),
    sinceS =
      serverSeconds(rows.map((row) => row.saidMicros)) -
      Number(last.saidMicros) / 1e6,
    untilMs = nowMs + WORD_MS - sinceS * 1000;
  return untilMs > nowMs
    ? {
        kind: "struck",
        gate: !!gateLookOfPlan(hostOf(db, last.stationId)?.planId ?? ""),
        ship: last.struck || undefined,
        step: last.step,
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
  if (!rows.length) return wordNotice(db, nowMs);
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
