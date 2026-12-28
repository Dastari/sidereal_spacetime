import { sensorPicture } from "./sensor-contacts";
import { radioSuffix } from "./flight-calls";
import { tables, type DbConnection } from "@sidereal/net";
import {
  decodeExplorationChunk,
  explorationChunkKey,
  EXPLORATION_CHUNK_M,
  EXPLORATION_PAGE_CHUNKS,
} from "@sidereal/sim/exploration";
import { serverSeconds } from "./station-docking";

/** Demand-loaded coverage. No entity or motion information lives in these two indices. */
export function openExploration(
  c: DbConnection,
  characterId: string,
  systemId: string,
  invalidate: () => void,
  sourceId?: string,
) {
  const detail = new Map<string, Uint8Array>(),
    overview = new Map<string, Uint8Array>();
  const discoveries = c.db.ownGiantDiscoveries;
  const table = c.db.ownExplorationChunks;
  let closed = false,
    ready = false,
    queued = false;
  let page = "",
    sent = false,
    timer: ReturnType<typeof setTimeout> | undefined;
  function rebuild() {
    queued = false;
    if (closed) return;
    detail.clear();
    overview.clear();
    if (ready)
      for (const row of table.iter()) {
        if (row.characterId !== characterId || row.systemId !== systemId)
          continue;
        try {
          (row.level === 0 ? detail : overview).set(
            explorationChunkKey(row.chunkX, row.chunkY),
            decodeExplorationChunk(row),
          );
        } catch {
          /* Invalid coverage stays obscured. */
        }
      }
    invalidate();
  }
  function schedule() {
    if (!queued && !closed) {
      queued = true;
      queueMicrotask(rebuild);
    }
  }
  const plot = c.db.ownScannerPlot;
  const history = c.db.ownScannerHistory;
  for (const source of [plot, history]) {
    source.onInsert(invalidate);
    source.onUpdate(invalidate);
    source.onDelete(invalidate);
  }
  const remote = c.db.ownRemoteScans;
  remote.onInsert(schedule);
  remote.onUpdate(schedule);
  remote.onDelete(schedule);
  discoveries.onInsert(schedule);
  discoveries.onUpdate(schedule);
  discoveries.onDelete(schedule);
  table.onInsert(schedule);
  table.onDelete(schedule);
  table.onUpdate(schedule);
  const sub = c
    .subscriptionBuilder()
    .onApplied(() => {
      if (closed) sub.unsubscribe();
      else {
        ready = true;
        rebuild();
      }
    })
    .onError(() => {
      ready = false;
      rebuild();
    })
    .subscribe([
      tables.ownExplorationChunks,
      tables.ownRemoteScans,
      tables.ownGiantDiscoveries,
      tables.ownScannerPlot,
      tables.ownScannerHistory,
    ]);
  return {
    detail,
    overview,
    get giants() {
      return ready && !closed
        ? [...discoveries.iter()]
            .filter(
              (row) =>
                row.characterId === characterId && row.systemId === systemId,
            )
            .map(({ key, x, y, seenMicros }) => ({ id: key, x, y, seenMicros }))
        : [];
    },
    get scanner() {
      if (ready && !closed) {
        const own = sensorPicture(c, characterId, systemId, sourceId ?? "");
        const distant = [...c.db.ownRemoteScans.iter()].filter(
          (r) => r.systemId === systemId,
        );
        const echoes = new Map(own.echoes.map((e) => [e.contactId, e]));
        for (const plot of distant)
          for (const echo of plot.echoes)
            echoes.set(echo.contactId, { ...echo, appearedMs: 0 });
        const row = {
          ...own,
          arcs: [
            ...own.arcs,
            ...distant.flatMap((p) =>
              p.arcs.map((a) => ({ ...a, absolute: true })),
            ),
          ],
          echoes: [...echoes.values()],
        };
        if (
          !c.db.ownFlightCalls?.count() &&
          !row.echoes.some((echo) => echo.pingedUntilMs !== undefined)
        )
          return row;
        const now = serverSeconds([]);
        return {
          ...row,
          echoes: row.echoes.map(({ pingedUntilMs, ...echo }) => ({
            ...echo,
            channel: echo.channel + radioSuffix(c.db, "echo:" + echo.contactId),
            pingS:
              pingedUntilMs === undefined
                ? undefined
                : Math.max(0, pingedUntilMs / 1000 - now),
          })),
        };
      }
    },
    get ready() {
      return ready;
    },
    focus(x: number, y: number) {
      const chunkX = Math.floor(x / EXPLORATION_CHUNK_M),
        chunkY = Math.floor(y / EXPLORATION_CHUNK_M);
      const next = explorationChunkKey(
        Math.floor(chunkX / EXPLORATION_PAGE_CHUNKS),
        Math.floor(chunkY / EXPLORATION_PAGE_CHUNKS),
      );
      if (next === page || closed) return;
      page = next;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (closed || !c.isActive) return;
        sent = true;
        void c.reducers
          .setExplorationFocus({ systemId, chunkX, chunkY, active: true })
          .catch(() => {
            if (!closed) page = "";
          });
      }, 240);
    },
    dispose() {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      for (const source of [plot, history]) {
        source.removeOnInsert(invalidate);
        source.removeOnUpdate(invalidate);
        source.removeOnDelete(invalidate);
      }
      remote.removeOnInsert(schedule);
      remote.removeOnUpdate(schedule);
      remote.removeOnDelete(schedule);
      discoveries.removeOnInsert(schedule);
      discoveries.removeOnUpdate(schedule);
      discoveries.removeOnDelete(schedule);
      table.removeOnInsert(schedule);
      table.removeOnDelete(schedule);
      table.removeOnUpdate(schedule);
      if (sub.isActive()) sub.unsubscribe();
      if (sent && c.isActive)
        void c.reducers
          .setExplorationFocus({
            systemId,
            chunkX: 0,
            chunkY: 0,
            active: false,
          })
          .catch(() => {});
      detail.clear();
      overview.clear();
    },
  };
}
