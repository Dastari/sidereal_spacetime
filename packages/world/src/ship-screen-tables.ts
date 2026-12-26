import { table, t } from "spacetimedb/server";

const panel = t.object("ShipScreenChoice", {
  screenId: t.string(),
  /** Cameras the owner has connected to a wall screen, in that order. The glasses of the desk have all. */
  wired: t.array(t.string()),
  /** "": the first one. */
  chosen: t.string(),
});
/** What the screens inside a ship show (#1761). Private. No row: as every ship starts. */
export const shipScreen = table(
  { name: "ship_screen" },
  {
    shipId: t.string().primaryKey(),
    /** Mounts of outside cameras that are broken, without power or switched off, `cam-p,cam-s`. */
    out: t.string(),
    panels: t.array(panel),
  },
);
/** Only for the owner and the crew while they are aboard. */
export const ownShipScreensProjection = t.row("OwnShipScreensRow", {
  shipId: t.string().primaryKey(),
  out: t.string(),
  panels: t.array(panel),
  insideScreens: t.array(t.string()),
});
