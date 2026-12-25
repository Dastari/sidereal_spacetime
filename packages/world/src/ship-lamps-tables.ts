import { table, t } from "spacetimedb/server";

/** Front lights and spot light of a ship (wiki `Systems/Rendering/Ship lamps`). Private. No row: as every ship
 * starts, front lights on, spot light off, nothing broken. Written only when one of these changes. */
export const shipLamps = table(
  { name: "ship_lamps" },
  {
    shipId: t.string().primaryKey(),
    front: t.bool(),
    spot: t.bool(),
    /** Where the pilot points the spot light, ship-local radians, 0 ahead and to port positive. */
    heading: t.f32(),
    /** Mounts whose lamp does not shine though it is on: broken, without power or switched off by
     * itself. `lamp-p,lamp-s`; "" for none. */
    out: t.string(),
  },
);
export const visibleShipLampsProjection = t.row("VisibleShipLampsRow", {
  shipId: t.string().primaryKey(),
  front: t.bool(),
  spot: t.bool(),
  heading: t.f32(),
  out: t.string(),
});
