import { stationThemes } from "@sidereal/content/station-patterns";
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import { ownStationOf } from "./own-station";
import { prefabWalkFrame } from "@sidereal/sim/prefab-construction";
import { walkFrom } from "@sidereal/sim/ship-build-check";
import { canOccupyDeck } from "@sidereal/sim/construction-collision";
import type { Berthed } from "./ship-build";

type Db = ReducerCtx<InferSchema<typeof world>>["db"];

export function atStationBuilder(db: Db, characterId: string, shipId: string) {
  const actor = db.character.id.find(characterId);
  return (
    !!shipId &&
    actor?.connected &&
    actor.shipId === shipId &&
    ownStationOf(db, characterId)?.shipId === shipId &&
    db.constructionLocation.characterId.find(characterId)?.instanceId ===
      shipId &&
    !db.evaBody.characterId.find(characterId)
  );
}

/** Check the actual deck again at commit. Someone can move into the proposed wall while the queue runs. */
export function requireStationExit(
  db: Db,
  shipId: string,
  before: Berthed["design"],
  after: Berthed["design"],
  catalog: Berthed["catalog"],
) {
  if (before.id !== "ind.s.station-core") return;
  for (const [was, next] of [
    [before.mounts, after.mounts],
    [before.edges, after.edges],
    [before.rooms, after.rooms],
  ] as const) {
    for (const part of was) {
      if (!["dock", "dock-outer", "d-dock", "helm", "core"].includes(part.id))
        continue;
      const kept = next.find((p) => p.id === part.id);
      if (JSON.stringify(part) !== JSON.stringify(kept))
        throw new SenderError(
          "Keep the original lock, collar and build console in place",
        );
    }
  }
  const frame = prefabWalkFrame(after, catalog);
  const reached = walkFrom(frame, [0, -6.5]);
  for (const actor of db.character.by_ship.filter(shipId)) {
    if (db.evaBody.characterId.find(actor.id)) continue;
    const position: [number, number] = [actor.localX, actor.localY];
    if (
      !canOccupyDeck(
        frame,
        { shipId: frame.shipId, deckId: frame.deckId, position },
        0.3,
      ) ||
      !reached.some(
        ([x, y]) => Math.hypot(position[0] - x, position[1] - y) < 0.4,
      )
    )
      throw new SenderError(
        "Keep a clear path from everyone aboard to the docking lock",
      );
  }
}

export function stationThemesFor(db: Db, characterId: string) {
  return stationThemes(
    new Set(
      [...db.characterBlueprint.by_character.filter(characterId)].map(
        (row) => row.blueprintId,
      ),
    ),
  );
}
