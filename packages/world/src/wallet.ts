/**
 * The one place that changes money (#716). Every change of a balance leaves a record in the same
 * transaction. This module stays low, so that every path that takes or pays money may import it.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import {
  CREDITS,
  CURRENCIES,
  currencyInfo,
  type Currency,
} from "@sidereal/content/currencies";
import { activeCharacterFor } from "./active-character";
import {
  archiveJson,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Db = Pick<ReadContext["db"], "characterWallet" | "characterCurrency">;

const keyOf = (characterId: string, currency: string) =>
  JSON.stringify([characterId, currency]);
const changeKey = (characterId: string, currency: string, revision: bigint) =>
  JSON.stringify([characterId, currency, revision.toString()]);

/** What a character has, and has earned in all. Credits do not count what was earned. */
export function moneyOf(db: Db, characterId: string, currency: Currency) {
  if (currency === CREDITS) {
    const row = db.characterWallet.characterId.find(characterId);
    return {
      balance: row?.credits ?? 0n,
      earned: 0n,
      revision: row?.revision ?? 0n,
    };
  }
  const row = db.characterCurrency.id.find(keyOf(characterId, currency));
  return {
    balance: row?.balance ?? 0n,
    earned: row?.earned ?? 0n,
    revision: row?.revision ?? 0n,
  };
}

export interface MoneyChange {
  currency: Currency;
  delta: bigint;
  /** Why, in a few plain words joined by hyphens. The owner of the wallet can read it. */
  reason: string;
  operationId: string;
  /** Item, job or ship it was for. */
  ref?: string;
  /** Counts this much as earned, for pay that the limit cut short. */
  earned?: bigint;
}
export function changeMoney(
  ctx: Context,
  character: { id: string; owner: Context["sender"] },
  change: MoneyChange,
) {
  const { currency, delta } = change;
  const old = moneyOf(ctx.db, character.id, currency);
  const balance = old.balance + delta;
  if (balance < 0n)
    throw new SenderError(
      `Not enough ${currency === CREDITS ? "credits" : currencyInfo(currency)!.unit}`,
    );
  const { limit } = currencyInfo(currency)!;
  if (limit !== undefined && delta > 0n && balance > BigInt(limit))
    throw new SenderError("Your wallet cannot hold that many");
  if (balance >= 1n << 64n) throw new SenderError("Wallet credit overflow");
  const revision = old.revision + 1n,
    updatedMicros = ctx.timestamp.microsSinceUnixEpoch;
  if (currency === CREDITS) {
    const wallet = ctx.db.characterWallet.characterId.find(character.id);
    const row = {
      characterId: character.id,
      owner: wallet?.owner ?? character.owner,
      credits: balance,
      revision,
      updatedMicros,
    };
    if (wallet) ctx.db.characterWallet.characterId.update(row);
    else ctx.db.characterWallet.insert(row);
  } else {
    const id = keyOf(character.id, currency);
    const row = {
      id,
      characterId: character.id,
      currency,
      balance,
      earned: old.earned + (change.earned ?? (delta > 0n ? delta : 0n)),
      revision,
      updatedMicros,
    };
    if (ctx.db.characterCurrency.id.find(id))
      ctx.db.characterCurrency.id.update(row);
    else ctx.db.characterCurrency.insert(row);
  }
  ctx.db.currencyChange.insert({
    id: changeKey(character.id, currency, revision),
    characterId: character.id,
    currency,
    delta,
    balance,
    reason: change.reason,
    ref: change.ref ?? "",
    operationId: change.operationId,
    createdMicros: updatedMicros,
  });
  return { balance, revision };
}

/** Money for tests and repairs. Never open to players or station staff. */
export function operatorGrantCurrency(
  ctx: Context,
  args: {
    operationId: string;
    characterId: string;
    currency: string;
    amount: bigint;
  },
) {
  requireShipOperator(ctx);
  const kind = "grant-currency",
    request = archiveJson({ ...args, amount: args.amount.toString() });
  if (priorOperation(ctx.db, ctx.sender, args.operationId, kind, request))
    return;
  const character = ctx.db.character.id.find(args.characterId),
    info = currencyInfo(args.currency);
  if (!character || !info || args.amount <= 0n)
    throw new SenderError("Unknown character, currency or amount");
  changeMoney(ctx, character, {
    currency: info.id,
    delta: args.amount,
    reason: "grant",
    operationId: args.operationId,
  });
  ctx.db.shipOperatorOperation.insert({
    kind,
    principal: ctx.sender,
    operationId: args.operationId,
    request,
    summaryJson: request,
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

function ownCharacter(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  return actor?.connected && actor.owner.isEqual(ctx.sender)
    ? actor
    : undefined;
}
export function ownCurrencies(ctx: ReadContext) {
  const actor = ownCharacter(ctx);
  return actor
    ? [...ctx.db.characterCurrency.by_character.filter(actor.id)].map(
        ({ currency, balance, earned }) => ({ currency, balance, earned }),
      )
    : [];
}
/** Changes a player sees in the wallet, newest first. */
export const LATEST_CHANGES = 8;
export function ownCurrencyChanges(ctx: ReadContext) {
  const actor = ownCharacter(ctx);
  if (!actor) return [];
  // The number of a change is the revision of its balance, so the newest are found without
  // reading the whole record.
  return CURRENCIES.flatMap(({ id: currency }) => {
    const { revision } = moneyOf(ctx.db, actor.id, currency);
    const rows = [];
    for (let n = revision; n > 0n && revision - n < LATEST_CHANGES; n--) {
      const row = ctx.db.currencyChange.id.find(
        changeKey(actor.id, currency, n),
      );
      // Before this record began there were changes without one.
      if (!row) break;
      rows.push(row);
    }
    return rows;
  })
    .sort((a, b) => Number(b.createdMicros - a.createdMicros))
    .slice(0, LATEST_CHANGES)
    .map(({ id, currency, delta, reason, createdMicros }) => ({
      id,
      currency,
      delta,
      reason,
      createdMicros,
    }));
}
