/** What one player may ask of the server: how often, how much text, and how long an answer gets.
 * The counts live in memory only. No row is written for them. */
import { SenderError } from "spacetimedb/server";
import {
  requestBurst,
  requestsPerSecond,
} from "@sidereal/content/economy-private";
import { economyFactors } from "@sidereal/content/economy-factors";
import { refusalAnswer } from "@sidereal/sim/server-answer";
import { isShipOperator } from "./ship-operator";

type Caller = Parameters<typeof isShipOperator>[0] & {
  timestamp: { microsSinceUnixEpoch: bigint };
  databaseIdentity?: { toHexString(): string };
};
const TOO_MANY = "Too many requests at once. Wait a moment",
  TEXT_MOST = 1_048_576,
  ANSWER_MOST = 2_000,
  /** So many refusals are worded. A client that still goes on gets no more answers. */
  WORDED_REFUSALS = 50,
  PLAYERS_KEPT = 4_096;
interface Allowance {
  left: number;
  atMicros: bigint;
  refused: number;
}
const allowances = new Map<string, Allowance>();

/** False: this call is passed over in silence. */
export function admitCall(ctx: Caller, args: unknown): boolean {
  const who = ctx.sender.toHexString();
  // The world's own steps, and the deployment.
  if (who === ctx.databaseIdentity?.toHexString() || isShipOperator(ctx))
    return true;
  const factors = economyFactors(),
    rate = requestsPerSecond.read(factors),
    most = requestBurst.read(factors),
    now = ctx.timestamp.microsSinceUnixEpoch;
  if (rate > 0) {
    let mine = allowances.get(who);
    if (!mine) {
      if (allowances.size >= PLAYERS_KEPT) allowances.clear();
      allowances.set(who, (mine = { left: most, atMicros: now, refused: 0 }));
    }
    const passed = Number(now - mine.atMicros) / 1e6;
    mine.left = passed < 0 ? most : Math.min(most, mine.left + passed * rate);
    mine.atMicros = now;
    if (mine.left < 1) {
      if (++mine.refused > WORDED_REFUSALS) return false;
      throw new SenderError(TOO_MANY);
    }
    mine.left--;
    if (mine.left >= most / 2) mine.refused = 0;
  }
  if (args && typeof args === "object")
    for (const value of Object.values(args))
      if (typeof value === "string" && value.length > TEXT_MOST)
        throw new SenderError("This request is too long");
  return true;
}

/** A refusal may repeat a word of the request, never a whole page of it. */
export function shortRefusal(error: unknown): unknown {
  return error instanceof SenderError && error.message.length > ANSWER_MOST
    ? new SenderError(error.message.slice(0, ANSWER_MOST) + "…")
    : error;
}

/** Every question to the server (a procedure): the same limits, and whatever goes wrong becomes an
 * answer. Asking may never cost the server its module instance. */
export const answered =
  <C extends Caller, A, R>(run: (ctx: C, args: A) => R, isList: boolean) =>
  (ctx: C, args: A): R => {
    try {
      if (!admitCall(ctx, args)) throw new SenderError(TOO_MANY);
      return run(ctx, args);
    } catch (error) {
      if (!(error instanceof SenderError))
        console.error("A question to the server failed", error);
      const why =
        error instanceof SenderError
          ? (shortRefusal(error) as Error).message
          : "The server could not answer that";
      return (isList ? [] : refusalAnswer(why)) as R;
    }
  };
