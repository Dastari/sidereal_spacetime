import type { InteriorScopeState } from "@sidereal/render";

/** One row of `own_interior_visibility`. */
export interface InteriorVisibilityRow {
  characterId: string;
  instanceId: string;
  deckId: string;
  mode: string;
  visibleRoomIdsJson: string;
}

function roomIds(json: string): readonly string[] {
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value)
      ? value.filter((id): id is string => typeof id === "string")
      : [];
  } catch {
    return [];
  }
}

/**
 * The rooms to draw aboard the current deck, or undefined to draw all of it. An owned ship is
 * always whole. A guest without an answer yet gets a scope without rooms: the renderer then opens
 * only the room the guest stands in, never the whole ship for a moment.
 */
export function interiorScopeFor(input: {
  rows: Iterable<InteriorVisibilityRow>;
  characterId: string | undefined;
  visit: { instanceId: string; deckId: string } | undefined;
  ownedVesselId: string | undefined;
  guest: boolean;
}): InteriorScopeState | undefined {
  const { characterId, visit, ownedVesselId } = input;
  if (!characterId || !visit || ownedVesselId === visit.instanceId) return;
  for (const row of input.rows) {
    if (
      row.characterId !== characterId ||
      row.instanceId !== visit.instanceId ||
      row.deckId !== visit.deckId
    )
      continue;
    if (row.mode === "owner_full") return;
    return {
      instanceId: visit.instanceId,
      deckId: visit.deckId,
      visibleRooms: roomIds(row.visibleRoomIdsJson),
    };
  }
  return input.guest
    ? { instanceId: visit.instanceId, deckId: visit.deckId }
    : undefined;
}
