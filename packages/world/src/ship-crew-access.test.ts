/** Crew of somebody else's ship on the real module (#337): a passenger who may also use the cargo. */
import { expect, test } from "vitest";
import * as worldModule from "./index";
import { saveCharacter } from "./character-place";
import { createWorldTestContext } from "./module-test-harness";
import { saveShipMotion } from "./ship-place";
import { show } from "./view-scenario-test-support";

test("a passenger with the use of the cargo reads and switches the machines, a guest does not", () => {
  const w = createWorldTestContext(),
    db = w.harness.db as any;
  w.configureStarterPrefab();
  const owner = w.connectDevPlayer("crew-owner"),
    guest = w.connectDevPlayer("crew-guest"),
    mine = w.enterPlayer(owner, "Owner"),
    theirs = w.enterPlayer(guest, "Guest"),
    shipId = mine.shipId;
  w.stepWorldTicks(2);
  const run = (auth: any, act: (ctx: any) => void) => {
    let refusal = "";
    try {
      w.harness.withReducerTx(auth, (ctx) => {
        try {
          act(ctx);
        } catch (error) {
          refusal = (error as Error).message;
          throw error;
        }
      });
    } catch (error) {
      return refusal || String(error);
    }
    return "";
  };
  const view = (name: string) =>
    w.harness.withReducerTx(guest.auth, (ctx) =>
      (JSON.parse(show(name, ctx)) as any[]).filter((r) => r.shipId === shipId),
    ) as any[];

  // Alongside, invited and aboard.
  const at = db.shipWorldMotion.shipId.find(shipId);
  run(w.operatorAuth, (ctx) =>
    saveShipMotion(ctx.db, {
      ...ctx.db.shipWorldMotion.shipId.find(theirs.shipId),
      x: at.x + 30,
      y: at.y + 30,
    }),
  );
  const instance = db.constructionInstance.id.find(shipId);
  expect(
    run(owner.auth, (ctx) =>
      worldModule.grantShipPassenger(ctx, {
        shipId,
        granteeId: theirs.characterId,
        expectedInstanceRevision: instance.revision,
        expectedFlightRevision:
          ctx.db.constructionFlightBinding.shipId.find(shipId).revision,
        durationSeconds: 3600,
        operationId: "crew-invite",
      }),
    ),
  ).toBe("");
  const invite = [
      ...db.constructionPassengerGrant.by_grantee.filter(guest.identity),
    ][0],
    place = db.constructionLocation.characterId.find(theirs.characterId);
  expect(
    run(guest.auth, (ctx) =>
      worldModule.boardShipPassenger(ctx, {
        grantId: invite.id,
        expectedGrantRevision: invite.revision,
        expectedVisitId: place.visitId,
        expectedLocationRevision: place.revision,
        expectedAdmissionRevision: ctx.db.worldAdmission.characterId.find(
          theirs.characterId,
        ).revision,
        operationId: "crew-board",
      }),
    ),
  ).toBe("");

  const share = (allow: boolean, expectedRevision: bigint) =>
    run(owner.auth, (ctx) =>
      worldModule.setShipInventoryGrant(ctx, {
        shipId,
        granteeId: theirs.characterId,
        allow,
        durationSeconds: 600,
        expectedRevision,
        operationId: `crew-share-${allow}`,
      }),
    );
  const flip = (row: any) =>
    run(guest.auth, (ctx) =>
      worldModule.setShipDeviceEnabled(ctx, {
        shipId,
        mountId: row.mountId,
        deviceId: row.deviceId,
        enabled: !row.enabled,
        expectedRevision: row.revision,
      }),
    );

  // What is built in, and the lines between (#1786): a guest reads of the parts in sight only.
  const fitted = run(w.operatorAuth, (ctx) => {
    const { deckId } = ctx.db.constructionLocation.characterId.find(
      theirs.characterId,
    );
    for (const mountId of ["reactor", "bunk", "not-in-the-plan"])
      ctx.db.shipMountSlot.insert({
        ...{ key: `${shipId}/${mountId}`, shipId, mountId, deckId },
        ...{ frameKind: "interior", socketedItemId: `item-${mountId}` },
        ...{ componentDefinitionId: "", installedMicros: 0n, revision: 1n },
      });
    const { localX: x, localY: y } = ctx.db.character.id.find(
      theirs.characterId,
    );
    const line = (routeId: string, cut?: [number, number]) =>
      ctx.db.shipServiceRoute.insert({
        ...{ key: `${shipId}/${routeId}`, shipId, routeId },
        ...{ deckId, networkKind: "power", revision: 1n },
        ...{ fromNodeId: "mount:reactor", toNodeId: "mount:bunk" },
        waypointsJson: "[[0,0],[1,0]]",
        severed: !!cut,
        severedByCellJson: cut
          ? JSON.stringify({ deckId, x: cut[0], y: cut[1] })
          : "",
      });
    line("whole");
    line("cut-here", [x, y]);
    line("cut-elsewhere", [999, 999]);
    ctx.db.shipServiceGraphState.insert({
      ...{ shipId, revision: 1n, updatedMicros: 0n, paidJson: '{"iron":9}' },
      craftedJson: "[]",
    });
  });
  expect(fitted).toBe("");
  const slots = () => view("ownShipMountSlots").map((r) => r.mountId);
  const lines = () => view("ownShipServiceRoutes");
  expect(slots()).not.toContain("not-in-the-plan");
  expect(slots().length).toBeLessThan(3);
  // The cut under their feet, to mend it, without what the line joins or where it runs.
  expect(lines()).toMatchObject([
    {
      ...{ routeId: "cut-here", severed: true, waypointsJson: "[]" },
      ...{ fromNodeId: "", toNodeId: "" },
    },
  ]);
  expect(view("ownShipServiceGraphState")).toEqual([]);

  // A solve that left one part short of power: crew are told, a guest is not.
  run(w.operatorAuth, (ctx) => {
    for (const table of [ctx.db.shipPowerState, ctx.db.shipPowerLevel]) {
      const row = table.shipId.find(shipId);
      const supply = { ...JSON.parse(row.supplyJson), "mount:bunk": 0.4 };
      table.shipId.update({ ...row, supplyJson: JSON.stringify(supply) });
    }
  });
  const short = () => view("ownShipPower").map((r) => r.shortJson);
  expect(short()).toEqual([""]);
  expect(view("ownShipSwitches")).toEqual([]);
  expect(share(true, 0n)).toBe("");
  expect(JSON.parse(short()[0])).toMatchObject({ "mount:bunk": 0.4 });
  // Crew work on the whole ship.
  expect(slots()).toHaveLength(3);
  expect(lines()).toHaveLength(3);
  expect(view("ownShipServiceGraphState")).toHaveLength(1);
  const far = view("ownShipSwitches");
  expect(far.length).toBeGreaterThan(5);
  const known = far.find((r) => !r.reachable && !r.atConsole) ?? far[0];

  // The same reach as for the owner: away from it and from every console, the server refuses.
  const spots = [...Array(400)].map((_, i) => [(i % 20) - 10, i / 20 - 10]);
  let away: any, near: any;
  for (const [localX, localY] of spots) {
    run(w.operatorAuth, (ctx) =>
      saveCharacter(ctx, {
        ...ctx.db.character.id.find(theirs.characterId),
        localX,
        localY,
      }),
    );
    const rows = view("ownShipSwitches").filter(
      (r) => r.mountId === known.mountId,
    );
    away ??= rows.find((r) => !r.reachable && !r.atConsole);
    if (away && !near && rows[0] === away)
      expect(flip(big(away))).toMatch(/Stand within reach/);
    near = rows.find((r) => r.reachable || r.atConsole);
    if (near && away) break;
  }
  expect([!!away, !!near]).toEqual([true, true]);
  expect(flip(big(near))).toBe("");
  expect(
    [...db.shipDeviceSwitch.by_ship.filter(shipId)].map((s) => s.enabled),
  ).toEqual([!near.enabled]);

  // The owner takes it back: a guest again, at once.
  expect(share(false, 1n)).toBe("");
  expect(slots().length).toBeLessThan(3);
  expect(view("ownShipServiceGraphState")).toEqual([]);
  expect(view("ownShipSwitches")).toEqual([]);
  expect(flip({ ...big(near), enabled: !near.enabled })).toMatch(
    /Stand within reach/,
  );
});
/** `show` writes large numbers as text. */
const big = (row: any) => ({
  ...row,
  revision: BigInt(String(row.revision).replace("n", "")),
});
