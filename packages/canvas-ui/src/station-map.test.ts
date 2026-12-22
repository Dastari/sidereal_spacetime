import { afterEach, describe, expect, it, vi } from "vitest";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import {
  stationGuide,
  stationWays,
  type WayPlace,
} from "@sidereal/content/station-wayfinding";
import { kitFixture } from "./kit/test-fixture";
import {
  createStationMap,
  guideSteps,
  mapFit,
  mapPlaces,
  searchPlaces,
} from "./station-map";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const here: WayPlace = {
  wing: "main",
  deck: 2,
  room: "arrivals",
  at: [130, 123],
};
const ways = stationWays(plan);

describe("finding a place", () => {
  const places = mapPlaces(ways, here);
  it("lists every public room with a true walking distance", () => {
    expect(places.length).toBe(ways.rooms.size);
    expect(places.find((p) => p.room === "arrivals")!.distance).toBe(0);
    for (const p of places)
      if (p.room !== "ore" && p.room !== "arrivals")
        expect(p.distance, p.room).toBeGreaterThan(0);
  });
  it("finds rooms by name, code, berth, shop sign and area", () => {
    const first = (text: string) => searchPlaces(places, text)[0]?.room;
    expect(first("berth n2")).toBe("wharf");
    expect(first("noodles")).toBe("food");
    expect(first("security")).toBe("security");
    expect(first("2-F2")).toBe("h2");
    expect(searchPlaces(places, "medical").length).toBeGreaterThan(0);
    expect(searchPlaces(places, "xyzzy")).toEqual([]);
  });
  it("tells the way across decks in a few lines", () => {
    const target = [...ways.rooms.values()].find((r) => r.deck === 3)!;
    const steps = guideSteps(plan, stationGuide(ways, here, target.id)!);
    expect(steps.some((s) => /(Lift|Stairs) to deck 3/.test(s))).toBe(true);
    expect(steps.at(-1)).toBe(`Arrive at ${target.name}`);
  });
  it("keeps every room of every deck inside the map", () => {
    const r = { x: 10, y: 20, w: 640, h: 420 };
    const { point } = mapFit(r, plan, "main");
    for (const { rect } of plan.rooms)
      for (const p of [
        [rect[0], rect[1]],
        [rect[2], rect[3]],
      ] as const) {
        const [x, y] = point([...p]);
        expect(x).toBeGreaterThanOrEqual(r.x);
        expect(x).toBeLessThanOrEqual(r.x + r.w);
        expect(y).toBeGreaterThanOrEqual(r.y);
        expect(y).toBeLessThanOrEqual(r.y + r.h);
      }
  });
});

for (const [name, w, h] of [
  ["a desktop", 1280, 720],
  ["a phone", 390, 800],
] as const)
  describe(`the window on ${name}`, () => {
    const open = () => {
      const f = kitFixture(w, h);
      let guiding: string | undefined;
      const guide = vi.fn((room: string | undefined) => {
        guiding = room;
      });
      const close = vi.fn();
      const map = createStationMap(() => ({ plan, here, guiding }), {
        guide,
        close,
        reducedMotion: () => true,
      });
      f.ui.draw = () => map.draw(f.ui);
      f.paint();
      return { f, map, guide, close };
    };
    it("lights and puts out the floor line to a tapped room", () => {
      const { f, guide } = open();
      f.click("station-map-room-security");
      f.click("Light the way on the floor");
      expect(guide).toHaveBeenLastCalledWith("security");
      f.click("Put the floor line out");
      expect(guide).toHaveBeenLastCalledWith(undefined);
    });
    it("cannot guide to where you stand, and changes deck", () => {
      const { f, guide } = open();
      f.click("station-map-room-arrivals");
      f.click("station-map-guide");
      expect(guide).not.toHaveBeenCalled();
      expect(f.has("station-map-room-security")).toBe(true);
      f.click(f.has("Deck 3") ? "Deck 3" : "station-map-deck-3");
      expect(f.has("station-map-room-security")).toBe(false);
    });
    it("searches by typing and picks the first match with Enter", () => {
      const { f, guide } = open();
      f.click("station-map-search");
      f.type("noodles");
      f.key("Enter");
      f.click("Light the way on the floor");
      expect(guide).toHaveBeenLastCalledWith("food");
    });
  });
