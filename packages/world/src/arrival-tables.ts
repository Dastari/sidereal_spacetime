import { table, t } from "spacetimedb/server";

/** Written at commitment and at page boundaries only. Deleted with the flight. */
export const shipArrival = table(
  { name: "ship_arrival", public: false },
  {
    shipId: t.string().primaryKey(),
    startMicros: t.u64(),
    systemId: t.string(),
    x: t.f64(),
    y: t.f64(),
    page: t.u8(),
    mode: t.string(),
  },
);

const point = { id: t.string(), x: t.f64(), y: t.f64() };
const stone = { ...point, height: t.f64(), radius: t.f64(), seed: t.u32() };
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
    t.object("ArrivalGate", { ...point, heading: t.f64(), look: t.string() }),
  ),
  rocks: t.array(t.object("ArrivalRock", stone)),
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
