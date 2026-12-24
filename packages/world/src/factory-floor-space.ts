/** Where production lines stand (#565). Apart from the rest, so that walking
 * does not depend on how machines work. */
import type { InferSchema, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import type { DeckObstacle } from "@sidereal/sim/construction-collision";
import type { FactoryLayout } from "@sidereal/sim/conveyor-layout";
import {
  lineBeamObjects,
  lineObstacles,
} from "@sidereal/sim/factory-line-designs";
import type { BeamObject } from "@sidereal/sim/prefab-beam";

/** A line does not survive a change of the ship around it yet (#565). */
export const LINE_ABOARD =
  "a production line is aboard: take the goods out of its crates, then take the line away";

type Db = ViewCtx<InferSchema<typeof world>>["db"];
/** Parsed once per text: walking asks for the same few layouts at each step. */
const layouts = new Map<
  string,
  {
    layout: FactoryLayout;
    obstacles: Map<string, DeckObstacle[]>;
    cover: Map<string, BeamObject[]>;
  }
>();
export function layoutOf(json: string) {
  let known = layouts.get(json);
  if (!known) {
    if (layouts.size > 256) layouts.clear();
    layouts.set(
      json,
      (known = {
        layout: JSON.parse(json),
        obstacles: new Map(),
        cover: new Map(),
      }),
    );
  }
  return known;
}
/** One list for all lines on a deck, or on the whole ship without a deck. */
function onDeck<T>(
  ctx: { db: Partial<Pick<Db, "factoryLine">> },
  instanceId: string,
  deckId: string | undefined,
  keptIn: (known: ReturnType<typeof layoutOf>) => Map<string, T[]>,
  make: (id: string, layout: FactoryLayout, at: [number, number]) => T[],
): T[] {
  const out: T[] = [];
  for (const line of ctx.db.factoryLine?.by_instance.filter(instanceId) ?? []) {
    if (deckId !== undefined && line.deckId !== deckId) continue;
    const known = layoutOf(line.layoutJson),
      kept = keptIn(known);
    let own = kept.get(line.id);
    if (!own)
      kept.set(line.id, (own = make(line.id, known.layout, [line.x, line.y])));
    out.push(...own);
  }
  return out;
}
type Ask = Parameters<typeof onDeck>;
/** The floor that lines take up on a deck, for walking. */
export const factoryObstacles = (ctx: Ask[0], id: Ask[1], deckId: string) =>
  onDeck(ctx, id, deckId, (known) => known.obstacles, lineObstacles);
/** What of the lines on a deck stops a shot. */
export const factoryCover = (ctx: Ask[0], id: Ask[1], deckId: Ask[2]) =>
  onDeck(ctx, id, deckId, (known) => known.cover, lineBeamObjects);
