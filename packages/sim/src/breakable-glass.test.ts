import { describe, expect, it } from "vitest";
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
  nextGlassStage,
  railPanes,
  shipGlassLookup,
  shipGlassPanes,
  stationGlassLookup,
  stationGlassPanes,
} from "./breakable-glass";
import { compileStation } from "./station-structure";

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
    expect(counts.screen).toBe(430);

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

    // Wall-mounted camera screens map to their backing wall segments in O(1).
    expect(lookup.byScreen.get("screen-hq-wall")?.id).toBe(
      "screen:screen-hq-wall",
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
});
