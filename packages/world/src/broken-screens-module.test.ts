import { describe, expect, test } from "vitest";
import { shipGlassLookup } from "@sidereal/sim/breakable-glass";
import { SCREEN_BROKEN_NOTICE } from "@sidereal/sim/broken-screens";
import { stationThingId } from "@sidereal/content/station-things";
import { shipCameras, shipScreens } from "@sidereal/sim/ship-cameras";
import { saveCharacter } from "./character-place";
import {
  changeFactoryOrder,
  commanded,
  dropLine,
  orderFactoryMachine,
} from "./factory-lines";
import { createWorldTestContext } from "./module-test-harness";
import { FED_WAYFARER_PLAN_PIN } from "./prefab-ship-pins";
import { setScreenUse } from "./screen-use";
import { shipPrefabBinding } from "./ship-logic";
import {
  chooseShipScreen,
  shipPageInReach,
  wireShipScreen,
} from "./ship-screens";
import { setShipDeviceEnabled } from "./ship-switches";
import {
  blastGlass,
  deckHits,
  finishSurface,
  surfaceSteps,
} from "./surface-damage";

/** Two shots of the owner: the server itself files the damage. */
function breakShipScreen(
  ctx: any,
  characterId: string,
  deckId: string,
  targetId: string,
  [x, y]: readonly number[],
) {
  const body = ctx.db.character.id.find(characterId),
    hit = { kind: "glass" as const, targetId };
  for (let shot = 0; shot < 2; shot++)
    deckHits(
      ...([ctx, body, deckId, "compact-pistol"] as const),
      [{ ...hit, point: [x!, y!], normal: [0, 1, 0], distanceM: 0 }],
      ...([0, false] as const),
    );
}

describe("broken screens on ships and machine hatch displays", () => {
  test("broken ship screens refuse use/cameras/wiring, evict users, hand switches still work, and repair mends at once", () => {
    const w = createWorldTestContext();
    const db = w.harness.db as any;
    w.configureStarterPrefab(FED_WAYFARER_PLAN_PIN);
    const owner = w.connectDevPlayer("screens-owner");
    const { shipId, characterId } = w.enterPlayer(owner, "Owner");
    w.stepWorldTicks(2);

    const binding = shipPrefabBinding(db, shipId)!;
    const { doc, catalog } = binding;
    const glass = shipGlassLookup(doc, catalog).byScreen;
    const deckId = db.constructionLocation.characterId.find(characterId).deckId;
    const mainScreen = shipScreens(doc).find((s) => s.id.endsWith("/main"))!;
    const sideScreen = shipScreens(doc).find((s) => s.id.endsWith("/side"))!;
    const cameras = shipCameras(doc);
    const insideCam = cameras.find((c) => c.room)!.id;

    const standAt = (screen: {
      at: readonly [number, number, number];
      facingDeg: number;
    }) => {
      const way = (screen.facingDeg * Math.PI) / 180;
      w.harness.withReducerTx(w.operatorAuth, (ctx: any) => {
        saveCharacter(ctx, {
          ...ctx.db.character.id.find(characterId),
          localX: screen.at[0] + Math.sin(way) * 0.9,
          localY: screen.at[1] + Math.cos(way) * 0.9,
        });
      });
    };

    standAt(mainScreen);
    w.harness.withReducerTx(owner.auth, (ctx: any) => {
      expect(shipPageInReach(ctx, mainScreen.id)).toBe(true);
      setScreenUse(ctx, { screenId: mainScreen.id });
    });
    expect(db.screenUse.characterId.find(characterId)?.screenId).toBe(
      mainScreen.id,
    );

    // Break ALL desk screens on the ship.
    w.harness.withReducerTx(owner.auth, (ctx: any) => {
      for (const s of shipScreens(doc))
        breakShipScreen(ctx, characterId, deckId, glass.get(s.id)!.id, s.at);
    });

    // Evicted immediately in the same step.
    expect(db.screenUse.characterId.find(characterId)).toBeNull();

    w.harness.withReducerTx(owner.auth, (ctx: any) => {
      expect(() => setScreenUse(ctx, { screenId: mainScreen.id })).toThrow(
        SCREEN_BROKEN_NOTICE,
      );
      expect(() =>
        chooseShipScreen(ctx, {
          shipId,
          screenId: mainScreen.id,
          cameraId: insideCam,
        }),
      ).toThrow(SCREEN_BROKEN_NOTICE);
    });

    // From the other end of the ship the refusal says nothing of the glass.
    standAt({ at: [40, 40, 0], facingDeg: 0 });
    w.harness.withReducerTx(owner.auth, (ctx: any) => {
      expect(() => setScreenUse(ctx, { screenId: mainScreen.id })).toThrow(
        "Go to the screen first",
      );
    });

    // Side power screen also refuses via `page:.../side`.
    standAt(sideScreen);
    w.harness.withReducerTx(owner.auth, (ctx: any) => {
      expect(() =>
        setScreenUse(ctx, { screenId: `page:${sideScreen.id}` }),
      ).toThrow(SCREEN_BROKEN_NOTICE);
    });

    // Ways by hand still work when ALL screens are broken:
    // the switches of the ship are independent of desk glass.
    const reactor = [...db.shipPowerDevice.by_ship.filter(shipId)].find(
      (d: any) => d.definition.includes("reactor."),
    );
    expect(reactor).toBeDefined();
    const mount = doc.mounts.find((m) => `mount:${m.id}` === reactor.mountId);
    expect(mount).toBeDefined();
    w.harness.withReducerTx(owner.auth, (ctx: any) => {
      const sw = [...ctx.db.shipDeviceSwitch.by_ship.filter(shipId)].find(
        (s: any) => s.deviceId === reactor.id,
      );
      expect(() =>
        setShipDeviceEnabled(ctx, {
          shipId,
          mountId: mount!.id,
          deviceId: reactor.id,
          enabled: false,
          expectedRevision: sw?.revision ?? 0n,
        }),
      ).not.toThrow();
    });

    // Mending the broken screen pane via surfaceSteps/finishSurface restores it immediately.
    const steps = surfaceSteps(db, shipId, [0, 0]);
    const mainRepair = steps.find(
      (s) =>
        s.repair?.kind === "surface" &&
        s.repair.damageId.includes(`screen:${mainScreen.id}`),
    );
    expect(mainRepair?.repair?.kind).toBe("surface");
    const repairDamageId =
      mainRepair?.repair?.kind === "surface" ? mainRepair.repair.damageId : "";
    w.harness.withReducerTx(w.operatorAuth, (ctx: any) => {
      expect(finishSurface(ctx, shipId, repairDamageId)).toBe(true);
    });
    standAt(mainScreen);
    w.harness.withReducerTx(owner.auth, (ctx: any) => {
      expect(shipPageInReach(ctx, mainScreen.id)).toBe(true);
      expect(() =>
        setScreenUse(ctx, { screenId: mainScreen.id }),
      ).not.toThrow();
      expect(() =>
        chooseShipScreen(ctx, {
          shipId,
          screenId: mainScreen.id,
          cameraId: insideCam,
        }),
      ).not.toThrow();
    });

    // A nearby blast shatters the mended screen and evicts its active user in the same step.
    expect(db.screenUse.characterId.find(characterId)?.screenId).toBe(
      mainScreen.id,
    );
    w.harness.withReducerTx(owner.auth, (ctx: any) => {
      blastGlass(ctx, {
        shipId,
        deckId,
        x: mainScreen.at[0],
        y: mainScreen.at[1] - 0.5,
        radiusM: 3,
        weaponId: "frag-grenade",
        owner: ctx.sender,
      });
    });
    expect(db.screenUse.characterId.find(characterId)).toBeNull();

    // Wall screen wiring refuses when broken if present.
    const wallScreen = shipScreens(doc).find((s) => s.page === "cameras");
    if (wallScreen) {
      standAt(wallScreen);
      w.harness.withReducerTx(owner.auth, (ctx: any) => {
        expect(() =>
          wireShipScreen(ctx, {
            shipId,
            screenId: wallScreen.id,
            cameraId: insideCam,
            wired: true,
          }),
        ).toThrow(SCREEN_BROKEN_NOTICE);
      });
    }
  });

  test("broken machine hatch display refuses orders while hand loading/unloading still works", () => {
    const w = createWorldTestContext();
    const db = w.harness.db as any;
    w.configureStarterPrefab(FED_WAYFARER_PLAN_PIN);
    const owner = w.connectDevPlayer("screens-machinist");
    const { shipId, characterId } = w.enterPlayer(owner, "Machinist");
    w.stepWorldTicks(2);
    const deckId = db.constructionLocation.characterId.find(characterId).deckId;
    const actor = db.character.id.find(characterId);
    const lineId = "line-broken-test";
    const machineId = "smelter-1";
    db.factoryLine.insert({
      id: lineId,
      instanceId: shipId,
      deckId,
      designId: "",
      name: "Test line",
      x: actor.localX,
      y: actor.localY,
      createdMicros: 0n,
      layoutJson: JSON.stringify({
        machines: [
          {
            id: machineId,
            facility: "smelter",
            size: "md",
            technology: 2,
            x: 0,
            y: 0,
            turns: 0,
          },
        ],
        belts: [],
        crates: [],
        bounds: { x0: -1, y0: -1, x1: 1, y1: 1 },
      }),
    });

    const screenId = stationThingId("machine", `${lineId}#${machineId}`);
    w.harness.withReducerTx(owner.auth, (ctx: any) => {
      breakShipScreen(ctx, characterId, deckId, `screen:${screenId}`, [
        actor.localX,
        actor.localY,
      ]);
    });

    w.harness.withReducerTx(owner.auth, (ctx: any) => {
      expect(() =>
        orderFactoryMachine(ctx, {
          lineId,
          machineId,
          productId: "steel-plate",
          batches: 1,
        }),
      ).toThrow(SCREEN_BROKEN_NOTICE);
      expect(() =>
        changeFactoryOrder(ctx, { lineId, machineId, change: "pause" }),
      ).toThrow(SCREEN_BROKEN_NOTICE);
      // Manual loading/unloading (`hands = true`) STILL works!
      expect(() => commanded(ctx, { lineId, machineId }, true)).not.toThrow();
    });

    // The machine is taken away: no repair of its glass stays behind.
    expect(surfaceSteps(db, shipId, [0, 0])).toHaveLength(1);
    w.harness.withReducerTx(owner.auth, (ctx: any) =>
      dropLine(ctx, ctx.db.factoryLine.id.find(lineId)),
    );
    expect(surfaceSteps(db, shipId, [0, 0])).toEqual([]);
  });
});
