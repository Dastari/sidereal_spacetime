/** Who may fit which technology of ship parts. The rules are in `@sidereal/content/technology`. */
import { SenderError } from "spacetimedb/server";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import {
  OPEN_TECHNOLOGY,
  technologyRefusal,
} from "@sidereal/content/technology";
import { skillProgress } from "@sidereal/sim/progression";
import { characterLevel } from "./item-gear";

type Context = Parameters<typeof characterLevel>[0];
const partsOf = (ship: ShipPrefabDocumentV1 | undefined) =>
  ship?.mounts.map((m) => m.component) ?? [];

/** Without `before` the ship is new, and every part in it goes in. */
export function assertTechnologyAllowed(
  ctx: Context,
  characterId: string,
  before: ShipPrefabDocumentV1 | undefined,
  after: ShipPrefabDocumentV1,
) {
  const skills = ctx.db.characterSkill?.by_character.filter(characterId) ?? [],
    engineering = [...skills].find((s) => s.skill === "engineering"),
    refusal = technologyRefusal(
      { before: partsOf(before), after: partsOf(after) },
      {
        level: characterLevel(ctx, characterId),
        engineeringRank: skillProgress(Number(engineering?.experience ?? 0n))
          .rank,
      },
      OPEN_TECHNOLOGY,
    );
  if (refusal) throw new SenderError(refusal);
}
