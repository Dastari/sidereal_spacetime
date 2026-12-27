/**
 * What station people say in passing (#877): one short line at a time, as data.
 * Conversations and quests are something else (#879).
 */
import file from "./npc-remarks.v1.json";
import {
  NPC_MANNERS,
  NPC_TRADES,
  npcProfile,
  type NpcManner,
  type NpcReaction,
  type NpcTrade,
  servesShop,
} from "./npcs";

export const NPC_OCCASIONS = [
  "greet",
  "browse",
  "buy",
  "leave",
  "idle",
  "alarm",
  "dip",
] as const;
/** `idle` is said to nobody in particular, `alarm` when shots were heard or an attack was seen, `dip`
 * when the light of a neglected station goes down for some seconds. */
export type NpcOccasion = (typeof NPC_OCCASIONS)[number];

export interface NpcRemark {
  id: string;
  on: NpcOccasion;
  text: string;
  /** Who would say it; everybody in a shop when left out. Guards, dock staff
   * and visitors sell nothing: they say only the lines of their trade. */
  manners?: readonly NpcManner[];
  trades?: readonly NpcTrade[];
  /** Only in a shop with a room of its own: nobody comes "in" at a kiosk. */
  room?: true;
  /** Ids of the people it belongs to, for what is only true at their place. */
  npcs?: readonly string[];
  /** The plan of the station whose people talk like this. They then say nothing else on that occasion. */
  home?: string;
  /** Reserved for the conditions of #879. Until they exist such a line stays unsaid. */
  when?: unknown;
}
/*
 * A line that says something about the player must be true whenever it can be
 * said. Nobody here knows what the player wears, carries or did before: ask, or
 * talk about the shop. `buy` comes only after a purchase of that player.
 */

/** What fits in a bubble of two lines or three short ones. */
export const NPC_REMARK_MAX = 80;

/** Throws with the name of the line that is wrong. */
export function readNpcRemarks(data: unknown): readonly NpcRemark[] {
  const rows = (data as { remarks?: unknown }).remarks;
  if (!Array.isArray(rows)) throw new Error("npc remarks: no list");
  const ids = new Set<string>();
  const only = (id: string, given: unknown, known: readonly string[]) => {
    if (given === undefined) return;
    if (
      !Array.isArray(given) ||
      !given.length ||
      given.some((one) => !known.includes(one))
    )
      throw new Error(`npc remark ${id}: ${JSON.stringify(given)} is unknown`);
  };
  for (const row of rows as NpcRemark[]) {
    if (!row.id || ids.has(row.id))
      throw new Error(`npc remark ${row.id}: needs an id of its own`);
    ids.add(row.id);
    if (!NPC_OCCASIONS.includes(row.on))
      throw new Error(`npc remark ${row.id}: unknown occasion ${row.on}`);
    if (!row.text?.trim() || row.text.length > NPC_REMARK_MAX)
      throw new Error(
        `npc remark ${row.id}: 1 to ${NPC_REMARK_MAX} letters, please`,
      );
    only(row.id, row.manners, NPC_MANNERS);
    only(row.id, row.trades, NPC_TRADES);
    if (row.npcs?.some((id) => !npcProfile(id)))
      throw new Error(`npc remark ${row.id}: ${row.npcs} is nobody we know`);
  }
  return rows as NpcRemark[];
}
export const NPC_REMARKS = readNpcRemarks(file);

export const mix = (text: string) => {
  let n = 0x811c9dc5;
  for (const letter of text)
    n = Math.imul(n ^ letter.charCodeAt(0), 0x01000193);
  n = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d);
  return (n ^ (n >>> 13)) >>> 0;
};
/** Whose words somebody uses whose reaction to players goes against their manner. */
const wordsOf = ({
  manner,
  reaction,
}: {
  manner: NpcManner;
  reaction?: NpcReaction;
}): NpcManner => {
  const kind = manner === "cheerful" || manner === "gentle";
  if (reaction === "friendly" && !kind && manner !== "brisk") return "gentle";
  return reaction === "wary" && kind ? "grumpy" : manner;
};
/** Everybody who asks within the same time gets the same answer, seconds. */
const SLOT_S = 20;

/**
 * What somebody says now. It comes from the clock that all players share, so
 * two of them in one shop read the same words without a message between them.
 * `heard` holds the ids of the last lines; those come again only when there is
 * nothing else.
 */
export function npcRemark(
  npc: {
    id: string;
    manner: NpcManner;
    reaction?: NpcReaction;
    trade: NpcTrade;
    indoors?: boolean;
  },
  on: NpcOccasion,
  sharedMs: number,
  heard: readonly string[] = [],
  remarks: readonly NpcRemark[] = NPC_REMARKS,
): NpcRemark | undefined {
  const manner = wordsOf(npc),
    all = remarks.filter(
      (r) =>
        r.on === on &&
        r.when === undefined &&
        (!r.room || !!npc.indoors) &&
        (!r.manners || r.manners.includes(manner)) &&
        (r.trades
          ? r.trades.includes(npc.trade)
          : !!r.npcs || on === "dip" || servesShop(npc.trade)) &&
        (!r.npcs || r.npcs.includes(npc.id)) &&
        (!r.home || npc.id.startsWith(`${r.home}.`)),
    ),
    local = all.filter((r) => r.home),
    fits = local.length ? local : all;
  const fresh = fits.filter((r) => !heard.includes(r.id)),
    from = fresh.length ? fresh : fits;
  return from[
    mix(`${npc.id}:${on}:${Math.floor(sharedMs / 1000 / SLOT_S)}`) % from.length
  ];
}
