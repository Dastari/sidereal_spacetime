import { expect, test } from "vitest";
import * as world from "./index";
import { createWorldTestContext } from "./module-test-harness";
import { saveShipMotion } from "./ship-place";
import { shipMotionOf } from "./ship-motion";

test("radio reaches 5 km, never backfills, and stops at the range boundary", () => {
  const w = createWorldTestContext();
  w.configureStarterPrefab();
  const a = w.connectDevPlayer("radio-a"),
    b = w.connectDevPlayer("radio-b");
  const from = w.enterPlayer(a, "Alpha"),
    to = w.enterPlayer(b, "Beta");
  const { db } = w.harness;
  const radio = (body: string) => {
    w.advanceMicros(501000n);
    w.harness.withReducerTx(a.auth, (ctx) =>
      world.sendChat(ctx, { channel: "radio", body, replyTo: "", target: "" }),
    );
  };
  const move = (distance: number) =>
    w.harness.withReducerTx(w.operatorAuth, (ctx) => {
      const own = shipMotionOf(ctx.db, from.shipId)!;
      saveShipMotion(ctx.db, {
        ...shipMotionOf(ctx.db, to.shipId)!,
        x: own.x + distance,
        y: own.y,
      });
    });
  move(5001);
  radio("before");
  move(5000);
  radio("here");
  move(5001);
  radio("outside");
  expect(
    [...db.chatLine.by_reader.filter(to.characterId)].map((line) => line.body),
  ).toEqual(["here"]);
});
