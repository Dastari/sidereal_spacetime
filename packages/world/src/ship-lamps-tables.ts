import { table, t } from "spacetimedb/server";

/** Front lights and spot light of a ship (wiki `Systems/Rendering/Ship lamps`). Private. No row: as every ship
 * starts, front lights on, spot light off, nothing broken. Written only when one of these changes. */
export const shipLamps = table(
  { name: "ship_lamps" },
  {
    shipId: t.string().primaryKey(),
    front: t.bool(),
    spot: t.bool(),
    /** Mounts whose lamp does not shine though it is on: broken, without power or switched off by
     * itself. `lamp-p,lamp-s`; "" for none. */
    out: t.string(),
  },
);
export const visibleShipLampsProjection = t.row("VisibleShipLampsRow", {
  shipId: t.string().primaryKey(),
  front: t.bool(),
  spot: t.bool(),
  out: t.string(),
});
/** Where a pilot points the spot light, ship-local radians, 0 ahead and to port positive. Private, and apart
 * from the switches, so that a turning light runs nothing but the view of its direction. */
export const shipLampAim = table(
  { name: "ship_lamp_aim" },
  { shipId: t.string().primaryKey(), heading: t.f32() },
);
/** The direction a pilot asked for since the last look of the world step, which moves all of them to
 * `ship_lamp_aim` at once. Private, and no view may read it. */
export const shipLampWish = table(
  { name: "ship_lamp_wish" },
  {
    shipId: t.string().primaryKey(),
    characterId: t.string(),
    heading: t.f32(),
  },
);
/** Only of spot lights that are on. */
export const visibleShipLampAimsProjection = t.row("VisibleShipLampAim", {
  shipId: t.string().primaryKey(),
  heading: t.f32(),
});
