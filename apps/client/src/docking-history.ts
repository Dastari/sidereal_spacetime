import type { ChatNote } from "@sidereal/canvas-ui";
import { dockingChip, dockingWords } from "@sidereal/canvas-ui/docking-panel";
import type { DbConnection } from "@sidereal/net";
import { activeCharacter } from "./character-roster";
import { dockingPanel } from "./station-docking";

type Db = DbConnection["db"];
type Berth = Parameters<Parameters<Db["ownStationBerth"]["onInsert"]>[0]>[1];
type Link = Parameters<Parameters<Db["ownShipDockingLinks"]["onInsert"]>[0]>[1];
type Change = { event: { tag: string } };
const live = ({ event }: Change) =>
  event.tag === "Transaction" || event.tag === "Reducer";

/** Only changes for the current character aboard this ship. The mailbox also
 * contains other owned ships, and subscription snapshots aren't new replies. */
export function watchDocking(
  db: Db,
  character: string,
  ship: string,
  pilot: () => boolean,
  record: (note: ChatNote) => void,
) {
  const here = (ctx: Change) => {
    if (!live(ctx)) return false;
    const actor = activeCharacter(db);
    return actor?.connected && actor.id === character && actor.shipId === ship;
  };
  const berth = (ctx: Change, row: Berth) => {
    // The completion event comes from the shared HUD and audio transition.
    if (row.shipId !== ship || row.phase === "docked" || !here(ctx)) return;
    const panel = dockingPanel(db, pilot());
    if (panel?.stationId !== row.stationId || panel.phase !== row.phase) return;
    const name = db.visibleStations.stationId.find(row.stationId)?.name;
    if (!name) return;
    const line = dockingWords(panel);
    record({
      key: `berth:${ship}:${row.phase}:${row.phaseMicros}`,
      sentMicros: row.phaseMicros,
      name,
      body: [
        dockingChip(panel)?.text,
        row.phase === "hold" &&
          !line.startsWith("Number ") &&
          `Number ${row.queue} in line.`,
        line,
      ]
        .filter(Boolean)
        .join(" · "),
    });
  };
  const moved = (ctx: Change, before: Berth, row: Berth) => {
    if (before.phase !== row.phase || before.phaseMicros !== row.phaseMicros)
      berth(ctx, row);
  };
  const link = (ctx: Change, row: Link, ended = false) => {
    const { shipAId: from, shipBId: to } = row;
    if ((ship !== from && ship !== to) || !here(ctx)) return;
    const name = (id: string) =>
      db.visibleOwnStations?.shipId.find(id)?.name ||
      db.visibleShipDescriptions.shipId.find(id)?.displayName ||
      "Ship";
    const pending = row.state === "requested";
    // The sender already recorded the command. Some collars accept immediately.
    if (!ended && pending && ship === from) return;
    record({
      key: `collar:${row.id}:${row.state}:${ended}`,
      sentMicros: ended ? undefined : row.updatedMicros,
      name: ended ? "Docking control" : name(ship === from ? to : from),
      // Removal does not tell us whether the request expired or was declined.
      body: ended
        ? `${name(from)} → ${name(to)} · ${pending ? "Docking request ended" : "Undocked"}`
        : pending
          ? `Requesting docking with ${name(to)}.`
          : `Docked with ${name(ship)}.`,
    });
  };
  const accepted = (ctx: Change, before: Link, row: Link) => {
    if (before.state !== row.state) link(ctx, row);
  };
  const removed = (ctx: Change, row: Link) => link(ctx, row, true);
  const station = db.ownStationBerth,
    collars = db.ownShipDockingLinks;
  station.onInsert(berth);
  station.onUpdate(moved);
  collars.onInsert(link);
  collars.onUpdate(accepted);
  collars.onDelete(removed);
  return () => {
    station.removeOnInsert(berth);
    station.removeOnUpdate(moved);
    collars.removeOnInsert(link);
    collars.removeOnUpdate(accepted);
    collars.removeOnDelete(removed);
  };
}
