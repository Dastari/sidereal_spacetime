import { table, t } from "spacetimedb/server";

/** Written at commitment and at page boundaries only. Deleted with the flight. */
export const shipArrival = table(
  { name: "ship_arrival", public: false },
  {
    shipId: t.string().primaryKey(),
    startMicros: t.u64(),
    plannedMicros: t.u64(),
    ready: t.array(t.string()),
    systemId: t.string(),
    x: t.f64(),
    y: t.f64(),
    page: t.u8(),
    mode: t.string(),
  },
);

const point = { id: t.string(), x: t.f64(), y: t.f64() };
const stone = { ...point, height: t.f64(), radius: t.f64(), seed: t.u32() };
const arrivalRock = t.object("ArrivalRock", stone);
/** An immutable sight sample, separate from the frequently checked flight marker.
 * No subscriptions to changes in mining or respawns during a crossing. */
export const shipArrivalRocks = table(
  { name: "ship_arrival_rocks", public: false },
  { shipId: t.string().primaryKey(), rocks: t.array(arrivalRock) },
);
export const arrivalProjection = t.row("ArrivalScenery", {
  page: t.u8().primaryKey(),
  startMicros: t.u64(),
  systemId: t.string(),
  mode: t.string(),
  x: t.f64(),
  y: t.f64(),
  stations: t.array(
    t.object("ArrivalStation", {
      ...point,
      heading: t.f64(),
      planId: t.string(),
      planRevision: t.u32(),
      factionId: t.string(),
    }),
  ),
  gates: t.array(
    t.object("ArrivalGate", {
      ...point,
      heading: t.f64(),
      look: t.string(),
      factionId: t.string(),
    }),
  ),
  rocks: t.array(arrivalRock),
  bodies: t.array(
    t.object("ArrivalBody", {
      ...stone,
      kind: t.string(),
      appearance: t.string(),
      starJson: t.string(),
    }),
  ),
  backgroundId: t.string(),
  regionsJson: t.string(),
});
