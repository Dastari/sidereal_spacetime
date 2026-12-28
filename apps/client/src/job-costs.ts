import { shipAmmoPrice } from "@sidereal/content/ship-ammunition";
import { SHOP_TERMS } from "@sidereal/content/shop-economy";
import { stationShop, shopOffers } from "@sidereal/content/station-shops";
import { repairMaterialCost } from "@sidereal/sim/ship-repair-offer";
import { askPrice, planShelves } from "@sidereal/sim/station-economy";

const range = (a: number, b: number) =>
  a === b ? `${a} cr` : `${Math.min(a, b)}–${Math.max(a, b)} cr`;

/** Replacement at the suit counter, from a full shelf to its last kit. */
export function kitCost() {
  const shop = stationShop("eva")!;
  const offer = shopOffers(shop).find((o) => o.definitionId === "patch-kit")!;
  const price = (quantity: number) =>
    askPrice({ shop, offer }, quantity, SHOP_TERMS);
  return "Replacing the kit costs " + range(price(offer.full), price(1)) + ".";
}

/** Two actual fights at the ice rocks (#2867, Systems/Economy/Balance).
 * Reprice the ammunition and material bills, using the observed levels
 * on Tumbe's shelves before the repairs. No estimate of loot or fuel. */
export function bountyCosts() {
  const shelves = planShelves("tumbe");
  const material = (id: string, units: number, stocked: number) => {
    const shelf = shelves.find((s) => s.offer.definitionId === id)!;
    return repairMaterialCost({
      shelf,
      quantity: Math.max(units, Math.round(shelf.offer.full * stocked)),
    })(units);
  };
  const sheet = material("alloy-sheet", 3, 48 / 100);
  const repair =
    sheet +
    material("iron-ingot", 17, 30 / 2400) +
    material("copper-cathode", 13, 344 / 800) +
    material("glass", 13, 63 / 250);
  const ammo = range(
    252 * shipAmmoPrice("ac-30mm"),
    732 * shipAmmoPrice("pd-20mm"),
  );
  return `Based on two fights, allow ${ammo} for ammunition and ${range(Math.ceil(sheet), Math.ceil(repair))} for repairs per fight. `;
}
