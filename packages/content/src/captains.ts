import type { NpcManner, NpcProfile } from "./npcs";
import { postLook } from "./station-shop-keepers";
import type { StationPost } from "./station-posts";
import type { StationOutfitId } from "./station-wardrobe";

/** Personal names use the sourced first and family name lists in people-names.json.
 * Ids are independent of ports. A face says nothing about a captain's itinerary. */
function master(
  ship: string,
  name: string,
  bodyType: StationPost["bodyType"],
  manner: NpcManner,
  hair: StationPost["hair"],
  clothes: StationOutfitId,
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
    look: postLook({ id, planId: "", bodyType, hair }, clothes),
    outfit: clothes,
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
    "captain-red",
  ),
  master(
    "Barnegat",
    "Mercedes Aigner",
    "female",
    "brisk",
    ["hair.bun", "#8A8D93"],
    "captain-olive",
  ),
  master(
    "Okracoke",
    "Fahd Bajrami",
    "male",
    "cheerful",
    ["hair.tousled", "#1F1B1E"],
    "captain-fur",
  ),
  master(
    "Varne",
    "Rose Cardozo",
    "female",
    "dry",
    ["hair.short_bob", "#743A2A"],
    "captain-teal",
  ),
  master(
    "Gigir",
    "Gabriel Ceban",
    "male",
    "grumpy",
    ["hair.short_side", "#8A8D93"],
    "captain-dust",
  ),
  master(
    "Iwami",
    "Yasmine Dervishi",
    "female",
    "bored",
    ["hair.high_ponytail", "#1F1B1E"],
    "captain-flight",
  ),
];
