import { expect, test } from "vitest";
import { readDeveloperAnswer } from "@sidereal/sim/developer-rights";
import type {
  DeveloperChange,
  DeveloperPlan,
} from "@sidereal/sim/developer-change";
import * as worldModule from "./index";
import { createWorldTestContext } from "./module-test-harness";

test("a test delivery is reviewed, isolated from real stock and reversible by its exact ID", () => {
  const world = createWorldTestContext();
  world.configureStarterPrefab();
  const admin = world.connectDevPlayer("Admin"),
    tester = world.connectDevPlayer("Tester");
  world.enterPlayer(admin, "Admin");
  const { characterId: id } = world.enterPlayer(tester, "Tester");
  const h = world.harness,
    db = h.db as any;
  const gift: DeveloperChange = {
    do: "gift",
    id,
    definitionId: "microdrive",
    quantity: 2,
  };
  const plan = (change: DeveloperChange) =>
    readDeveloperAnswer<DeveloperPlan>(
      worldModule.developerPlan(h.procedureContext(admin.auth), {
        changeJson: JSON.stringify(change),
      }),
    );
  const apply = (
    change: DeveloperChange,
    operationId: string,
    basis = plan(change).basis,
  ) =>
    h.withReducerTx(admin.auth, (ctx) =>
      worldModule.developerChange(ctx, {
        operationId,
        changeJson: JSON.stringify(change),
        basis,
      }),
    );
  expect(() => plan(gift)).toThrow(/Developer access/);
  for (const capability of ["developer.inspect", "developer.edit"])
    h.withReducerTx(world.operatorAuth, (ctx) =>
      worldModule.operatorSetDeveloperGrant(ctx, {
        operationId: "grant-" + capability,
        principal: admin.identity.toHexString(),
        capability,
        expiresMicros: 18446744073709551615n,
        revoked: false,
      }),
    );
  expect(plan(gift).blocked).toMatch(/tester/);
  h.withReducerTx(world.operatorAuth, (ctx) =>
    worldModule.operatorSetStationTester(ctx, {
      operationId: "allow-tester",
      characterId: id,
      allowed: true,
    }),
  );
  const copies = () => [...db.armouryCopy.by_character.filter(id)];
  const before = plan(gift);
  expect(before.blocked).toBeUndefined();
  expect(copies()).toHaveLength(0);
  apply(gift, "item-test-1", before.basis);
  apply(gift, "item-test-1", before.basis);
  expect(copies()).toHaveLength(1);
  expect(() => apply(gift, "item-test-stale", before.basis)).toThrow(/changed/);
  const [first] = copies();
  expect(db.inventoryItem.id.find(first.itemId)).toMatchObject({
    quantity: 2,
    characterId: id,
  });
  apply(gift, "item-test-2");
  expect(copies()).toHaveLength(2);
  apply({ do: "undo", operationId: "item-test-1" }, "item-test-undo");
  expect(copies()).toHaveLength(1);
  expect(db.inventoryItem.id.find(first.itemId)).toBeFalsy();
  apply({ do: "undo", operationId: "item-test-undo" }, "item-test-redo");
  expect(copies()).toHaveLength(2);
  expect(plan({ ...gift, quantity: 65 }).blocked).toMatch(/stack/);
}, 60000);
