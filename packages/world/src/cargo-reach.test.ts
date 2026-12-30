import { saveCharacter } from "./character-place";
import { SenderError } from "spacetimedb/server";
import { beforeAll, describe, expect, test } from "vitest";
import * as worldModule from "./index";
import {
  createWorldTestContext,
  type TestSession,
  type WorldTestContext,
} from "./module-test-harness";
import { FED_BASTION_PIN } from "./prefab-ship-pins";
import { inspectScopedCargo } from "./scoped-inventory";
import { readCargo } from "./scoped-inventory-authority";

type Rows = Record<string, unknown>[];
type Ctx = ReturnType<WorldTestContext["harness"]["viewContext"]>;
interface Player {
  session: TestSession;
  id: string;
}
const rowsOf = (
  name: "ownReachableCargoContainers" | "ownReachableCargoItems",
  ctx: Ctx,
) => (worldModule[name] as unknown as (ctx: Ctx) => Rows)(ctx);
const text = (rows: readonly unknown[]) =>
  rows
    .map((row) =>
      JSON.stringify(row, (_k, v) => (typeof v === "bigint" ? `${v}n` : v)),
    )
    .sort()
    .join();

/** What the player's views show, and whether the full check of every root says the same. */
function look({ harness }: WorldTestContext, player: Player) {
  const ctx = harness.viewContext(player.session.auth),
    containers = rowsOf("ownReachableCargoContainers", ctx),
    items = rowsOf("ownReachableCargoItems", ctx),
    visit = ctx.db.constructionLocation.characterId.find(player.id)!,
    full = [
      ...ctx.db.inventoryContainerScope.by_instance_deck.filter([
        visit.instanceId,
        visit.deckId,
      ]),
    ]
      .filter((r) => r.rootContainerId === r.containerId)
      .map((r) => inspectScopedCargo(readCargo(ctx), r.containerId));
  return {
    ids: containers.map((c) => String(c.id)),
    same:
      text(containers) === text(full.flatMap((f) => f.containers)) &&
      text(items) === text(full.flatMap((f) => f.items)),
  };
}
/** Moves the player the way the game does, which also remembers what is in reach (#758). */
const put = (world: WorldTestContext, player: Player, x: number, y: number) =>
  world.harness.withReducerTx(world.operatorAuth, (ctx) =>
    saveCharacter(ctx, {
      ...ctx.db.character.id.find(player.id)!,
      localX: x,
      localY: y,
    }),
  );

describe("storage within reach on a ship with many crates", () => {
  const everywhere: ({ x: number; y: number } & ReturnType<typeof look>)[] = [],
    past: ReturnType<typeof look>[] = [],
    fromElsewhere: unknown[] = [];
  let crates: string[] = [],
    crate = "";
  beforeAll(() => {
    // A Bastion with its fifteen crates and lockers, like the largest ships in the game.
    const world = createWorldTestContext(),
      { db } = world.harness;
    world.configureStarterPrefab(FED_BASTION_PIN);
    const first = world.connectDevPlayer("reach-owner"),
      { characterId, shipId } = world.enterPlayer(first, "Reach owner"),
      { session } = world.upgradeBastionToRepairBay(first, shipId),
      owner = { session, id: characterId },
      plan = db.constructionInstance.id.find(shipId)!;
    for (const row of [...db.shipCargoContainer.by_ship.filter(shipId)]) {
      db.shipCargoContainer.id.delete(row.id);
      db.inventoryContainerScope.containerId.delete(row.id);
      db.inventoryContainer.id.delete(row.id);
    }
    world.harness.withReducerTx(world.operatorAuth, (ctx) =>
      worldModule.operatorFitShipStores(ctx, {
        operationId: "reach-stores-fit",
        dryRun: false,
        characterId,
        shipId,
        fitId: "bastion-stores-v1",
        expectedInstanceRevision: plan.revision,
        expectedBlueprintSha256: plan.blueprintSha256,
      }),
    );
    crates = [...db.shipCargoContainer.by_ship.filter(shipId)].map((c) => c.id);
    for (let y = -13; y <= 13; y += 2)
      for (let x = -9; x <= 9; x += 2) {
        put(world, owner, x, y);
        everywhere.push({ x, y, ...look(world, owner) });
      }
    const away = world.connectDevPlayer("reach-away");
    world.enterPlayer(away, "Reach away");
    for (const id of crates)
      try {
        world.harness.withReducerTx(away.auth, (ctx) =>
          worldModule.exchangeSuitLocker(ctx, {
            operationId: `away-${id}`,
            expectedCharacterRevision: 1n,
            sourceContainerId: id,
            expectedSourceRevision: 1n,
          }),
        );
      } catch (error) {
        fromElsewhere.push(error);
      }
    // Past one crate in walking steps of 20 cm.
    const beside = everywhere.find((s) => s.ids.length)!;
    crate = beside.ids[0]!;
    for (let i = -15; i <= 15; i++) {
      put(world, owner, beside.x + i * 0.2, beside.y);
      past.push(look(world, owner));
    }
  }, 180_000);

  test("shows exactly what the full check of every crate shows", () => {
    expect(crates).toHaveLength(15);
    expect(everywhere.filter((s) => !s.same)).toEqual([]);
    // The spots really meet the crates, and most of the deck is out of reach.
    expect(new Set(everywhere.flatMap((s) => s.ids)).size).toBeGreaterThan(5);
    expect(everywhere.filter((s) => !s.ids.length).length).toBeGreaterThan(50);
  });
  test("a crate of another ship is refused in plain words", () => {
    expect(fromElsewhere).toHaveLength(15);
    for (const error of fromElsewhere)
      expect(error).toBeInstanceOf(SenderError);
  });
  test("a crate comes and goes as the player walks past it", () => {
    expect(past.every((s) => s.same)).toBe(true);
    const within = past.map((s) => s.ids.includes(crate));
    expect(within[0]).toBe(false);
    expect(within[15]).toBe(true);
    expect(within.at(-1)).toBe(false);
  });
});

test(
  "a guest sees another player's locker only with both the visit and the storage grant",
  { timeout: 180_000 },
  () => {
    const world = createWorldTestContext(),
      { harness } = world,
      { db } = harness;
    world.configureStarterPrefab();
    const enter = (name: string) => {
      const session = world.connectDevPlayer(name),
        { characterId, shipId } = world.enterPlayer(session, name);
      return { session, id: characterId, shipId };
    };
    const owner = enter("Locker owner"),
      guest = enter("Locker guest"),
      { shipId } = owner,
      seen: Record<string, boolean> = {},
      wrong: string[] = [];
    world.stepWorldTicks(2);
    const locker = [
      ...db.inventoryContainerScope.by_instance_deck.filter([
        shipId,
        db.constructionLocation.characterId.find(owner.id)!.deckId,
      ]),
    ].find((r) => r.rootContainerId === r.containerId)!;
    const note = (what: string, player: Player = guest) => {
      const { ids, same } = look(world, player);
      seen[what] = ids.includes(locker.containerId);
      if (!same) wrong.push(what);
    };
    put(world, owner, locker.accessX, locker.accessY);
    note("owner beside", owner);
    put(world, owner, locker.accessX, locker.accessY - 3);
    note("owner away", owner);
    put(world, guest, locker.accessX, locker.accessY);
    note("same spot on the guest's own ship");

    const at = db.shipWorldMotion.shipId.find(shipId)!;
    harness.withReducerTx(world.operatorAuth, (ctx) => {
      ctx.db.shipWorldMotion.shipId.update({
        ...ctx.db.shipWorldMotion.shipId.find(guest.shipId)!,
        x: at.x + 30,
        y: at.y + 30,
      });
    });
    harness.withReducerTx(owner.session.auth, (ctx) =>
      worldModule.grantShipPassenger(ctx, {
        shipId,
        granteeId: guest.id,
        expectedInstanceRevision:
          ctx.db.constructionInstance.id.find(shipId)!.revision,
        expectedFlightRevision:
          ctx.db.constructionFlightBinding.shipId.find(shipId)!.revision,
        durationSeconds: 3600,
        operationId: "reach-invite",
      }),
    );
    const visit = [
      ...db.constructionPassengerGrant.by_grantee.filter(
        guest.session.identity,
      ),
    ][0]!;
    harness.withReducerTx(guest.session.auth, (ctx) => {
      const place = ctx.db.constructionLocation.characterId.find(guest.id)!;
      worldModule.boardShipPassenger(ctx, {
        grantId: visit.id,
        expectedGrantRevision: visit.revision,
        expectedVisitId: place.visitId,
        expectedLocationRevision: place.revision,
        expectedAdmissionRevision: ctx.db.worldAdmission.characterId.find(
          guest.id,
        )!.revision,
        operationId: "reach-board",
      });
    });
    const storage = (allow: boolean) =>
      harness.withReducerTx(owner.session.auth, (ctx) => {
        const old = [
            ...ctx.db.shipInventoryGrant.by_grantee.filter(
              guest.session.identity,
            ),
          ][0],
          expectedRevision = old?.revision ?? 0n;
        worldModule.setShipInventoryGrant(ctx, {
          shipId,
          granteeId: guest.id,
          allow,
          durationSeconds: 3600,
          expectedRevision,
          operationId: `reach-storage-${expectedRevision}`,
        });
      });
    put(world, guest, locker.accessX, locker.accessY);
    note("visit only");
    storage(true);
    note("visit and storage");
    put(world, guest, locker.accessX, locker.accessY - 3);
    note("walked away");
    put(world, guest, locker.accessX, locker.accessY);
    note("came back");
    storage(false);
    note("storage withdrawn");
    storage(true);
    note("storage again");
    harness.withReducerTx(owner.session.auth, (ctx) =>
      worldModule.revokeShipPassenger(ctx, {
        grantId: visit.id,
        expectedRevision: visit.revision,
        operationId: "reach-revoke",
      }),
    );
    note("visit revoked");

    expect(wrong).toEqual([]);
    expect(seen).toEqual({
      "owner beside": true,
      "owner away": false,
      "same spot on the guest's own ship": false,
      "visit only": false,
      "visit and storage": true,
      "walked away": false,
      "came back": true,
      "storage withdrawn": false,
      "storage again": true,
      "visit revoked": false,
    });
  },
);
