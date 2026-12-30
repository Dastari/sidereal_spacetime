import { t } from "spacetimedb/server";

/** A star system on the chart of this character (#3145). What nobody told them about has no row, and no
 * row counts how many there are. */
export const ownStarSystemProjection = t.row("OwnStarSystem", {
  id: t.string().primaryKey(),
  name: t.string(),
  x: t.f64(),
  y: t.f64(),
  radiusM: t.f64(),
  /** "watch" or "wild". */
  law: t.string(),
  /** How its star looks (`celestial-assets`); "" without one. */
  star: t.string(),
  /** The character has been there. Only then the planets are told. */
  visited: t.bool(),
  /** JSON of `ChartedBody[]`, "[]" until they have been there. */
  bodiesJson: t.string(),
});
/** A way through hyperspace of which this character knows a gate at least at one end. */
export const ownStarLaneProjection = t.row("OwnStarLane", {
  /** The gate they know, or both, the first of the alphabet first. */
  id: t.string().primaryKey(),
  fromSystemId: t.string(),
  toSystemId: t.string(),
  /** "" when they do not know the gate at this end. */
  fromGateId: t.string(),
  toGateId: t.string(),
  /** Of a gate they know: `@sidereal/content/jump-gates`. */
  look: t.string(),
  /** From the pilot's word until the ship flies free on the other side. */
  seconds: t.f64(),
  /** It works: it has power and no fault. */
  open: t.bool(),
});
