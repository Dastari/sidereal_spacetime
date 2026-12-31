import { describe, expect, it } from "vitest";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { MODEL_GLASS, type ModelPane } from "@sidereal/content/model-glass";
import { panesOf } from "@sidereal/content/model-glass-bake";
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
  askedLater,
  brokenScreenIds,
  EMPTY_BROKEN_SCREENS,
  GLASS_BROKEN,
  nearestPointOnPane,
  shipGlassLookup,
  stationGlassLookup,
  upperVoidRailsOf,
} from "./breakable-glass";
import { stationPageScreens } from "./page-screens";
import type { FactoryLayout } from "./conveyor-layout";
import { lineBeamObjects, withDisplays } from "./factory-line-designs";
import { machineScreens } from "./machine-screens";
import { castPrefabBeam, prefabBeamModel } from "./prefab-beam";
import { CLOSED_PASSAGES, compileStation } from "./station-structure";
import {
  castStationBeam,
  stationBeamModel,
  warmStationBeamSteps,
} from "./station-walk";

describe("breakable-glass catalog", () => {
  it("lists every breakable glass category on Keystone with stable unique ids and caches via WeakMap", () => {
    const keystone = compileStation(KEYSTONE_PLAN, KEYSTONE_FURNISH);
    const lookup = stationGlassLookup(keystone);
    expect(stationGlassLookup(keystone)).toBe(lookup);
    const panes = lookup.all;

    const ids = new Set(panes.map((p) => p.id));
    expect(ids.size).toBe(panes.length);

    const counts: Record<string, number> = {};
    for (const p of panes) {
      counts[p.use] = (counts[p.use] ?? 0) + 1;
      expect(lookup.byId.get(p.id)).toBe(p);
      // Flat 90 deg tablets have low === high; all other panes have high > low.
      if (p.leanDeg === 90) expect(p.high).toBeCloseTo(p.low, 4);
      else expect(p.high).toBeGreaterThan(p.low);
      expect(Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1])).toBeGreaterThan(
        0.05,
      );
      expect(p.room.length).toBeGreaterThan(0);
    }

    // Rule invariants rather than brittle hardcoded counts.
    const pageScreens = stationPageScreens(keystone);
    const damageBoards = keystone.plan.fixtures.filter(
      (f) => f.kind === "damage-board",
    );
    // The others are painted on furniture, and only go dark.
    expect(panes.filter((p) => p.use === "screen" && p.shows).length).toBe(
      pageScreens.length + damageBoards.length,
    );
    for (const s of pageScreens) expect(lookup.byScreen.has(s.id)).toBe(true);
    for (const f of damageBoards) expect(lookup.byScreen.has(f.id)).toBe(true);
    let windowOpenings = 0,
      glassDoors = 0;
    for (const deck of keystone.decks.values()) {
      for (const o of deck.openings) {
        if (o.kind === "window") windowOpenings++;
        else if (o.kind === "glass") glassDoors++;
      }
    }
    expect(counts.window).toBe(windowOpenings);
    expect(counts.door).toBe(glassDoors * 2);
    expect(counts.rail).toBeGreaterThan(20);
    expect(counts.stair).toBeGreaterThan(10);
    expect(counts.lift).toBeGreaterThan(10);
    expect(counts.divider).toBeGreaterThan(10);
    expect(counts.case).toBeGreaterThan(20);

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
      const panes = stationGlassLookup(station).all;
      expect(new Set(panes.map((p) => p.id)).size).toBe(panes.length);
      expect(panes.length).toBeGreaterThan(0);
    }
  });

  it("lists ship windows and screens with WeakMap caching and shared shows ids", () => {
    const wayfarer = prefabById("fed.m.wayfarer-plan")!;
    const lookup = shipGlassLookup(wayfarer);
    expect(shipGlassLookup(wayfarer)).toBe(lookup);
    const panes = lookup.all;
    expect(new Set(panes.map((p) => p.id)).size).toBe(panes.length);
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

  it("reports broken screens with zero work when whole and reads broken glass lazily only when a ray meets glass", () => {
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

    // askedLater never reads damage rows until a ray actually meets glass.
    const keystone = compileStation(KEYSTONE_PLAN, KEYSTONE_FURNISH);
    let reads = 0;
    const lazy = askedLater(() => {
      reads++;
      return undefined;
    });
    const model = stationBeamModel(keystone, 2, CLOSED_PASSAGES, 0, lazy)!;
    const med = keystone.rooms.get("medical")!;
    const cx =
      med.floors[0]!.reduce((s, p) => s + p[0], 0) / med.floors[0]!.length;
    const cy =
      med.floors[0]!.reduce((s, p) => s + p[1], 0) / med.floors[0]!.length;
    const wallHit = castStationBeam(model, [cx, cy], 0, 2, 0, 0, 0);
    if (wallHit.kind !== "glass") expect(reads).toBe(0);
    // Warm-up generator completes cleanly across decks.
    const steps = [...warmStationBeamSteps(keystone)];
    expect(steps.length).toBeGreaterThanOrEqual(0);
  });

  it("needs nothing but the material: a lectern with a screen painted on it breaks", () => {
    const flat = (y: number, glass?: "glass.screen") => {
        const at = (x: number, z: number) => [x, y, z] as const,
          [a, b, c, d] = [
            at(-0.3, 0.9),
            at(0.3, 0.9),
            at(0.3, 1.5),
            at(-0.3, 1.5),
          ];
        return {
          node: "",
          glass,
          triangles: [
            [a, b, c],
            [a, c, d],
          ] as const,
        };
      },
      models = MODEL_GLASS as Record<string, readonly ModelPane[]>;
    models["lectern.1"] = panesOf([flat(-0.41, "glass.screen"), flat(-0.4)]);
    try {
      const keystone = compileStation(
          KEYSTONE_PLAN,
          structuredClone(KEYSTONE_FURNISH),
        ),
        { id, deck, a, b } = stationGlassLookup(keystone).all.find(
          ({ use, low, high }) =>
            use === "screen" && low === 0.9 && high === 1.5,
        )!,
        long = Math.hypot(b[0] - a[0], b[1] - a[1]),
        front = [(b[1] - a[1]) / long, (a[0] - b[0]) / long] as const,
        shot = (broken?: ReadonlySet<string>) =>
          castStationBeam(
            stationBeamModel(keystone, deck, CLOSED_PASSAGES, 0, broken)!,
            [
              (a[0] + b[0]) / 2 + 0.6 * front[0],
              (a[1] + b[1]) / 2 + 0.6 * front[1],
            ],
            Math.atan2(-front[0], -front[1]),
            3,
            ...([0, 0, 0] as const),
          );
      expect(shot()).toMatchObject({ kind: "glass", targetId: id });
      expect(shot(new Set([id])).targetId).not.toBe(id);
    } finally {
      delete models["lectern.1"];
    }
  });

  it("meets the display of a machine before the looser box of the machine", () => {
    for (const technology of [2, 3, 4, 5])
      for (const turns of [0, 1, 2, 3]) {
        const spot = { facility: "smelter", size: "md", x: 5, y: 4 },
          layout = {
            ...{ walls: [], walkways: [], pieces: [], stores: [] },
            machines: [{ ...spot, id: "m", turns, technology }],
          } as unknown as FactoryLayout,
          [screen] = machineScreens(
            [
              {
                id: "l",
                x: 0,
                y: 0,
                deckId: "d",
                layoutJson: JSON.stringify(layout),
              },
            ],
            "d",
            0,
          ),
          [x, y, z] = screen!.at,
          angle = (screen!.facingDeg * Math.PI) / 180,
          model = withDisplays(
            {
              ...{ prefabId: "", segments: [], hull: [], bow: [] },
              objects: lineBeamObjects("l", layout, [0, 0]),
              bounds: [0, 0, 10, 10],
            },
            [screen!],
          ),
          shot = (broken?: ReadonlySet<string>) =>
            castPrefabBeam(
              model,
              // A little to the side of it, from the height of a gun.
              [
                x + 2 * Math.sin(angle) + 0.5 * Math.cos(angle),
                y + 2 * Math.cos(angle) - 0.5 * Math.sin(angle),
              ],
              angle + Math.PI + Math.atan2(0.5, 2),
              9,
              1.3,
              (z - 1.3) / Math.hypot(2, 0.5),
              { brokenGlass: broken },
            ),
          id = `screen:${screen!.id}`;
        expect(shot()).toMatchObject({ kind: "glass", targetId: id });
        expect(shot(new Set([id]))).toMatchObject({
          kind: "object",
          targetId: "factory:l:machine:m",
        });
      }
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
    const shipPanes = shipGlassLookup(wayfarer, cat).all;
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

  it("keeps full solid height on furniture standing next to glass pieces (Tumbe toilet stall)", () => {
    const tumbe = compileStation(TUMBE_PLAN, TUMBE_FURNISH);
    const lookup = stationGlassLookup(tumbe);
    // `wash:furnish:1` (height 1.9 m toilet stall) stands within 0.15 m of `shower.1` (height 2.3 m).
    const stall = tumbe.decks
      .get(2)!
      .blockers.find((b) => b.id === "wash:furnish:1")!;
    expect(stall).toBeDefined();
    expect(lookup.blockerBeamCapM.has(stall.id)).toBe(false);

    const model = stationBeamModel(tumbe, 2, CLOSED_PASSAGES)!;
    const stallObj = model.objects.find((o) => o.id === stall.id)!;
    expect(stallObj.z[1]).toBeGreaterThan(1.8);
    // Chest-high shot aimed straight at the stall stops at the solid stall, never passes through.
    const cx =
      stall.polygon.reduce((s, p) => s + p[0], 0) / stall.polygon.length;
    const cy =
      stall.polygon.reduce((s, p) => s + p[1], 0) / stall.polygon.length;
    const hit = castStationBeam(model, [cx, cy - 1.2], 0, 3, 0, 0, 0);
    expect(hit.kind).toBe("object");
    expect(hit.targetId).toBe(stall.id);
  });

  it("never lets ship object-recess glass tolerance reach through a partition wall into a shower next door", () => {
    const crest = prefabById("fed.m.crest-plan")!;
    const cat = defaultPrefabComponentCatalog();
    const model = prefabBeamModel(crest, cat);
    // On Crest, `mount:bunk-b` sits against the partition wall opposite `divider:wash:shower:1`.
    const bunk = model.objects.find((o) => o.id === "mount:bunk-b")!;
    const shower = shipGlassLookup(crest, cat).byId.get(
      "divider:wash:shower:1",
    )!;
    expect(bunk).toBeDefined();
    expect(shower).toBeDefined();
    const bx = bunk.polygon.reduce((s, p) => s + p[0], 0) / bunk.polygon.length;
    const by = bunk.polygon.reduce((s, p) => s + p[1], 0) / bunk.polygon.length;
    const sx = (shower.a[0] + shower.b[0]) / 2;
    const sy = (shower.a[1] + shower.b[1]) / 2;
    const dx = sx - bx,
      dy = sy - by,
      len = Math.hypot(dx, dy);
    // Stand in the cabin on the bunk side and fire through the bunk toward the shower behind the wall.
    const from: [number, number] = [
      bx - (dx / len) * 1.2,
      by - (dy / len) * 1.2,
    ];
    const angle = Math.atan2(dx, dy);
    const hit = castPrefabBeam(model, from, angle, 5, 0.5, 0);
    expect(hit.targetId).not.toBe(shower.id);
    expect(hit.kind).not.toBe("glass");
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
