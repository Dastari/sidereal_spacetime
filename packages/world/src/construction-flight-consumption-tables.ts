import { table, t } from "spacetimedb/server";

/** Burns from before #558, still to be paid for. New ones are in `ship_running`. */
export const constructionFlightConsumption = table(
  { name: "construction_flight_consumption", public: false },
  {
    shipId: t.string().primaryKey(),
    sampleTick: t.u64(),
    compiledRevision: t.u64(),
    inputHash: t.string(),
    actuatorsJson: t.string(),
  },
);
