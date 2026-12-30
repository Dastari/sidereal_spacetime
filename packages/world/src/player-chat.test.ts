import { inventoryDefinition } from "@sidereal/content/inventory";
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
  // Seed a real solved ship power state before testing exterior radio.
  w.stepWorldTicks(2);
  const { db } = w.harness;
  const radio = (body: string) => {
    w.stepWorldTicks(11);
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
        linksJson: "",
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

test("only catalogue skills and held items become links, counted by delivered code points", () => {
  const w = createWorldTestContext();
  w.configureStarterPrefab();
  const a = w.connectDevPlayer("links-a"),
    b = w.connectDevPlayer("links-b");
  const first = w.enterPlayer(a, "Alpha"),
    second = w.enterPlayer(b, "Beta");
  const { db } = w.harness;
  const bag = (id: string) =>
    [...db.inventoryItem.by_character.filter(id)].find(
      (i) => i.definitionId === "carbine",
    )!;
  const held = bag(first.characterId),
    foreign = bag(second.characterId);
  const send = (body: string) => {
    w.advanceMicros(501000n);
    w.harness.withReducerTx(a.auth, (ctx) =>
      world.sendChat(ctx, { body, channel: "ship", replyTo: "", target: "" }),
    );
    return [...db.chatLine.by_reader.filter(first.characterId)].sort((a, b) =>
      Number(b.expires - a.expires),
    )[0]!;
  };
  const plain = `{item:${foreign.id}} {place:hidden} {person:hidden} {skill:unknown} {skill:brace|fake} {{skill:brace}} {item:${held.id}|Legendary}`;
  expect(send(plain)).toMatchObject({ body: plain, linksJson: "" });
  const line = send(`See\n{skill:brace} and {item:${held.id}}`);
  const links = JSON.parse(line.linksJson);
  expect(links).toMatchObject([
    { kind: "skill", id: "brace", start: 4, end: 9 },
    {
      kind: "item",
      definitionId: held.definitionId,
      quantity: held.quantity,
    },
  ]);
  expect(line.body).toBe(
    "See Brace and " + inventoryDefinition(held.definitionId).name,
  );
  expect(line.linksJson).not.toContain(held.id);
  expect(links[1]).not.toHaveProperty("definition");
  expect(links[1]).not.toHaveProperty("weapon");
  expect(send("{skill:brace}".repeat(9))).toMatchObject({
    channel: "system",
    linksJson: "",
  });
  expect(send("🚀".repeat(235) + "{skill:brace}").body).toBe(
    "🚀".repeat(235) + "Brace",
  );
  expect(send("🚀".repeat(236) + "{skill:brace}")).toMatchObject({
    channel: "system",
    linksJson: "",
  });
});
