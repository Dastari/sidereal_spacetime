import {
  defineSetting,
  economyFactors,
} from "@sidereal/content/economy-factors";
import { homePadId, HOME_PAD_PLAN } from "@sidereal/content/home-pad";
import type { InferSchema, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import type { PowerDevice } from "@sidereal/sim/ship-power";
import { solvedShipPower } from "./ship-power";

type Db = ViewCtx<InferSchema<typeof world>>["db"];
export const PAD_DEVICE = "home-hangar";
const watts = defineSetting({
  id: "home-pad:kw",
  group: "Station hangar",
  name: "Field, hatch and lifts",
  unit: "kW",
  base: 24,
  min: 1,
  max: 10000,
});
export const padDemandW = () => watts.read(economyFactors()) * 1000;
export const padInstalled = (db: Db, shipId: string) =>
  db.stationPlanHost?.stationId.find(homePadId(shipId))?.planId ===
  HOME_PAD_PLAN.id;
export function padLoad(db: Db, shipId: string): PowerDevice | undefined {
  if (!db.ownStation?.shipId.find(shipId) || !padInstalled(db, shipId)) return;
  return padDevice();
}
export function padDevice(): PowerDevice {
  return {
    id: PAD_DEVICE,
    definition: PAD_DEVICE,
    alive: true,
    demandW: padDemandW(),
    idleW: 0,
    generationW: 0,
    capacityJ: 0,
    dischargeW: 0,
    chargeW: 0,
    priority: 6,
    surge: false,
  };
}
export function padPowered(db: Db, core: string) {
  const row = solvedShipPower({ db }, core);
  return (
    !!row?.corePowered &&
    !row.brownout &&
    JSON.parse(row.supplyJson)[PAD_DEVICE] >= 0.999
  );
}
