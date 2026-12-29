/** What this player may do on the ship they are aboard, by the rule of the server (`allowsAboard`) and
 * from the rows that it shows them. The server decides again; this says which buttons there are. */
import type { DbConnection } from "@sidereal/net";
import { allowsAboard } from "@sidereal/sim/passenger-admission";

export function aboardRights(db: DbConnection["db"]) {
  const actor = [...db.ownCharacters.iter()].find((c) => c.connected),
    shipId = actor?.shipId ?? "",
    owner =
      !!shipId && [...(db.ownShips?.iter() ?? [])].some((s) => s.id === shipId);
  let held: { rights?: number } | undefined, pass: boolean | undefined;
  return {
    actor,
    shipId,
    owner,
    may: (right: Parameters<typeof allowsAboard>[0]) =>
      !!shipId &&
      allowsAboard(right, {
        owner,
        // The invitation of the visit that they are on now has a duty.
        rights: () =>
          (held ??= {
            rights: [...(db.ownPassengerGrants?.iter() ?? [])].find(
              (g) =>
                !g.issuedByYou &&
                g.granteeId === actor!.id &&
                g.shipId === shipId &&
                g.duty,
            )?.rights,
          }).rights,
        pass: () =>
          (pass ??= [...(db.ownShipInventoryGrants?.iter() ?? [])].some(
            (g) =>
              g.shipId === shipId && g.granteeId === actor!.id && !g.revoked,
          )),
      }),
  };
}
