/**
 * Research at a station (#465, wiki `Design/Features/Proposed/RPG Research and Blueprints`, the
 * smallest version). Somebody takes a spare piece of a soldiers' armour set apart, waits, and
 * can make every piece of that set from then on. Unique and legendary things have no blueprint.
 */
import type { Bill } from "./industry-core";
import { inventoryDefinition } from "./inventory";
import { QUALITY_BUDGET, type ItemStat } from "./item-rolls";
import { rollModel } from "./roll-models";

/** The desk in the furniture of a station, and the room it stands in. */
export const RESEARCH_ROOM = "library";
export const RESEARCH_DESK = "library/desk.office-1";
export const RESEARCH_LEVEL = 10;
/** The rate of a public station lab. */
export const STUDY_MICROS = 2n * 3_600_000_000n;
export const MAKE_MICROS = 10n * 60_000_000n;
/** Station goods are middle grade: they carry no higher item level than this. */
export const MADE_LEVEL_MOST = 30;
/** What a finished study counts toward the next hull plan (`researchData` in hull-plans.ts). */
export const STUDY_RESEARCH_DATA = 20;
/** Used up beside the spare piece. */
export const STUDY_BILL: Bill = {
  "alloy-sheet": 2,
  "pressure-seal": 2,
  wire: 2,
};

const PIECES = {
  helmet: { "alloy-sheet": 2, "pressure-seal": 2, wire: 1 },
  chest: { "alloy-sheet": 6, "metal-frame": 2, "pressure-seal": 2 },
  shoulders: { "alloy-sheet": 3, "metal-frame": 1 },
  gloves: { "alloy-sheet": 1, "pressure-seal": 2 },
  belt: { "alloy-sheet": 1, "metal-frame": 1 },
  legs: { "alloy-sheet": 4, "metal-frame": 1, "pressure-seal": 1 },
  boots: { "alloy-sheet": 2, "pressure-seal": 2 },
  back: { "alloy-sheet": 3, "metal-frame": 2, wire: 1 },
} satisfies Record<string, Bill>;
type Slot = keyof typeof PIECES;
const SLOTS = Object.keys(PIECES) as Slot[];

export interface Blueprint {
  readonly id: string;
  readonly name: string;
  readonly pieces: readonly {
    readonly definitionId: string;
    readonly bill: Bill;
  }[];
}
/** The five field sets of soldiers. The named sets of single people stay finds. */
export const BLUEPRINTS: readonly Blueprint[] = (
  [
    ["ridgeline", "Ridgeline"],
    ["standfast", "Standfast"],
    ["goldenhour", "Golden Hour"],
    ["alertfive", "Alert Five"],
    ["rallypoint", "Rally Point"],
  ] as const
).map(([id, name]) => ({
  id,
  name,
  pieces: SLOTS.map((slot) => ({
    definitionId: `wardrobe-epic-${id}-${slot}`,
    bill: PIECES[slot],
  })),
}));
const byId = new Map(BLUEPRINTS.map((b) => [b.id, b]));
const byPiece = new Map(
  BLUEPRINTS.flatMap((b) => b.pieces.map((p) => [p.definitionId, b] as const)),
);
export const blueprint = (id: string) => byId.get(id);
/** The blueprint that makes this thing. */
export const blueprintOf = (definitionId: string) => byPiece.get(definitionId);
export const pieceBill = (definitionId: string) =>
  blueprintOf(definitionId)?.pieces.find((p) => p.definitionId === definitionId)
    ?.bill;
/** Custom Order: how much more material it takes, and how many stats somebody names. The first ones
 * go in, as many as the quality of the piece has room for. */
export const ORDER_BILL = 2;
export const orderedStats = (definitionId: string) =>
  rollModel(definitionId)?.pool ?? [];
export const orderLength = (definitionId: string) =>
  Math.min(
    ...[
      orderedStats(definitionId).length,
      Math.max(...Object.values(QUALITY_BUDGET).map((q) => q.lines)),
    ],
  );
/** The list is complete, and this model can have all of it. */
export function isOrder(
  definitionId: string,
  stats: readonly string[],
): stats is readonly ItemStat[] {
  const can: readonly string[] = orderedStats(definitionId);
  return (
    stats.length === orderLength(definitionId) &&
    new Set(stats).size === stats.length &&
    stats.every((s) => can.includes(s))
  );
}
export const orderBill = (bill: Bill): Bill =>
  Object.fromEntries(
    Object.entries(bill).map(([id, n]) => [id, n * ORDER_BILL]),
  );
/** A piece that can be taken apart. A backpack may have things in it. */
export const canStudy = (definitionId: string) =>
  !!blueprintOf(definitionId) && !definitionId.endsWith("-back");
/** The level a new piece gets from who makes it. */
export const madeLevel = (level: number) =>
  Math.max(1, Math.min(MADE_LEVEL_MOST, level));
/** The same for one set. Its weight has a lowest level, so a piece can be above its maker. */
export const setLevel = (b: Blueprint, level: number) =>
  Math.max(
    madeLevel(level),
    ...b.pieces.map((p) => rollModel(p.definitionId)?.firstLevel ?? 1),
  );
/** "4 alloy sheets, 1 wiring": what a bill asks for, by name. */
export const billNames = (bill: Bill) =>
  Object.entries(bill).map(([id, units]) => ({
    id,
    units,
    name: inventoryDefinition(id).name,
  }));
