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

test("delivery evicts the oldest stored lines of that reader only", () => {
  const w = createWorldTestContext();
  w.configureStarterPrefab();
  const a = w.connectDevPlayer("busy-mailbox");
  const { characterId } = w.enterPlayer(a, "Alpha");
  w.harness.withReducerTx(a.auth, (ctx) => {
    // Simulate an existing mailbox over the limit, in reverse delivery order.
    for (let i = 201; i >= 0; i--)
      ctx.db.chatLine.insert({
        id: String(i),
        reader: i ? characterId : "other",
        peer: characterId,
        expires: ctx.timestamp.microsSinceUnixEpoch + BigInt(i + 1),
        channel: "system",
        name: "",
        own: true,
        body: String(i),
        speaker: "",
      });
    world.sendChat(ctx, {
      channel: "ship",
      body: "new",
      target: "",
      replyTo: "",
    });
  });
  const lines = w.harness.db.chatLine;
  const kept = [...lines.by_reader.filter(characterId)];
  expect(kept).toHaveLength(200);
  expect(kept.map((l) => l.body)).toEqual(
    expect.arrayContaining(["3", "201", "new"]),
  );
  expect(lines.id.find("1")).toBeNull();
  expect(lines.id.find("2")).toBeNull();
  expect(lines.id.find("0")?.reader).toBe("other");
});
