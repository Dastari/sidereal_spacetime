/**
 * Talks with the people of a station (#879). The server sends one node at a time; what was said
 * before, the names behind the links and the face are the client's own.
 */
import {
  createTalkPortrait,
  type TalkChoiceKind,
  type TalkHint,
  type TalkMood,
  plainText,
  type TalkPart,
  type TalkView,
} from "@sidereal/canvas-ui/talk";
import {
  CHIT_FACTIONS,
  currencyInfo,
  moneyText,
  type ChitFaction,
} from "@sidereal/content/currencies";
import {
  FACTION_EMBLEMS,
  publicFactionName,
} from "@sidereal/content/faction-emblems";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import { NPC_MANNER_TEXT, npcProfile } from "@sidereal/content/npcs";
import { stationShop } from "@sidereal/content/station-shops";
import type { DbConnection } from "@sidereal/net";
import { createCrewTalk, type CrewTalk } from "@sidereal/render/crew/crew-talk";
import { parseText, type TextPart } from "@sidereal/scripting/rules";
import { hostedStation } from "@sidereal/sim/station-structure";
import type { StationSpot } from "./station-arena";
import { shopPanel } from "./station-shop-service";
import { stationWayTo } from "./station-map-service";

type Row = Parameters<
  Parameters<DbConnection["db"]["ownDialogue"]["onInsert"]>[0]
>[1];
export interface TalkHost {
  connection(): DbConnection | null;
  /** Undefined away from a station. */
  spot(): StationSpot | undefined;
  /** Lights the way to a room on the floor. */
  guide(room: string): void;
  openShop(panel: string): void;
  closeShop(): void;
  /** The server refused. */
  failed(error: unknown): void;
  still(): boolean;
  changed(): void;
}

const isFaction = (id: string): id is keyof typeof FACTION_EMBLEMS =>
  Object.hasOwn(FACTION_EMBLEMS, id);
const factionName = (id: string) =>
  Object.hasOwn(CHIT_FACTIONS, id)
    ? CHIT_FACTIONS[id as ChitFaction].name
    : isFaction(id)
      ? publicFactionName(id)
      : id[0]!.toUpperCase() + id.slice(1);

/** A link with what its card says. A link whose thing is gone stays as plain words. */
function linkPart(
  { kind, id, label, amount = 0 }: Extract<TextPart, { type: "link" }>,
  host: Pick<TalkHost, "spot" | "guide">,
): TalkPart {
  switch (kind) {
    case "item": {
      const definition = INVENTORY_DEFINITIONS.find((d) => d.id === id);
      return definition
        ? { label: label ?? definition.name, link: { kind, definition } }
        : (label ?? id);
    }
    case "money": {
      const currency = currencyInfo(id);
      return currency
        ? {
            label: label ?? moneyText(currency.id, amount),
            link: { kind, currency: currency.id, amount },
          }
        : (label ?? `${amount}`);
    }
    case "faction":
      return {
        label: label ?? factionName(id),
        link: {
          kind,
          id,
          card: { title: factionName(id), subtitle: "Faction" },
        },
      };
    case "person": {
      const npc = npcProfile(id);
      return npc
        ? {
            label: label ?? npc.name,
            link: {
              kind,
              id,
              card: {
                title: npc.name,
                subtitle: npc.role,
                text: NPC_MANNER_TEXT[npc.manner],
                rows: [
                  {
                    label: "Works at",
                    value:
                      stationShop(npc.at.shopId, npc.at.planId)?.name ?? "",
                  },
                ],
              },
            },
          }
        : (label ?? id);
    }
    case "place": {
      const cut = id.indexOf("."),
        room = id.slice(cut + 1),
        spot = host.spot(),
        station = spot && hostedStation(spot.station),
        here =
          station?.plan.id === id.slice(0, cut)
            ? station.rooms.get(room)
            : undefined,
        way = here && spot && stationWayTo(spot, room);
      return here
        ? {
            label: label ?? here.name,
            link: {
              kind,
              id,
              card: {
                title: here.name,
                subtitle: `Place on ${station!.plan.name}`,
                rows: way
                  ? [{ label: "Way", value: `${Math.round(way.distance)} m` }]
                  : [],
                note: way ? "Press to light the way on the floor." : undefined,
              },
              ...(way && { pin: () => host.guide(room) }),
            },
          }
        : (label ?? room);
    }
    case "quest":
      return label ?? id;
  }
}
export function talkParts(
  source: string,
  host: Pick<TalkHost, "spot" | "guide">,
): TalkPart[] {
  try {
    return parseText(source).map((part) =>
      part.type === "text"
        ? part.text
        : part.type === "name"
          ? ""
          : linkPart(part, host),
    );
  } catch {
    return [source];
  }
}
export function createTalk(host: TalkHost) {
  let last: Row | undefined,
    view: TalkView | undefined,
    startedMicros = 0n,
    history: { own: boolean; text: string }[] = [],
    /** Number of the answer that is on its way, for this node. */
    pending: bigint | undefined,
    /** The node the player came back to from the goods. */
    resumed: bigint | undefined;
  /** The goods are in front of the talk. */
  const behind = () => !!last?.shop && resumed !== last.serial;

  const portrait = createTalkPortrait({
    look: () => npcProfile(last?.npcId ?? "")!.look,
    still: host.still,
    changed: host.changed,
  });
  function closed() {
    if (!last) return;
    last = view = pending = resumed = undefined;
    history = [];
    portrait.dispose();
  }
  const read = () => (update(), behind() ? undefined : view);
  /** Asked several times in a frame: works only when the server sent something. */
  function update(): TalkView | undefined {
    const connection = host.connection(),
      row = connection && [...connection.db.ownDialogue.iter()][0],
      npc = row && npcProfile(row.npcId);
    if (!row || !npc) {
      closed();
      return undefined;
    }
    const waits = pending === row.serial,
      connected = connection.isActive;
    if (row === last && view?.pending === waits && view.connected === connected)
      return view;
    if (row !== last) {
      if (row.startedMicros !== startedMicros) {
        startedMicros = row.startedMicros;
        history = [];
      }
      last = row;
    }
    const emblem =
      npc.faction && isFaction(npc.faction)
        ? FACTION_EMBLEMS[npc.faction]
        : undefined;
    return (view = {
      key: `${row.npcId}:${row.serial}`,
      name: npc.name,
      role: npc.role,
      ...(emblem && {
        faction: {
          name: factionName(npc.faction!),
          color: emblem.color,
          emblem: emblem.emblem,
        },
      }),
      mood: row.mood as TalkMood,
      parts: talkParts(row.text, host),
      choices: row.choices.map((c) => ({
        n: c.n,
        kind: c.kind as TalkChoiceKind,
        text: c.text,
        ...(c.locked && { locked: c.locked }),
        ...(c.hint && { hint: c.hint as TalkHint }),
        ...(c.hintText && { hintText: c.hintText }),
      })),
      history,
      pending: waits,
      connected,
    });
  }
  /** True when the server accepted it. */
  const send = (
    order: (reducers: DbConnection["reducers"]) => Promise<unknown>,
  ) => {
    const connection = host.connection();
    if (!connection?.isActive) return Promise.resolve(false);
    return order(connection.reducers).then(
      () => true,
      (error: unknown) => {
        host.failed(error);
        return false;
      },
    );
  };
  /** The server put the goods in front: nothing new to say, or they were asked for. */
  function showGoods() {
    update();
    const shop = last && behind() && npcProfile(last.npcId)?.at.shopId;
    if (shop) host.openShop(shopPanel(shop));
    return !!shop;
  }
  const leave = () => void send((r) => r.endTalk({}));
  const resume = () => {
    resumed = last?.serial;
    host.closeShop();
    host.changed();
  };
  return {
    read,
    start: (npcId: string) =>
      void send((r) => r.startTalk({ npcId })).then((ok) => ok && showGoods()),
    /** From the goods of this shop back to the talk, while it waits behind them. */
    behind: (shopId: string) =>
      behind() && npcProfile(last!.npcId)?.at.shopId === shopId
        ? resume
        : undefined,
    /** Who closes the goods, and does not go back, has said goodbye. */
    goodsClosed() {
      if (behind()) leave();
    },
    choose(n: number) {
      const row = last,
        choice = row?.choices.find((c) => c.n === n);
      if (!row || !view || !choice || pending === row.serial) return;
      const before = history;
      pending = row.serial;
      history = [
        ...before,
        { own: false, text: plainText(view.parts) },
        { own: true, text: choice.text },
      ];
      void send((r) =>
        r.chooseDialogue({ serial: row.serial, choice: n }),
      ).then((ok) => {
        if (pending === row.serial) pending = undefined;
        if (!ok) history = before;
        // The talk stays where it was, so nothing was said.
        else if (showGoods()) history = before;
        view = undefined;
        host.changed();
      });
      host.changed();
    },
    leave,
    portrait: portrait.source,
    dispose: closed,
  };
}
