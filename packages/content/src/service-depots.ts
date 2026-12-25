/**
 * What a service depot in open space sells (#1440): ship rounds and fuel, from shelves that empty and
 * that a supply ship fills, like those of a station. Nobody walks there, so it is no `STATION_SHOPS`
 * shop: a pilot buys from the helm and in the window Ship systems.
 */
import { SHIP_THERMAL_MODEL } from "./ship-components";
import { FUEL_CREDITS_PER_L } from "./ship-fuel";
import { SERVICE_DEPOTS } from "./star-systems";
import { shopOffers, type ShopOffer, type StationShop } from "./station-shops";

/** Every depot has the same shelves. Stands where a station has the id of its floor plan. */
export const DEPOT_PLAN = "service-depot";
/** Fuel for the tanks of a ship on a shelf: one unit is one litre. Not an item that anybody carries. */
export const SHIP_FUEL_ID = "ship-fuel-litre";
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
/** A little more than two of the largest tanks. The supply ship brings a quarter in one visit. */
const FUEL_OFFER: ShopOffer = {
  definitionId: SHIP_FUEL_ID,
  quality: "common",
  section: "Fuel",
  goods: "ship-fuel",
  price: FUEL_CREDITS_PER_L,
  full: 12_000,
};
export const depotOffers = (): readonly ShopOffer[] => [
  ...shopOffers(DEPOT_SHOP),
  FUEL_OFFER,
];
export const DEPOT_IDS: ReadonlySet<string> = new Set(
  Object.values(SERVICE_DEPOTS).map(({ id }) => id),
);
/** What one litre weighs aboard the supply ship. */
export const SHIP_FUEL_KG = SHIP_THERMAL_MODEL.fuelKgPerL;
