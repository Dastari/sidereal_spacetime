/**
 * The player's quests (#879): the log, the followed ones at the edge of the screen, and the card of an
 * offer. The server sends the steps up to the one the player is at; which quests are followed is
 * only a wish of this screen, so it stays in the browser.
 */
import { ago } from "@sidereal/canvas-ui/chart-memory";
import { nameText } from "@sidereal/canvas-ui/kit";
import type { StationMapQuestPin } from "@sidereal/canvas-ui/station-map";
import {
  createQuestLog,
  type LogTab,
  type QuestOfferView,
  type QuestPastView,
  type QuestReward,
  type QuestView,
  type QuestWorkView,
} from "@sidereal/canvas-ui/talk";
import {
  chitsOf,
  CREDITS,
  moneyText,
  type ChitFaction,
} from "@sidereal/content/currencies";
import {
  FACTION_EMBLEMS,
  publicFactionName,
} from "@sidereal/content/faction-emblems";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import { npcProfile } from "@sidereal/content/npcs";
import { HAUL_QUEST } from "@sidereal/content/station-hauls";
import { stationShop } from "@sidereal/content/station-shops";
import type { DbConnection } from "@sidereal/net";
import { RULE_LIMITS } from "@sidereal/scripting/rules";
import { npcPlaces } from "@sidereal/sim/npc-places";
import { hostedStation } from "@sidereal/sim/station-structure";
import type { Idea } from "./ideas";
import type { Knowledge } from "./knowledge";
import type { StationSpot } from "./station-arena";
import { stationWayTo } from "./station-map-service";
import { talkParts, talkWords, type LinkHost } from "./talk-text";
import { serverSeconds } from "./station-docking";

/** A lead among the quests. */
const LEAD = "lead:";
type Rows = DbConnection["db"];
type Row = Parameters<Parameters<Rows["ownQuests"]["onInsert"]>[0]>[1];
type PastRow = Parameters<Parameters<Rows["ownQuestPast"]["onInsert"]>[0]>[1];
type Offer = NonNullable<
  Parameters<Parameters<Rows["ownDialogue"]["onInsert"]>[0]>[1]["offer"]
>;
export interface QuestHost {
  connection(): DbConnection | null;
  spot(): StationSpot | undefined;
  /** Lights the way to a room on the floor. False where there is none, as on a gangway. */
  guide(room: string): boolean;
  /** The player set a destination on the map. The next step of a quest does not take it away. */
  ownWay?(): boolean;
  /** The character whose quests these are, once the server has sent them. */
  who?(): string | undefined;
  /** Opens the chart where this leads. False where it cannot show it. */
  chart?(target: QuestTarget): boolean;
  /** Somebody new, who is told where work is while they have none. */
  newcomer?(): boolean;
  /** What such a player could do in space, in one line. */
  idea?(): Idea | undefined;
  /** Optional call point for the active quest's music track id (player supplied separately). */
  setMusic?(trackId: string | undefined): void;
  /** What the character knows (#1783): leads are followed like quests, and stand in the same window. */
  knowledge?(): Knowledge | undefined;
  failed(error: unknown): void;
  changed(): void;
}

export function rewardView(reward: Row["reward"]): QuestReward {
  return {
    money: [
      ...(reward.credits
        ? [{ currency: CREDITS, amount: reward.credits } as const]
        : []),
      ...(reward.chits
        ? [
            {
              currency: chitsOf(reward.chitsOf as ChitFaction),
              amount: reward.chits,
            },
          ]
        : []),
    ],
    ...(reward.experience && { experience: reward.experience }),
    items: reward.items.flatMap(({ item, count }) => {
      const definition = INVENTORY_DEFINITIONS.find((d) => d.id === item);
      return definition ? [{ definition, count }] : [];
    }),
  };
}
/** What was paid, in two short lines. The experience has a message of its own. */
function payLines(name: string, reward: Row["reward"]) {
  const { money, items } = rewardView(reward),
    paid = money.map((m) => moneyText(m.currency, m.amount)).join(", "),
    goods = items
      .map(
        ({ definition, count }) =>
          (count > 1 ? `${count} × ` : "") + nameText(definition.name),
      )
      .join(", ");
  return paid
    ? { title: `You got ${paid}`, detail: goods || name }
    : goods
      ? { title: `Paid: ${name}`, detail: goods }
      : undefined;
}
const againText = (minutes: number) =>
  !minutes
    ? "One time"
    : minutes < 120
      ? `Again after ${minutes} min`
      : minutes < 2880
        ? `Again after ${Math.round(minutes / 60)} h`
        : `Again after ${Math.round(minutes / 1440)} days`;
/** A step has no room for a link card. Keep the same person as in the dialogue and the log. */
function stepWords(text: string, host: LinkHost, ashore = false) {
  // Old quest rows can still mention the optional floor guide.
  const step = text.replace(
    /^Leave your ship and (?:follow the line to|find) /,
    ashore ? "Find " : "Leave your ship and find ",
  );
  return step.includes("{person:")
    ? talkParts(step, host)
        .map((part) => (typeof part === "string" ? part : nameText(part.label)))
        .join("")
    : step;
}

export const offerView = (offer: Offer, host: LinkHost): QuestOfferView => ({
  name: offer.name,
  summary: talkWords(offer.summary, host),
  level: offer.level,
  repeat: againText(offer.repeatMinutes),
  steps: offer.steps.map((step) => stepWords(step, host)),
  reward: rewardView(offer.reward),
});

/** What went wrong, for the log. */
const FAILED: Readonly<Record<string, string>> = {
  time: "Too late.",
  lost: "The crate or a part of it is gone.",
  caught: "The Common Watch found the goods.",
  fallen: "You went down.",
};
/** One that failed says so at the edge of the screen for this long. */
const FAILED_MS = 30_000;

/** The room that `place:<plan>.<room>` or `person:<id>` means on this station. */
export function roomOf(target: string, spot: StationSpot | undefined) {
  const station = spot && hostedStation(spot.station),
    colon = target.indexOf(":"),
    id = target.slice(colon + 1);
  if (!station) return undefined;
  if (target.startsWith("person:")) {
    const at = npcPlaces(station).get(id);
    return at && station.roomAt(at.deck, at.x, at.y)?.id;
  }
  const [plan, room] = id.split(".");
  return target.startsWith("place:") &&
    plan === station.plan.id &&
    station.rooms.has(room!)
    ? room
    : undefined;
}

/** What a step points at, for the marker: the helm of the own ship, or something on a station. */
export type QuestTarget =
  /** Somewhere in here: the area of a lead. */
  | {
      kind: "area";
      name: string;
      systemId: string;
      x: number;
      y: number;
      radiusM: number;
    }
  | { kind: "helm" }
  /** The gun platform that tells everybody where it is. */
  | { kind: "gun-platform" }
  /** The asteroid field near that station. */
  | { kind: "field"; planId?: string }
  | { kind: "station"; planId: string; room?: string; person?: string };
export function targetOf(leadsTo: string): QuestTarget | undefined {
  if (leadsTo === "helm" || leadsTo === "gun-platform")
    return { kind: leadsTo };
  const [what, id = ""] = leadsTo.split(":");
  if (what === "station") return { kind: "station", planId: id };
  if (what === "place") {
    const [planId, room] = id.split(".");
    return { kind: "station", planId: planId!, room };
  }
  if (what === "field")
    return { kind: "field", planId: npcProfile(id)?.at.planId };
  const npc = what === "person" ? npcProfile(id) : undefined;
  return npc && { kind: "station", planId: npc.at.planId, person: id };
}

/** Long enough to read two short lines. */
const NOTICE_MS = 6_000;
export interface QuestNotice {
  readonly title: string;
  readonly detail: string;
  readonly until: number;
  readonly failed?: boolean;
}

/** With less time than this a quest goes before the others. A crate that has a day does not. */
const HURRY_S = 3600;
/** Near enough to have talked, and far enough to have walked on. */
const THERE_M = 3,
  GONE_M = 6;

const HIDDEN = "sidereal.quests.unfollowed";
/** What a character does not follow, and the one that the marker was told to lead to. */
interface Wishes {
  hidden: Set<string>;
  lead: string;
}
/** A browser that blocks its storage follows every quest again next time. */
const stored = <T>(use: (storage: Storage) => T) => {
  try {
    return use(globalThis.localStorage);
  } catch {
    return undefined;
  }
};
/** Kept in this browser for each character. Before 26 December 2026 it was one list for all of them. */
function readWishes(who: string): Wishes {
  const kept = stored((s) =>
      JSON.parse(s.getItem(`${HIDDEN}.${who}`) ?? s.getItem(HIDDEN) ?? "[]"),
    ),
    hidden: unknown = Array.isArray(kept) ? kept : kept?.hidden;
  return {
    hidden: new Set(Array.isArray(hidden) ? (hidden as string[]) : []),
    lead: typeof kept?.lead === "string" ? kept.lead : "",
  };
}
const inTime = (s: number) =>
  s < 5400
    ? `${Math.max(1, Math.ceil(s / 60))} min`
    : s < 172_800
      ? `${Math.ceil(s / 3600)} h`
      : `${Math.ceil(s / 86_400)} days`;

export function createQuests(host: QuestHost) {
  /** What this player does not want at the edge of the screen, and where the marker leads. */
  let wishes: Wishes = { hidden: new Set(), lead: "" },
    pending = "",
    lastMusic: string | undefined,
    seen: Row[] = [],
    seenStation: string | undefined,
    list: QuestView[] = [],
    /** The quests of `owner` as the last notice left them. */
    told = new Map<
      string,
      {
        name: string;
        done: number;
        ready: boolean;
        giver: string;
        paid: ReturnType<typeof payLines>;
      }
    >(),
    owner: string | undefined,
    notice: QuestNotice | undefined,
    guided = "";
  const givenUp = new Set<string>();
  /** When this screen first heard of a failure. */
  const failedAt = new Map<string, number>();
  const all = () => [...(host.connection()?.db.ownQuests.iter() ?? [])];
  /** What is still in the list: not what ended by itself. */
  const going = (row: Row) => row.state !== "done";
  const rows = () => all().filter(going);
  /** The open leads that are followed, the newest first. */
  const openLeads = () => host.knowledge?.()?.openLeads() ?? [];
  const followedLeads = () =>
    openLeads()
      .filter(({ topic }) => !wishes.hidden.has(LEAD + topic))
      .sort((a, b) => Number(b.changedMicros - a.changedMicros));
  function syncMusic(now: readonly Row[]) {
    const tracked = now.find((r) => !wishes.hidden.has(r.questId) && r.music);
    const active = tracked ?? now.find((r) => r.music);
    const next = active?.music || undefined;
    if (next === lastMusic) return;
    lastMusic = next;
    host.setMusic?.(next);
  }

  const giverOf = (id: string) => {
    const npc = npcProfile(id);
    return {
      npc,
      giver: npc?.name ?? "",
      place:
        (npc?.at.shopId && stationShop(npc.at.shopId, npc.at.planId)?.name) ||
        "",
    };
  };
  const clock = (known: readonly bigint[] = []) =>
    // After a reload the rows only tell when something was, so the clock of this computer counts too.
    Math.max(serverSeconds(known), Date.now() / 1000);
  /** Its place is on the chart, not on the deck they stand on. */
  const onChart = (row: Row) => {
    const target = host.chart && targetOf(row.leadsTo);
    return (
      !!target && target.kind !== "helm" && !roomOf(row.leadsTo, host.spot())
    );
  };
  // The walk from docking to the store is one quest step. The player may
  // board again without changing that step or receiving a new quest row.
  function instruction(row: Row, step?: Row["steps"][number]) {
    const text = step?.text ?? "";
    const ashore =
      !step?.done &&
      row.questId === "first-job" &&
      row.leadsTo === "place:keystone.general" &&
      roomOf(row.leadsTo, host.spot());
    return stepWords(text, host, !!ashore);
  }
  function viewOf(row: Row): QuestView {
    const { npc, giver, place } = giverOf(row.giver),
      station =
        npc &&
        [...(host.connection()?.db.visibleStations.iter() ?? [])].find(
          (s) => s.planId === npc.at.planId,
        )?.name,
      emblem =
        npc?.faction && Object.hasOwn(FACTION_EMBLEMS, npc.faction)
          ? FACTION_EMBLEMS[npc.faction as keyof typeof FACTION_EMBLEMS]
          : undefined;
    return {
      id: row.questId,
      name: row.name,
      level: row.level,
      giver,
      place,
      ...(station && { station }),
      taken: `taken ${ago(clock() - Number(row.startedMicros) / 1e6)}`,
      ...(emblem && {
        faction: {
          name: publicFactionName(npc!.faction as "federation"),
          color: emblem.color,
          emblem: emblem.emblem,
        },
      }),
      parts: talkParts(row.summary, host),
      steps: row.steps.map((step) => ({
        ...step,
        text: instruction(row, step),
      })),
      reward: rewardView(row.reward),
      ready: row.state === "ready",
      tracked: !wishes.hidden.has(row.questId),
      way:
        row.state !== "failed" &&
        (!!roomOf(row.leadsTo, host.spot()) || onChart(row)),
      map: onChart(row),
      ...(row.failed && { failed: FAILED[row.failed] ?? "" }),
      gone: row.questId.startsWith(HAUL_QUEST),
      lesson:
        (row.questId === "first-job" || row.questId === "port-message") &&
        !!row.leadsTo,
    };
  }
  const goesOn = (row: Row) => row.state !== "failed" && going(row);
  const hurries = ({ endsMicros }: Row) =>
    !!endsMicros && Number(endsMicros) / 1e6 - clock() < HURRY_S;
  const needsAttention = (row: Row) =>
    goesOn(row) &&
    (!row.questId.startsWith(HAUL_QUEST) ||
      row.state === "ready" ||
      hurries(row));
  const say = (title: string, detail: string, failed = false) =>
    (notice = {
      ...{ title, detail, until: performance.now() + NOTICE_MS },
      ...(failed && { failed }),
    });
  /** A step that is done, a quest that begins and one that ends by itself are said one time, and what
   * was paid for one that was handed in. */
  function tell(now: readonly Row[]) {
    const who = host.who?.();
    if (!who) return;
    const first = owner !== who,
      before = told;
    owner = who;
    told = new Map(
      now.filter(goesOn).map((row) => [
        row.questId,
        {
          name: row.name,
          done: row.steps.filter((s) => s.done).length,
          ready: row.state === "ready",
          giver: row.giver,
          paid: payLines(row.name, row.reward),
        },
      ]),
    );
    if (first) return void (notice = undefined);
    for (const [id, was] of before) {
      if (told.has(id) || givenUp.delete(id)) continue;
      // Without a row it is not over: the server does not show it for now.
      const over = now.find((row) => row.questId === id);
      if (over && going(over)) say("Quest failed", was.name, true);
      else if (over) say("Quest done", was.name);
      else if (was.ready) {
        paidBy = was.giver;
        if (was.paid) say(was.paid.title, was.paid.detail);
      }
    }
    for (const row of now.filter(goesOn)) {
      const was = before.get(row.questId),
        is = told.get(row.questId)!,
        next = instruction(
          row,
          row.steps.find((s) => !s.done),
        );
      if (!was) say(`New quest: ${row.name}`, next);
      else if (is.ready && !was.ready)
        say(
          "All done",
          `Report to ${nameText(npcProfile(row.giver)?.name ?? "")}`,
        );
      else if (is.done > was.done) say("Step done", next && `Next: ${next}`);
    }
  }
  /** Whoever has work for somebody new without any, as a lead of its own. The nearest one stays it until
   * the player has stood there and walked on. */
  let nextWork: string | undefined,
    pickedWork = false,
    lookedAt = -Infinity;
  /** Whom the idea in space named. They land for that person, so the way leads there first. */
  let named: string | undefined;
  /** What to do next in space, for somebody new without a quest. */
  function idea() {
    if (
      !owner ||
      !host.newcomer?.() ||
      host.spot() ||
      rows().some(needsAttention)
    )
      return undefined;
    const now = host.idea?.();
    if (now)
      named = now.leadsTo?.startsWith("person:")
        ? now.leadsTo.slice("person:".length)
        : undefined;
    return now;
  }
  const walkedOn = new Set<string>();
  /** Who paid last. Their next job waits: the way goes on to somebody else, if there is one. */
  let paidBy: string | undefined;
  function workLead(): { questId: string; leadsTo: string } | undefined {
    const spot = host.spot(),
      station = spot && hostedStation(spot.station);
    // Before the server has sent the quests there is no telling that there are none.
    if (
      !station ||
      !owner ||
      !host.newcomer?.() ||
      rows().some(needsAttention)
    ) {
      if (rows().some(needsAttention)) named = undefined;
      return void (nextWork = undefined);
    }
    // A newcomer can ask for directions to a haul, but we never suggest one.
    const people = workRows().flatMap(({ npcId, ready, order }) =>
        ready || (order && !(pickedWork && nextWork === npcId)) ? [] : [npcId],
      ),
      metres = (id: string) => {
        const at = npcPlaces(station).get(id);
        return at && at.deck === spot.deck
          ? Math.hypot(at.x - spot.x, at.y - spot.y)
          : Infinity;
      };
    if (named && nextWork !== named && people.includes(named)) nextWork = named;
    if (nextWork && metres(nextWork) < THERE_M) {
      walkedOn.add(nextWork);
      if (nextWork === named) named = undefined;
    }
    if (
      !nextWork ||
      !people.includes(nextWork) ||
      (walkedOn.has(nextWork) && metres(nextWork) > GONE_M)
    ) {
      const now = performance.now();
      nextWork = undefined;
      pickedWork = false;
      // Off the ways, as on a gangway, there is nobody to find: not a search in every frame.
      if (now - lookedAt < 500) return undefined;
      lookedAt = now;
      nextWork = people
        .filter((id) => !walkedOn.has(id))
        .flatMap((id) => {
          const room = roomOf(`person:${id}`, spot),
            way = room && stationWayTo(spot, room);
          return way ? [{ id, far: way.distance }] : [];
        })
        .sort(
          (a, b) =>
            Number(a.id === paidBy) - Number(b.id === paidBy) || a.far - b.far,
        )[0]?.id;
    }
    return nextWork
      ? { questId: `work:${nextWork}`, leadsTo: `person:${nextWork}` }
      : undefined;
  }
  /** The followed quest that leads somewhere: the one that was chosen, else the one whose time runs
   * out, then the newest. A lead comes after the quests, if it was not chosen itself. */
  const leader = (): { questId: string; leadsTo: string } | undefined => {
    const [lead] = followedLeads().sort(
        (a, b) =>
          Number(LEAD + b.topic === wishes.lead) -
          Number(LEAD + a.topic === wishes.lead),
      ),
      toLead = lead && {
        questId: LEAD + lead.topic,
        leadsTo: LEAD + lead.topic,
      };
    if (toLead?.questId === wishes.lead) return toLead;
    const [quest] = rows()
      .filter(
        (row) => goesOn(row) && !wishes.hidden.has(row.questId) && row.leadsTo,
      )
      .sort(
        (a, b) =>
          Number(b.questId === wishes.lead) -
            Number(a.questId === wishes.lead) ||
          Number(!hurries(a)) - Number(!hurries(b)) ||
          Number((b.startedMicros ?? 0n) - (a.startedMicros ?? 0n)),
      );
    const now = quest || toLead ? undefined : idea();
    return (
      quest ??
      toLead ??
      (now?.leadsTo ? { questId: "idea", leadsTo: now.leadsTo } : workLead())
    );
  };
  /** Where that is: a lead is an area, as the character learned it. */
  function targetFor(leadsTo: string): QuestTarget | undefined {
    if (!leadsTo.startsWith(LEAD)) return targetOf(leadsTo);
    const lead = host.knowledge?.()?.lead(leadsTo.slice(LEAD.length));
    if (!lead) return undefined;
    const { name, systemId, x, y, radiusM } = lead;
    return { kind: "area", name, systemId, x, y, radiusM };
  }
  const leadCards = (): QuestView[] =>
    followedLeads().map(({ topic, name, text }) => ({
      ...{ id: LEAD + topic, name, giver: "", place: "", level: 1 },
      ...{ parts: [], steps: [{ text, done: false }], search: true },
      ...{ reward: { money: [], items: [] }, ready: false },
      ...{ tracked: true, way: false },
    }));
  /** What stands at the edge of the screen. */
  function followed(distance?: number): readonly QuestView[] {
    const routeLength =
      distance && distance > 0
        ? distance >= 1000
          ? `${(distance / 1000).toFixed(1)} km`
          : `${Math.max(1, Math.round(distance / 10)) * 10} m`
        : undefined;
    const all = [...read(), ...leadCards()],
      led = leader()?.questId,
      // A small screen has room for one: the one that the marker belongs to.
      quests =
        all.length > 1 || routeLength
          ? all
              .map((q) =>
                q.id === led ? { ...q, leads: true, routeLength } : q,
              )
              .sort((a, b) => Number(!!b.leads) - Number(!!a.leads))
          : all,
      id = workLead()?.leadsTo.slice("person:".length),
      person = id && workViews().find((one) => one.id === `work:${id}`);
    if (!person) {
      // Before the server has sent the quests there is no telling that there are none.
      const now = idea();
      return now
        ? [
            ...quests,
            {
              ...{ id: "idea", name: "", giver: "", place: "", level: 1 },
              ...{ parts: [], steps: [{ text: now.text, done: false }] },
              ...{ reward: { money: [], items: [] }, ready: false, idea: true },
              ...{ tracked: true, way: false },
            },
          ]
        : quests;
    }
    return [
      ...quests,
      {
        ...person,
        name: "Find more work",
        ...(person.id === led && { leads: true, routeLength }),
        level: 1,
        parts: [],
        steps: [
          {
            text: `Talk to ${nameText(person.giver)}${person.place && ` at ${person.place}`}`,
            done: false,
          },
        ],
        reward: { money: [], items: [] },
        ready: false,
        tracked: true,
      },
    ];
  }
  /** Asked in every frame: works only when the server sent something. */
  function read(again = false) {
    const now = all(),
      station = host.spot()?.station.stationId,
      who = host.who?.();
    if (who && who !== owner) {
      // Before anything is listed: what this character follows.
      wishes = readWishes(who);
      again = true;
    }
    if (
      again ||
      station !== seenStation ||
      now.length !== seen.length ||
      now.some((row, i) => row !== seen[i])
    ) {
      seen = now;
      seenStation = station;
      list = now
        .filter(going)
        .map(viewOf)
        .sort((a, b) => Number(b.ready) - Number(a.ready));
      syncMusic(now.filter(goesOn));
      tell(now);
      for (const { questId, failed } of now)
        if (!failed) failedAt.delete(questId);
        else if (!failedAt.has(questId))
          failedAt.set(questId, performance.now());
    }
    light();
    const timed = seen.filter((row) => row.endsMicros || row.failed);
    if (!timed.length) return list;
    const nowS = clock(timed.map((row) => row.startedMicros));
    return list.map((quest) => {
      const row = timed.find(({ questId }) => questId === quest.id);
      if (!row) return quest;
      return row.failed
        ? {
            ...quest,
            tracked:
              quest.tracked &&
              performance.now() - failedAt.get(row.questId)! < FAILED_MS,
          }
        : {
            ...quest,
            leftS: Math.max(0, Number(row.endsMicros) / 1e6 - nowS),
          };
    });
  }
  const workRows = () => [
    ...(host.connection()?.db.ownStationWork.iter() ?? []),
  ];
  let workSeen: ReturnType<typeof workRows> = [],
    marked: ReadonlyMap<string, boolean> = new Map();
  /** Who has work, and `true` for whoever waits for a report. Asked in every frame. */
  function marks() {
    const now = workRows();
    if (
      now.length !== workSeen.length ||
      now.some((row, i) => row !== workSeen[i])
    ) {
      workSeen = now;
      const next = new Map<string, boolean>();
      for (const { npcId, ready } of now)
        next.set(npcId, ready || !!next.get(npcId));
      marked = next;
    }
    return marked;
  }
  /** One line for each person: what is ready to report is in the list of quests already. */
  function workViews(): QuestWorkView[] {
    const spot = host.spot(),
      station = spot && hostedStation(spot.station),
      people = new Map<string, QuestWorkView>();
    for (const { npcId, name, ready } of workRows()) {
      if (ready || people.has(npcId)) continue;
      const npc = npcProfile(npcId),
        room = roomOf(`person:${npcId}`, spot);
      people.set(npcId, {
        id: `work:${npcId}`,
        name,
        giver: npc?.name ?? "",
        place:
          (npc?.at.shopId && stationShop(npc.at.shopId, npc.at.planId)?.name) ||
          (room && station?.rooms.get(room)?.name) ||
          "",
        way: !!room,
      });
    }
    return [...people.values()].sort((a, b) => (a.giver < b.giver ? -1 : 1));
  }
  /** Lights the way on the floor whenever a followed quest leads to a new room, one time each. */
  function light() {
    const spot = host.spot(),
      row = leader(),
      key =
        spot && row
          ? `${row.questId}|${row.leadsTo}|${spot.station.stationId}`
          : "";
    if (key === guided) return;
    const room = row && roomOf(row.leadsTo, spot);
    if (!room) guided = key;
    else if (!(guided && host.ownWay?.()) && host.guide(room)) guided = key;
  }
  /** For the Station Map: where tracked quests lead on this station, and who else has work there. */
  function pins(): StationMapQuestPin[] {
    const spot = host.spot();
    if (!spot) return [];
    const byRoom = new Map<string, StationMapQuestPin>();
    for (const row of rows()) {
      if (wishes.hidden.has(row.questId) || row.failed) continue;
      const room = roomOf(row.leadsTo, spot);
      if (!room) continue;
      const ready = row.state === "ready";
      const existing = byRoom.get(room);
      if (!existing || (ready && !existing.ready))
        byRoom.set(room, { room, name: row.name, ready });
    }
    const offers = new Map<string, Set<string>>();
    // Whoever has a mark over the head is on the map, also for a quest that is not followed.
    for (const { npcId, name, ready } of workRows()) {
      const room = ready && roomOf(`person:${npcId}`, spot);
      if (room && !byRoom.get(room)?.ready)
        byRoom.set(room, { room, name, ready });
    }
    for (const { npcId, ready } of workRows()) {
      const room = !ready && roomOf(`person:${npcId}`, spot);
      if (!room || byRoom.has(room)) continue;
      const names = offers.get(room) ?? new Set();
      offers.set(room, names.add(npcProfile(npcId)?.name ?? ""));
    }
    for (const [room, names] of offers)
      byRoom.set(room, { room, name: [...names].join(" and "), work: true });
    return [...byRoom.values()];
  }
  function keep(next: Partial<Wishes>) {
    wishes = { ...wishes, ...next };
    // Only what is open is worth keeping.
    const open = new Set([
        ...rows().map((r) => r.questId),
        ...openLeads().map((l) => LEAD + l.topic),
      ]),
      hidden = [...wishes.hidden].filter((id) => open.has(id));
    wishes.hidden = new Set(hidden);
    if (owner)
      stored((s) =>
        s.setItem(
          `${HIDDEN}.${owner}`,
          JSON.stringify({ hidden, lead: wishes.lead }),
        ),
      );
    read(true);
    host.changed();
  }
  function follow(id: string, on = wishes.hidden.has(id)) {
    const hidden = new Set(wishes.hidden);
    if (on) hidden.delete(id);
    else hidden.add(id);
    keep({ hidden, ...(!on && wishes.lead === id && { lead: "" }) });
  }
  /** The marker leads there from now on. */
  function choose(id: string) {
    const hidden = new Set(wishes.hidden);
    hidden.delete(id);
    // The way on the floor is lit again, also for the same place.
    guided = "";
    keep({ hidden, lead: id });
  }
  const pastView = (row: PastRow): QuestPastView => {
    const now = clock(),
      again = Number(row.againMicros) / 1e6 - now,
      { giver, place } = giverOf(row.giver);
    return {
      ...{ id: row.questId, name: row.name, level: row.level, giver, place },
      state: row.state as QuestPastView["state"],
      when: ago(now - Number(row.endedMicros) / 1e6),
      times: row.times,
      parts: talkParts(row.summary, host),
      reward: rewardView(row.reward),
      ...(row.againMicros && {
        again:
          again > 0
            ? `Can be taken again in ${inTime(again)}`
            : "Can be taken again",
      }),
    };
  };
  let pastSeen: PastRow[] = [],
    pastList: QuestPastView[] = [];
  function past() {
    const now = [...(host.connection()?.db.ownQuestPast.iter() ?? [])];
    if (
      now.length !== pastSeen.length ||
      now.some((row, i) => row !== pastSeen[i])
    ) {
      pastSeen = now;
      pastList = [...now]
        .sort((a, b) => Number(b.endedMicros - a.endedMicros))
        .map(pastView);
    }
    return pastList;
  }
  return {
    read,
    followed,
    /** For the cards at the edge of the screen. */
    tracker: { follow: (id: string) => follow(id), choose },
    pins,
    marks,
    /** Something else that is new, in the same place. */
    announce: say,
    /** Is this lead followed? */
    followsLead: (topic: string) => !wishes.hidden.has(LEAD + topic),
    /** Whoever a quest leads to now, followed or not. */
    sentTo: (): ReadonlySet<string> =>
      new Set(
        rows().flatMap(({ leadsTo }) =>
          leadsTo.startsWith("person:") ? [leadsTo.slice(7)] : [],
        ),
      ),
    /** Where the followed quest leads now. */
    target: () => {
      const row = leader();
      return row && targetFor(row.leadsTo);
    },
    notice: () =>
      notice && performance.now() < notice.until ? notice : undefined,
    /** The log with its window. It names ways from where the player stands when it opens. */
    open(close: () => void, at?: { tab?: LogTab; id?: string }) {
      read(true);
      pastSeen = [];
      const connected = () => !!host.connection()?.isActive,
        known = host.knowledge?.();
      const log = createQuestLog(
        () => {
          const led = leader()?.questId;
          return {
            quests: read().map((q) =>
              q.id === led ? { ...q, leads: true } : q,
            ),
            past: past(),
            ...(known && { leads: known.leads(), topics: known.topics() }),
            work: workViews(),
            limit: RULE_LIMITS.quests,
            pending: !!pending,
            connected: connected(),
          };
        },
        {
          track: (id) => follow(id),
          trackLead: (topic) => follow(LEAD + topic),
          showLead(topic) {
            choose(LEAD + topic);
            close();
            known?.showLead(topic);
          },
          crossLead: (topic) =>
            known?.cross(topic, known.lead(topic)?.state === "open"),
          show(id) {
            const row = rows().find((r) => r.questId === id),
              room = row && roomOf(row.leadsTo, host.spot()),
              target = row && !room ? targetOf(row.leadsTo) : undefined;
            if (!row || (!room && !target)) return;
            choose(id);
            close();
            if (room) host.guide(room);
            else host.chart?.(target!);
          },
          visit(id) {
            const person = id.slice("work:".length),
              room = roomOf(`person:${person}`, host.spot());
            if (!room) return;
            // Keep the star and the tracker with the route chosen in the log.
            named = undefined;
            nextWork = person;
            pickedWork = true;
            walkedOn.delete(person);
            host.guide(room);
            close();
          },
          abandon(id) {
            const connection = host.connection();
            if (!connected() || pending) return;
            pending = id;
            givenUp.add(id);
            connection!.reducers
              .abandonQuest({ questId: id })
              .catch((error) => {
                givenUp.delete(id);
                host.failed(error);
              })
              .finally(() => {
                pending = "";
                host.changed();
              });
          },
          close,
        },
        at,
      );
      return {
        ...log,
        dispose() {
          log.dispose();
          // What was marked as new has been seen.
          known?.seen();
        },
      };
    },
  };
}
