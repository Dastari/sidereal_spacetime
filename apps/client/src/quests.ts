/**
 * The player's quests (#879): the log, the followed ones at the edge of the screen, and the card of an
 * offer. The server sends the steps up to the one the player is at; which quests are followed is
 * only a wish of this screen, so it stays in the browser.
 */
import { nameText } from "@sidereal/canvas-ui/kit";
import type { StationMapQuestPin } from "@sidereal/canvas-ui/station-map";
import {
  createQuestLog,
  type QuestOfferView,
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
import type { StationSpot } from "./station-arena";
import { stationWayTo } from "./station-map-service";
import { talkParts, talkWords, type LinkHost } from "./talk-text";
import { serverSeconds } from "./station-docking";

type Rows = DbConnection["db"];
type Row = Parameters<Parameters<Rows["ownQuests"]["onInsert"]>[0]>[1];
type Offer = NonNullable<
  Parameters<Parameters<Rows["ownDialogue"]["onInsert"]>[0]>[1]["offer"]
>;
export interface QuestHost {
  connection(): DbConnection | null;
  spot(): StationSpot | undefined;
  /** Lights the way to a room on the floor. False where there is none, as on a gangway. */
  guide(room: string): boolean;
  /** The character whose quests these are, once the server has sent them. */
  who?(): string | undefined;
  /** Somebody new, who is told where work is while they have none. */
  newcomer?(): boolean;
  /** What such a player could do in space, in one line. */
  idea?(): string | undefined;
  /** Optional call point for the active quest's music track id (player supplied separately). */
  setMusic?(trackId: string | undefined): void;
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
export const offerView = (offer: Offer, host: LinkHost): QuestOfferView => ({
  name: offer.name,
  summary: talkWords(offer.summary, host),
  level: offer.level,
  repeat: againText(offer.repeatMinutes),
  steps: offer.steps,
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
}

/** Near enough to have talked, and far enough to have walked on. */
const THERE_M = 3,
  GONE_M = 6;

const HIDDEN = "sidereal.quests.unfollowed";
/** A browser that blocks its storage follows every quest again next time. */
const stored = <T>(use: (storage: Storage) => T) => {
  try {
    return use(globalThis.localStorage);
  } catch {
    return undefined;
  }
};
export function createQuests(host: QuestHost) {
  /** Quests that this player does not want at the edge of the screen. */
  let hidden = new Set<string>(
      stored((s) => JSON.parse(s.getItem(HIDDEN) ?? "[]")),
    ),
    pending = "",
    lastMusic: string | undefined,
    seen: Row[] = [],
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
  function syncMusic(now: readonly Row[]) {
    const tracked = now.find((r) => !hidden.has(r.questId) && r.music);
    const active = tracked ?? now.find((r) => r.music);
    const next = active?.music || undefined;
    if (next === lastMusic) return;
    lastMusic = next;
    host.setMusic?.(next);
  }

  function viewOf(row: Row): QuestView {
    const npc = npcProfile(row.giver),
      emblem =
        npc?.faction && Object.hasOwn(FACTION_EMBLEMS, npc.faction)
          ? FACTION_EMBLEMS[npc.faction as keyof typeof FACTION_EMBLEMS]
          : undefined;
    return {
      id: row.questId,
      name: row.name,
      level: row.level,
      giver: npc?.name ?? "",
      place:
        (npc?.at.shopId && stationShop(npc.at.shopId, npc.at.planId)?.name) ||
        "",
      ...(emblem && {
        faction: {
          name: publicFactionName(npc!.faction as "federation"),
          color: emblem.color,
          emblem: emblem.emblem,
        },
      }),
      parts: talkParts(row.summary, host),
      steps: row.steps,
      reward: rewardView(row.reward),
      ready: row.state === "ready",
      tracked: !hidden.has(row.questId),
      way: row.state !== "failed" && !!roomOf(row.leadsTo, host.spot()),
      ...(row.failed && { failed: FAILED[row.failed] ?? "" }),
      gone: row.questId.startsWith(HAUL_QUEST),
      lesson: row.questId === "first-job",
    };
  }
  const goesOn = (row: Row) => row.state !== "failed" && going(row);
  const say = (title: string, detail: string) =>
    (notice = { title, detail, until: performance.now() + NOTICE_MS });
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
      if (over) say(going(over) ? "Quest failed" : "Quest done", was.name);
      else if (was.ready) {
        paidBy = was.giver;
        if (was.paid) say(was.paid.title, was.paid.detail);
      }
    }
    for (const row of now.filter(goesOn)) {
      const was = before.get(row.questId),
        is = told.get(row.questId)!,
        next = row.steps.find((s) => !s.done)?.text ?? "";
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
    lookedAt = -Infinity;
  const walkedOn = new Set<string>();
  /** Who paid last. Their next job waits: the way goes on to somebody else, if there is one. */
  let paidBy: string | undefined;
  function workLead(): { questId: string; leadsTo: string } | undefined {
    const spot = host.spot(),
      station = spot && hostedStation(spot.station);
    // Before the server has sent the quests there is no telling that there are none.
    if (!station || !owner || !host.newcomer?.() || rows().some(goesOn))
      return void (nextWork = undefined);
    // Hauling ore is nothing for somebody's first day.
    const people = workRows().flatMap(({ npcId, ready, order }) =>
        ready || order ? [] : [npcId],
      ),
      metres = (id: string) => {
        const at = npcPlaces(station).get(id);
        return at && at.deck === spot.deck
          ? Math.hypot(at.x - spot.x, at.y - spot.y)
          : Infinity;
      };
    if (nextWork && metres(nextWork) < THERE_M) walkedOn.add(nextWork);
    if (
      !nextWork ||
      !people.includes(nextWork) ||
      (walkedOn.has(nextWork) && metres(nextWork) > GONE_M)
    ) {
      const now = performance.now();
      nextWork = undefined;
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
  /** The followed quest that leads somewhere: the one whose time runs out, then the newest. */
  const leader = () =>
    rows()
      .filter((row) => goesOn(row) && !hidden.has(row.questId) && row.leadsTo)
      .sort(
        (a, b) =>
          Number(!a.endsMicros) - Number(!b.endsMicros) ||
          Number((b.startedMicros ?? 0n) - (a.startedMicros ?? 0n)),
      )[0] ?? workLead();
  /** What stands at the edge of the screen. */
  function followed(): readonly QuestView[] {
    const all = read(),
      led = leader()?.questId,
      // A small screen has room for one: the one that the marker belongs to.
      quests =
        all.length > 1 && all[0]!.id !== led
          ? [...all].sort((a, b) => Number(b.id === led) - Number(a.id === led))
          : all,
      id = workLead()?.leadsTo.slice("person:".length),
      person = id && workViews().find((one) => one.id === `work:${id}`);
    if (!person) {
      // Before the server has sent the quests there is no telling that there are none.
      const text =
        owner && host.newcomer?.() && !host.spot() && !rows().some(goesOn)
          ? host.idea?.()
          : undefined;
      return text
        ? [
            ...quests,
            {
              ...{ id: "idea", name: "", giver: "", place: "", level: 1 },
              ...{ parts: [], steps: [{ text, done: false }], idea: true },
              ...{ reward: { money: [], items: [] }, ready: false },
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
    const now = all();
    if (
      again ||
      now.length !== seen.length ||
      now.some((row, i) => row !== seen[i])
    ) {
      seen = now;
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
    } else if (owner === undefined) tell(now);
    light();
    const timed = seen.filter((row) => row.endsMicros || row.failed);
    if (!timed.length) return list;
    // After a reload the rows only tell when the quest began, so the clock of this computer counts too.
    const nowS = Math.max(
      serverSeconds(timed.map((row) => row.startedMicros)),
      Date.now() / 1000,
    );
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
    if (!room || host.guide(room)) guided = key;
  }
  /** For the Station Map: where tracked quests lead on this station, and who else has work there. */
  function pins(): StationMapQuestPin[] {
    const spot = host.spot();
    if (!spot) return [];
    const byRoom = new Map<string, StationMapQuestPin>();
    for (const row of rows()) {
      if (hidden.has(row.questId) || row.failed) continue;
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
  return {
    read,
    followed,
    pins,
    marks,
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
      return row && targetOf(row.leadsTo);
    },
    notice: () =>
      notice && performance.now() < notice.until ? notice : undefined,
    /** The log with its window. It names ways from where the player stands when it opens. */
    open(close: () => void) {
      read(true);
      const connected = () => !!host.connection()?.isActive;
      return createQuestLog(
        () => ({
          quests: read(),
          work: workViews(),
          limit: RULE_LIMITS.quests,
          pending: !!pending,
          connected: connected(),
        }),
        {
          track(id) {
            if (!hidden.delete(id)) hidden.add(id);
            // Only what is open is worth keeping.
            const open = new Set(rows().map((r) => r.questId));
            hidden = new Set([...hidden].filter((one) => open.has(one)));
            stored((s) => s.setItem(HIDDEN, JSON.stringify([...hidden])));
            read(true);
            host.changed();
          },
          show(id) {
            const row = rows().find((r) => r.questId === id),
              room = row && roomOf(row.leadsTo, host.spot());
            if (!room) return;
            host.guide(room);
            close();
          },
          visit(id) {
            const room = roomOf(
              `person:${id.slice("work:".length)}`,
              host.spot(),
            );
            if (!room) return;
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
      );
    },
  };
}
