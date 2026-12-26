/**
 * Money for a person, or away from them, in developer mode (#876). It goes through the one money
 * function of the server and into the record of the wallet. A step of `developer-live.ts`, which tries
 * it out first, writes it down and takes it back.
 */
import { SenderError } from "spacetimedb/server";
import { currencyInfo } from "@sidereal/content/currencies";
import type { DeveloperChange } from "@sidereal/sim/developer-change";
import type { Context } from "./developer-drafts";
import { changeMoney } from "./wallet";

interface Notes {
  readonly ctx: Context;
  readonly operationId: string;
  readonly lines: string[];
  readonly warnings: string[];
  readonly basis: unknown[];
}
type Change = Extract<DeveloperChange, { do: "money" }>;
export interface MoneyEffect {
  readonly did: "money";
  readonly id: string;
  readonly currency: string;
  /** What came. Less than nothing: what went. */
  readonly amount: number;
}
export function giveMoney(
  w: Notes,
  { id, currency, amount }: Omit<Change, "do">,
): MoneyEffect {
  const { ctx } = w,
    person = ctx.db.character.id.find(id),
    info = currencyInfo(currency);
  if (!person) throw new SenderError("Only players have a wallet");
  if (!info) throw new SenderError("There is no such money");
  const { balance } = changeMoney(ctx, person, {
      currency: info.id,
      delta: BigInt(amount),
      reason: "developer",
      operationId: w.operationId,
      // Goods that somebody has to earn stay closed.
      earned: 0n,
    }),
    many = `${Math.abs(amount)} ${info.name.toLowerCase()}`;
  w.lines.push(
    amount > 0
      ? `${person.name} gets ${many} and has ${balance} then`
      : `${person.name} loses ${many} and has ${balance} then`,
  );
  if (amount > 0)
    w.warnings.push(`${many} come from nowhere: nobody earned them`);
  // Not how much they have: they may earn or spend while the question is open.
  w.basis.push(id, currency, amount);
  return { did: "money", id, currency, amount };
}
