import type { Identity } from "spacetimedb";
import { isWaiting, type PlaceDb } from "./player-line";

export type ReadAccessDb = {
  retiredIdentity: { source: { find(owner: Identity): unknown } };
  authSession: {
    by_owner: { filter(owner: Identity): Iterable<{ game: boolean }> };
  };
  gameReadAccess?: {
    owner: {
      find(
        owner: Identity,
      ): { owner: Identity; allowed: boolean } | null | undefined;
    };
  };
};

export type AccessDb = ReadAccessDb &
  PlaceDb & {
    gameReadAccess?: {
      owner: {
        find(
          owner: Identity,
        ): { owner: Identity; allowed: boolean } | null | undefined;
        update(row: { owner: Identity; allowed: boolean }): unknown;
      };
      insert(row: { owner: Identity; allowed: boolean }): unknown;
    };
  };

/** Keep `game_read_access` aligned with `auth_session` + `retired_identity`, and shut for whoever
 * waits in line (#1762). Writes only on flip. */
export function syncGameReadAccess(db: AccessDb, owner: Identity) {
  const table = db.gameReadAccess;
  if (!table) return;
  let allowed = false;
  if (!db.retiredIdentity.source.find(owner) && !isWaiting(db, owner)) {
    for (const s of db.authSession.by_owner.filter(owner)) {
      if (s.game) {
        allowed = true;
        break;
      }
    }
  }
  const old = table.owner.find(owner);
  if (!old) table.insert({ owner, allowed });
  else if (old.allowed !== allowed) table.owner.update({ owner, allowed });
}

/** View-safe read gate: reads only `game_read_access` when populated, falling back to `auth_session`. */
export function hasGameReadAccess(db: ReadAccessDb, owner: Identity): boolean {
  const row = db.gameReadAccess?.owner.find(owner);
  if (row) return row.allowed;
  if (db.retiredIdentity.source.find(owner)) return false;
  let count = 0;
  for (const s of db.authSession.by_owner.filter(owner)) {
    if (++count > 64) return false;
    if (s.game) return true;
  }
  return false;
}
