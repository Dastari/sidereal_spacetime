import { TALENTS } from "./progression";

/** Public introductions. A story suggests a contact, clothing colours and a skill,
 * never an allegiance, a class or a restriction on the other choices. */
export const CONTACTS = new Map([
  ["federation", "Orion Crest"],
  ["riftjack", "Riftjack"],
  ["aurelian", "Hamal Synod"],
  ["frontier", "Windarra Industrial"],
  ["choir", "Vitreous Nonet"],
  ["security", "Common Watch"],
]);
export const STORIES = [
  {
    id: "dock",
    name: "Dock worker",
    story:
      "You loaded ships on the night shift and knew which crews would help with the heavy crates. This morning your own ship is on the list.",
    faction: "frontier",
    perk: "strong-back",
    risk: "A heavier load can stop you resetting the perk until you put something down.",
    suit: "#205592",
    accent: "#ffb230",
  },
  {
    id: "miner",
    name: "Miner",
    story:
      "You used to tap the ice with a wrench and listen for a crack. You still count the breaths it takes to get back to the airlock.",
    faction: "aurelian",
    perk: "deep-breath",
    risk: "The jumpsuit has no air supply. You need a proper suit before working outside.",
    suit: "#be812b",
    accent: "#373c44",
  },
  {
    id: "medic",
    name: "Medic",
    story:
      "You kept a medkit under the mess table because that was where the injured came in. On your last shift you used it on the cook, who finished serving breakfast anyway.",
    faction: "choir",
    perk: "patch-up",
    risk: "You start with one medkit. Once it is gone you need another.",
    suit: "#d9e5ee",
    accent: "#cf3335",
  },
  {
    id: "mechanic",
    name: "Ship’s mechanic",
    story:
      "You could tell which pump was failing by the rattle in your bunk. Now the bunk and the repair bill are both yours.",
    faction: "federation",
    perk: "fault-finder",
    risk: "Finding the fault leaves you to source the parts and arrange the repair.",
    suit: "#20365a",
    accent: "#cf824a",
  },
  {
    id: "soldier",
    name: "Soldier on leave",
    story:
      "You spent your last watch guarding a door that never opened. You have a week of leave and a ship to take as far as you dare.",
    faction: "security",
    perk: "brace",
    risk: "You cannot move while braced, even if you need to reach cover.",
    suit: "#445669",
    accent: "#ebbf51",
  },
  {
    id: "smuggler",
    name: "Smuggler",
    story:
      "You once took a hold full of spare filters through a blockade. The crew at the far end paid you in clean air.",
    faction: "frontier",
    perk: "light-touch",
    risk: "Leave room to slow down as you approach another ship.",
    suit: "#21483f",
    accent: "#d3b783",
  },
  {
    id: "raider",
    name: "Raider",
    story:
      "You were born on a pirate base and grew up waiting for the last ship home. Now you fly it.",
    faction: "riftjack",
    perk: "cool-hands",
    risk: "Ship gunnery has no effect on your pistol or carbine.",
    suit: "#b62419",
    accent: "#ffab24",
  },
];
export const firstPerk = (id: string) => TALENTS.find((t) => t.id === id)!;
export type Biography = { story: string; faction: string };
export type BackgroundChoice = Biography & { perk: string; offer: string };
export type StarterOffer = {
  pirateOffer?: string;
  place: string;
  starterShip: string;
  offer: string;
  standing: number;
  credits: number;
  prices: readonly number[];
};
export const STARTER_GEAR = [
  { label: "Field backpack", ids: ["field-pack"] },
  {
    label: "Basic jumpsuit and boots",
    ids: ["wardrobe-basic-jumpsuit", "wardrobe-basic-deck-boots"],
  },
  { label: "Pistol and carbine", ids: ["compact-pistol", "carbine"] },
  {
    label: "Four magazines",
    ids: ["ammo-mag-sidearm", "ammo-mag-carbine"],
    count: 2,
  },
  { label: "Scanner and medkit", ids: ["scanner", "medkit"] },
  {
    label: "Power cell and fuel canister",
    ids: ["power-cell", "resource-canister"],
  },
];
