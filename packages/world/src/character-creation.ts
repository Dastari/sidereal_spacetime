import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import { validateAppearanceJson } from "@sidereal/sim/appearance";
import {
  CHARACTER_APPEARANCE_COLORS,
  CHARACTER_APPEARANCE_ENUMS,
} from "@sidereal/content/appearance";
import { setCharacterAppearance } from "./appearance";
import { onboardNewCharacter } from "./ship-policy";

type Context = ReducerCtx<InferSchema<typeof world>>;

const OPERATION_ID_RE = /^[a-zA-Z0-9:_-]{1,80}$/;

/** Atomically onboard a fresh account with its initial cosmetic appearance.
 * Existing characters are never overwritten on replay or concurrent entry:
 * only an exact replay of the creating operationId returns as a no-op. */
export function createCrewCharacter(
  ctx: Context,
  args: { name: string; appearanceJson: string; operationId: string },
) {
  if (!OPERATION_ID_RE.test(args.operationId))
    throw new SenderError("Invalid appearance operation ID");
  const clean = args.name.trim();
  if (clean.length < 2 || clean.length > 40)
    throw new SenderError("Use a character name between 2 and 40 characters");
  let appearanceJson: string;
  try {
    appearanceJson = validateAppearanceJson(
      args.appearanceJson,
      CHARACTER_APPEARANCE_ENUMS,
      CHARACTER_APPEARANCE_COLORS,
    );
  } catch (error) {
    throw new SenderError(
      error instanceof Error ? error.message : "Invalid appearance",
    );
  }

  const existing = [...ctx.db.character.by_owner.filter(ctx.sender)][0];
  if (existing) {
    const receipt = ctx.db.characterCreationReceipt.characterId.find(
      existing.id,
    );
    if (receipt && receipt.operationId === args.operationId) {
      if (receipt.name === clean && receipt.appearanceJson === appearanceJson) {
        return;
      }
      throw new SenderError("Operation ID reused with a different request");
    }
    throw new SenderError("Account already has a character");
  }

  const characterId = onboardNewCharacter(ctx, clean);
  setCharacterAppearance(ctx, {
    appearanceJson,
    expectedRevision: 0n,
    operationId: args.operationId,
  });
  ctx.db.characterCreationReceipt.insert({
    characterId,
    operationId: args.operationId,
    name: clean,
    appearanceJson,
  });
}
