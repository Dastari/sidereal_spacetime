import { expect, it, vi } from "vitest";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { LAB_WEAPONS } from "@sidereal/content/weapons";
import type { DbConnection } from "@sidereal/net";
import { chatInbox } from "./player-chat";

it("keeps unreadable link receipts as text without losing the next valid message", () => {
  const definition = inventoryDefinition("carbine");
  const body = "Brace " + definition.name;
  const skill = { kind: "skill", id: "brace", start: 0, end: 5 };
  const item = {
    kind: "item",
    definitionId: definition.id,
    quantity: 1,
    start: 6,
    end: body.length,
    roll: {
      quality: "epic",
      itemLevel: 18,
      points: { damage: 16 },
      makerName: "",
    },
  };
  const broken = [
    "not JSON",
    "null",
    "{}",
    "[null]",
    ...[
      [{ ...skill, kind: "quest" }],
      [{ ...skill, id: "future" }],
      [item, skill],
      [skill, skill],
      [{ ...skill, start: -1 }],
      [{ ...skill, end: 0 }],
      [{ ...item, end: body.length + 1 }],
      [{ ...item, definitionId: undefined }],
      [{ ...item, definitionId: "future" }],
      [{ ...item, pin: ["2", "1"] }],
      ...[{ quality: "mythic" }, { effects: ["future"] }, { points: null }].map(
        (patch) => [{ ...item, roll: { ...item.roll, ...patch } }],
      ),
    ].map((entries) => JSON.stringify(entries)),
  ];
  const receipts = [...broken, JSON.stringify([skill, item])].map(
    (linksJson, id) => ({ id: String(id), linksJson }),
  );
  const rows = receipts.map(({ id }) => ({ id, body, sentMicros: 1n }));
  const table = (data: unknown[]) => ({
    iter: vi.fn(() => data),
    onInsert: vi.fn(),
    onDelete: vi.fn(),
  });
  const db = { ownChat: table(rows), ownChatLinks: table(receipts) };
  const connection = { db } as unknown as DbConnection;
  const inbox = chatInbox();
  inbox.attach(connection, vi.fn());
  const result = inbox.read(connection);
  expect(result.slice(0, -1)).toEqual(rows.slice(0, -1));
  expect(result.at(-1)?.links).toMatchObject([
    skill,
    { definition, roll: item.roll, weapon: { damage: expect.any(Number) } },
  ]);
  const gun = result.at(-1)?.links?.[1];
  expect(gun?.kind === "item" && gun.weapon?.damage).toBeGreaterThan(
    LAB_WEAPONS.carbine!.damage,
  );
  expect(inbox.read(connection)).toBe(result);
  expect(db.ownChatLinks.iter).toHaveBeenCalledTimes(1);
});
