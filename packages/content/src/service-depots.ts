/**
 * What a service depot in open space sells (#1440): ship rounds and fuel, from shelves that empty and
 * that a supply ship fills, like those of a station. Nobody walks there, so it is no `STATION_SHOPS`
 * shop: a pilot buys from the helm and in the window Ship systems.
 */
import { factorOf, perEconomy } from "./economy-factors";
import { fuelCreditsPerL, SHIP_FUEL_ID } from "./ship-fuel";
import { SERVICE_DEPOTS } from "./star-systems";
import { shopOffers, type ShopOffer, type StationShop } from "./station-shops";

/** Every depot has the same shelves. Stands where a station has the id of its floor plan. */
export const DEPOT_PLAN = "service-depot";
export const DEPOT_SHOP: StationShop = {
  id: "depot",
  planId: DEPOT_PLAN,
  name: "Depot",
  neon: { text: "DEPOT", icon: "fuel", color: "cyan" },
  kind: "kiosk",
  fitout: "workshop",
  place: { room: "depot" },
  sells: [{ section: "Ship ammunition", goods: ["ship-ammo"] }],
  markup: 1,
};
const fuelOffer = (full: number): ShopOffer => ({
  definitionId: SHIP_FUEL_ID,
  quality: "common",
  section: "Fuel",
  goods: "ship-fuel",
  price: fuelCreditsPerL(),
  full: Math.ceil(full * factorOf(SHIP_FUEL_ID, "stock") - 1e-6),
});
/** More fuel than one of the largest tanks holds. */
export const depotOffers = perEconomy((): readonly ShopOffer[] => [
  ...shopOffers(DEPOT_SHOP),
  fuelOffer(12_000),
]);
export const DEPOT_IDS: ReadonlySet<string> = new Set(
  Object.values(SERVICE_DEPOTS).map(({ id }) => id),
);

/** The pumps at the berths of a station: one tank for all of them. No shop that anybody walks into,
 * so it is not in `STATION_SHOPS` either. */
export const PUMP_ID = "fuel-pump";
export const stationPump = (planId: string): StationShop => ({
  ...DEPOT_SHOP,
  ...{ id: PUMP_ID, planId, name: "Fuel pump", sells: [] },
  neon: { text: "FUEL", icon: "fuel", color: "cyan" },
  place: { room: "berths" },
});
/** Five tanks of a medium ship. */
export const pumpOffers = perEconomy((): readonly ShopOffer[] => [
  fuelOffer(24_000),
]);
