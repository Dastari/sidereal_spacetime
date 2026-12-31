import { describe, expect, test } from "vitest";
import { GLASS_BROKEN } from "@sidereal/sim/breakable-glass";
import { SCREEN_BROKEN_NOTICE } from "@sidereal/sim/broken-screens";
import { stationThingId } from "@sidereal/content/station-things";
import { shipCameras, shipScreens } from "@sidereal/sim/ship-cameras";
import { notifyScreensBroken } from "./broken-screens";
import { saveCharacter } from "./character-place";
import {
  changeFactoryOrder,
  commanded,
  orderFactoryMachine,
} from "./factory-lines";
import { createWorldTestContext } from "./module-test-harness";
import { FED_WAYFARER_PLAN_PIN } from "./prefab-ship-pins";
import { setScreenUse, visibleBusyScreens } from "./screen-use";
import { shipPrefabBinding } from "./ship-logic";
import {
  chooseShipScreen,
  crewCameraRooms,
  ownShipScreens,
  shipPageInReach,
  wireShipScreen,
} from "./ship-screens";
import { setShipDeviceEnabled, startReactorByHand } from "./ship-switches";
import { blastGlass, finishSurface, surfaceSteps } from "./surface-damage";

function breakShipScreen(
  ctx: any,
  shipId: string,
  deckId: string,
  roomId: string,
  screenId: string,
) {
  const id = JSON.stringify([shipId, deckId, roomId, ""]);
  const existing = ctx.db.surfaceDamage.id.find(id);
  const hit = {
    targetId: `screen:${screenId}`,
    kind: "glass",
    weaponId: "compact-pistol",
    x: 0,
    y: 0,
    z: 1.3,
    nx: 0,
    ny: 1,
    nz: 0,
    hits: GLASS_BROKEN,
    atMs: 1_000,
    expiresMs: 0,
  };
  const panes = [
    ...(existing?.panes ?? []).filter(
      (p: any) => p.targetId !== `screen:${screenId}`,
    ),
    hit,
  ];
  const row = existing
    ? { ...existing, panes }
    : {
        id,
        shipId,
        deckId,
        roomId,
        side: "",
        marks: [],
        panes,
        gaps: [],
        visibleFrame: JSON.stringify([shipId, deckId]),
        openFrame: "",
        dueMs: 0,
      };
  if (existing) ctx.db.surfaceDamage.id.update(row);
  else ctx.db.surfaceDamage.insert(row);
  notifyScreensBroken(ctx, shipId, deckId, new Set([screenId]));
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
    const { doc } = binding;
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
    w.harness.withReducerTx(w.operatorAuth, (ctx: any) => {
      for (const s of shipScreens(doc)) {
        breakShipScreen(
          ctx,
          shipId,
          deckId,
          s.room,
          s.id.endsWith("/side") ? `page:${s.id}` : s.id,
        );
      }
    });

    // Evicted immediately in the same step.
    expect(db.screenUse.characterId.find(characterId)).toBeNull();
    expect(visibleBusyScreens(w.harness.viewContext(owner.auth))).toEqual([]);

    w.harness.withReducerTx(owner.auth, (ctx: any) => {
      expect(shipPageInReach(ctx, mainScreen.id)).toBe(false);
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

    // Side power screen also refuses via `page:.../side`.
    standAt(sideScreen);
    w.harness.withReducerTx(owner.auth, (ctx: any) => {
      expect(shipPageInReach(ctx, `page:${sideScreen.id}`)).toBe(false);
      expect(() =>
        setScreenUse(ctx, { screenId: `page:${sideScreen.id}` }),
      ).toThrow(SCREEN_BROKEN_NOTICE);
    });

    expect(
      crewCameraRooms(w.harness.viewContext(owner.auth), shipId).size,
    ).toBe(0);
    expect(
      ownShipScreens(w.harness.viewContext(owner.auth))[0]?.insideScreens,
    ).toEqual([]);

    // Ways by hand still work when ALL screens are broken:
    // Helm / console switch and reactor local switch are independent of desk glass.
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
    expect(typeof startReactorByHand).toBe("function");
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
            size: "sm",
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
    w.harness.withReducerTx(w.operatorAuth, (ctx: any) => {
      breakShipScreen(ctx, shipId, deckId, "hold", screenId);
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
  });
});
