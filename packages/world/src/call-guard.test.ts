import { expect, test, vi } from "vitest";
import { SenderError } from "spacetimedb/server";
import { readServerAnswer, SERVER_FAULT } from "@sidereal/sim/server-answer";
import { admitCall, answered, refusalOf } from "./call-guard";
import { createWorldTestContext } from "./module-test-harness";
import * as world from "./index";
import { DEFAULT_SHIP_OPERATOR } from "./ship-operator";

const caller = (who: string, seconds: number) =>
  ({
    sender: { toHexString: () => who },
    timestamp: { microsSinceUnixEpoch: BigInt(seconds * 1e6) },
  }) as Parameters<typeof admitCall>[0];
const ask = (who: string, seconds: number, times: number) => {
  let served = 0,
    worded = 0;
  for (let i = 0; i < times; i++)
    try {
      if (admitCall(caller(who, seconds), {})) served++;
    } catch {
      worded++;
    }
  return { served, worded };
};

test("a flood from one player is held back, and nobody else notices", () => {
  expect(ask("flood", 10, 1_000)).toEqual({ served: 400, worded: 50 });
  expect(ask("other", 10, 100)).toEqual({ served: 100, worded: 0 });
  // The flood goes on: only what one player may ask is served.
  expect(ask("flood", 11, 1_000)).toEqual({ served: 100, worded: 0 });
  // A calm player is served and answered again.
  expect(ask("flood", 60, 401)).toEqual({ served: 400, worded: 1 });
  expect(ask(DEFAULT_SHIP_OPERATOR, 60, 5_000).served).toBe(5_000);
});

test("neither a request nor a refusal is a book", () => {
  expect(() =>
    admitCall(caller("long", 1), { name: "x".repeat(2_000_000) }),
  ).toThrow("too long");
  const refusal = new SenderError(`Unknown plan: ${"x".repeat(5_000)}`);
  expect(refusalOf(refusal).message.length).toBeLessThan(2_010);
});

test("a question that goes wrong is answered, never thrown", () => {
  const refuses = () => {
      throw new SenderError("There is no shop here");
    },
    breaks = () => {
      throw new TypeError("inside");
    };
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(() =>
    readServerAnswer(answered(refuses, false)(caller("q", 1), {})),
  ).toThrow("There is no shop here");
  expect(answered(breaks, false)(caller("q", 1), {})).not.toContain("inside");
  expect(log).toHaveBeenCalledOnce();
  log.mockRestore();
  expect(answered(refuses, true)(caller("q", 1), {})).toEqual([]);
  // Questions are counted like requests.
  const ask = answered(() => "yes", false);
  const answers = Array.from({ length: 500 }, () => ask(caller("r", 1), {}));
  expect(answers.filter((a) => a === "yes")).toHaveLength(400);
});

test("no question of the module throws at a stranger", () => {
  const w = createWorldTestContext(),
    stranger = w.harness.procedureContext(w.connectDevPlayer("stranger").auth);
  const refused = [
    world.shipsAtCounter(stranger, {}),
    world.operatorNewestPlan(stranger, { shipId: "x" }),
    world.shopDelivery(stranger, {
      bulk: false,
      shopId: "x",
      definitionId: "x",
      quantity: 1,
    }),
  ];
  for (const answer of refused)
    expect(() => readServerAnswer(answer)).toThrow();
});

test("a mistake of the server is a refusal for a player, not for the world itself", () => {
  const w = createWorldTestContext();
  w.configureStarterPrefab();
  const player = w.connectDevPlayer("mistake"),
    { characterId } = w.enterPlayer(player, "Mistake");
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  // Their ship is not theirs any more: the kit cannot be settled there.
  const claim = () =>
    w.harness.withReducerTx(player.auth, (ctx) => {
      const { shipId } = ctx.db.character.id.find(characterId)!;
      const access = ctx.db.gameShipAccess.shipId.find(shipId)!;
      ctx.db.gameShipAccess.shipId.update({
        ...access,
        characterId: "somebody else",
      });
      world.claimStarterKit(ctx, {});
    });
  expect(claim).toThrow(SERVER_FAULT);
  expect(claim).toThrow(SenderError);
  log.mockRestore();
});
