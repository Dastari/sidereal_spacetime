import { MASTERS } from "./captains";
export { MASTERS };
/**
 * The people of the stations (#877): who somebody is, for everything that shows
 * them or talks with them. Public facts only. Everybody comes from their id, so
 * the same person stands at the same place with the same face and name, on every
 * computer and in every visit.
 */
import PEOPLE from "./people-names.json";
import type { StationPlan } from "./station-plan";
import {
  STATION_POSTS,
  type StationKeeper,
  type StationPeople,
  type StationPost,
} from "./station-posts";
import { type NpcLook, postLook, shopKeeperLook } from "./station-shop-keepers";
import { dressPeople } from "./station-wardrobe";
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

/** How somebody meets a player, where that is not left to their manner: with a
 * greeting for everybody, with their eyes on them and hardly a word, or without
 * any words of their own. */
export const NPC_REACTIONS = ["friendly", "wary", "silent"] as const;
export type NpcReaction = (typeof NPC_REACTIONS)[number];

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
  reaction?: NpcReaction;
  faction?: string;
  look: NpcLook;
  /** What they wear (`station-wardrobe.ts`). */
  outfit: string;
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
    "outpost-trader": ["Trader", "goods"],
    "port-clinic": ["Medic", "supplies"],
  };
/** Whether a name comes from the sourced lists: nobody makes one up. */
export function isSourcedName(name: string) {
  if (SOURCED.has(name)) return true;
  const [first = "", last = "", ...more] = name.split(" ");
  return (
    !more.length &&
    (Object.hasOwn(PEOPLE.male, first) ||
      Object.hasOwn(PEOPLE.female, first)) &&
    Object.hasOwn(PEOPLE.last, last)
  );
}
const SOURCED: ReadonlySet<string> = new Set(Object.values(PEOPLE.posts));
export const PEOPLE_FIRST_NAMES = {
  male: Object.keys(PEOPLE.male),
  female: Object.keys(PEOPLE.female),
} as const;
export const PEOPLE_LAST_NAMES: readonly string[] = Object.keys(PEOPLE.last);

/** A kiosk says what it is with its sign. */
const KIOSK_JOBS: typeof JOBS = {
  cup: ["Barista", "coffee"],
  bowl: ["Snack seller", "food"],
  ammo: ["Range clerk", "guns"],
};

export const npcId = (planId: string, post: string) => `${planId}.${post}`;

function keeper(
  shop: StationShop,
  own: StationKeeper | undefined,
  outfit: string,
): NpcProfile {
  const id = npcId(shop.planId, shop.id),
    plain = shopKeeperLook(shop, outfit),
    look: NpcLook = {
      ...plain,
      ...(own?.bodyType ? { bodyType: own.bodyType } : {}),
      ...(own?.hair
        ? {
            hairStyle: own.hair[0] as NpcLook["hairStyle"],
            hair: own.hair[1],
          }
        : {}),
    },
    [role, trade] = JOBS[shop.id] ??
      KIOSK_JOBS[shop.neon.icon] ?? ["Shopkeeper", "supplies"];
  return {
    id,
    name: own?.name ?? NAMES[id] ?? role,
    role,
    trade,
    manner: own?.manner ?? pick(NPC_MANNERS, id, "manner"),
    ...(own?.reaction ? { reaction: own.reaction } : {}),
    ...(shop.faction ? { faction: shop.faction } : {}),
    look,
    outfit,
    indoors: !("fixture" in shop.place),
    at: { planId: shop.planId, shopId: shop.id },
  };
}

function poster(post: StationPost, outfit: string): NpcProfile {
  const id = npcId(post.planId, post.id);
  return {
    id,
    name: post.name ?? NAMES[id] ?? post.role,
    role: post.role,
    trade: post.trade,
    manner: post.manner,
    ...(post.reaction ? { reaction: post.reaction } : {}),
    look: postLook(post, outfit),
    outfit,
    indoors: false,
    at: { planId: post.planId, postId: post.id },
  };
}

type Profiles = ReadonlyMap<string, NpcProfile>;
function profiles(
  shops: readonly StationShop[],
  { posts, keepers }: StationPeople,
): Profiles {
  const own = new Map(keepers.map((k) => [k.shopId, k])),
    wears = dressPeople([
      ...shops.map(({ id, planId }) => ({
        id: npcId(planId, id),
        planId,
        clothes: own.get(id)?.clothes,
        guard: false,
      })),
      ...posts.map(({ id, planId, clothes, trade }) => ({
        id: npcId(planId, id),
        planId,
        clothes,
        guard: trade === "watch",
      })),
    ]);
  const outfit = (planId: string, id: string, clothes = "") =>
    wears.get(npcId(planId, id)) ?? clothes;
  return new Map(
    [
      ...shops.map((shop) => {
        const mine = own.get(shop.id);
        return keeper(shop, mine, outfit(shop.planId, shop.id, mine?.clothes));
      }),
      ...posts.map((post) =>
        poster(post, outfit(post.planId, post.id, post.clothes)),
      ),
    ].map((npc) => [npc.id, npc]),
  );
}
/** Everybody as they ship with the game. */
const PROFILES = profiles(STATION_SHOPS, {
  posts: STATION_POSTS,
  keepers: [],
});
type PeoplePlan = Pick<StationPlan, "id" | "people">;
const own = new WeakMap<StationPeople, Profiles>();
function profilesOf({ id, people }: PeoplePlan): Profiles {
  if (!people) return PROFILES;
  let list = own.get(people);
  if (!list) {
    list = profiles(
      STATION_SHOPS.filter((shop) => shop.planId === id),
      people,
    );
    own.set(people, list);
  }
  return list;
}
/** Everybody on a station with this plan. */
export const npcsIn = (plan: PeoplePlan) =>
  [...profilesOf(plan).values()].filter((npc) => npc.at.planId === plan.id);
export const npcIn = (plan: PeoplePlan, id: string) => profilesOf(plan).get(id);

/** What this program last heard about the people of a plan. */
const heard = new Map<string, Profiles>();
/** For the browser: texts name people by id alone, wherever the player is. The
 * server asks `npcIn`, because every station there may have another revision. */
export const hearPeople = (plan: PeoplePlan) =>
  void (plan.people
    ? heard.set(plan.id, profilesOf(plan))
    : heard.delete(plan.id));
export const npcProfile = (id: string) =>
  heard.get(id.slice(0, id.indexOf(".")))?.get(id) ??
  PROFILES.get(id) ??
  MASTERS.find((m) => m.id === id)?.profile;
/** Those who ship with the game: what a story may name. */
export const npcsOf = (planId: string) =>
  [...PROFILES.values()].filter((npc) => npc.at.planId === planId);
/** Who serves in a shop. */
export const shopNpc = (
  shop: Pick<StationShop, "id" | "planId">,
  plan: PeoplePlan,
) => npcIn(plan, npcId(shop.planId, shop.id));
/** Who has a post. */
export const postNpc = (
  post: Pick<StationPost, "id" | "planId">,
  plan: PeoplePlan,
) => npcIn(plan, npcId(post.planId, post.id));
