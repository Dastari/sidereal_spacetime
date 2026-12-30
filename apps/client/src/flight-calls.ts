import type { DbConnection } from "@sidereal/net";
import type { ContextNotice, CommsContact } from "@sidereal/canvas-ui";
import { nameText, type ActionTipRow } from "@sidereal/canvas-ui/kit";
type Db = DbConnection["db"];
type Call = NonNullable<ReturnType<Db["ownFlightCalls"]["shipId"]["find"]>>;

const labels: Record<string, string> = {
  raid: "Robbery in progress",
  toll: "Pirate demand",
  pirate: "Pirate",
  patrol: "Patrol responding",
  repair: "Engine trouble",
  freight: "In transit",
  escort: "Escort wanted",
  cover: "Flying cover",
  fleeing: "Under fire",
  wreck: "Wreck",
};
const danger = (kind: string) =>
  kind === "toll" || kind === "pirate" || kind === "fleeing";
const title = (row: Call) => labels[row.kind] ?? "Radio";
export const replyId = (row: Call) =>
  ["radio", row.shipId, row.kind, row.since, row.credits].join(":");
const shipName = (db: Db, row: Call) =>
  nameText(
    db.visibleShipDescriptions.shipId.find(row.shipId)?.displayName || "Ship",
  );

export function radioContacts(
  db: Db,
  offer: (
    point: { x: number; y: number },
    contact: Omit<CommsContact, "range">,
  ) => void,
) {
  for (const row of db.ownFlightCalls?.iter() ?? []) {
    const at = db.visibleShipMotion.shipId.find(row.shipId);
    if (at)
      offer(at, {
        id: "space:ship:" + row.shipId,
        name: shipName(db, row),
        kind: title(row),
        icon: danger(row.kind) ? "fighter" : "ship",
        state: row.credits
          ? {
              text: row.credits + " cr",
              tone: danger(row.kind) ? "danger" : "success",
            }
          : undefined,
      });
  }
}

export function radioAction(row: Call, rows: ActionTipRow[], distance: number) {
  const { kind, credits, reachM, seconds } = row;
  const add = (
    label: string,
    extra: Pick<ActionTipRow, "object" | "detail" | "spoken"> = {},
  ) =>
    rows.unshift({
      id: replyId(row),
      label,
      ...extra,
      allowed: distance <= reachM || !reachM,
      why:
        reachM && distance > reachM
          ? "Come within " + reachM + " m"
          : undefined,
    });
  switch (kind) {
    case "toll":
      add("Pay " + credits + " cr");
      return "Pay for passage, flee or fight.";
    case "repair":
      add("Send 1", {
        object: "Patch kit",
        detail: "· earn " + credits + " cr",
        spoken: "Send 1 patch kit · earn " + credits + " cr",
      });
      return (
        "An engine needs repair. Send a kit from your cargo grid within " +
        reachM +
        " m."
      );
    case "escort":
      add("Fly cover · " + credits + " cr");
      return (
        "Stay alongside for " + seconds + " s. First escort paid on arrival."
      );
    case "cover":
      return (
        "Keep close for " +
        seconds +
        " s. First escort earns " +
        credits +
        " cr on arrival."
      );
    case "wreck":
      return "Check for loose cargo and scrap. Anyone may reach it first.";
    case "raid":
      return "Pirates are after this ship. Join the fight or fly on.";
    case "fleeing":
      return "The crew is running for safety.";
    case "patrol":
      return "Patrol responding. Keep clear of its guns.";
    case "pirate":
      return "Robbery in progress. You can intervene or fly on.";
    default:
      return "Freight in transit.";
  }
}
export function radioReply(db: Db, key: string, id: string) {
  const shipId = key.slice("space:ship:".length),
    row = db.ownFlightCalls.shipId.find(shipId);
  if (row && replyId(row) === id) {
    const { kind, since, credits } = row;
    return { shipId, kind, since, credits };
  }
}

/** What the pilot actually answered, without the action key or a private ship id. */
export function radioResponse(
  db: Db,
  reply: NonNullable<ReturnType<typeof radioReply>>,
) {
  const row = db.ownFlightCalls.shipId.find(reply.shipId);
  if (!row || row.shipId.startsWith("echo:")) return;
  const name = shipName(db, row);
  switch (reply.kind) {
    case "toll":
      return `${name}, paying ${reply.credits} cr for passage.`;
    case "repair":
      return `${name}, sending a patch kit.`;
    case "escort":
      return `${name}, flying cover.`;
  }
}

export function radioNotice(db: Db): ContextNotice | undefined {
  const calls = [...db.ownFlightCalls.iter()];
  for (const kind of [
    "repair",
    "raid",
    "fleeing",
    "patrol",
    "pirate",
    "escort",
    "cover",
    "wreck",
  ]) {
    const row = calls.find(
      (r) => r.kind === kind && !r.shipId.startsWith("echo:"),
    );
    if (!row && calls.some((r) => r.kind === kind))
      return {
        icon: "ship",
        folds: true,
        short: "Find the signal on the map",
        title: "Distant call · " + labels[kind],
        lines: ["Look for the signal on the map. Close in to make contact."],
      };
    if (!row || !db.visibleShipMotion.shipId.find(row.shipId)) continue;
    const line =
      kind === "repair"
        ? "Send a patch kit for " + row.credits + " cr."
        : kind === "escort"
          ? "Fly cover for " + row.credits + " cr on arrival."
          : kind === "cover"
            ? "Hold close for " + row.seconds + " s."
            : kind === "wreck"
              ? "Look for scrap and loose crates."
              : kind === "patrol"
                ? "Keep clear of the patrol’s guns."
                : "A ship is under threat.";
    return {
      icon: "ship",
      folds: true,
      short: line,
      title: shipName(db, row) + " · " + title(row),
      lines: [line, "Select the ship on the map or in Comms."],
    };
  }
}

/** A pilot can answer a visible caller even when the scanner cannot
 * classify the hull. No faction or hostility is inferred from a call. */
export function radioChart(db: Db, sourceId: string) {
  const contacts = [...db.ownScannerContacts.iter()];
  for (const row of db.ownFlightCalls.iter()) {
    if (row.shipId.startsWith("echo:")) continue;
    if (
      !contacts.some((c) => c.shipId === row.shipId && c.sourceId === sourceId)
    )
      contacts.push({
        shipId: row.shipId,
        sourceId,
        hostile: false,
        atWar: false,
        platform: false,
        faction: "",
      });
  }
  return contacts;
}
export function radioSuffix(db: Db, id: string) {
  const row = db.ownFlightCalls?.shipId.find(id);
  return row ? " · " + title(row) : "";
}
