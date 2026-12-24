import type { InventoryDefinition } from "./inventory";

/**
 * Silencers: items that go onto a gun (wiki `Design/Features/Proposed/Being Seen on a Station`). A fitted
 * one is stored with the gun's own row (`silencerId` of `item_roll`) and not among the items, so it goes wherever
 * the gun goes; taken off, it is the same item again. It changes the flash, the sound and who hears the
 * shot, never a figure of the gun.
 */
export type SilencerSize = "s" | "m" | "l";
interface Silencer {
  size: SilencerSize;
  id: string;
  name: string;
  about: string;
  width: number;
  height: number;
  massKg: number;
  price: number;
  /** The guns whose muzzle it covers. None for shotguns, machine guns, energy weapons and Uniques. */
  guns: readonly string[];
}
export const SILENCERS: readonly Silencer[] = [
  {
    size: "s",
    id: "silencer-short",
    name: "Short silencer",
    about: "Fits the Postern and the Mandrel.",
    width: 1,
    height: 1,
    massKg: 0.2,
    price: 90,
    guns: ["postern-ballistic", "mandrel-ballistic"],
  },
  {
    size: "m",
    id: "silencer-medium",
    name: "Medium silencer",
    about: "Fits the Drover, the Outrider and the Stockade.",
    width: 2,
    height: 1,
    massKg: 0.4,
    price: 140,
    guns: ["drover-ballistic", "outrider-ballistic", "stockade-ballistic"],
  },
  {
    size: "l",
    id: "silencer-long",
    name: "Long silencer",
    about: "Fits the Traverse, the Coupure and the Palisade.",
    width: 2,
    height: 1,
    massKg: 0.6,
    price: 200,
    guns: ["traverse-ballistic", "vantage-ballistic", "palisade-ballistic"],
  },
];
const BY_GUN = new Map(
  SILENCERS.flatMap((s) => s.guns.map((gun) => [gun, s] as const)),
);
const BY_ID = new Map(SILENCERS.map((s) => [s.id, s]));
/** The silencer that fits a gun, if any does. */
export const silencerFor = (gunId: string) => BY_GUN.get(gunId);
export const silencerItem = (id: string) => BY_ID.get(id);
export const SILENCED_GUN_IDS: readonly string[] = [...BY_GUN.keys()];
/** Its model and picture in `field-items.catalog.json`. */
export const silencerModelKey = (size: SilencerSize) => `item.silencer_${size}`;

export const SILENCER_DEFINITIONS: readonly InventoryDefinition[] =
  SILENCERS.map(({ id, name, width, height, massKg }) => ({
    id,
    name,
    width,
    height,
    massKg,
    assetId: id,
    category: "utility",
    role: "Gun part",
    maxStack: 1,
  }));

const QUIET = ".quiet";
/** A gun, or a firing look, with a silencer on it, for its flash and its sound. */
export const silencedId = (id: string) => id + QUIET;
