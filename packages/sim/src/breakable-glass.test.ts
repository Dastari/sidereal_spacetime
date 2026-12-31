import { describe, expect, it } from "vitest";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabById } from "@sidereal/content/prefabs";
import { HOME_PAD_PLAN } from "@sidereal/content/home-pad";
import {
  KEYSTONE_PLAN,
  NELCYNDA_PLAN,
  TUMBE_PLAN,
} from "@sidereal/content/station-plan";
import {
  HOME_PAD_FURNISH,
  KEYSTONE_FURNISH,
  NELCYNDA_FURNISH,
  TUMBE_FURNISH,
} from "@sidereal/content/station-furnish";
import {
  brokenScreenIds,
  EMPTY_BROKEN_SCREENS,
  FURNITURE_GLASS,
  GLASS_BROKEN,
  glassOfScreen,
  glassUseOf,
  nearestPointOnPane,
  nextGlassStage,
  railPanes,
  shipGlassLookup,
  shipGlassPanes,
  stationGlassLookup,
  stationGlassPanes,
  upperVoidRailsOf,
} from "./breakable-glass";
import { castPrefabBeam, prefabBeamModel } from "./prefab-beam";
import { CLOSED_PASSAGES, compileStation } from "./station-structure";
import {
  castStationBeam,
  stationBeamModel,
  stationDeckFrame,
} from "./station-walk";

describe("breakable-glass catalog", () => {
  it("lists every breakable glass category on Keystone with stable unique ids and caches via WeakMap", () => {
    const keystone = compileStation(KEYSTONE_PLAN, KEYSTONE_FURNISH);
    const panes = stationGlassPanes(keystone);
    const again = stationGlassPanes(keystone);
    expect(again).toBe(panes);

    const lookup = stationGlassLookup(keystone);
    expect(lookup.all).toBe(panes);

    const ids = new Set(panes.map((p) => p.id));
    expect(ids.size).toBe(panes.length);

    const counts: Record<string, number> = {};
    for (const p of panes) {
      counts[p.use] = (counts[p.use] ?? 0) + 1;
      expect(glassUseOf(p.id)).toBe(p.use);
      expect(lookup.byId.get(p.id)).toBe(p);
      // Flat 90 deg tablets have low === high; all other panes have high > low.
      if (p.leanDeg === 90) expect(p.high).toBeCloseTo(p.low, 4);
      else expect(p.high).toBeGreaterThan(p.low);
      expect(Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1])).toBeGreaterThan(
        0.05,
      );
      expect(p.room.length).toBeGreaterThan(0);
    }

    expect(counts.window).toBe(20);
    expect(counts.rail).toBeGreaterThan(20);
    expect(counts.stair).toBeGreaterThan(10);
    expect(counts.lift).toBeGreaterThan(10);
    expect(counts.door).toBe(16); // 8 glass doors x 2 leaves
    expect(counts.divider).toBeGreaterThan(10);
    expect(counts.case).toBeGreaterThan(20);
    expect(counts.screen).toBe(431);

    // Balcony rails over voids always face into the void: dropM = [drop, 0].
    const balconyRails = panes.filter(
      (p) => p.use === "rail" && !p.id.startsWith("rail:well:"),
    );
    expect(balconyRails.length).toBeGreaterThan(0);
    expect(
      balconyRails.every((p) => p.dropM && p.dropM[0] > 0 && p.dropM[1] === 0),
    ).toBe(true);

    // Stair sides carry positive riseM.
    const stairs = panes.filter((p) => p.use === "stair");
    expect(stairs.every((p) => (p.riseM ?? 0) > 0)).toBe(true);

    // Wall-mounted camera screens and arena damage-board map in O(1).
    expect(lookup.byScreen.get("screen-hq-wall")?.id).toBe(
      "screen:screen-hq-wall",
    );
    expect(lookup.byScreen.get("damage-board-arena")?.id).toBe(
      "screen:damage-board-arena",
    );
    expect(lookup.wallScreensByWall.size).toBeGreaterThan(10);

    // Arena cover.glass.* is excluded.
    for (const room of KEYSTONE_PLAN.rooms) {
      const rows = KEYSTONE_FURNISH.rooms[room.id] ?? [];
      rows.forEach(([piece], index) => {
        if (piece.startsWith("cover.glass")) {
          expect(lookup.byId.has(`case:${room.id}:${index}:0`)).toBe(false);
          expect(lookup.byId.has(`divider:${room.id}:${index}:0`)).toBe(false);
        }
      });
    }
  });

  it("compiles cleanly for Nelcynda, Tumbe and Home Pad without duplicate ids", () => {
    for (const [plan, furnish] of [
      [NELCYNDA_PLAN, NELCYNDA_FURNISH],
      [TUMBE_PLAN, TUMBE_FURNISH],
      [HOME_PAD_PLAN, HOME_PAD_FURNISH],
    ] as const) {
      const station = compileStation(plan, furnish);
      const panes = stationGlassPanes(station);
      expect(new Set(panes.map((p) => p.id)).size).toBe(panes.length);
      expect(panes.length).toBeGreaterThan(0);
    }
  });

  it("lists ship windows and screens with WeakMap caching and shared shows ids", () => {
    const wayfarer = prefabById("fed.m.wayfarer-plan")!;
    const panes = shipGlassPanes(wayfarer);
    expect(shipGlassPanes(wayfarer)).toBe(panes);
    expect(new Set(panes.map((p) => p.id)).size).toBe(panes.length);

    const lookup = shipGlassLookup(wayfarer);
    expect(panes.some((p) => p.use === "window")).toBe(true);
    expect(panes.some((p) => p.use === "screen")).toBe(true);

    // Starboard command desk power pane exposes both its page: id and raw camera screen id in `shows`.
    const sidePower = panes.find(
      (p) => p.use === "screen" && p.id.endsWith("/side"),
    );
    expect(sidePower).toBeDefined();
    expect(sidePower!.shows?.length).toBe(2);
    for (const id of sidePower!.shows!) {
      expect(lookup.byScreen.get(id)).toBe(sidePower);
    }
  });

  it("advances glass stages properly and reports broken screens with zero work when whole", () => {
    expect(nextGlassStage("rail", 0)).toBe(1);
    expect(nextGlassStage("rail", 1)).toBe(2);
    expect(nextGlassStage("rail", 2)).toBe(3);
    expect(nextGlassStage("screen", 0)).toBe(2);
    expect(nextGlassStage("screen", 2)).toBe(3);
    expect(nextGlassStage("case", 0)).toBe(2);
    expect(nextGlassStage("case", 2)).toBe(3);

    expect(brokenScreenIds([])).toBe(EMPTY_BROKEN_SCREENS);
    expect(
      brokenScreenIds([
        { panes: [{ targetId: "screen:screen-hq-wall", hits: 2 }] },
        { panes: [{ targetId: "rail:w:0", hits: GLASS_BROKEN }] },
      ]),
    ).toBe(EMPTY_BROKEN_SCREENS);

    const broken = brokenScreenIds([
      {
        panes: [
          { targetId: "screen:screen-hq-wall", hits: GLASS_BROKEN },
          { targetId: "screen:page:post-s/side", hits: GLASS_BROKEN },
        ],
      },
    ]);
    expect(broken.has("screen-hq-wall")).toBe(true);
    expect(broken.has("page:post-s/side")).toBe(true);
    expect(broken.has("post-s/side")).toBe(true);
  });

  it("converts live machine hatch screens via glassOfScreen and divides rails via railPanes", () => {
    expect(railPanes(4).length).toBe(4);
    expect(Object.keys(FURNITURE_GLASS).sort()).toEqual([
      "bar.case.1",
      "booth.guard",
      "cabin.basin",
      "cabin.locker.gun",
      "cabin.shower",
      "cabinet.medical",
      "case.wall",
      "den.glass.2",
      "divider.2",
      "gantry.cabin",
      "island",
      "shower.1",
      "vend.drink",
      "vend.snack",
    ]);
    const m = glassOfScreen({
      id: "station:machine:line-1#m1",
      deck: 2,
      room: "works",
      at: [10, 20, 0.45],
      facingDeg: 180,
      leanDeg: 0,
      widthM: 0.291,
      heightM: 0.097,
    });
    expect(m.id).toBe("screen:station:machine:line-1#m1");
    expect(m.shows).toEqual(["station:machine:line-1#m1"]);
    expect(m.high - m.low).toBeCloseTo(0.097, 3);
  });

  it("hits rail, stair, lift, door, case, divider and screen panes at their real height and passes through when broken", () => {
    const keystone = compileStation(KEYSTONE_PLAN, KEYSTONE_FURNISH);
    const lookup = stationGlassLookup(keystone);

    // 1. Balcony rail: chest-high shot goes over the handrail; low shot hits glass and passes through when broken.
    const rail = lookup.all.find(
      (p) =>
        p.use === "rail" &&
        !p.id.startsWith("rail:well:") &&
        Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]) > 0.6,
    )!;
    const rmx = (rail.a[0] + rail.b[0]) / 2,
      rmy = (rail.a[1] + rail.b[1]) / 2;
    const rdx = rail.b[0] - rail.a[0],
      rdy = rail.b[1] - rail.a[1],
      rlen = Math.hypot(rdx, rdy);
    // Front points into void; stand 0.9 m back on the gallery side (-front).
    const rfx = rdy / rlen,
      rfy = -rdx / rlen;
    const railOrigin: [number, number] = [rmx - rfx * 0.9, rmy - rfy * 0.9];
    const railAngle = Math.atan2(rfx, rfy);
    const railModelWhole = stationBeamModel(
      keystone,
      rail.deck,
      CLOSED_PASSAGES,
    )!;
    const railModelBroken = stationBeamModel(
      keystone,
      rail.deck,
      CLOSED_PASSAGES,
      0,
      new Set([rail.id]),
    )!;
    // Chest-high horizontal shot clears the 0.98 m rail glass.
    expect(
      castStationBeam(railModelWhole, railOrigin, railAngle, 3, 0, 0, 0)
        .targetId,
    ).not.toBe(rail.id);
    // Low shot aimed at 0.6 m hits the rail pane.
    const lowSlope = (0.6 - 1.3) / 0.9;
    const lowHit = castStationBeam(
      railModelWhole,
      railOrigin,
      railAngle,
      3,
      0,
      0,
      lowSlope,
    );
    expect(lowHit.kind).toBe("glass");
    expect(lowHit.targetId).toBe(rail.id);
    // Once broken, the same low shot passes straight through.
    const afterRail = castStationBeam(
      railModelBroken,
      railOrigin,
      railAngle,
      3,
      0,
      0,
      lowSlope,
    );
    expect(afterRail.targetId).not.toBe(rail.id);
    expect(afterRail.distanceM).toBeGreaterThan(lowHit.distanceM + 0.1);

    // 2. Closed glass door leaf: hits leaf glass when whole, passes through when broken, while stile stays wall.
    const doorPane = lookup.byId.get("door:promw--guns:0")!;
    const dmx = (doorPane.a[0] + doorPane.b[0]) / 2,
      dmy = (doorPane.a[1] + doorPane.b[1]) / 2;
    const ddx = doorPane.b[0] - doorPane.a[0],
      ddy = doorPane.b[1] - doorPane.a[1],
      dlen = Math.hypot(ddx, ddy);
    const dfx = ddy / dlen,
      dfy = -ddx / dlen;
    const doorOrigin: [number, number] = [dmx - dfx * 0.8, dmy - dfy * 0.8];
    const doorAngle = Math.atan2(dfx, dfy);
    const deck2Whole = stationBeamModel(keystone, 2, CLOSED_PASSAGES)!;
    const doorHit = castStationBeam(
      deck2Whole,
      doorOrigin,
      doorAngle,
      4,
      0,
      0,
      0,
    );
    expect(doorHit.kind).toBe("glass");
    expect(doorHit.targetId).toBe(doorPane.id);
    const deck2DoorBroken = stationBeamModel(
      keystone,
      2,
      CLOSED_PASSAGES,
      0,
      new Set([doorPane.id]),
    )!;
    const doorAfter = castStationBeam(
      deck2DoorBroken,
      doorOrigin,
      doorAngle,
      4,
      0,
      0,
      0,
    );
    expect(doorAfter.targetId).not.toBe(doorPane.id);
    expect(doorAfter.distanceM).toBeGreaterThan(doorHit.distanceM + 0.2);

    // 3. Wall-mounted camera screen: hit on wall at screen's place and height hits screen, then wall when broken.
    const wallScreen = lookup.byId.get("screen:screen-hq-wall")!;
    const smx = (wallScreen.a[0] + wallScreen.b[0]) / 2,
      smy = (wallScreen.a[1] + wallScreen.b[1]) / 2;
    const sdx = wallScreen.b[0] - wallScreen.a[0],
      sdy = wallScreen.b[1] - wallScreen.a[1],
      slen = Math.hypot(sdx, sdy);
    const sfx = sdy / slen,
      sfy = -sdx / slen;
    const screenZ = (wallScreen.low + wallScreen.high) / 2;
    const screenOrigin: [number, number] = [smx + sfx * 1.0, smy + sfy * 1.0];
    const screenAngle = Math.atan2(-sfx, -sfy);
    const screenSlope = (screenZ - 1.3) / 1.0;
    const deckScreenWhole = stationBeamModel(
      keystone,
      wallScreen.deck,
      CLOSED_PASSAGES,
    )!;
    const screenHit = castStationBeam(
      deckScreenWhole,
      screenOrigin,
      screenAngle,
      3,
      0,
      0,
      screenSlope,
    );
    expect(screenHit.kind).toBe("glass");
    expect(screenHit.targetId).toBe(wallScreen.id);
    const deckScreenBroken = stationBeamModel(
      keystone,
      wallScreen.deck,
      CLOSED_PASSAGES,
      0,
      new Set([wallScreen.id]),
    )!;
    const screenAfter = castStationBeam(
      deckScreenBroken,
      screenOrigin,
      screenAngle,
      3,
      0,
      0,
      screenSlope,
    );
    expect(screenAfter.kind).toBe("wall");

    // 4. Stair side, lift shaft, case and divider panes all register as glass hits when shot directly.
    for (const use of ["stair", "lift", "case", "divider"] as const) {
      const pane = lookup.all.find((p) => p.use === use)!;
      const mx = (pane.a[0] + pane.b[0]) / 2,
        my = (pane.a[1] + pane.b[1]) / 2;
      const ex = pane.b[0] - pane.a[0],
        ey = pane.b[1] - pane.a[1],
        elen = Math.hypot(ex, ey);
      const fx = ey / elen,
        fy = -ex / elen;
      const midZ = (pane.low + pane.high) / 2 + (pane.riseM ?? 0) / 2;
      const model = stationBeamModel(keystone, pane.deck, CLOSED_PASSAGES)!;
      const brokenModel = stationBeamModel(
        keystone,
        pane.deck,
        CLOSED_PASSAGES,
        0,
        new Set([pane.id]),
      )!;
      // Stand 0.55 m in front of the glass face and shoot straight at its midpoint.
      const dist = 0.55;
      const from: [number, number] = [mx + fx * dist, my + fy * dist];
      const ang = Math.atan2(-fx, -fy);
      const slope = (midZ - 1.3) / dist;
      const hit = castStationBeam(model, from, ang, 2, 0, 0, slope);
      expect(hit.kind, use).toBe("glass");
      expect(hit.targetId, use).toBe(pane.id);
      const after = castStationBeam(brokenModel, from, ang, 2, 0, 0, slope);
      expect(after.targetId, use).not.toBe(pane.id);
    }

    // 5. Ship screen & cabin furniture glass hit in prefabBeamModel and pass through when broken.
    const wayfarer = prefabById("fed.m.wayfarer-plan")!;
    const cat = defaultPrefabComponentCatalog();
    const shipPanes = shipGlassPanes(wayfarer, cat);
    const shipModel = prefabBeamModel(wayfarer, cat);
    for (const use of ["screen", "divider", "case"] as const) {
      const pane = shipPanes.find((p) => p.use === use && p.leanDeg !== 90)!;
      const mx = (pane.a[0] + pane.b[0]) / 2,
        my = (pane.a[1] + pane.b[1]) / 2;
      const ex = pane.b[0] - pane.a[0],
        ey = pane.b[1] - pane.a[1],
        elen = Math.hypot(ex, ey);
      const fx = ey / elen,
        fy = -ex / elen;
      const midZ = (pane.low + pane.high) / 2;
      const dist = 0.45;
      const from: [number, number] = [mx + fx * dist, my + fy * dist];
      const ang = Math.atan2(-fx, -fy);
      const slope = (midZ - 1.3) / dist;
      const hit = castPrefabBeam(shipModel, from, ang, 2, undefined, slope);
      expect(hit.kind, "ship " + use).toBe("glass");
      expect(hit.targetId, "ship " + use).toBe(pane.id);
      const after = castPrefabBeam(shipModel, from, ang, 2, undefined, slope, {
        brokenGlass: new Set([pane.id]),
      });
      expect(after.targetId, "ship " + use).not.toBe(pane.id);
    }
  });

  it("never changes any walking frame when rail, stair, lift or door panes break", () => {
    const keystone = compileStation(KEYSTONE_PLAN, KEYSTONE_FURNISH);
    const lookup = stationGlassLookup(keystone);
    const nonWindowIds = new Set(
      lookup.all
        .filter((p) => ["rail", "stair", "lift", "door"].includes(p.use))
        .map((p) => p.id),
    );
    expect(nonWindowIds.size).toBeGreaterThan(50);
    for (const deck of [1, 2, 3]) {
      const before = stationDeckFrame(
        keystone,
        "keystone",
        deck,
        CLOSED_PASSAGES,
      );
      // Casting shots with all rail, stair, lift and door panes shattered must never mutate walking geometry.
      stationBeamModel(keystone, deck, CLOSED_PASSAGES, 0, nonWindowIds);
      const after = stationDeckFrame(
        keystone,
        "keystone",
        deck,
        CLOSED_PASSAGES,
      );
      expect(after).toEqual(before);
    }
  });

  it("maps lower-floor hall rooms to upper-floor void rails and computes nearest blast points", () => {
    const keystone = compileStation(KEYSTONE_PLAN, KEYSTONE_FURNISH);
    const upper = upperVoidRailsOf(keystone);
    expect(
      upper
        .get("atrium")
        ?.some((e) => e.room === "ring" && e.deck === 3 && e.railIds.size > 0),
    ).toBe(true);
    expect(
      upper
        .get("wlobby")
        ?.some(
          (e) => e.room === "atrium" && e.deck === 2 && e.railIds.size > 0,
        ),
    ).toBe(true);
    // Private rooms not under a void have no upper void rail mapping.
    expect(upper.get("medical")).toBeUndefined();

    const rail = stationGlassLookup(keystone).all.find(
      (p) => p.use === "rail",
    )!;
    const mx = (rail.a[0] + rail.b[0]) / 2,
      my = (rail.a[1] + rail.b[1]) / 2;
    const dx = rail.b[0] - rail.a[0],
      dy = rail.b[1] - rail.a[1],
      len = Math.hypot(dx, dy);
    const fx = dy / len,
      fy = -dx / len;
    const front = nearestPointOnPane(rail, mx + fx, my + fy, 0.5);
    expect(front.nx * fx + front.ny * fy).toBeGreaterThan(0.99);
    const back = nearestPointOnPane(rail, mx - fx, my - fy, 0.5);
    expect(back.nx * fx + back.ny * fy).toBeLessThan(-0.99);
  });
});
