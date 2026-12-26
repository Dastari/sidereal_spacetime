import { LEVELS } from "@sidereal/content/progression";
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import { levelProgress } from "@sidereal/sim/progression";
import type world from "./index";

type Context = Pick<ReducerCtx<InferSchema<typeof world>>, "db">;

/** The highest level aboard. Undefined for a ship with nobody aboard. */
export function levelAboard({ db }: Context, shipId: string) {
  let most = -1;
  for (const { id } of db.character.by_ship.filter(shipId))
    most = Math.max(
      most,
      Number(db.characterProgress?.characterId.find(id)?.experience ?? 0n),
    );
  return most < 0 ? undefined : levelProgress(most, LEVELS).level;
}
