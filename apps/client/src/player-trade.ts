import { prefabSeatPresentation } from "./seated-presentation";
import type { DbConnection } from "@sidereal/net";
import type { ObjectDetailsState } from "@sidereal/canvas-ui";
import { stationThingId } from "@sidereal/content/station-things";
import { boxAt, type TipObject } from "./object-tip";

export function playerTrade(c: DbConnection, characterId: string) {
  const [t] = c.db.ownPlayerTrade.iter();
  if (!t) return;
  const balance =
    [...c.db.ownCharacterWallet.iter()].find(
      (w) => w.characterId === characterId,
    )?.credits ?? 0n;
  return { ...t, balance };
}
export function tradeTargets(
  c: DbConnection,
  actor: { id: string; shipId: string; localX: number; localY: number },
  deck: string | undefined,
  ship: Parameters<typeof prefabSeatPresentation>[0],
) {
  const targets: TipObject[] = [];
  if (!deck) return targets;
  for (const row of c.db.currentInteriorCrew.iter()) {
    if (
      row.characterId === actor.id ||
      row.shipId !== actor.shipId ||
      row.deckId !== deck ||
      !row.connected ||
      row.dead
    )
      continue;
    // A seated pilot cannot trade. Ordinary ship furniture has a separate use pose.
    if (
      ship &&
      c.db.visibleCrewPresentation.characterId.find(row.characterId)?.seated
    ) {
      const seat = prefabSeatPresentation(ship, row.localX, row.localY);
      if (seat && !seat.use) continue;
    }
    const distanceM = Math.hypot(
      actor.localX - row.localX,
      actor.localY - row.localY,
    );
    const id = stationThingId("person", row.characterId);
    targets.push({
      id,
      name: row.name,
      box: boxAt(row.localX, row.localY, 0.32, 0, 1.8),
      priority: -1,
      offers: [
        {
          id: "trade",
          verb: "screen",
          label: "Trade",
          distanceM,
          reachM: 4,
          run: { kind: "object", action: "trade" },
        },
      ],
    });
  }
  return targets;
}
export function tradeCard(
  targets: TipObject[],
  selected: string,
  details?: ObjectDetailsState,
): ObjectDetailsState | undefined {
  const target = targets.find((t) => t.id === selected);
  if (!target) return details;
  const reachable = target.offers[0]!.distanceM <= 4;
  return {
    placementId: selected,
    name: target.name,
    category: "Person",
    stats: [],
    ...details,
    reachable,
    actions: [{ id: "trade", label: "Trade", enabled: reachable }],
  };
}
