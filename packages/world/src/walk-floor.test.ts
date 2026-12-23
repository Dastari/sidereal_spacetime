import { describe, expect, test } from "vitest";
import * as worldModule from "./index";
import { createWorldTestContext } from "./module-test-harness";
import { FED_BASTION_PIN } from "./prefab-ship-pins";
import { turnWalk } from "./walk-floor";

const STEP_M = 4.8 * 0.05;

/** Somebody on their own ship, and a second ship turned by a quarter against it. */
function twoShips() {
  const world = createWorldTestContext();
  world.configureStarterPrefab(FED_BASTION_PIN);
  const other = world.enterPlayer(world.connectDevPlayer("other"), "Other");
  let session = world.connectDevPlayer("walker");
  const { characterId, shipId } = world.enterPlayer(session, "Walker");
  const { harness } = world,
    { db } = harness;
  let sequence = 0n;
  const claim = () =>
    harness.withReducerTx(session.auth, (ctx) =>
      worldModule.claimInputControl(ctx, {}),
    );
  const input = () => db.input.characterId.find(characterId)!;
  const actor = () => db.character.id.find(characterId)!;
  claim();
  world.stepWorldTicks(2);
  harness.withReducerTx(world.operatorAuth, (ctx) => {
    const own = ctx.db.shipWorldMotion.shipId.find(shipId)!,
      motion = ctx.db.shipWorldMotion.shipId.find(other.shipId)!;
    ctx.db.shipWorldMotion.shipId.update({
      ...motion,
      heading: own.heading + Math.PI / 2,
    });
  });
  return {
    db,
    shipId,
    otherShipId: other.shipId,
    input,
    actor,
    say: (floorId: string) =>
      harness.withReducerTx(session.auth, (ctx) =>
        worldModule.setWalkFloor(ctx, { floorId }),
      ),
    /** As if the walker had just come from that floor. */
    cameFrom: (walkFloorId: string) =>
      harness.withReducerTx(world.operatorAuth, (ctx) => {
        ctx.db.input.characterId.update({
          ...ctx.db.input.characterId.find(characterId)!,
          walkFloorId,
        });
      }),
    /** One step with the key for +x held: how far it goes in x and y. */
    step() {
      const { localX, localY } = actor();
      harness.withReducerTx(session.auth, (ctx) =>
        worldModule.setIntent(ctx, {
          sequence: ++sequence,
          throttle: 0,
          turn: 0,
          dx: 1,
          dy: 0,
          sprint: false,
        }),
      );
      world.stepWorldTicks(1);
      return [actor().localX - localX, actor().localY - localY] as const;
    },
    reconnect() {
      world.disconnectPlayer(session);
      session = world.reconnectDevPlayer(session);
      world.enterPlayer(session, "Walker");
      claim();
    },
  };
}
const expectStep = (step: readonly [number, number], x: number, y: number) => {
  expect(step[0]).toBeCloseTo(x, 6);
  expect(step[1]).toBeCloseTo(y, 6);
};

describe("the floor of a walk command (#745)", () => {
  test("a client that says nothing walks as before", () => {
    const f = twoShips();
    expectStep(f.step(), STEP_M, 0);
    expect(f.input().walkFloorId).toBe("");
  });

  test("commands from the floor just left are turned until the client names the new one", () => {
    const f = twoShips();
    f.cameFrom(f.otherShipId);
    // +x on the other ship is +y here.
    expectStep(f.step(), 0, STEP_M);
    f.say(f.shipId);
    expectStep(f.step(), STEP_M, 0);
  });

  test("only the floor under one's feet can be named, and naming it moves nobody", () => {
    const f = twoShips(),
      place = () =>
        JSON.stringify([f.actor().shipId, f.actor().localX, f.actor().localY]),
      before = place();
    for (const floorId of [f.otherShipId, "keystone", ""])
      expect(() => f.say(floorId)).toThrow("Not on that floor");
    expect(f.input().walkFloorId).toBe("");
    f.say(f.shipId);
    expect(f.input().walkFloorId).toBe(f.shipId);
    expect(place()).toBe(before);
  });

  test("a new connection, perhaps an older client, starts without a floor", () => {
    const f = twoShips();
    f.say(f.shipId);
    f.reconnect();
    expect(f.input().walkFloorId).toBe("");
  });

  test("a floor that is no longer in the world turns nothing", () => {
    const f = twoShips();
    const command = { dx: 1, dy: 0, walkFloorId: "gone" };
    expect(turnWalk(f.db as never, f.shipId, command)).toBe(command);
  });
});
