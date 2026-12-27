import { expect, test } from "vitest";
import * as worldModule from "./index";
import { createWorldTestContext } from "./module-test-harness";

test("names carry no signs that do not show", () => {
  const world = createWorldTestContext(),
    { db } = world.harness;
  world.configureStarterPrefab();
  const session = world.connectDevPlayer("A\u202e\u200bda \n Lo\u0000ve"),
    { characterId, shipId } = world.enterPlayer(
      session,
      "A\u202e\u200bda \n Lo\u0000ve",
    );
  expect(db.character.id.find(characterId)!.name).toBe("Ada Love");
  const rename = (name: string) =>
    world.harness.withReducerTx(session.auth, (ctx) =>
      worldModule.renameShip(ctx, {
        ...{ shipId, name, operationId: "rename-plain" },
        expectedRevision: ctx.db.ship.id.find(shipId)!.revision,
      }),
    );
  expect(() => rename("\u200b\u200b\u200b")).toThrow("Invalid edit");
  rename("Good\u2066 Hope");
  expect(db.ship.id.find(shipId)!.name).toBe("Good Hope");
});
