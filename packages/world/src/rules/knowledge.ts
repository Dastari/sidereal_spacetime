/**
 * Learning things (#1783): somebody reads a screen or a note, hears two people talk, or is told. Facts of one
 * topic add up to a lead, which is an area and never the place. The texts leave the server only for whoever has
 * read or heard them.
 */
import {
  SenderError,
  type InferSchema,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "../index";
import { npcIn } from "@sidereal/content/npcs";
import { stationPosts } from "@sidereal/content/station-posts";
import { readableKey } from "@sidereal/content/station-readables";
import { HEARD, READINGS, TOPICS } from "@sidereal/content/stories/knowledge";
import {
  areaRound,
  readFactRef,
  SURENESS,
  type Area,
  type FactRef,
  type HeardTalk,
  type Sureness,
  type Topic,
  type WorldThing,
} from "@sidereal/scripting/rules";
import { SPACE_DISCOVERY_RADIUS_METERS } from "@sidereal/sim/spatial-cells";
import { stationPostPlace } from "@sidereal/sim/station-posts";
import { canReadAt, readablePlaces } from "@sidereal/sim/station-readables";
import type { CompiledStation } from "@sidereal/sim/station-structure";
import { activeCharacterFor } from "../active-character";
import { isDead } from "../combat-damage";
import { lastingSecret } from "../lasting-secret";
import { pirateNews } from "../pirate-ships";
import { shipMotionOf, type ShipMotionRow } from "../ship-motion";
import { conductOf } from "../station-sight";
import {
  stationPeople,
  stationPlaceOf,
  stationStructureOf,
} from "../station-visit";
import { nowMs, type Context } from "./facts";

type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Db = Context["db"];
type FactRow = NonNullable<ReturnType<Db["characterFact"]["id"]["find"]>>;

const topicOf = (id: string): Topic | undefined =>
  Object.hasOwn(TOPICS, id) && !TOPICS[id]!.off ? TOPICS[id] : undefined;
const factOf = (ref: string) => {
  const { topicId, factId } = readFactRef(ref),
    topic = topicOf(topicId);
  return topic && Object.hasOwn(topic.facts, factId)
    ? { topicId, topic, fact: topic.facts[factId]! }
    : undefined;
};
const keyOf = (characterId: string, id: string) => `${characterId}|${id}`;

/** Where the thing is now, with its figures in words. Undefined: it is not there. */
function thingOf(ctx: Pick<Context, "db" | "timestamp">, about: WorldThing) {
  return pirateNews(ctx.db, about.id, ctx.timestamp.microsSinceUnixEpoch);
}
const isTrue = (ctx: Context, topicId: string | undefined) => {
  if (topicId === undefined) return true;
  const topic = topicOf(topicId);
  return !!topic && (!topic.about || !!thingOf(ctx, topic.about));
};

// ------------------------------------------------------------------ learning

export interface Source {
  kind: "screen" | "terminal" | "note" | "pad" | "talk" | "heard" | "seen";
  id: string;
  /** In words. */
  label: string;
}
/** What was learned so long ago may be read again and counts as new. */
const NEWS_MICROS = 6n * 3_600_000_000n;

export const knowsFact = (
  { db }: Pick<Context, "db">,
  who: string,
  ref: string,
) => !!db.characterFact?.id.find(keyOf(who, ref));
/** It is true now, and new to them. */
export const canLearn = (ctx: Context, who: string, ref: string) => {
  const found = factOf(ref);
  return !!found && !knowsFact(ctx, who, ref) && isTrue(ctx, found.topicId);
};

/** Learned once. A second source makes a rumour likely, and what a screen says is news again after some
 * hours. Nothing is written while nothing is new. */
export function learnFact(
  ctx: Context,
  characterId: string,
  ref: FactRef | string,
  source: Source,
) {
  const found = factOf(ref);
  if (!found || !isTrue(ctx, found.topicId)) return;
  const { fact, topicId } = found,
    now = ctx.timestamp.microsSinceUnixEpoch,
    id = keyOf(characterId, ref),
    old = ctx.db.characterFact.id.find(id),
    known = old ? SURENESS.indexOf(old.sure as Sureness) : -1,
    second = old && old.sourceId !== source.id ? SURENESS.indexOf("likely") : 0,
    sure = Math.max(known, second, SURENESS.indexOf(fact.sure));
  if (old && sure === known && now - old.learnedMicros < NEWS_MICROS) return;
  const row: FactRow = {
    ...{ id, characterId, fact: ref, text: fact.text },
    sure: SURENESS[sure]!,
    ...{ sourceKind: source.kind, sourceId: source.id, source: source.label },
    learnedMicros: now,
  };
  if (old) ctx.db.characterFact.id.update(row);
  else ctx.db.characterFact.insert(row);
  followLead(ctx, characterId, topicId, !old);
}

const factsAbout = (
  { db }: Pick<Context, "db">,
  who: string,
  topicId: string,
) =>
  [...db.characterFact.by_character.filter(who)].filter(
    ({ fact }) => readFactRef(fact).topicId === topicId,
  );
/** Opens the lead of a topic, or makes its area smaller. */
function followLead(
  ctx: Context,
  characterId: string,
  topicId: string,
  isNew: boolean,
) {
  const topic = topicOf(topicId),
    lead = topic?.lead,
    thing = topic?.about && thingOf(ctx, topic.about);
  if (!lead || !thing) return;
  const id = keyOf(characterId, topicId),
    old = ctx.db.characterLead.id.find(id),
    more = factsAbout(ctx, characterId, topicId).length - lead.needs;
  if (more < 0) return;
  const step = Math.min(more, lead.radiiM.length - 1),
    // It was gone, and somebody says that it is there again.
    back = old?.state === "gone";
  if (old && !back && (!isNew || step <= old.step)) return;
  const area = areaOf(ctx, topicId, thing, step);
  if (!area) return;
  const row = {
    ...{ id, characterId, topic: topicId, step, systemId: thing.systemId },
    ...area,
    state: back ? "open" : (old?.state ?? "open"),
    changedMicros: ctx.timestamp.microsSinceUnixEpoch,
  };
  if (old) ctx.db.characterLead.id.update(row);
  else ctx.db.characterLead.insert(row);
}
/** Numbers from 0 to 1 out of the server's own secret, always the same for this area. */
function chanceFor(ctx: Context, id: string) {
  let bytes: Uint8Array | undefined,
    at = 0,
    block = 0;
  return () => {
    if (!bytes || at === bytes.length) {
      bytes = lastingSecret(ctx.db, "lead-area", `${id}|${block++}`)!;
      at = 0;
    }
    at += 4;
    return (
      new DataView(bytes.buffer, bytes.byteOffset).getUint32(at - 4) / 2 ** 32
    );
  };
}
/** The same for everybody who knows as much: from several circles nobody can work out the middle. Every
 * smaller one lies inside the one before. Only the server's own secret says where they are. */
function areaOf(
  ctx: Context,
  topicId: string,
  thing: { x: number; y: number },
  step: number,
) {
  // Not before the world has made it.
  if (!lastingSecret(ctx.db, "lead-area", topicId)) return undefined;
  let area: Area | undefined;
  for (let i = 0; i <= step; i++) {
    area = areaRound(
      thing,
      topicOf(topicId)!.lead!.radiiM[i]!,
      chanceFor(ctx, `${topicId}|${i}`),
      area,
    );
  }
  return area;
}

/** World step, once a second: whoever sees the place by eye has found it, and whoever looks in the middle of
 * the area for something that is not there any more knows that too. */
export function stepLeads(ctx: Context) {
  // Older test databases have no such table.
  if (!ctx.db.characterLead) return;
  for (const row of [...ctx.db.characterLead.by_state.filter("open")]) {
    const body = ctx.db.character.id.find(row.characterId);
    if (!body?.connected) continue;
    const at =
      ctx.db.evaBody.characterId.find(body.id) ??
      (body.shipId && shipMotionOf<ShipMotionRow>(ctx.db, body.shipId));
    if (!at || at.systemId !== row.systemId) continue;
    const away = (p: { x: number; y: number }) =>
      Math.hypot(at.x - p.x, at.y - p.y);
    // Most of them are far away from everybody.
    if (away(row) > row.radiusM * 2) continue;
    const topic = topicOf(row.topic),
      thing = topic?.about && thingOf(ctx, topic.about),
      state =
        thing && topic?.lead && away(thing) <= SPACE_DISCOVERY_RADIUS_METERS
          ? "found"
          : !thing && away(row) <= SPACE_DISCOVERY_RADIUS_METERS
            ? "gone"
            : undefined;
    if (state)
      ctx.db.characterLead.id.update({
        ...row,
        state,
        changedMicros: ctx.timestamp.microsSinceUnixEpoch,
      });
  }
}
/** Away from the map and the screen, or back. */
export function crossLead(
  ctx: Context,
  { topic, crossed }: { topic: string; crossed: boolean },
) {
  const own = ownBody(ctx),
    row = ctx.db.characterLead.id.find(keyOf(own.id, topic));
  if (!row) throw new SenderError("You have no such lead");
  if (row.state !== (crossed ? "open" : "crossed")) return;
  ctx.db.characterLead.id.update({
    ...row,
    state: crossed ? "crossed" : "open",
  });
}

// ------------------------------------------------------------------- reading

function ownBody(ctx: Context) {
  const own = activeCharacterFor(ctx.db, ctx.sender);
  if (!own) throw new SenderError("No active character");
  return own;
}
/** Where they stand and what is in front of them, if they can read it now. */
function readingPlace(ctx: Context, characterId: string, piece: string) {
  const place = stationPlaceOf(ctx, characterId),
    thing = place && readablePlaces(place.station).get(piece);
  return thing &&
    canReadAt(thing, place) &&
    !isDead(ctx, characterId) &&
    !conductOf(ctx, { id: characterId }, false).armed
    ? { place, thing }
    : undefined;
}
export function readThing(ctx: Context, { piece }: { piece: string }) {
  const own = ownBody(ctx),
    at = readingPlace(ctx, own.id, piece);
  if (!at) throw new SenderError("Stand in front of it to read");
  const { stationId } = at.place,
    startedMicros = ctx.timestamp.microsSinceUnixEpoch,
    old = ctx.db.activeReading.characterId.find(own.id);
  if (old?.piece === piece && old.state === "reading") return;
  const row = {
    ...{ characterId: own.id, stationId, piece, state: "reading" },
    ...{ startedMicros, text: "", briefing: "", facts: [] as string[] },
    readyMicros: startedMicros + BigInt(at.thing.readable.seconds) * 1_000_000n,
  };
  if (old) ctx.db.activeReading.characterId.update(row);
  else ctx.db.activeReading.insert(row);
}
export const stopReading = (ctx: Context) => leaveReading(ctx, ownBody(ctx).id);
export const leaveReading = (ctx: Context, characterId: string) => {
  ctx.db.activeReading?.characterId.delete(characterId);
  ctx.db.activeHearing?.characterId.delete(characterId);
};
/** They read something that is not for visitors, at this moment. */
export function readsSecretly(ctx: Context, characterId: string) {
  const row = ctx.db.activeReading?.characterId.find(characterId),
    station =
      row?.state === "reading" && stationStructureOf(ctx, row.stationId);
  return !!station && !!readablePlaces(station).get(row!.piece)?.readable.staff;
}
/** Somebody has seen it: the reading ends, and nothing is learned. */
export function catchReading(ctx: Context, characterId: string) {
  const row = ctx.db.activeReading?.characterId.find(characterId);
  if (row?.state === "reading")
    ctx.db.activeReading.characterId.update({ ...row, state: "caught" });
}

/** Once per world step for a station with people on it. */
export function stepReadings(ctx: Context, stationId: string) {
  if (!ctx.db.activeReading) return;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  for (const row of [...ctx.db.activeReading.by_station.filter(stationId)]) {
    const at =
      ctx.db.character.id.find(row.characterId)?.connected &&
      readingPlace(ctx, row.characterId, row.piece);
    if (!at || at.place.stationId !== stationId) {
      ctx.db.activeReading.characterId.delete(row.characterId);
      continue;
    }
    if (row.state !== "reading" || now < row.readyMicros) continue;
    const { readable, room } = at.thing,
      key = readableKey(readable),
      pages = Object.hasOwn(READINGS, key) ? READINGS[key]! : [],
      page = pages.find((p) => isTrue(ctx, p.topic)),
      about = page?.topic && topicOf(page.topic)?.about,
      words = (about && thingOf(ctx, about)?.words) || {},
      fill = (text: string) =>
        text.replace(/\{(\w+)\}/g, (_, word: string) => words[word] ?? "");
    ctx.db.activeReading.characterId.update({
      ...row,
      state: "read",
      text: fill(page?.text ?? ""),
      briefing: page?.briefing ? fill(JSON.stringify(page.briefing)) : "",
      facts: [...(page?.tells ?? [])],
    });
    for (const fact of page?.tells ?? [])
      learnFact(ctx, row.characterId, fact, {
        ...{ kind: readable.kind, id: key },
        label: [readable.name, ...placeWords(at.place.station, room)].join(
          ", ",
        ),
      });
  }
}
const placeWords = ({ plan }: CompiledStation, room: string) => [
  plan.rooms.find(({ id }) => id === room)?.name ?? "",
  plan.name,
];

// ------------------------------------------------------------------- hearing

/** From here one hears every word. */
export const HEAR_TALK_M = 5;
/** A line stays as long as it takes to read it. */
const lineMicros = (text: string) => BigInt(1_800 + text.length * 55) * 1000n;
/** After a talk they are silent for a while. If this is lost, they begin again sooner. */
const said = new Map<string, number>();
const SILENCE_MS = 25_000;
const LOOK_MS = 500;
const looked = new Map<string, number>();

/** The line at this moment, or undefined when the talk is over. */
function lineAt({ lines }: HeardTalk, since: bigint) {
  let left = since;
  for (let line = 0; line < lines.length; line++) {
    left -= lineMicros(lines[line]!);
    if (left < 0n) return line;
  }
  return undefined;
}
/** Twice a second for a station with people on it. A talk begins when somebody comes near who does not know
 * yet what it is about; whoever comes later hears the rest of it. */
export function stepHearing(ctx: Context, stationId: string) {
  const { activeHearing } = ctx.db;
  if (!activeHearing) return;
  const ms = nowMs(ctx),
    last = looked.get(stationId) ?? 0;
  if (ms >= last && ms < last + LOOK_MS) return;
  looked.set(stationId, ms);
  const station = stationStructureOf(ctx, stationId),
    talks = Object.entries(HEARD).filter(
      ([, talk]) => talk.station === station?.plan.id,
    );
  if (!station || !talks.length) return;
  const now = ctx.timestamp.microsSinceUnixEpoch,
    rows = [...activeHearing.by_station.filter(stationId)],
    people = [...stationPeople(ctx, stationId)].filter(
      ({ body }) => body.connected && !isDead(ctx, body.id),
    ),
    heard = new Set<string>();
  for (const [id, talk] of talks) {
    const at = speakersOf(station, talk);
    if (!at) continue;
    const near = people.filter(
        ({ deck, x, y }) =>
          deck === at.deck && Math.hypot(x - at.x, y - at.y) <= HEAR_TALK_M,
      ),
      going = rows.find((row) => row.talk === id),
      key = `${stationId}|${id}`;
    let startedMicros = going?.startedMicros;
    if (startedMicros === undefined) {
      if (ms < (said.get(key) ?? 0) + SILENCE_MS && ms >= (said.get(key) ?? 0))
        continue;
      const wants = near.some(({ body }) =>
        talk.tells.some((fact) => canLearn(ctx, body.id, fact)),
      );
      if (!wants || !isTrue(ctx, talk.topic)) continue;
      startedMicros = now;
    }
    const line = lineAt(talk, now - startedMicros);
    if (line === undefined) said.set(key, ms);
    for (const { body } of near) {
      const old = rows.find(
        (row) => row.characterId === body.id && row.talk === id,
      );
      if (line === undefined) {
        if (old?.whole)
          for (const fact of talk.tells)
            learnFact(ctx, body.id, fact, {
              ...{ kind: "heard", id: `heard:${id}` },
              label: ["Overheard", ...placeWords(station, at.room)].join(", "),
            });
        continue;
      }
      heard.add(body.id);
      if (old?.line === line) continue;
      const row = {
        ...{ characterId: body.id, stationId, talk: id, startedMicros, line },
        whole: old ? old.whole : line === 0,
      };
      if (activeHearing.characterId.find(body.id))
        activeHearing.characterId.update(row);
      else activeHearing.insert(row);
    }
  }
  for (const { characterId } of rows)
    if (!heard.has(characterId)) activeHearing.characterId.delete(characterId);
}
/** Between the two of them. */
function speakersOf(station: CompiledStation, { people }: HeardTalk) {
  const [a, b] = people.map((person) => {
    const post = stationPosts(station.plan).find(
      ({ id }) => `${station.plan.id}.${id}` === person,
    );
    return post && stationPostPlace(station, post);
  });
  return a && b && a.deck === b.deck
    ? { deck: a.deck, room: a.room, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    : undefined;
}

// --------------------------------------------------------------------- views

const MINUTE = 60_000_000n;
/** To the minute. The exact time is nobody's business, and it helps to guess what chance has chosen. */
const minuteOf = (micros: bigint) => micros - (micros % MINUTE);

export function ownKnowledge(ctx: ReadContext) {
  const own = activeCharacterFor(ctx.db, ctx.sender);
  return [
    ...(own ? ctx.db.characterFact.by_character.filter(own.id) : []),
  ].flatMap((row) => {
    const found = factOf(row.fact);
    return found
      ? [
          {
            fact: row.fact,
            topic: found.topicId,
            topicName: found.topic.name,
            topicKind: found.topic.kind,
            text: row.text,
            sure: row.sure,
            sourceKind: row.sourceKind,
            source: row.source,
            learnedMicros: minuteOf(row.learnedMicros),
            changes: !!found.fact.changes,
          },
        ]
      : [];
  });
}
export function ownLeads(ctx: ReadContext) {
  const own = activeCharacterFor(ctx.db, ctx.sender);
  return [
    ...(own ? ctx.db.characterLead.by_character.filter(own.id) : []),
  ].flatMap((row) => {
    const topic = topicOf(row.topic);
    return topic?.lead
      ? [
          {
            topic: row.topic,
            name: topic.name,
            kind: topic.kind,
            state: row.state,
            text: topic.lead.text,
            ...{ systemId: row.systemId, x: row.x, y: row.y },
            radiusM: row.radiusM,
            smaller:
              row.step < topic.lead.radiiM.length - 1 &&
              factsAbout(ctx, row.characterId, row.topic).length <
                Object.keys(topic.facts).length,
            changedMicros: minuteOf(row.changedMicros),
          },
        ]
      : [];
  });
}
export function ownReading(ctx: ReadContext) {
  const own = activeCharacterFor(ctx.db, ctx.sender),
    row = own && ctx.db.activeReading.characterId.find(own.id);
  if (!row) return [];
  const { characterId: _who, stationId: _where, ...shown } = row;
  return [shown];
}
export function ownHearing(ctx: ReadContext) {
  const own = activeCharacterFor(ctx.db, ctx.sender),
    row = own && ctx.db.activeHearing.characterId.find(own.id),
    talk = row && Object.hasOwn(HEARD, row.talk) ? HEARD[row.talk] : undefined;
  return row && talk
    ? [
        {
          talk: row.talk,
          npcId: talk.people[row.line % 2]!,
          text: talk.lines[row.line]!,
          ...{ line: row.line, lines: talk.lines.length, whole: row.whole },
        },
      ]
    : [];
}

/** Who told it, for the log. */
export const toldBy = (
  ctx: Context,
  characterId: string,
  npcId: string,
): Source => {
  const plan = stationPlaceOf(ctx, characterId)?.station.plan;
  return {
    ...{ kind: "talk", id: `talk:${npcId}` },
    label: ["Told by " + ((plan && npcIn(plan, npcId)?.name) ?? "somebody")]
      .concat(plan ? [plan.name] : [])
      .join(", "),
  };
};
