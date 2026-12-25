/**
 * The player's quests (#879): the log, the followed ones at the edge of the screen, and the card of an
 * offer. The server sends the steps up to the one the player is at; which quests are followed is
 * only a wish of this screen, so it stays in the browser.
 */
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
  type ChitFaction,
} from "@sidereal/content/currencies";
import {
  FACTION_EMBLEMS,
  publicFactionName,
} from "@sidereal/content/faction-emblems";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import { npcProfile } from "@sidereal/content/npcs";
import { stationShop } from "@sidereal/content/station-shops";
import type { DbConnection } from "@sidereal/net";
import { RULE_LIMITS } from "@sidereal/scripting/rules";
import { npcPlaces } from "@sidereal/sim/npc-places";
import { hostedStation } from "@sidereal/sim/station-structure";
import type { StationSpot } from "./station-arena";
import { talkParts, talkWords } from "./talk-text";
import { serverSeconds } from "./station-docking";

type Rows = DbConnection["db"];
type Row = Parameters<Parameters<Rows["ownQuests"]["onInsert"]>[0]>[1];
type Offer = NonNullable<
  Parameters<Parameters<Rows["ownDialogue"]["onInsert"]>[0]>[1]["offer"]
>;
export interface QuestHost {
  connection(): DbConnection | null;
  spot(): StationSpot | undefined;
  /** Lights the way to a room on the floor. */
  guide(room: string): void;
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
const againText = (minutes: number) =>
  !minutes
    ? "One time"
    : minutes < 120
      ? `Again after ${minutes} min`
      : minutes < 2880
        ? `Again after ${Math.round(minutes / 60)} h`
        : `Again after ${Math.round(minutes / 1440)} days`;
export const offerView = (
  offer: Offer,
  host: Pick<QuestHost, "spot" | "guide">,
): QuestOfferView => ({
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
    list: QuestView[] = [];
  /** When this screen first heard of a failure. */
  const told = new Map<string, number>();
  const rows = () => [...(host.connection()?.db.ownQuests.iter() ?? [])];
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
    };
  }
  /** Asked in every frame: works only when the server sent something. */
  function read(again = false) {
    const now = rows();
    if (
      again ||
      now.length !== seen.length ||
      now.some((row, i) => row !== seen[i])
    ) {
      seen = now;
      list = now.map(viewOf).sort((a, b) => Number(b.ready) - Number(a.ready));
      syncMusic(now.filter((row) => row.state !== "failed"));
      for (const { questId, failed } of now)
        if (!failed) told.delete(questId);
        else if (!told.has(questId)) told.set(questId, performance.now());
    }
    const timed = seen.filter((row) => row.endsMicros || row.failed);
    if (!timed.length) return list;
    const nowS = serverSeconds(timed.map((row) => row.startedMicros));
    return list.map((quest) => {
      const row = timed.find(({ questId }) => questId === quest.id);
      if (!row) return quest;
      return row.failed
        ? {
            ...quest,
            tracked:
              quest.tracked &&
              performance.now() - told.get(row.questId)! < FAILED_MS,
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
  /** Tracked quests targeting a room on the current station, for the Station Map. */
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
    return [...byRoom.values()];
  }
  return {
    read,
    pins,
    marks,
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
            connection!.reducers
              .abandonQuest({ questId: id })
              .catch(host.failed)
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
