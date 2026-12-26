import type { Identity } from "spacetimedb";

/** Maximum number of distinct characters an account may hold in its roster. */
export const MAX_CHARACTERS_PER_ACCOUNT = 4;

export interface ActiveCharacterSessionRow {
  owner: Identity;
  characterId: string;
  revision: bigint;
  updatedMicros: bigint;
}

export interface ActiveCharacterReadDb<
  TActor extends { id: string } = { id: string },
> {
  character: {
    by_owner: {
      filter(owner: Identity): Iterable<TActor>;
    };
  };
  activeCharacterSession?: {
    owner?: {
      find(owner: Identity): ActiveCharacterSessionRow | null | undefined;
    };
  };
}

/**
 * Resolve the single authoritative active character for an account (`owner`).
 *
 * - If an `active_character_session` row exists for `owner`, returns ONLY the
 *   owned character whose `id === session.characterId` (fail-closed `undefined`
 *   if the referenced character does not exist or is no longer owned).
 * - If no `active_character_session` row exists yet:
 *   - Sole legacy character (`owned.length === 1`) -> returns that character
 *     for seamless zero-migration backward compatibility.
 *   - 0 or >1 characters -> fail-closed `undefined` (explicit `select_character`
 *     is required rather than arbitrarily choosing `[0]`).
 */
export function activeCharacterFor<TActor extends { id: string }>(
  db: ActiveCharacterReadDb<TActor>,
  owner: Identity,
): TActor | undefined {
  const owned = [...db.character.by_owner.filter(owner)];
  if (owned.length === 0) return undefined;
  const session = db.activeCharacterSession?.owner?.find(owner);
  if (session) {
    return owned.find((c) => c.id === session.characterId);
  }
  if (owned.length === 1) return owned[0];
  return undefined;
}

/** Which character the caller plays, for views. Reads the character only when no session says it: that row
 * changes with every step they walk, and the view would run again each time. */
export function activeCharacterIdFor<TActor extends { id: string }>(
  db: ActiveCharacterReadDb<TActor>,
  owner: Identity,
): string | undefined {
  return (
    db.activeCharacterSession?.owner?.find(owner)?.characterId ??
    activeCharacterFor(db, owner)?.id
  );
}

/** Returns `[active]` if the account has an authoritative active character, else `[]`. */
export function activeCharacterListFor<TActor extends { id: string }>(
  db: ActiveCharacterReadDb<TActor>,
  owner: Identity,
): TActor[] {
  const active = activeCharacterFor(db, owner);
  return active ? [active] : [];
}

/** True iff `characterId` is currently the authoritative active character for `owner`. */
export function isActiveCharacter<TActor extends { id: string }>(
  db: ActiveCharacterReadDb<TActor>,
  owner: Identity,
  characterId: string,
): boolean {
  const active = activeCharacterFor(db, owner);
  return !!active && active.id === characterId;
}
