import type { DbConnection } from "@sidereal/net";
import { SPACE_DISCOVERY_RADIUS_METERS } from "@sidereal/sim/spatial-cells";
import {
  EXPLORATION_CHUNK_M,
  EXPLORATION_PAGE_CHUNKS,
} from "@sidereal/sim/exploration";

type Echo = {
  contactId: string;
  x: number;
  y: number;
  channel: string;
  station: boolean;
  platform: boolean;
  faction: string;
  hostile: boolean;
  atWar: boolean;
  seenMs?: number;
  pingedUntilMs?: number;
  appearedMs: number;
};
const readerCache = () =>
  new WeakMap<DbConnection, { key: string; rows: Map<string, Echo> }>();
const flightReaders = readerCache(),
  mapReaders = readerCache();
/** Keep the sub-second transition between losing the plot and the next
 * server survey. Never join an echo to a ship, or carry marks between actors. */
export function sensorPicture(
  c: DbConnection,
  characterId: string,
  systemId: string,
  sourceId: string,
  now = Date.now(),
  flight = false,
) {
  const key = JSON.stringify([characterId, systemId, sourceId]);
  const readers = flight ? flightReaders : mapReaders;
  const before = readers.get(c),
    memory = before?.key === key ? before.rows : new Map<string, Echo>();
  const plot = flight ? undefined : c.db.ownScannerPlot.sourceId.find(sourceId);
  const row = plot?.systemId === systemId ? plot : undefined;
  const next = new Map<string, Echo>();
  for (const echo of row?.echoes ?? []) {
    const last = memory.get(echo.contactId);
    next.set(echo.contactId, {
      ...echo,
      appearedMs: last && !last.seenMs ? last.appearedMs : now,
    });
  }
  for (const echo of (flight
    ? c.db.ownFlightBearings
    : c.db.ownScannerHistory
  ).iter()) {
    if (
      echo.systemId !== systemId ||
      next.has(echo.contactId) ||
      (!flight && !echo.seenMs)
    )
      continue;
    const last = memory.get(echo.contactId);
    next.set(echo.contactId, {
      ...echo,
      platform: false,
      faction: "Unknown",
      hostile: false,
      atWar: false,
      appearedMs: echo.seenMs
        ? 0
        : last && !last.seenMs
          ? last.appearedMs
          : now,
    });
  }
  for (const [id, prior] of memory) {
    if (
      next.has(id) ||
      next.size >= 32 ||
      (prior.seenMs && now - prior.seenMs > 2000)
    )
      continue;
    next.set(id, {
      ...prior,
      hostile: false,
      atWar: false,
      faction: "Unknown",
      pingedUntilMs: undefined,
      seenMs: prior.seenMs || now,
    });
  }
  const echoes = Array.from(next.values());
  // Keep scope separate from the contact id namespace.
  readers.set(c, { key, rows: next });
  return { echoes, arcs: row?.arcs ?? [], gravity: row?.gravity ?? [] };
}
export function flightEchoes(
  c: DbConnection,
  characterId: string,
  systemId: string,
  sourceId: string,
  at: { x: number; y: number },
) {
  const distance = (e: Echo) => Math.hypot(e.x - at.x, e.y - at.y);
  return sensorPicture(c, characterId, systemId, sourceId, Date.now(), true)
    .echoes.filter(
      (e) =>
        distance(e) > SPACE_DISCOVERY_RADIUS_METERS &&
        distance(e) < EXPLORATION_CHUNK_M * EXPLORATION_PAGE_CHUNKS,
    )
    .sort(
      (a, b) =>
        Number(!!a.seenMs) - Number(!!b.seenMs) || distance(a) - distance(b),
    )
    .slice(0, 4);
}
