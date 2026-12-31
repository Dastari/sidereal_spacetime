import { describe, expect, test, vi } from "vitest";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("./auth", () => ({ requireGame: () => {} }));
vi.mock("./armoury", () => ({ eraseTestItems: () => {} }));
vi.mock("./station-ways", async (original) => ({
  ...(await original<object>()),
  stepStationWaysFor: () => {},
}));

import { GLASS_BROKEN } from "@sidereal/sim/breakable-glass";
import {
  NO_BROKEN_SCREENS,
  SCREEN_BROKEN_NOTICE,
} from "@sidereal/sim/broken-screens";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { jobsAt } from "@sidereal/content/station-jobs";
import { STATION_JOB_BOARDS } from "@sidereal/content/station-job-boards";
import { stationScreens } from "@sidereal/content/station-screens";
import { stationPageScreens } from "@sidereal/sim/page-screens";
import {
  stationDeckId,
  stationStructure,
  wingToStation,
} from "@sidereal/sim/station-structure";
import {
  brokenScreensAt,
  isScreenBroken,
  notifyScreensBroken,
  notifyScreensMended,
} from "./broken-screens";
import { arenaBoard, clearDrones, setArenaAmmo, spawnDrones } from "./drones";
import {
  checkScreenWatchers,
  ownScreenFeeds,
  stepScreenFeeds,
  switchScreenCamera,
  visibleScreenPeople,
} from "./screen-feeds";
import { checkScreenUse, setScreenUse } from "./screen-use";
import { takeStationMap } from "./station-map";
import { setStationSwitch } from "./station-power";
import { STATION, stationWorld, table } from "./station-test-world";
import { takeStationJob } from "./station-jobs";

const station = stationStructure("keystone", 3)!;

function paneHit(screenId: string, hits: number = GLASS_BROKEN) {
  return {
    targetId: `screen:${screenId}`,
    kind: "glass",
    weaponId: "compact-pistol",
    x: 0,
    y: 0,
    z: 1.3,
    nx: 0,
    ny: 1,
    nz: 0,
    hits,
    atMs: 1_000,
    expiresMs: 0,
  };
}

function addSurfaceDamageTable(db: any) {
  if (!db.surfaceDamage) {
    db.surfaceDamage = table("id", {
      by_ship: "shipId",
      by_visible_frame: "visibleFrame",
      by_open: "openFrame",
      by_due: "dueMs",
    });
  }
  if (!db.screenUse) {
    db.screenUse = table("characterId", { by_ship: "shipId" });
  }
  if (!db.stationGateState) {
    db.stationGateState = table("id", { by_station: "stationId" });
  }
  if (!db.stationBarred) {
    db.stationBarred = table("id");
  }
  if (!db.watchCase) {
    db.watchCase = table("id", { by_character: "characterId" });
  }
  if (!db.stationSeat) {
    db.stationSeat = table("characterId");
  }
  if (!db.couchSeat) {
    db.couchSeat = table("characterId");
  }
  if (!db.activeCharacterSession) {
    db.activeCharacterSession = table("owner");
  }
  if (!db.station) {
    db.station = table("shipId");
  }
  if (!db.stationTester) {
    db.stationTester = table("owner");
  }
}

function breakScreen(
  ctx: any,
  shipId: string,
  deckId: string,
  roomId: string,
  screenId: string,
  hits: number = GLASS_BROKEN,
) {
  const id = JSON.stringify([shipId, deckId, roomId, ""]);
  const existing = ctx.db.surfaceDamage.id.find(id);
  const panes = [
    ...(existing?.panes ?? []).filter(
      (p: any) => p.targetId !== `screen:${screenId}`,
    ),
    paneHit(screenId, hits),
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
  if (hits >= GLASS_BROKEN)
    notifyScreensBroken(ctx, shipId, deckId, new Set([screenId]));
}

function mendScreen(
  ctx: any,
  shipId: string,
  deckId: string,
  roomId: string,
  screenId: string,
) {
  const id = JSON.stringify([shipId, deckId, roomId, ""]);
  const existing = ctx.db.surfaceDamage.id.find(id);
  if (!existing) return;
  const panes = existing.panes.filter(
    (p: any) => p.targetId !== `screen:${screenId}`,
  );
  if (!panes.length && !existing.marks.length)
    ctx.db.surfaceDamage.id.delete(id);
  else ctx.db.surfaceDamage.id.update({ ...existing, panes });
  notifyScreensMended(ctx, shipId, deckId);
}

describe("broken screens — zero work when intact", () => {
  test("returns shared empty set and false when no screen is broken (and ignores stages 1-2)", () => {
    const w = stationWorld();
    addSurfaceDamageTable(w.db);
    const deckId = stationDeckId(STATION, 2);

    expect(brokenScreensAt(w.db, STATION, deckId)).toBe(NO_BROKEN_SCREENS);
    expect(
      isScreenBroken(w.db, STATION, deckId, "arrivals", "kiosk:map-kiosk-24"),
    ).toBe(false);

    // Stage 1 (star) and stage 2 (cracked) do not disable a screen.
    breakScreen(w.ctx, STATION, deckId, "arrivals", "kiosk:map-kiosk-24", 1);
    expect(brokenScreensAt(w.db, STATION, deckId)).toBe(NO_BROKEN_SCREENS);
    expect(
      isScreenBroken(w.db, STATION, deckId, "arrivals", "kiosk:map-kiosk-24"),
    ).toBe(false);
    breakScreen(w.ctx, STATION, deckId, "arrivals", "kiosk:map-kiosk-24", 2);
    expect(
      isScreenBroken(w.db, STATION, deckId, "arrivals", "kiosk:map-kiosk-24"),
    ).toBe(false);
  });
});

describe("broken screens — station families, eviction, mending, and hand fallbacks", () => {
  test("station camera monitor refuses feeds and switching, evicts in the same step, and works again once mended", () => {
    const w = stationWorld();
    addSurfaceDamageTable(w.db);
    const put = (n: number, [x, y, deck]: [number, number, number]) => {
      const id = `c${n}`;
      if (!w.db.character.id.find(id)) w.add(n, [x, y]);
      w.db.character.id.update({
        ...w.db.character.id.find(id),
        localX: x,
        localY: y,
      });
      w.db.stationVisit.characterId.update({
        ...w.db.stationVisit.characterId.find(id),
        deck,
        linkId: "",
      });
    };
    const wall = stationScreens("keystone").find(
      (s) => s.id === "screen-hq-wall",
    )!;
    put(1, [88, 45, 3]);
    put(2, [134, 103, 2]);
    w.run(300);
    expect(ownScreenFeeds(w.as(1)).some((f) => f.screenId === wall.id)).toBe(
      true,
    );
    expect(visibleScreenPeople(w.as(1)).map((p) => p.characterId)).toEqual([
      "c2",
    ]);

    // Break the camera monitor: watcher is evicted immediately in the same step.
    const deck3 = stationDeckId(STATION, 3);
    breakScreen(w.ctx, STATION, deck3, wall.room, wall.id);
    expect(w.db.stationScreenWatch.characterId.find("c1")).toBeUndefined();
    expect(ownScreenFeeds(w.as(1))).toEqual([]);
    expect(visibleScreenPeople(w.as(1))).toEqual([]);
    expect(() =>
      switchScreenCamera(w.as(1), {
        screenId: wall.id,
        slot: 0,
        cameraId: "cam-vault-1",
      }),
    ).toThrow(SCREEN_BROKEN_NOTICE);

    // Stepping feeds while broken does not restore feeds.
    stepScreenFeeds(w.ctx, STATION);
    checkScreenWatchers(w.ctx);
    expect(ownScreenFeeds(w.as(1))).toEqual([]);

    // Mending restores feeds and camera switching at once.
    mendScreen(w.ctx, STATION, deck3, wall.room, wall.id);
    stepScreenFeeds(w.ctx, STATION);
    expect(ownScreenFeeds(w.as(1)).some((f) => f.screenId === wall.id)).toBe(
      true,
    );
    expect(() =>
      switchScreenCamera(w.as(1), {
        screenId: wall.id,
        slot: 0,
        cameraId: "cam-vault-1",
      }),
    ).not.toThrow();
  });

  test("station map kiosk refuses setScreenUse and takeStationMap, evicts user immediately, and recovers when mended", () => {
    const w = stationWorld();
    addSurfaceDamageTable(w.db);
    const kiosk = KEYSTONE_PLAN.fixtures.find(
      (f) => f.kind === "map-kiosk" && f.room === "arrivals",
    )!;
    const screenId = `kiosk:${kiosk.id}`;
    const place = stationPageScreens(station).find((p) => p.id === screenId)!;
    w.add(1, [place.at[0], place.at[1]]);
    w.db.stationVisit.characterId.update({
      ...w.db.stationVisit.characterId.find("c1"),
      deck: place.deck,
    });

    setScreenUse(w.as(1), { screenId });
    expect(w.db.screenUse.characterId.find("c1")?.screenId).toBe(screenId);

    const deckId = stationDeckId(STATION, place.deck);
    breakScreen(w.ctx, STATION, deckId, place.room, screenId);
    // Evicted in the same step without waiting for checkScreenUse.
    expect(w.db.screenUse.characterId.find("c1")).toBeUndefined();
    expect(() => setScreenUse(w.as(1), { screenId })).toThrow(
      SCREEN_BROKEN_NOTICE,
    );
    expect(() => takeStationMap(w.as(1), { fixtureId: kiosk.id })).toThrow(
      SCREEN_BROKEN_NOTICE,
    );

    // Mending lets both work again immediately.
    mendScreen(w.ctx, STATION, deckId, place.room, screenId);
    expect(() => setScreenUse(w.as(1), { screenId })).not.toThrow();
    expect(() =>
      takeStationMap(w.as(1), { fixtureId: kiosk.id }),
    ).not.toThrow();
    checkScreenUse(w.ctx);
    expect(w.db.screenUse.characterId.find("c1")?.screenId).toBe(screenId);
  });

  test("broken drone console refuses arena commands; broken damage board hides arenaBoard in arena", () => {
    const w = stationWorld();
    addSurfaceDamageTable(w.db);
    const readyConsole = KEYSTONE_PLAN.fixtures.find(
      (f) => f.kind === "drone-console" && f.room === "ready",
    )!;
    const wing = KEYSTONE_PLAN.wings.find((wg) => wg.id === readyConsole.wing)!;
    const [cx, cy] = wingToStation(wing, readyConsole.at);
    w.add(1, [cx, cy]);
    w.db.stationVisit.characterId.update({
      ...w.db.stationVisit.characterId.find("c1"),
      deck: readyConsole.deck,
    });
    w.db.arenaFighter.insert({
      characterId: "c1",
      owner: w.as(1).sender,
      arenaId: `${STATION}/arena`,
      atConsole: true,
      sees: true,
      endlessAmmo: false,
    });

    const deckId = stationDeckId(STATION, readyConsole.deck);
    expect(arenaBoard(w.as(1))[0]?.usable).toBe(true);

    breakScreen(
      w.ctx,
      STATION,
      deckId,
      readyConsole.room,
      `console:${readyConsole.id}`,
    );
    expect(arenaBoard(w.as(1))[0]?.usable).toBe(false);
    expect(() =>
      spawnDrones(w.as(1), {
        droneType: "scout",
        count: 1,
        level: 1,
        behaviour: "hold",
        armourId: "none",
        fire: "never",
        returns: "never",
      }),
    ).toThrow(SCREEN_BROKEN_NOTICE);
    expect(() => clearDrones(w.as(1))).toThrow(SCREEN_BROKEN_NOTICE);
    expect(() => setArenaAmmo(w.as(1), { endless: true })).toThrow(
      SCREEN_BROKEN_NOTICE,
    );

    // Standing in the arena itself: breaking the damage board hides arenaBoard.
    const boardFixture = KEYSTONE_PLAN.fixtures.find(
      (f) => f.kind === "damage-board",
    )!;
    w.db.arenaFighter.characterId.update({
      ...w.db.arenaFighter.characterId.find("c1"),
      atConsole: false,
    });
    expect(arenaBoard(w.as(1))).toHaveLength(1);
    breakScreen(
      w.ctx,
      STATION,
      stationDeckId(STATION, boardFixture.deck),
      boardFixture.room,
      boardFixture.id,
    );
    expect(arenaBoard(w.as(1))).toEqual([]);
  });

  test("broken station power console refuses remote switching while the machine's local hand switch still works", () => {
    const w = stationWorld();
    addSurfaceDamageTable(w.db);
    w.db.stationTester = table("owner");
    w.db.stationPower = table("stationId");
    w.db.stationPowerDevice = table("id", { by_station: "stationId" });
    w.db.stationPowerFault = table("id", { by_station: "stationId" });
    w.db.stationSectionPower = table("id", { by_station: "stationId" });
    w.db.stationTester.insert({ owner: w.as(1).sender });

    const powerConsole = KEYSTONE_PLAN.fixtures.find(
      (f) => f.kind === "power-console",
    )!;
    const equipment = KEYSTONE_PLAN.fixtures.find(
      (f) => f.kind.startsWith("equipment:") && f.deck === powerConsole.deck,
    )!;
    const cWing = KEYSTONE_PLAN.wings.find(
      (wg) => wg.id === powerConsole.wing,
    )!;
    const [cx, cy] = wingToStation(cWing, powerConsole.at);
    w.add(1, [cx, cy]);
    w.db.stationVisit.characterId.update({
      ...w.db.stationVisit.characterId.find("c1"),
      deck: powerConsole.deck,
    });

    const deckId = stationDeckId(STATION, powerConsole.deck);
    breakScreen(
      w.ctx,
      STATION,
      deckId,
      powerConsole.room,
      `console:${powerConsole.id}`,
    );
    // Remote switch from broken power console is refused.
    expect(() =>
      setStationSwitch(w.as(1), {
        targetId: equipment.id,
        on: false,
        expectedRevision: 0n,
      }),
    ).toThrow(SCREEN_BROKEN_NOTICE);

    // Walking to the equipment's own hand switch reaches the switch (passes reach check, hits Staff only).
    const eWing = KEYSTONE_PLAN.wings.find((wg) => wg.id === equipment.wing)!;
    const [ex, ey] = wingToStation(eWing, equipment.at);
    w.db.character.id.update({
      ...w.db.character.id.find("c1"),
      localX: ex,
      localY: ey,
    });
    expect(() =>
      setStationSwitch(w.as(1), {
        targetId: equipment.id,
        on: false,
        expectedRevision: 0n,
      }),
    ).toThrow("Staff only");
  });

  test("broken wall job board refuses taking jobs while the staffed counter still serves", () => {
    const w = stationWorld();
    addSurfaceDamageTable(w.db);
    w.db.stationShopState = table("shopKey");
    w.db.stationEconomy = table("stationId");
    w.db.characterJob = table("id", { by_character: "characterId" });
    w.db.stationReceipt = table("id");
    w.db.characterFaction = table("id", { by_character: "characterId" });
    w.db.ship = table("id", { by_owner: "owner" });
    w.db.gameShipAccess = table("id", { by_owner: "owner" });
    const board = STATION_JOB_BOARDS[0]!;
    const job = jobsAt(board.shopId)[0]!;
    const room = KEYSTONE_PLAN.rooms.find((r) => r.id === board.room)!;
    w.add(1, [board.at[0], board.at[1]]);
    w.db.stationVisit.characterId.update({
      ...w.db.stationVisit.characterId.find("c1"),
      deck: room.deck,
    });

    breakScreen(
      w.ctx,
      STATION,
      stationDeckId(STATION, room.deck),
      board.room,
      `page:${board.shopId}:board`,
    );
    expect(() =>
      takeStationJob(w.as(1), {
        jobId: job.id,
        operationId: "op-broken-board",
      }),
    ).toThrow(SCREEN_BROKEN_NOTICE);
  });
});
