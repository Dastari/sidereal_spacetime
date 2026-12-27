import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { activeCharacterIdFor } from "./active-character";
import { canConsume } from "./auth";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Actor = NonNullable<ReturnType<Context["db"]["character"]["id"]["find"]>>;

export const unavailable = "That player is unavailable.";
export const clean = (s: string) =>
  s
    .normalize("NFC")
    .replace(/\s+/gu, " ")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .trim();
export const key = (s: string) => clean(s).toLowerCase();
export const online = (ctx: Context, p: Actor) =>
  p.connected &&
  activeCharacterIdFor(ctx.db, p.owner) === p.id &&
  canConsume(ctx, p.owner);
export const hears = (ctx: Context, recipient: Actor, sender: Actor) =>
  online(ctx, recipient) &&
  !ctx.db.chatWriter.characterId
    .find(recipient.id)
    ?.ignored.includes(key(sender.name));
