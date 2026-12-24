/**
 * What two people of a station say to each other when nobody needs them (#877):
 * a few short lines, one after the other. They come from the clock that all
 * players share, so everybody near hears the same talk without a message.
 */
import file from "./npc-talks.v1.json";
import { mix, NPC_REMARK_MAX } from "./npc-remarks";
import { NPC_TRADES, type NpcTrade } from "./npcs";

export interface NpcTalk {
  id: string;
  /** Both do this work. */
  trade: NpcTrade;
  /** The first says the first line, the other the second, and so on. */
  lines: readonly string[];
}
export const NPC_TALK_LINES_MAX = 6;

/** Throws with the name of the talk that is wrong. */
export function readNpcTalks(data: unknown): readonly NpcTalk[] {
  const rows = (data as { talks?: unknown }).talks;
  if (!Array.isArray(rows)) throw new Error("npc talks: no list");
  const ids = new Set<string>();
  for (const { id, trade, lines } of rows as NpcTalk[]) {
    if (!id || ids.has(id))
      throw new Error(`npc talk ${id}: needs an id of its own`);
    ids.add(id);
    if (!NPC_TRADES.includes(trade))
      throw new Error(`npc talk ${id}: unknown trade ${trade}`);
    if (
      !Array.isArray(lines) ||
      lines.length < 2 ||
      lines.length > NPC_TALK_LINES_MAX ||
      lines.some((line) => !line.trim() || line.length > NPC_REMARK_MAX)
    )
      throw new Error(
        `npc talk ${id}: 2 to ${NPC_TALK_LINES_MAX} lines of up to ${NPC_REMARK_MAX} letters`,
      );
  }
  return rows as NpcTalk[];
}
export const NPC_TALKS = readNpcTalks(file);

/** At most one talk of a pair begins in each of these times, milliseconds. */
export const TALK_SLOT_MS = 70_000;
/** They begin in the first part of it: what follows is long enough to end. */
const BEGIN_MS = 30_000;
/** So many of a hundred times they have something to say. */
const TALKATIVE = 75;

export interface PairTalk {
  talk: NpcTalk;
  /** Shared time of the first word. */
  atMs: number;
  /** Which of the two begins, by the order of their ids. */
  first: 0 | 1;
}
/** What these two talk about in this time, if anything. */
export function pairTalk(
  pair: readonly [string, string],
  trade: NpcTrade,
  sharedMs: number,
  talks: readonly NpcTalk[] = NPC_TALKS,
): PairTalk | undefined {
  const about = talks.filter((talk) => talk.trade === trade),
    slot = Math.floor(sharedMs / TALK_SLOT_MS),
    ask = (question: string) =>
      mix(`${[...pair].sort().join("+")}:${slot}:${question}`);
  if (!about.length || ask("talk") % 100 >= TALKATIVE) return undefined;
  // All of them in turn: none comes twice before the others were said.
  const turn = mix([...pair].sort().join("+")) + slot;
  return {
    talk: about[turn % about.length]!,
    atMs: slot * TALK_SLOT_MS + (ask("when") % BEGIN_MS),
    first: (ask("first") % 2) as 0 | 1,
  };
}
