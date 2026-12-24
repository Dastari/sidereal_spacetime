/**
 * The people of the stations (#877): who somebody is, for everything that shows
 * them or talks with them. Public facts only. Everybody comes from their id, so
 * the same person stands at the same place with the same face and name, on every
 * computer and in every visit.
 */
import PEOPLE from "./people-names.json";
import { STATION_POSTS, type StationPost } from "./station-posts";
import { type NpcLook, postLook, shopKeeperLook } from "./station-shop-keepers";
import {
  FREIGHT_SHOP_ID,
  STATION_SHOPS,
  type StationShop,
} from "./station-shops";

export const NPC_MANNERS = [
  "cheerful",
  "brisk",
  "gentle",
  "dry",
  "bored",
  "grumpy",
] as const;
/** How somebody stands, moves and speaks. */
export type NpcManner = (typeof NPC_MANNERS)[number];

/** What one can tell by looking at them. */
export const NPC_MANNER_TEXT: Readonly<Record<NpcManner, string>> = {
  cheerful: "In a good mood. Always. Nobody knows why.",
  brisk: "Has eleven things to do, and you are the twelfth.",
  gentle: "Patient, tidy, and kind to lost people.",
  dry: "Hard to tell when they are joking. They are.",
  bored: "Has read every label in here. Twice.",
  grumpy: "Does not like today. Did not like yesterday.",
};

export const NPC_TRADES = [
  "guns",
  "armour",
  "goods",
  "space",
  "ship",
  "food",
  "bar",
  "coffee",
  "supplies",
  "freight",
  "crest",
  "watch",
  "dock",
  "visitor",
] as const;
/** What somebody works with: decides the small jobs they do and what they say. */
export type NpcTrade = (typeof NPC_TRADES)[number];
/** Those who sell something; the others have a post without a counter. */
export const servesShop = (trade: NpcTrade) =>
  trade !== "watch" && trade !== "dock" && trade !== "visitor";

export interface NpcProfile {
  /** `<plan>.<post>`: stable, so other things can be kept under it. */
  id: string;
  name: string;
  /** What others call the job. */
  role: string;
  trade: NpcTrade;
  manner: NpcManner;
  faction?: string;
  look: NpcLook;
  /** Behind the counter of a shop, or at a post of the station. */
  at: { planId: string; shopId?: string; postId?: string };
  /** In a shop with a room of its own, not beside a street. */
  indoors: boolean;
}

/** A number for one question about somebody. The look has an older one of its own. */
function chance(id: string, question: string) {
  let n = 0x811c9dc5;
  for (const letter of `${question}:${id}`)
    n = Math.imul(n ^ letter.charCodeAt(0), 0x01000193);
  n ^= n >>> 15;
  n = Math.imul(n, 0x2c1b3c6d);
  return (n ^ (n >>> 13)) >>> 0;
}
const pick = <T>(from: readonly T[], id: string, question: string) =>
  from[chance(id, question) % from.length]!;

/** One person for every post, drawn from sourced lists (#899, wiki
 * Design/Names/People). A new post gets the next free pair written there;
 * nobody makes up a name here. Until then they go by their work. */
const NAMES: Readonly<Record<string, string>> = PEOPLE.posts;

const JOBS: Readonly<Record<string, readonly [role: string, trade: NpcTrade]>> =
  {
    weapons: ["Armourer", "guns"],
    armour: ["Outfitter", "armour"],
    general: ["Shopkeeper", "goods"],
    eva: ["Suit fitter", "space"],
    engines: ["Engine dealer", "ship"],
    power: ["Power fitter", "ship"],
    "guns-and-shields": ["Ship armourer", "ship"],
    "ship-hall": ["Ship broker", "ship"],
    "hull-and-paint": ["Hull painter", "ship"],
    gunsmith: ["Gunsmith", "guns"],
    "noodle-bar": ["Noodle cook", "food"],
    "food-terrace": ["Cook", "food"],
    "zenith-bar": ["Bartender", "bar"],
    [FREIGHT_SHOP_ID]: ["Freight clerk", "freight"],
    "orion-quartermaster": ["Quartermaster", "crest"],
  };
/** A kiosk says what it is with its sign. */
const KIOSK_JOBS: typeof JOBS = {
  cup: ["Barista", "coffee"],
  bowl: ["Snack seller", "food"],
  ammo: ["Range clerk", "guns"],
};

export const npcId = (planId: string, post: string) => `${planId}.${post}`;

function keeper(shop: StationShop): NpcProfile {
  const id = npcId(shop.planId, shop.id),
    look = shopKeeperLook(shop.id, shop.fitout),
    [role, trade] = JOBS[shop.id] ??
      KIOSK_JOBS[shop.neon.icon] ?? ["Shopkeeper", "supplies"];
  return {
    id,
    name: NAMES[id] ?? role,
    role,
    trade,
    manner: pick(NPC_MANNERS, id, "manner"),
    ...(shop.faction ? { faction: shop.faction } : {}),
    look,
    indoors: !("fixture" in shop.place),
    at: { planId: shop.planId, shopId: shop.id },
  };
}

function poster(post: StationPost): NpcProfile {
  const id = npcId(post.planId, post.id);
  return {
    id,
    name: NAMES[id] ?? post.role,
    role: post.role,
    trade: post.trade,
    manner: pick(NPC_MANNERS, id, "manner"),
    look: postLook(post),
    indoors: false,
    at: { planId: post.planId, postId: post.id },
  };
}

const PROFILES: ReadonlyMap<string, NpcProfile> = new Map(
  [...STATION_SHOPS.map(keeper), ...STATION_POSTS.map(poster)].map((npc) => [
    npc.id,
    npc,
  ]),
);
export const npcProfile = (id: string) => PROFILES.get(id);
export const npcsOf = (planId: string) =>
  [...PROFILES.values()].filter((npc) => npc.at.planId === planId);
/** Who serves in a shop. */
export const shopNpc = (shop: Pick<StationShop, "id" | "planId">) =>
  PROFILES.get(npcId(shop.planId, shop.id));
/** Who has a post. */
export const postNpc = (post: Pick<StationPost, "id" | "planId">) =>
  PROFILES.get(npcId(post.planId, post.id));
