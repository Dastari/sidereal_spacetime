/**
 * Work on the people of a station in developer mode (#876, #877): posts, and who stands behind the
 * counters. Every step puts or takes one of them so undo is symmetric. Pure; client and server run
 * the same rules against the compiled station plan.
 */
import {
  isSourcedName,
  NPC_MANNERS,
  npcId,
  type NpcManner,
} from "@sidereal/content/npcs";
import type { StationPlan } from "@sidereal/content/station-plan";
import {
  stationPeople,
  type StationKeeper,
  type StationPeople,
  type StationPost,
} from "@sidereal/content/station-posts";
import { STATION_SHOPS, stationShop } from "@sidereal/content/station-shops";
import type { DraftProblem } from "./developer-draft";
import { stationPostPlace } from "./station-posts";
import { stationSeat } from "./station-seats";
import type { CompiledStation } from "./station-structure";

export const PEOPLE_POSTS_MOST = 128;
export const PEOPLE_TRADES = ["watch", "dock", "visitor"] as const;
export const PEOPLE_BODY_TYPES = ["male", "female"] as const;
export const PEOPLE_CLOTHES = [
  "wardrobe-study-clothing-civilian",
  "wardrobe-study-clothing-civilian_f",
  "wardrobe-study-clothing-engineer",
  "wardrobe-study-clothing-mechanic",
  "wardrobe-study-clothing-scientist",
  "wardrobe-study-clothing-security",
] as const;
export const PEOPLE_HAIR_STYLES = [
  "hair.crop",
  "hair.bun",
  "hair.short_side",
  "hair.short_bob",
  "hair.tousled",
  "hair.high_ponytail",
] as const;
export const PEOPLE_HAIR_COLOURS = [
  "#1F1B1E",
  "#302329",
  "#5A3A28",
  "#743A2A",
  "#8A8D93",
] as const;

export interface StationPeopleDocument {
  version: 1;
  planId: string;
  name: string;
  posts: StationPost[];
  /** Shopkeepers who differ from those that ship with the game. */
  keepers: StationKeeper[];
}
export type PeopleCommand =
  | { readonly do: "put"; readonly post: StationPost; readonly at?: number }
  | { readonly do: "take"; readonly id: string }
  | { readonly do: "keep"; readonly keeper: StationKeeper };

const COMMANDS_MOST = 64;
const ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const COLOUR_RE = /^#[0-9a-fA-F]{6}$/;
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const refuse = (why: string): never => {
  throw new Error(why);
};
const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
const record = (v: unknown): Readonly<Record<string, unknown>> =>
  v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : refuse("Invalid change");
const cleanText = (v: unknown, label: string, most = 60): string => {
  if (
    typeof v !== "string" ||
    !v.trim() ||
    v.length > most ||
    /[\u0000-\u001f\u007f<>]/.test(v)
  )
    return refuse(`Invalid ${label}`);
  return v.trim();
};

const readName = (v: unknown): string => {
  const name = cleanText(v, "name", 60);
  return isSourcedName(name)
    ? name
    : refuse(`${name} is not in the lists of names`);
};
const readBody = (v: unknown) =>
  PEOPLE_BODY_TYPES.find((b) => b === v) ?? refuse("Unknown body type");
const readManner = (v: unknown): NpcManner =>
  NPC_MANNERS.find((m) => m === v) ?? refuse("Unknown manner");
const readHair = (v: unknown): StationPost["hair"] => {
  if (!Array.isArray(v) || v.length !== 2) return refuse("Invalid hair");
  const [style, colour] = v as [unknown, unknown];
  if (!(PEOPLE_HAIR_STYLES as readonly unknown[]).includes(style))
    return refuse("Invalid hair style");
  if (typeof colour !== "string" || !COLOUR_RE.test(colour))
    return refuse("Invalid hair colour");
  return [style as `hair.${string}`, colour];
};
const readClothes = (v: unknown): string =>
  PEOPLE_CLOTHES.find((c) => c === v) ?? refuse("Unknown clothes");

/** What is said about a shopkeeper; with nothing but the shop they are as they ship. */
export function readKeeper(v: unknown, planId: string): StationKeeper {
  const r = record(v);
  const shop =
    (typeof r.shopId === "string" && stationShop(r.shopId, planId)) ||
    refuse("There is no such shop on this station");
  return {
    shopId: shop.id,
    ...(r.name === undefined ? {} : { name: readName(r.name) }),
    ...(r.bodyType === undefined ? {} : { bodyType: readBody(r.bodyType) }),
    ...(r.manner === undefined ? {} : { manner: readManner(r.manner) }),
    ...(r.hair === undefined ? {} : { hair: readHair(r.hair) }),
    ...(r.clothes === undefined ? {} : { clothes: readClothes(r.clothes) }),
  };
}
const saysNothing = (keeper: StationKeeper) => Object.keys(keeper).length === 1;

export function readPost(v: unknown, planId?: string): StationPost {
  const r = record(v);
  const id =
    typeof r.id === "string" && ID_RE.test(r.id)
      ? r.id
      : refuse("Invalid post ID");
  const pid =
    planId ??
    (typeof r.planId === "string" && ID_RE.test(r.planId)
      ? r.planId
      : refuse("Invalid station plan ID"));
  const trade =
    PEOPLE_TRADES.find((t) => t === r.trade) ?? refuse("Unknown trade");
  const role = cleanText(r.role, "role", 60);
  const name = r.name === undefined ? undefined : readName(r.name);
  const bodyType = readBody(r.bodyType);
  const manner = readManner(r.manner);
  const hair = readHair(r.hair);
  const clothes = readClothes(r.clothes);
  const p = record(r.place);
  let place: StationPost["place"];
  if ("seat" in p && p.seat !== undefined) {
    const seat = cleanText(p.seat, "seat", 120);
    place = { seat };
  } else {
    const deck = p.deck;
    if (
      typeof deck !== "number" ||
      !Number.isInteger(deck) ||
      deck < 0 ||
      deck > 20
    )
      return refuse("Invalid deck");
    if (!Array.isArray(p.at) || p.at.length !== 2)
      return refuse("Invalid floor place");
    const [x, y] = p.at as [unknown, unknown];
    if (
      typeof x !== "number" ||
      typeof y !== "number" ||
      !Number.isFinite(x) ||
      !Number.isFinite(y)
    )
      return refuse("Invalid floor coordinates");
    const faceDeg = p.faceDeg;
    if (typeof faceDeg !== "number" || !Number.isFinite(faceDeg))
      return refuse("Invalid facing angle");
    place = {
      deck,
      at: [Number(x.toFixed(2)), Number(y.toFixed(2))],
      faceDeg: Number(((((faceDeg % 360) + 540) % 360) - 180).toFixed(1)),
    };
  }
  const mate =
    r.mate === undefined || r.mate === ""
      ? undefined
      : typeof r.mate === "string" && ID_RE.test(r.mate)
        ? r.mate
        : refuse("Invalid mate ID");
  return {
    id,
    planId: pid,
    trade,
    role,
    ...(name ? { name } : {}),
    bodyType,
    manner,
    hair,
    clothes,
    place,
    ...(mate ? { mate } : {}),
  };
}

export function plainPeopleDocument(v: unknown): StationPeopleDocument {
  const r = record(v);
  if (r.version !== 1) refuse("Unsupported people document version");
  const planId =
    typeof r.planId === "string" && ID_RE.test(r.planId)
      ? r.planId
      : refuse("Invalid station plan ID");
  const name = cleanText(r.name, "station name", 80);
  if (!Array.isArray(r.posts) || r.posts.length > PEOPLE_POSTS_MOST)
    return refuse(`A station may have at most ${PEOPLE_POSTS_MOST} posts`);
  return {
    version: 1,
    planId,
    name,
    posts: (r.posts as unknown[]).map((p) => readPost(p, planId)),
    // Lists that were written before shopkeepers could be changed have none.
    keepers: (Array.isArray(r.keepers)
      ? (r.keepers as unknown[]).slice(0, STATION_SHOPS.length)
      : []
    ).map((k) => readKeeper(k, planId)),
  };
}
/** The people of a plan as a list to work on. */
export const peopleOfPlan = (plan: StationPlan): StationPeopleDocument => {
  const { posts, keepers } = stationPeople(plan);
  return plainPeopleDocument({
    version: 1,
    planId: plan.id,
    name: plan.name,
    ...{ posts, keepers },
  });
};
/** What a plan keeps of the list. */
export const peopleForPlan = ({
  posts,
  keepers,
}: StationPeopleDocument): StationPeople => ({ posts, keepers });
/** Why this list cannot be published for a station. `needed`: people a story has a part for. */
export function peopleProblems(
  doc: StationPeopleDocument,
  station: CompiledStation,
  needed: readonly { readonly id: string; readonly story: string }[] = [],
): DraftProblem[] {
  const out: DraftProblem[] = [],
    here = new Set([
      ...doc.posts.map(({ id }) => npcId(doc.planId, id)),
      ...STATION_SHOPS.map(({ planId, id }) => npcId(planId, id)),
    ]);
  for (const post of doc.posts) {
    if (!stationPostPlace(station, post))
      out.push({
        code: "bad-place",
        piece: post.id,
        text: `${post.role} has no valid place on ${doc.name}`,
        severity: "error",
      });
    const mate = post.mate && doc.posts.find((p) => p.id === post.mate);
    if (mate && mate.mate !== post.id)
      out.push({
        code: "one-way-mate",
        piece: post.id,
        text: `${post.role} chats with ${mate.role}, who does not name them back`,
        severity: "warning",
      });
  }
  for (const { id, story } of needed)
    if (id.startsWith(`${doc.planId}.`) && !here.has(id))
      out.push({
        code: "story-person-missing",
        text: `${story} needs somebody who is not here any more (${id.slice(doc.planId.length + 1)})`,
        severity: "error",
      });
  return out;
}

export function validatePeopleDocument(
  doc: StationPeopleDocument,
  station?: CompiledStation,
): void {
  if (doc.version !== 1) refuse("Unsupported people document version");
  if (!ID_RE.test(doc.planId)) refuse("Invalid station plan ID");
  cleanText(doc.name, "station name", 80);
  if (doc.posts.length > PEOPLE_POSTS_MOST)
    refuse(`A station may have at most ${PEOPLE_POSTS_MOST} posts`);
  const ids = new Set<string>();
  const seats = new Set<string>();
  for (const post of doc.posts) {
    if (ids.has(post.id)) refuse(`Duplicate post ID: ${post.id}`);
    ids.add(post.id);
    if (post.planId !== doc.planId)
      refuse(`${post.role} belongs to another station plan`);
    if ("seat" in post.place) {
      if (seats.has(post.place.seat))
        refuse(`Two people cannot share seat ${post.place.seat}`);
      seats.add(post.place.seat);
    }
    if (station) {
      if ("seat" in post.place) {
        if (!stationSeat(station, post.place.seat))
          refuse(
            `${post.role}: seat ${post.place.seat} is not on this station`,
          );
      } else if (!stationPostPlace(station, post)) {
        refuse(`${post.role} is outside every room on deck ${post.place.deck}`);
      }
    }
  }
  for (const post of doc.posts) {
    if (post.mate) {
      if (post.mate === post.id)
        refuse(`${post.role} cannot chat with themself`);
      if (!ids.has(post.mate))
        refuse(`${post.role}'s mate (${post.mate}) is not on this station`);
    }
  }
}

export function readPeopleCommands(
  v: unknown,
  planId?: string,
): PeopleCommand[] {
  if (!Array.isArray(v) || !v.length || v.length > COMMANDS_MOST)
    return refuse(`A step has 1 to ${COMMANDS_MOST} changes`);
  return (v as unknown[]).map((one): PeopleCommand => {
    const c = record(one);
    if (c.do === "put")
      return {
        do: "put",
        post: readPost(c.post, planId),
        ...(Number.isInteger(c.at) ? { at: c.at as number } : {}),
      };
    if (c.do === "take" && typeof c.id === "string" && ID_RE.test(c.id))
      return { do: "take", id: c.id };
    if (c.do === "keep" && planId)
      return { do: "keep", keeper: readKeeper(c.keeper, planId) };
    return refuse("Unknown change");
  });
}

export function editPeopleDocument(
  before: StationPeopleDocument,
  commands: readonly PeopleCommand[],
  station?: CompiledStation,
): { document: StationPeopleDocument; undo: PeopleCommand[] } {
  const document = copy(before);
  const undo: PeopleCommand[] = [];
  for (const c of commands) {
    if (c.do === "keep") {
      const { keeper } = c,
        { shopId } = keeper,
        old = document.keepers.find((k) => k.shopId === shopId);
      document.keepers = [
        ...document.keepers.filter((k) => k.shopId !== shopId),
        ...(saysNothing(keeper) ? [] : [copy(keeper)]),
      ].sort((a, b) => (a.shopId < b.shopId ? -1 : 1));
      undo.unshift({ do: "keep", keeper: old ?? { shopId } });
      continue;
    }
    const id = c.do === "put" ? c.post.id : c.id;
    const at = document.posts.findIndex((p) => p.id === id);
    const old = at >= 0 ? document.posts[at] : undefined;
    if (c.do === "take") {
      if (!old) refuse("That person is not on the station any more");
      document.posts.splice(at, 1);
      // Clear mate links pointing to the removed post cleanly, and record them in undo.
      for (let i = 0; i < document.posts.length; i++) {
        const other = document.posts[i]!;
        if (other.mate === id) {
          undo.unshift({ do: "put", post: copy(other), at: i });
          delete other.mate;
        }
      }
    } else {
      const next = { ...copy(c.post), planId: document.planId };
      if (old) document.posts[at] = next;
      else document.posts.splice(c.at ?? document.posts.length, 0, next);
    }
    undo.unshift(old ? { do: "put", post: old, at } : { do: "take", id });
  }
  validatePeopleDocument(document, station);
  return { document, undo };
}

export function peopleCommands(
  before: StationPeopleDocument,
  after: StationPeopleDocument,
): PeopleCommand[] {
  const out: PeopleCommand[] = [];
  const old = new Map(before.posts.map((p) => [p.id, p]));
  for (const post of after.posts) {
    if (!same(old.get(post.id), post)) out.push({ do: "put", post });
    old.delete(post.id);
  }
  for (const id of old.keys()) out.push({ do: "take", id });
  const kept = new Map(before.keepers.map((k) => [k.shopId, k]));
  for (const keeper of after.keepers) {
    if (!same(kept.get(keeper.shopId), keeper))
      out.push({ do: "keep", keeper });
    kept.delete(keeper.shopId);
  }
  for (const shopId of kept.keys())
    out.push({ do: "keep", keeper: { shopId } });
  return out;
}

export function peopleDifference(
  was: StationPeopleDocument,
  is: StationPeopleDocument,
): string[] {
  const lines: string[] = [];
  const before = new Map(was.posts.map((p) => [p.id, p]));
  for (const post of is.posts) {
    const old = before.get(post.id);
    before.delete(post.id);
    if (!old) {
      lines.push(`New ${post.trade}: ${post.role}`);
      continue;
    }
    if (same(old, post)) continue;
    const parts: string[] = [];
    if (old.role !== post.role) parts.push(`works as ${post.role}`);
    if (old.name !== post.name)
      parts.push(post.name ? `is called ${post.name}` : "loses the name");
    if (!same(old.place, post.place))
      parts.push("seat" in post.place ? `sits at ${post.place.seat}` : "moves");
    if (
      old.clothes !== post.clothes ||
      !same(old.hair, post.hair) ||
      old.bodyType !== post.bodyType
    )
      parts.push("changes look");
    if (old.manner !== post.manner) parts.push(`is ${post.manner}`);
    if (old.trade !== post.trade) parts.push(`works in ${post.trade}`);
    if (old.mate !== post.mate) parts.push("changes mate");
    lines.push(`${old.role} ${parts.length ? parts.join(", ") : "changes"}`);
  }
  for (const post of before.values()) lines.push(`${post.role} is removed`);
  const keeperOf = (doc: StationPeopleDocument, shopId: string) =>
    doc.keepers.find((k) => k.shopId === shopId) ?? { shopId };
  for (const shop of STATION_SHOPS) {
    if (shop.planId !== is.planId) continue;
    const old: StationKeeper = keeperOf(was, shop.id),
      now: StationKeeper = keeperOf(is, shop.id);
    if (same(old, now)) continue;
    const parts: string[] = [];
    if (old.name !== now.name)
      parts.push(now.name ? `is ${now.name}` : "has the old name again");
    if (old.manner !== now.manner)
      parts.push(now.manner ? `is ${now.manner}` : "behaves as before");
    if (
      old.clothes !== now.clothes ||
      old.bodyType !== now.bodyType ||
      !same(old.hair, now.hair)
    )
      parts.push("changes look");
    lines.push(`Behind the counter of ${shop.name}: ${parts.join(", ")}`);
  }
  return lines;
}

export function peopleStepWords(
  before: StationPeopleDocument,
  after: StationPeopleDocument,
): string {
  const lines = peopleDifference(before, after);
  return lines.length > 1
    ? `${lines[0]} and ${lines.length - 1} more`
    : (lines[0] ?? "Nothing changes");
}
