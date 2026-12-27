import type { BackgroundChoice } from "@sidereal/content/backgrounds";
import { checkStart, startBackground } from "./character-background";
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import { clean as plainText } from "./plain-text";
import { MAX_CHARACTERS_PER_ACCOUNT } from "./active-character";
import {
  playerAppearanceJson,
  requireGearPaint,
  setCharacterAppearance,
} from "./appearance";
import {
  detachOtherOwnedCharacters,
  upsertActiveCharacterSession,
} from "./character-selection";
import { onboardNewCharacter } from "./ship-policy";

type Context = ReducerCtx<InferSchema<typeof world>>;

const OPERATION_ID_RE = /^[a-zA-Z0-9:_-]{1,80}$/;

/** Atomically create a new crew character on the caller's account (up to
 * `MAX_CHARACTERS_PER_ACCOUNT`) with its initial cosmetic appearance and select it.
 * Existing characters are never overwritten on replay or concurrent entry:
 * only an exact replay of a creating operationId returns as a no-op. */
export function createCrewCharacter(
  ctx: Context,
  args: { name: string; appearanceJson: string; operationId: string },
  choice?: BackgroundChoice,
) {
  if (!OPERATION_ID_RE.test(args.operationId))
    throw new SenderError("Invalid appearance operation ID");
  const clean = plainText(args.name);
  if (clean.length < 2 || clean.length > 40)
    throw new SenderError("Use a character name between 2 and 40 characters");
  const appearanceJson = playerAppearanceJson(args.appearanceJson);

  const owned = [...ctx.db.character.by_owner.filter(ctx.sender)];
  for (const existing of owned) {
    const receipt = ctx.db.characterCreationReceipt.characterId.find(
      existing.id,
    );
    if (receipt && receipt.operationId === args.operationId) {
      const prior = ctx.db.characterBackground.characterId.find(existing.id);
      const sameChoice = choice
        ? prior?.story === choice.story &&
          prior.faction === choice.faction &&
          prior.perk === choice.perk &&
          prior.offer === choice.offer
        : !prior?.perk;
      if (
        sameChoice &&
        receipt.name === clean &&
        receipt.appearanceJson === appearanceJson
      ) {
        return;
      }
      throw new SenderError("Operation ID reused with a different request");
    }
  }

  const starterPort = choice ? checkStart(ctx, choice) : undefined;
  requireGearPaint(appearanceJson);
  if (owned.length >= MAX_CHARACTERS_PER_ACCOUNT) {
    throw new SenderError("Maximum character slots reached");
  }

  const normalizedName = clean.toLowerCase();
  if (owned.some((c) => c.name.trim().toLowerCase() === normalizedName)) {
    throw new SenderError("Account already has a character with that name");
  }

  if (owned.length > 0) {
    detachOtherOwnedCharacters(ctx);
  }

  const characterId = onboardNewCharacter(ctx, clean, {
    allowAdditional: true,
    starterPort,
  });
  upsertActiveCharacterSession(ctx, ctx.sender, characterId);
  setCharacterAppearance(ctx, {
    appearanceJson,
    expectedRevision: 0n,
    operationId: args.operationId,
  });
  if (choice)
    startBackground(
      ctx,
      characterId,
      args.operationId,
      choice,
      starterPort === "nelcynda",
    );
  ctx.db.characterCreationReceipt.insert({
    characterId,
    operationId: args.operationId,
    name: clean,
    appearanceJson,
  });
}
