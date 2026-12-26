/**
 * Pure read-model and reducer helpers for ship cargo access grants (#978):
 * lets a ship owner grant timed container access to another player, see active
 * grants, and revoke them, and lets recipients see which ships they may
 * currently use and until when.
 */
import type { DbConnection } from "@sidereal/net";
import { createOperationId } from "./operation-id";

export const CARGO_GRANT_DURATIONS = [
  { seconds: 300, label: "5 min" },
  { seconds: 900, label: "15 min" },
  { seconds: 1800, label: "30 min" },
  { seconds: 3600, label: "1 hour" },
] as const;

export const MAX_GRANTS_PER_SHIP = 8;
const shortId = (id: string) => id.slice(0, 8);

export interface CargoGrantCandidate {
  readonly characterId: string;
  readonly name: string;
  readonly locationLabel: string;
  readonly hasActiveGrant: boolean;
}

export interface IssuedCargoGrant {
  readonly id: string;
  readonly shipId: string;
  readonly granteeId: string;
  readonly granteeName: string;
  readonly expiresAtMs: number;
  readonly remainingSec: number;
}

export interface ReceivedCargoGrant {
  readonly id: string;
  readonly shipId: string;
  readonly shipName: string;
  readonly expiresAtMs: number;
  readonly remainingSec: number;
}

export interface ShipCargoGrantsSummary {
  readonly ownedShip?: { readonly id: string; readonly name: string };
  readonly candidates: readonly CargoGrantCandidate[];
  readonly issued: readonly IssuedCargoGrant[];
  readonly received: readonly ReceivedCargoGrant[];
}

export function formatGrantCountdown(
  remainingSec: number,
  expiresAtMs: number,
) {
  const sec = Math.max(0, Math.floor(remainingSec));
  // The guests of a station of one's own: their owner ends it, not the clock.
  if (sec > 365 * 86_400) return "until the owner takes it back";
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  const left =
    mins >= 60
      ? `${Math.floor(mins / 60)}h ${mins % 60}m left`
      : mins > 0
        ? `${mins}m ${rem}s left`
        : `${sec}s left`;
  const d = new Date(expiresAtMs);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${left} · until ${hh}:${mm}`;
}

/** Read owner/recipient ship cargo grants strictly from server-filtered views. */
export function readShipCargoGrants(
  db: DbConnection["db"],
  shipId: string,
  actorId: string,
  knownNames: Map<string, string>,
  nowMs = Date.now(),
): ShipCargoGrantsSummary {
  const ownedShips = [...(db.ownShips?.iter() ?? [])];
  const ownedShip = ownedShips.find((s) => s.id === shipId);

  const shipNames = new Map<string, string>();
  for (const s of ownedShips) shipNames.set(s.id, s.name);
  for (const d of db.visibleShipDescriptions?.iter() ?? []) {
    if (d.displayName) shipNames.set(d.shipId, d.displayName);
  }

  const candidateMap = new Map<
    string,
    { name: string; locationLabel: string }
  >();
  for (const mate of db.currentInteriorCrew?.iter() ?? []) {
    if (mate.characterId === actorId) continue;
    knownNames.set(mate.characterId, mate.name);
    candidateMap.set(mate.characterId, {
      name: mate.name,
      locationLabel:
        ownedShip && mate.shipId === ownedShip.id
          ? "Aboard your ship"
          : "On this deck",
    });
  }
  for (const body of db.visibleEvaBodies?.iter() ?? []) {
    if (body.characterId === actorId) continue;
    knownNames.set(body.characterId, body.name);
    if (!candidateMap.has(body.characterId))
      candidateMap.set(body.characterId, {
        name: body.name,
        locationLabel: "Nearby in EVA",
      });
  }
  for (const req of db.ownDockedBoardingRequests?.iter() ?? []) {
    if (req.requesterCharacterId === actorId) continue;
    if (!candidateMap.has(req.requesterCharacterId)) {
      const name =
        knownNames.get(req.requesterCharacterId) ??
        `Crew ${shortId(req.requesterCharacterId)}`;
      candidateMap.set(req.requesterCharacterId, {
        name,
        locationLabel: "Docked nearby",
      });
    }
  }

  const issued: IssuedCargoGrant[] = [];
  const received: ReceivedCargoGrant[] = [];
  const activeIssuedIds = new Set<string>();

  for (const g of db.ownShipInventoryGrants?.iter() ?? []) {
    if (g.revoked) continue;
    const expiresAtMs = Number(g.expiresMicros / 1000n);
    const remainingSec = Math.max(0, Math.floor((expiresAtMs - nowMs) / 1000));
    if (remainingSec <= 0) continue;
    if (g.issuedByYou) {
      if (g.shipId !== shipId) continue;
      activeIssuedIds.add(g.granteeId);
      issued.push({
        id: g.id,
        shipId: g.shipId,
        granteeId: g.granteeId,
        granteeName:
          knownNames.get(g.granteeId) ?? `Crew ${shortId(g.granteeId)}`,
        expiresAtMs,
        remainingSec,
      });
    } else {
      received.push({
        id: g.id,
        shipId: g.shipId,
        shipName: shipNames.get(g.shipId) ?? `Ship ${shortId(g.shipId)}`,
        expiresAtMs,
        remainingSec,
      });
    }
  }

  issued.sort((a, b) => a.granteeName.localeCompare(b.granteeName));
  received.sort((a, b) => a.shipName.localeCompare(b.shipName));

  const candidates: CargoGrantCandidate[] = [...candidateMap.entries()]
    .map(([characterId, info]) => ({
      characterId,
      name: info.name,
      locationLabel: info.locationLabel,
      hasActiveGrant: activeIssuedIds.has(characterId),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    ...(ownedShip && { ownedShip: { id: ownedShip.id, name: ownedShip.name } }),
    candidates,
    issued,
    received,
  };
}

/** Find the current CAS revision for (shipId, granteeId), including revoked rows. */
function existingGrantRevision(
  db: DbConnection["db"],
  shipId: string,
  granteeId: string,
): bigint {
  const row = [...(db.ownShipInventoryGrants?.iter() ?? [])].find(
    (g) => g.issuedByYou && g.shipId === shipId && g.granteeId === granteeId,
  );
  return row?.revision ?? 0n;
}

export async function grantShipCargoAccess(
  c: DbConnection,
  input: { shipId: string; granteeId: string; durationSeconds: number },
) {
  await c.reducers.setShipInventoryGrant({
    shipId: input.shipId,
    granteeId: input.granteeId,
    allow: true,
    durationSeconds: input.durationSeconds,
    expectedRevision: existingGrantRevision(
      c.db,
      input.shipId,
      input.granteeId,
    ),
    operationId: createOperationId(),
  });
}

export async function revokeShipCargoAccess(
  c: DbConnection,
  input: { shipId: string; granteeId: string },
) {
  await c.reducers.setShipInventoryGrant({
    shipId: input.shipId,
    granteeId: input.granteeId,
    allow: false,
    durationSeconds: 0,
    expectedRevision: existingGrantRevision(
      c.db,
      input.shipId,
      input.granteeId,
    ),
    operationId: createOperationId(),
  });
}
