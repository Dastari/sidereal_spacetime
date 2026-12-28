import { expect, test } from "vitest";
import { noteShipDark, noteShipWounds } from "./ship-wounds";

test("a ship without power says so once, keeps its other marks, and a wreck stays a wreck", () => {
  let row: { shipId: string; wounds: string } | undefined,
    writes = 0;
  const save = (next?: typeof row) => {
      writes++;
      row = next;
    },
    db = {
      shipWound: {
        shipId: {
          find: () => row,
          update: save,
          delete: () => save(),
        },
        insert: save,
      },
      constructionInstance: { id: { find: () => undefined } },
      shipComponentDamage: { by_ship: { filter: () => [] } },
      shipVoxelDamage: { by_ship: { filter: () => [] } },
    },
    ctx = { db } as unknown as Parameters<typeof noteShipDark>[0];
  for (let i = 0; i < 3; i++) noteShipDark(ctx, "ship", false);
  expect(writes).toBe(0);
  for (let i = 0; i < 3; i++) noteShipDark(ctx, "ship", true);
  expect(writes).toBe(1);
  expect(row?.wounds).toBe("||o");
  // Its reactor goes while it is dark. The power comes back later, the ship does not.
  noteShipWounds(ctx, "ship", true);
  expect(row?.wounds).toBe("||xo");
  noteShipDark(ctx, "ship", false);
  expect(row?.wounds).toBe("||x");
  // Whole again.
  noteShipWounds(ctx, "ship");
  expect(row).toBeUndefined();
});
