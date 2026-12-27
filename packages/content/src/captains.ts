import type { NpcManner, NpcProfile } from "./npcs";
import { postLook } from "./station-shop-keepers";
import type { StationPost } from "./station-posts";

/** Personal names use the sourced first and family name lists in people-names.json.
 * Ids are independent of ports. A face says nothing about a captain's itinerary. */
function master(
  ship: string,
  name: string,
  bodyType: StationPost["bodyType"],
  manner: NpcManner,
  hair: StationPost["hair"],
  uniform: string,
) {
  const id = "captain." + ship.toLowerCase();
  const profile: NpcProfile = {
    id,
    name,
    role: "Captain of " + ship,
    trade: "visitor",
    manner,
    indoors: false,
    at: { planId: "" },
    look: postLook({
      id,
      planId: "",
      role: "Captain",
      trade: "visitor",
      bodyType,
      manner,
      hair,
      clothes: "wardrobe-study-clothing-" + uniform,
      place: { deck: 0, at: [0, 0], faceDeg: 0 },
    }),
  };
  return { id, ship, profile };
}
export const MASTERS = [
  master(
    "Redwing",
    "Artur Ademi",
    "male",
    "gentle",
    ["hair.crop", "#402820"],
    "engineer",
  ),
  master(
    "Barnegat",
    "Mercedes Aigner",
    "female",
    "brisk",
    ["hair.bun", "#8A8D93"],
    "mechanic",
  ),
  master(
    "Okracoke",
    "Fahd Bajrami",
    "male",
    "cheerful",
    ["hair.tousled", "#1F1B1E"],
    "civilian",
  ),
  master(
    "Varne",
    "Rose Cardozo",
    "female",
    "dry",
    ["hair.short_bob", "#743A2A"],
    "civilian_f",
  ),
  master(
    "Gigir",
    "Gabriel Ceban",
    "male",
    "grumpy",
    ["hair.short_side", "#8A8D93"],
    "mechanic",
  ),
  master(
    "Iwami",
    "Yasmine Dervishi",
    "female",
    "bored",
    ["hair.high_ponytail", "#1F1B1E"],
    "engineer",
  ),
];
