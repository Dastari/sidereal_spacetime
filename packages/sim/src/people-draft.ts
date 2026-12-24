/**
 * Work on the people (station posts) of a station in developer mode (#876, #877).
 * Every step puts or takes a post so undo is symmetric. Pure; client and server run
 * the same rules against the compiled station plan.
 */
import { NPC_MANNERS, type NpcManner } from "@sidereal/content/npcs";
import type { StationPost } from "@sidereal/content/station-posts";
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
}
export type PeopleCommand =
  | { readonly do: "put"; readonly post: StationPost; readonly at?: number }
  | { readonly do: "take"; readonly id: string };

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
  const bodyType =
    PEOPLE_BODY_TYPES.find((b) => b === r.bodyType) ??
    refuse("Unknown body type");
  const manner =
    (NPC_MANNERS as readonly string[]).find((m) => m === r.manner) ??
    refuse("Unknown manner");
  if (!Array.isArray(r.hair) || r.hair.length !== 2)
    return refuse("Invalid hair");
  const [hairStyle, hairColour] = r.hair as [unknown, unknown];
  if (
    typeof hairStyle !== "string" ||
    !hairStyle.startsWith("hair.") ||
    hairStyle.length > 40
  )
    return refuse("Invalid hair style");
  if (typeof hairColour !== "string" || !COLOUR_RE.test(hairColour))
    return refuse("Invalid hair colour");
  const clothes = cleanText(r.clothes, "clothes", 80);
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
    bodyType,
    manner: manner as NpcManner,
    hair: [hairStyle as `hair.${string}`, hairColour],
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
  };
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
    if (old.role !== post.role) parts.push(`is called ${post.role}`);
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
