import { nameText } from "@sidereal/canvas-ui/kit";
import { DRONE_ITEM_ID } from "@sidereal/content/drone-rules";
import type { DbConnection } from "@sidereal/net";
import { readServerAnswer } from "@sidereal/sim/server-answer";

type Bay = { shipId: string; status: string };
const load =
  "Stand by the bay. Ship systems → Mounts → Drone bay → Open repair fabricator → Load repair drone.";

/** One read per shop visit, only after selecting the drone. Use current owned
 * names so a sale or a lost subscription cannot leave an old ship on screen. */
export function shopDroneBays(
  connection: DbConnection,
  shopId: string,
  invalidate: () => void,
  localYard?: string,
) {
  const fit =
    (localYard ?? "At a shipyard") +
    " → Change your ship → Outside. Fit a drone bay on the roof and power it.";
  let requested = false,
    closed = false;
  let bays: Bay[] | undefined;
  let failed = false;
  function read() {
    if (!requested) {
      requested = true;
      void connection.procedures
        .shopDelivery({
          shopId,
          definitionId: DRONE_ITEM_ID,
          quantity: 1,
          bulk: false,
        })
        .then((text) => {
          const answer = readServerAnswer<{ bays: Bay[] }>(text);
          if (Array.isArray(answer.bays)) bays = answer.bays;
          else failed = true;
        })
        .catch(() => {
          failed = true;
        })
        .finally(() => {
          if (!closed) invalidate();
        });
    }
    if (failed) return "Bay check unavailable. " + fit;
    if (!bays) return "Checking your ships for drone bays…";
    const owned = new Map(
      [...connection.db.ownShips.iter()].map((s) => [s.id, s.name]),
    );
    const ships = bays.flatMap((b) => {
      const name = owned.get(b.shipId);
      return name
        ? [{ label: nameText(name) + " · " + b.status, status: b.status }]
        : [];
    });
    if (!ships.length)
      return bays.length
        ? "Check your bays in Ship systems. " + fit
        : "No bay on your ships. " + fit;
    const list = ships.map((s) => s.label).join(", ") + ". ";
    if (ships.every((s) => s.status === "full"))
      return "Drone bays · " + list + fit;
    return "Drone bay · " + list + load;
  }
  return {
    read,
    close() {
      closed = true;
    },
  };
}
