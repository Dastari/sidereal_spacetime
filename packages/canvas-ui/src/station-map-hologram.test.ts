import { afterEach, describe, expect, it, vi } from "vitest";
import {
  KEYSTONE_PLAN as plan,
  NELCYNDA_PLAN,
  TUMBE_PLAN,
} from "@sidereal/content/station-plan";
import type { WayPlace } from "@sidereal/content/station-wayfinding";
import type { HologramPicture } from "./hologram-model";
import { kitFixture, touchScreen } from "./kit/test-fixture";
import { OWN_SHIP, stationHologram } from "./station-hologram";
import { createStationMap, type StationMapState } from "./station-map";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const here: WayPlace = {
  ...{ wing: "main", deck: 2, room: "arrivals", at: [130, 123] },
};
const every = new Set(plan.rooms.filter((r) => !r.secret).map(({ id }) => id));

function open(
  given: Partial<StationMapState> = {},
  actions: Partial<Parameters<typeof createStationMap>[1]> = {},
  [w, h] = [1680, 980],
) {
  const f = kitFixture(w, h),
    pictures: HologramPicture[] = [],
    said: string[] = [];
  f.ui.ctx.fillText = (text) => void said.push(text);
  vi.spyOn(f.ui, "hasHologram", "get").mockReturnValue(true);
  vi.spyOn(f.ui, "hologram").mockImplementation((p) => void pictures.push(p));
  const state: StationMapState = {
      ...{ plan, here, ownShip: { berth: "N2", name: "Heron" } },
      known: { seen: every, told: new Set() },
      ...given,
    },
    guide = vi.fn((room: string | undefined, ship?: boolean) => {
      state.guiding = room;
      state.guidingShip = !!ship;
    }),
    map = createStationMap(() => state, {
      ...{ guide, close: vi.fn(), reducedMotion: () => true },
      ...actions,
    });
  f.ui.draw = () => map.draw(f.ui);
  f.paint();
  return {
    ...{ f, map, state, guide, pictures },
    last: () => pictures.at(-1)!,
    words() {
      said.length = 0;
      f.paint();
      return said.join("|");
    },
    right(name: string) {
      const { x, y, w, h } = f.find(name).rect;
      f.find(name).context!({
        ...{ x: x + w / 2, y: y + h * 0.75, button: 2, shiftKey: false },
      });
      f.paint();
    },
  };
}
describe("a destination from a right click", () => {
  it("lights the way to a room and puts it out again", () => {
    const { f, guide, right, last } = open();
    expect(last().way).toBeUndefined();
    right("station-map-room-factory");
    f.click("Set destination");
    expect(guide).toHaveBeenLastCalledWith("factory");
    expect(last().way!.length).toBeGreaterThan(0);
    right("station-map-room-factory");
    f.click("Clear destination");
    expect(guide).toHaveBeenLastCalledWith(undefined);
  });
  it("leads back to the own ship, from its sign on the map and from the list", () => {
    const { f, guide, right, words } = open();
    right(`station-map-room-${OWN_SHIP}`);
    f.click("Set destination");
    expect(guide).toHaveBeenLastCalledWith("wharf", true);
    expect(words()).toContain("Your ship is at Berth N2");
    f.click("station-map-guide");
    expect(guide).toHaveBeenLastCalledWith(undefined);
    right(`station-map-places:${OWN_SHIP}`);
    f.click("Set destination");
    expect(guide).toHaveBeenLastCalledWith("wharf", true);
  });
  it("finds a ship that stands in its own hangar, a room that is on nobody's map", () => {
    const { f, guide, right } = open({
      ownShip: { berth: "P1", name: "Heron" },
      known: { seen: new Set(["arrivals"]), told: new Set() },
    });
    right(`station-map-places:${OWN_SHIP}`);
    f.click("Set destination");
    const { hangar } = plan.berths.find(({ id }) => id === "P1")!;
    expect(guide).toHaveBeenLastCalledWith(hangar, true);
  });
  it("leads along the signs where no way is known, and names no room on it", () => {
    const { f, guide, words } = open({
      here: { wing: "main", deck: 2, room: "street", at: [60, 60] },
      known: { seen: new Set(["street", "wharf", "general"]), told: new Set() },
    });
    f.click(`station-map-places:${OWN_SHIP}`);
    const said = words();
    expect(said).toContain("Follow the station signs");
    expect(said).toContain("Your ship is at Berth N2");
    expect(said).not.toMatch(/atrium|security|market row/i);
    f.click("Set destination");
    expect(guide).toHaveBeenLastCalledWith("wharf", true);
    f.click("station-map-places:general");
    f.click("Set destination");
    expect(guide).toHaveBeenLastCalledWith("general");
  });
  it("offers nothing where they stand or to where no way is known", () => {
    const { f, guide, right } = open({
      known: { seen: new Set(["arrivals", "vault"]), told: new Set() },
    });
    for (const room of ["arrivals", "vault"]) {
      right(`station-map-places:${room}`);
      f.click("Set destination");
    }
    expect(guide).not.toHaveBeenCalled();
  });
  it("works on the flat map too", () => {
    const { f, guide, right } = open();
    vi.spyOn(f.ui, "hasHologram", "get").mockReturnValue(false);
    f.paint();
    right("station-map-room-security");
    f.click("Set destination");
    expect(guide).toHaveBeenLastCalledWith("security");
    right(`station-map-mark-${OWN_SHIP}`);
    f.click("Set destination");
    expect(guide).toHaveBeenLastCalledWith("wharf", true);
  });
});
describe("the view", () => {
  it("turns in 3D, slides from above, and keeps what was chosen for the next time", () => {
    let above = false;
    const places = new Map(),
      keep = {
        places,
        above: { get: () => above, set: (v: boolean) => void (above = v) },
      },
      first = open({}, keep),
      eye = () => Array.from(first.last().eye);
    const before = eye();
    first.f.drag("station-map-plot", 120, 0);
    expect(eye()).not.toEqual(before);
    const turned = eye();
    first.map.close!();
    expect(Array.from(open({}, keep).last().eye)).toEqual(turned);

    const top = open({}, keep);
    top.f.click("station-map-look-top");
    expect(above).toBe(true);
    const straight = Array.from(top.last().eye);
    top.f.drag("station-map-plot", 120, 0);
    const slid = Array.from(top.last().eye);
    // Only the place has changed, not the direction.
    expect(slid.slice(0, 12)).toEqual(straight.slice(0, 12));
    expect(slid).not.toEqual(straight);
  });
  it("slides with the middle button, which chooses nothing, and lights the room under the pointer", () => {
    const { f, last, words } = open(),
      before = Array.from(last().eye),
      { x, y, w, h } = f.find("station-map-room-arena").rect,
      at = [x + w / 2, y + h / 2 + 30] as const;
    f.pointer("pointermove", ...at);
    f.paint();
    expect(last().hot).toBeTypeOf("number");
    f.pointer("pointerdown", ...at, { button: 1 });
    f.pointer("pointermove", at[0] + 90, at[1], { button: 1 });
    f.pointer("pointerup", at[0] + 90, at[1], { button: 1 });
    f.paint();
    expect(Array.from(last().eye).slice(0, 12)).toEqual(before.slice(0, 12));
    expect(Array.from(last().eye)).not.toEqual(before);
    expect(words()).toContain("Where do you want to go?");
  });
  it("shows all decks at first and one alone when asked, with the others faint", () => {
    const { f, last } = open();
    expect(Math.min(...last().light)).toBeGreaterThan(0.5);
    f.click("station-map-deck-2");
    expect(last().light.filter((v) => v > 0.5)).toHaveLength(1);
    f.click("station-map-fit");
    expect(Math.min(...last().light)).toBeGreaterThan(0.5);
  });
  it("opens with the way that is lit", () => {
    const { last, words } = open({ guiding: "wharf", guidingShip: true });
    expect(last().way!.length).toBeGreaterThan(0);
    expect(words()).toContain("Clear destination");
  });
  it("chooses a place with a finger on a phone", async () => {
    touchScreen();
    const { f, words } = open({}, {}, [390, 844]);
    await vi.waitFor(() => expect(f.ui.phone).toBeDefined());
    f.paint();
    const { x, y, w, h } = f.find("station-map-room-arena").rect,
      touch = { pointerType: "touch" };
    f.pointer("pointerdown", x + w / 2, y + h / 2, touch);
    f.pointer("pointerup", x + w / 2, y + h / 2, touch);
    expect(words()).toContain("Set destination");
  });
});
describe("what somebody knows", () => {
  it("moves a name aside only within its own room", () => {
    const names = plan.rooms.filter((r) => r.deck === 2 && !r.secret);
    for (const at of [
      [120, 133],
      [142, 133],
      [134, 117],
    ] as const) {
      const room = at[1] > 128 ? "wharf" : "arrivals",
        { f, guide } = open({
          here: { wing: "main", deck: 2, room, at: [...at] },
          known: {
            seen: new Set(["wharf", "arrivals", "security", "lounge"]),
            told: new Set(),
          },
        });
      let shown = 0;
      for (const { id } of names) {
        const name = `station-map-room-${id}`;
        if (id === room || !f.has(name)) continue;
        const { x, y, w, h } = f.find(name).rect;
        // What lies on the floor under its sign, asked of the picture and not of the sign.
        f.find("station-map-plot").context!({
          ...{ x: x + w / 2, y: y + h * 0.75, button: 2, shiftKey: false },
        });
        f.paint();
        f.click("Set destination");
        expect(guide, id).toHaveBeenLastCalledWith(id);
        shown++;
      }
      expect(shown).toBeGreaterThan(1);
    }
  });
  it("has no shape, no name and no place for a room that they have not seen", () => {
    const secret = {
        ...plan,
        rooms: plan.rooms.map((r) =>
          r.id === "food" ? { ...r, secret: true } : r,
        ),
      },
      seen = new Set(["arrivals", "atrium", "promw"]),
      known = stationHologram(secret, seen)!,
      without = stationHologram(
        {
          ...secret,
          doors: plan.doors.filter((d) => ![d.a, d.b].includes("food")),
        },
        seen,
      )!;
    expect([...known.rooms.keys()].sort()).toEqual([...seen].sort());
    // Not even its door tells of it.
    expect(known.model.lines.length).toBe(without.model.lines.length);
    const { rect } = plan.rooms.find(({ id }) => id === "food")!,
      all = stationHologram(plan, undefined)!,
      at = [(rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2] as const;
    expect(all.pick(all.decks.indexOf(2), ...at)).toBe("food");
    expect(known.pick(known.decks.indexOf(2), ...at)).toBeUndefined();
  });
  it("shows the parts of a station where they stand, each room under its own point", () => {
    for (const station of [plan, TUMBE_PLAN, NELCYNDA_PLAN]) {
      const shown = stationHologram(station, undefined)!;
      expect(shown.rooms.size).toBeGreaterThan(3);
      for (const { id, layer, middle } of shown.rooms.values())
        expect(shown.pick(layer, ...middle), id).toBe(id);
    }
  });
});
