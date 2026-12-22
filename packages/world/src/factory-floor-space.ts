/** Where production lines stand (#565). Apart from the rest, so that walking
 * does not depend on how machines work. */
import type { InferSchema, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import type { DeckObstacle } from "@sidereal/sim/construction-collision";
import type { FactoryLayout } from "@sidereal/sim/conveyor-layout";
import { lineObstacles } from "@sidereal/sim/factory-line-designs";

/** A line does not survive a change of the ship around it yet (#565). */
export const LINE_ABOARD =
  "a production line is aboard: take the goods out of its crates, then take the line away";

type Db = ViewCtx<InferSchema<typeof world>>["db"];
/** Parsed once per text: walking asks for the same few layouts at each step. */
const layouts = new Map<
  string,
  { layout: FactoryLayout; obstacles: Map<string, DeckObstacle[]> }
>();
export function layoutOf(json: string) {
  let known = layouts.get(json);
  if (!known) {
    if (layouts.size > 256) layouts.clear();
    layouts.set(
      json,
      (known = { layout: JSON.parse(json), obstacles: new Map() }),
    );
  }
  return known;
}
/** The floor that lines take up on a deck, for walking. */
export function factoryObstacles(
  ctx: { db: Partial<Pick<Db, "factoryLine">> },
  instanceId: string,
  deckId: string,
): DeckObstacle[] {
  const out: DeckObstacle[] = [];
  for (const line of ctx.db.factoryLine?.by_instance.filter(instanceId) ?? []) {
    if (line.deckId !== deckId) continue;
    const { layout, obstacles } = layoutOf(line.layoutJson);
    let own = obstacles.get(line.id);
    if (!own)
      obstacles.set(
        line.id,
        (own = lineObstacles(line.id, layout, [line.x, line.y])),
      );
    out.push(...own);
  }
  return out;
}
