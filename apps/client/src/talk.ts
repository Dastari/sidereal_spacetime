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
  type TalkView,
} from "@sidereal/canvas-ui/talk";
import { FACTION_EMBLEMS } from "@sidereal/content/faction-emblems";
import { npcProfile } from "@sidereal/content/npcs";
import type { DbConnection } from "@sidereal/net";
import { createCrewTalk, type CrewTalk } from "@sidereal/render/crew/crew-talk";
import { hostedStation } from "@sidereal/sim/station-structure";
import type { StationSpot } from "./station-arena";
import { shopPanel } from "./station-shop-service";
import { offerView } from "./quests";
import { factionName, isFaction, talkParts, type LinkHost } from "./talk-text";

type Row = Parameters<
  Parameters<DbConnection["db"]["ownDialogue"]["onInsert"]>[0]
>[1];
export interface TalkHost extends LinkHost {
  connection(): DbConnection | null;
  openShop(panel: string): void;
  closeShop(): void;
  /** The server refused. */
  failed(error: unknown): void;
  /** Something new is asked: what the last refusal said is no longer true. */
  asked(): void;
  /** Capture the reader and time now, commit only if the reducer succeeds. */
  reply?(text: string): () => void;
  still(): boolean;
  changed(): void;
  /**
   * A new page of a talk that brings its own music. Nothing: that music is over, or the goods are in
   * front of it. A page without a cue lets the last one go on.
   */
  music?(step?: TalkMusicStep): void;
}
export interface TalkMusicStep {
  /** Track id, as in `listMusic()`. */
  music: string;
  /** Which part of it holds until the player goes on: one of `CUES`. */
  cue: string;
  mood: string;
  /** Another one for every page. */
  key: string;
}
/** The numbers begin again with every talk. */
const talkKey = (row: Row) => `${row.npcId}:${row.startedMicros}:`;

export function createTalk(host: TalkHost) {
  let last: Row | undefined,
    view: TalkView | undefined,
    startedMicros = 0n,
    historyKey = "",
    history: { own: boolean; text: string }[] = [],
    /** Number of the answer that is on its way, for this node. */
    pending: bigint | undefined,
    /** The node the player came back to from the goods. */
    resumed: bigint | undefined,
    /** The node whose next page the player asked for. */
    answered: bigint | undefined,
    /** The page whose music was asked for. */
    played: string | undefined;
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
  function tune() {
    const row = behind() ? undefined : last,
      key = row && talkKey(row) + row.serial;
    if (played && !(row?.music && played.startsWith(talkKey(row)))) {
      played = undefined;
      host.music?.();
    }
    if (!key || !row.music || !row.cue || key === played) return;
    played = key;
    host.music?.({ music: row.music, cue: row.cue, mood: row.mood, key });
  }
  const read = () => {
    update();
    tune();
    return behind() ? undefined : view;
  };
  /** Asked several times in a frame: works only when the server sent something. */
  function update(): TalkView | undefined {
    const connection = host.connection(),
      // Asked several times in every picture: the first one, without a list of all.
      [row] = connection?.db.ownDialogue.iter() ?? [],
      npc = row && npcProfile(row.npcId);
    if (!connection || !row || !npc) {
      closed();
      return undefined;
    }
    const waits = pending === row.serial,
      connected = connection.isActive;
    if (row === last && view?.pending === waits && view.connected === connected)
      return view;
    if (row !== last) {
      if (
        !last ||
        talkKey(last) !== talkKey(row) ||
        row.text !== last.text ||
        (answered === last.serial && !row.shop)
      )
        historyKey = talkKey(row) + row.serial;
      if (row.startedMicros !== startedMicros) {
        startedMicros = row.startedMicros;
        history = [];
      } else if (last && resumed === last.serial && answered !== last.serial)
        // Only the answers have changed, so the talk stays in front.
        resumed = row.serial;
      last = row;
    }
    const emblem =
      npc.faction && isFaction(npc.faction)
        ? FACTION_EMBLEMS[npc.faction]
        : undefined;
    return (view = {
      key: talkKey(row) + row.serial,
      historyKey,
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
      ...(row.offer && { offer: offerView(row.offer, host) }),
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
    host.asked();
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
    read();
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
      if (!row || !view || !choice || choice.locked || pending === row.serial)
        return;
      const reply = host.reply?.(choice.text);
      const before = history;
      pending = answered = row.serial;
      history = [
        ...before,
        { own: false, text: plainText(view.parts) },
        { own: true, text: choice.text },
      ];
      void send((r) =>
        r.chooseDialogue({ serial: row.serial, choice: n }),
      ).then((ok) => {
        if (pending === row.serial) pending = undefined;
        if (!ok) {
          history = before;
          answered = undefined;
        }
        // The talk stays where it was, so nothing was said.
        else {
          reply?.();
          if (showGoods()) history = before;
        }
        view = undefined;
        host.changed();
      });
      host.changed();
    },
    leave,
    portrait: portrait.source,
    dispose() {
      closed();
      tune();
    },
  };
}
