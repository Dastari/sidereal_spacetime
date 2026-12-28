import { afterEach, describe, expect, it, vi } from "vitest";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import {
  stationGuide,
  stationWays,
  type WayPlace,
} from "@sidereal/content/station-wayfinding";
import { kitFixture } from "./kit/test-fixture";
import { createMapView, overlap, symbolSize } from "./kit/data/map-view";
import { stationMapLayout } from "./station-map-layout";
import {
  createStationMap,
  deckScene,
  guideSteps,
  mapPlaces,
  roomMark,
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

it("marks restricted rooms only after they are seen and never marks secret rooms", () => {
  const seen = new Set(["council"]);
  const marked = () =>
    deckScene(plan, "main", 3, { seen }).lines.some((l) =>
      l.id.startsWith("stripe-traffic-"),
    );
  expect(marked()).toBe(false);
  seen.add("traffic");
  expect(marked()).toBe(true);
  const hidden = {
    ...plan,
    rooms: plan.rooms.map((r) =>
      r.id === "traffic" ? { ...r, secret: true } : r,
    ),
  };
  expect(
    deckScene(hidden, "main", 3, { seen }).lines.some((l) =>
      l.id.startsWith("stripe-traffic-"),
    ),
  ).toBe(false);
});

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
    expect(first("noodle")).toBe("food");
    expect(first("heavy fabricator")).toBe("factory");
    expect(first("station core")).toBe("factory");
    expect(first("security")).toBe("security");
    expect(first("2-F14")).toBe("hangar-lobby");
    expect(searchPlaces(places, "medical").length).toBeGreaterThan(0);
    expect(searchPlaces(places, "xyzzy")).toEqual([]);
  });
  it("tells the way across decks in a few lines", () => {
    const target = [...ways.rooms.values()].find((r) => r.deck === 3)!;
    const steps = guideSteps(plan, stationGuide(ways, here, target.id)!);
    expect(steps.some((s) => /(Lift|Stairs) to deck 3/.test(s))).toBe(true);
    expect(steps.at(-1)).toBe(`Arrive at ${target.name}`);
  });
  it("leads a crew out of its own hangar, which is on nobody's map", () => {
    const ways = stationWays(plan);
    for (const { hangar, wing, at } of plan.berths)
      if (hangar) {
        const here = { wing, deck: -1, room: hangar, at };
        expect(ways.rooms.has(hangar)).toBe(false);
        expect(ways.walk(here, "general")?.[0]?.id).toBe(`${hangar}--way`);
        expect(
          guideSteps(plan, stationGuide(ways, here, "general")!).length,
        ).toBeGreaterThan(2);
      }
  });
  it("goes up to a serving counter, and never through it", () => {
    const [x0, y0, , y1] = ways.rooms.get("exchange")!.rect,
      inside = { wing: "main", deck: 2, room: "exchange" },
      doors = (from: WayPlace, to: string) =>
        ways.walk(from, to)!.map(({ id }) => id);
    expect(
      doors({ ...inside, at: [x0 + 5, (y0 + y1) / 2] }, "general")[0],
    ).toBe("street--exchange");
    // At the counter one stands in the hall in front of it.
    const served: WayPlace = { ...inside, at: [78, y0 + 0.3] };
    expect(ways.walk(served, "promw")).toEqual([]);
    expect(doors(served, "general")).toHaveLength(1);
    expect(doors({ ...here, room: "atrium" }, "exchange").at(-1)).toBe(
      "exchange--promw",
    );
  });
  it("runs out in the room between two doors in one wall, not under what stands along it", () => {
    const [x0, y0] = ways.rooms.get("exchange")!.rect,
      way = stationGuide(
        ways,
        { wing: "main", deck: 2, room: "exchange", at: [x0 + 5, y0 + 3] },
        "inspect",
      )!,
      street = way.legs.find(({ room }) => room === "street")!,
      [from, ...turns] = street.points,
      to = turns.pop()!;
    // Both doors are in the east wall of the street.
    expect(to[0]).toBe(from![0]);
    expect(turns).toHaveLength(2);
    for (const [x] of turns) expect(from![0] - x).toBeGreaterThanOrEqual(2);
  });
  it("goes round the stairs and lifts that stand in a room", () => {
    const rooms = [...ways.rooms.values()];
    for (const from of rooms.filter(({ deck }) => deck === 2))
      for (const to of rooms) {
        const [x0, y0, x1, y1] = from.rect,
          way = stationGuide(
            ways,
            { ...from, room: from.id, at: [(x0 + x1) / 2, (y0 + y1) / 2] },
            to.id,
          );
        for (const leg of way?.legs.slice(1, -1) ?? [])
          for (const { id, rect, stops } of plan.links)
            if (stops.some((s) => s.room === leg.room && s.deck === leg.deck))
              for (const [i, b] of leg.points.slice(1).entries()) {
                const a = leg.points[i]!;
                for (let t = 0; t <= 1; t += 0.05) {
                  const x = a[0] + (b[0] - a[0]) * t,
                    y = a[1] + (b[1] - a[1]) * t,
                    inside =
                      x > rect[0] + 0.1 &&
                      x < rect[2] - 0.1 &&
                      y > rect[1] + 0.1 &&
                      y < rect[3] - 0.1;
                  if (inside) throw Error(`${from.id} → ${to.id}: ${id}`);
                }
              }
      }
  });
  it("begins at the door of a lift, for somebody in it and on the deck it brings them to", () => {
    const lift = plan.links.find(({ id }) => id === "l1-lift-3")!,
      [x0, y0, x1, y1] = lift.rect,
      place = { wing: "main", deck: 3, room: "ring" },
      inside = stationGuide(
        ways,
        { ...place, at: [x0 + 0.8, y0 + 1] },
        "guild",
      )!,
      below = { wing: "main", deck: 2, room: "atrium" },
      up = stationGuide(ways, { ...below, at: [x0 - 2, y0 + 2] }, "guild")!,
      door = [x1, (y0 + y1) / 2];
    expect(inside.legs[0]!.points[0]).toEqual(door);
    expect(up.legs.map(({ deck }) => deck).slice(0, 2)).toEqual([2, 3]);
    expect(up.legs[1]!.points[0]).toEqual(door);
    expect(up.legs[1]!.points.length).toBeGreaterThan(1);
  });
  it("shows every room and berth of a deck, in one frame for all decks", () => {
    const decks = [...new Set(plan.rooms.map((room) => room.deck))];
    const scenes = decks.map((deck) => deckScene(plan, "main", deck));
    for (const { bounds, areas } of scenes) {
      expect(bounds).toEqual(scenes[0].bounds);
      const [x0, y0, x1, y1] = bounds;
      for (const [x, y] of areas.flatMap((area) => area.loops[0])) {
        expect(x).toBeGreaterThanOrEqual(x0);
        expect(x).toBeLessThanOrEqual(x1);
        expect(y).toBeGreaterThanOrEqual(y0);
        expect(y).toBeLessThanOrEqual(y1);
      }
    }
    const marks = scenes.flatMap((scene) => scene.marks.map((m) => m.text));
    for (const berth of plan.berths)
      if (berth.wing === "main" && berth.kind !== "eva")
        expect(marks).toContain(berth.id);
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
    it("keeps the whole deck in view, and brings a chosen room to the middle when zoomed in", () => {
      const { f } = open();
      const plot = f.find("station-map-plot").rect;
      const hall = f.find("station-map-room-arrivals").rect;
      expect(hall.x).toBeGreaterThanOrEqual(plot.x);
      expect(hall.x + hall.w).toBeLessThanOrEqual(plot.x + plot.w);
      f.click("station-map-in");
      f.click("station-map-search");
      f.type("security");
      f.key("Enter");
      f.paint();
      const room = f.find("station-map-room-security").rect;
      expect(room.x + room.w / 2).toBeCloseTo(plot.x + plot.w / 2);
      expect(room.y + room.h / 2).toBeCloseTo(plot.y + plot.h / 2);
    });
    it("searches by typing and picks the first match with Enter", () => {
      const { f, guide } = open();
      f.click("station-map-search");
      f.type("noodle");
      f.key("Enter");
      f.click("Light the way on the floor");
      expect(guide).toHaveBeenLastCalledWith("food");
    });
    it("labels pinned quest rooms in capitals", () => {
      const f = kitFixture(w, h);
      const drawn: string[] = [];
      f.ui.ctx.fillText = (text) => void drawn.push(text);
      const map = createStationMap(
        () => ({
          plan,
          here,
          questPins: [{ room: "security", name: "Find your feet" }],
        }),
        { guide: vi.fn(), close: vi.fn(), reducedMotion: () => true },
      );
      f.ui.draw = () => map.draw(f.ui);
      f.paint();
      f.click("station-map-room-security");
      drawn.length = 0;
      f.paint();
      expect(drawn.some((t) => t.includes("FIND YOUR FEET"))).toBe(true);
    });
  });

it("leads to the front of a lift or stair and away from it, never along its side", () => {
  const bumps: string[] = [];
  let seen = 0;
  for (const from of plan.rooms)
    for (const to of ["ring", "general", "wlobby"]) {
      const guide = stationGuide(
        ways,
        {
          wing: from.wing,
          deck: from.deck,
          room: from.id,
          at: [
            (from.rect[0] + from.rect[2]) / 2,
            (from.rect[1] + from.rect[3]) / 2,
          ],
        },
        to,
      );
      for (const leg of guide?.legs ?? []) {
        const link = plan.links.find(({ id }) => id === leg.link?.id),
          end = leg.points.at(-1)!,
          before = leg.points.at(-2);
        if (link?.kind !== "lift" || !before) continue;
        seen++;
        const [x0, , x1] = link.rect,
          across = end[0] === x0 || end[0] === x1 ? 0 : 1;
        // The last stretch goes straight at the door.
        if (Math.abs(before[1 - across]! - end[1 - across]!) > 0.3)
          bumps.push(`${from.id} > ${link.id}, ${before} > ${end}`);
      }
    }
  expect(seen).toBeGreaterThan(20);
  expect([...new Set(bumps)]).toEqual([]);
});

describe("a map of what one knows", () => {
  const secret = {
    ...plan,
    rooms: plan.rooms.map((r) =>
      r.id === "food" ? { ...r, secret: true } : r,
    ),
  };
  const seen = new Set(["arrivals", "atrium", "promw", "vault"]);
  const open = (
    known = { seen, told: new Set(["medical", "hotel"]) },
    extra: Partial<Parameters<typeof createStationMap>[1]> = {},
    at: WayPlace | null = here,
  ) => {
    const f = kitFixture(1280, 720),
      drawn: string[] = [];
    f.ui.ctx.fillText = (text) => void drawn.push(text);
    const guide = vi.fn(),
      state = { plan: secret, here: at ?? undefined, known };
    const map = createStationMap(() => state, {
      guide,
      close: vi.fn(),
      reducedMotion: () => true,
      ...extra,
    });
    f.ui.draw = () => map.draw(f.ui);
    f.paint();
    const said = () => {
      drawn.length = 0;
      f.paint();
      return drawn.join("|");
    };
    return { f, map, guide, said, state };
  };
  it("draws and lists only the rooms they have seen, and signs as names at the edge", () => {
    const { f, said } = open();
    f.click("station-map-fit");
    for (const id of ["arrivals", "atrium", "promw", "vault"])
      expect(f.has(`station-map-room-${id}`), id).toBe(true);
    for (const id of ["security", "guns", "medical", "food"])
      expect(f.has(`station-map-room-${id}`), id).toBe(false);
    expect(said()).toContain("MEDICAL");
    expect(said()).not.toContain("WEAPONS");
  });
  it("says nothing of a secret room: no name, no find, no door, no count", () => {
    const { f, said } = open();
    const open_ = plan.rooms.filter(
      (r) => r.access === "public" && r.kind !== "void",
    ).length;
    expect(said()).toContain(`You know 3 of ${open_ - 1} public places`);
    f.click("station-map-search");
    f.type("noodle");
    expect(said()).toContain("Nothing by that name");
    const doors = (rooms: Set<string>) =>
      deckScene(secret, "main", 2, { seen: rooms }).lines.length;
    // Only the door to it goes away; found, the room is there like any other.
    const all = deckScene(plan, "main", 2, { seen }).lines.length,
      toFood = plan.doors.filter(
        (d) =>
          d.kind !== "window" &&
          ((d.a === "food" && seen.has(d.b)) ||
            (d.b === "food" && seen.has(d.a))),
      ).length;
    expect(toFood).toBeGreaterThan(0);
    expect(doors(seen)).toBe(all - toFood);
    expect(
      deckScene(secret, "main", 2, { seen: new Set([...seen, "food"]) }).areas,
    ).toHaveLength(5);
  });
  it("leads to a place that they only read about, and through known rooms to others", () => {
    const { f, map, guide, said } = open();
    map.select("medical");
    expect(said()).toContain("You only know the name");
    f.click("Light the way on the floor");
    expect(guide).toHaveBeenLastCalledWith("medical");
    // Known, but no known way leads there.
    map.select("vault");
    expect(said()).toContain("No way there that you know");
  });
  it("opens as it was left", () => {
    const places = new Map(),
      first = open(undefined, { places });
    first.f.click("station-map-fit");
    first.f.click("station-map-in");
    first.f.paint();
    const width = () => first.f.find("station-map-room-arrivals").rect.w,
      left = width();
    first.map.close!();
    const again = open(undefined, { places });
    expect(again.f.find("station-map-room-arrivals").rect.w).toBeCloseTo(left);
  });
  it("shows a station from far away, without a way to it", () => {
    const { f, map } = open(undefined, {}, null);
    f.click("station-map-fit");
    map.select("atrium");
    f.paint();
    expect(f.has("station-map-guide")).toBe(false);
    expect(f.has("station-map-you")).toBe(false);
  });
});

describe("windows of every shape", () => {
  const main = plan.rooms.filter(
      (q) => q.deck === 2 && q.wing === "main" && q.access === "public",
    ),
    sizes = [
      [1280, 720],
      [1920, 1080],
      [3440, 1440],
      [1700, 480],
      [844, 390],
      [768, 1024],
      [390, 844],
      [360, 640],
    ] as const;
  it("draws rooms with one scale, turned only where the station gets much larger", () => {
    const turned: string[] = [];
    for (const [w, h] of sizes) {
      const f = kitFixture(w, h),
        map = createStationMap(() => ({ plan, here }), {
          guide: vi.fn(),
          close: vi.fn(),
          reducedMotion: () => true,
        });
      f.ui.draw = () => map.draw(f.ui);
      f.paint();
      const scales = main.flatMap(({ id, rect: [x0, y0, x1, y1] }) => {
        const { rect } = f.find(`station-map-room-${id}`),
          across = Math.abs(rect.w / (x1 - x0) - rect.h / (y1 - y0)) < 1e-6;
        if (!across && !turned.includes(`${w}x${h}`)) turned.push(`${w}x${h}`);
        return across
          ? [rect.w / (x1 - x0), rect.h / (y1 - y0)]
          : [rect.w / (y1 - y0), rect.h / (x1 - x0)];
      });
      expect(
        Math.max(...scales) - Math.min(...scales),
        `${w}x${h}`,
      ).toBeLessThan(1e-6);
    }
    expect(turned).toEqual(["390x844"]);
  });
  it("gives every part its own place in the window", () => {
    for (const [w, h] of sizes)
      for (const station of [
        { w: 220, h: 144 },
        { w: 26, h: 90 },
        { w: 300, h: 40 },
      ])
        for (const chosen of [false, true]) {
          const { map, list, detail, legend } = stationMapLayout(
              { x: 0, y: 0, w: w - 48, h: h - 80 },
              station,
              chosen,
            ),
            parts = [map, list, detail, ...(legend ? [legend] : [])],
            what = `${w}x${h}, ${station.w}x${station.h}`;
          for (const [i, a] of parts.entries()) {
            expect(a.w, what).toBeGreaterThan(200);
            expect(a.x + a.w, what).toBeLessThanOrEqual(w - 48 + 0.01);
            expect(a.y + a.h, what).toBeLessThanOrEqual(h - 80 + 0.01);
            for (const b of parts.slice(i + 1))
              expect(
                a.x + a.w <= b.x ||
                  b.x + b.w <= a.x ||
                  a.y + a.h <= b.y ||
                  b.y + b.h <= a.y,
                what,
              ).toBe(true);
          }
        }
  });
  it("moves and zooms a turned map with the pointer", () => {
    const f = kitFixture(400, 400),
      view = createMapView(f.ui, "tall", {
        label: "Tall",
        limits: [0.01, 9],
        reducedMotion: () => true,
      }),
      r = { x: 0, y: 0, w: 200, h: 400 };
    let frame!: ReturnType<typeof view.draw>;
    f.ui.draw = () => {
      frame = view.draw(r, { bounds: [0, 0, 80, 20] }, { turned: true });
    };
    f.paint();
    // East is at the bottom and north on the right.
    const [x, y] = frame.pixel([40, 10]);
    expect(frame.pixel([50, 10])[1]).toBeGreaterThan(y);
    expect(frame.pixel([40, 15])[0]).toBeGreaterThan(x);
    expect(frame.place(...frame.pixel([33, 7]))).toEqual([
      expect.closeTo(33),
      expect.closeTo(7),
    ]);
    const plot = f.find("tall-plot"),
      before = frame.pixel([40, 10]);
    plot.drag!(12, -30);
    f.paint();
    const after = frame.pixel([40, 10]);
    expect(after[0] - before[0]).toBeCloseTo(12);
    expect(after[1] - before[1]).toBeCloseTo(-30);
  });
  it("keeps a hangar name and symbol visible beside north on a landscape phone", () => {
    const f = kitFixture(844, 390),
      view = createMapView(f.ui, "hangar", {
        label: "Hangar",
        limits: [0.01, 9],
      }),
      plot = { x: 26, y: 110, w: 400, h: 250 };
    // The player stands below and to the right of the room centre, by the stairs.
    view.start({ x: 41, y: -13.5, scale: 0.1 });
    let frame!: ReturnType<typeof view.draw>;
    f.ui.draw = () => {
      frame = view.draw(
        plot,
        {
          bounds: [1, -24, 55, 18],
          areas: [
            {
              id: "P1",
              name: "YOUR HANGAR",
              symbol: () => {},
              loops: [
                [
                  [1, -24],
                  [55, -24],
                  [55, 18],
                  [1, 18],
                ],
              ],
            },
          ],
        },
        { north: true },
      );
    };
    f.paint();
    const label = frame.words.get("P1")!;
    expect(label.w).toBeGreaterThan(34);
    expect(overlap(label, { x: plot.x + 8, y: plot.y + 8, w: 38, h: 38 })).toBe(
      0,
    );
    expect(overlap(label, plot)).toBeCloseTo(label.w * label.h);
  });
  it("keeps the names of rooms clear of stairs, lifts and berths", () => {
    const f = kitFixture(1700, 1000),
      view = createMapView(f.ui, "names", {
        label: "Names",
        limits: [0.01, 9],
        reducedMotion: () => true,
      }),
      base = deckScene(plan, "main", 2);
    let frame!: ReturnType<typeof view.draw>;
    f.ui.draw = () => {
      frame = view.draw(
        { x: 0, y: 0, w: 1300, h: 850 },
        {
          ...base,
          areas: base.areas.map((area) => ({ ...area, symbol: () => {} })),
          marks: base.marks.map((mark) => ({ ...mark, size: 22 })),
        },
      );
    };
    f.paint();
    const hidden = [...frame.words].filter(([, box]) =>
      base.marks
        .filter(({ push }) => !push)
        .some((mark) => {
          const [x, y] = frame.pixel(mark.at);
          return overlap(box, { x: x - 11, y: y - 11, w: 22, h: 22 }) > 12;
        }),
    );
    expect(hidden.map(([id]) => id)).toEqual([]);
  });
  it("keeps the mark of a room's state off its symbol", () => {
    for (const [w, h] of [
      [30, 50],
      [50, 80],
      [80, 80],
      [250, 160],
    ] as const) {
      const room = { x: 100, y: 100, w, h },
        side = symbolSize(room),
        symbol = {
          x: 100 + (w - side) / 2,
          y: 100 + (h - side) / 2,
          w: side,
          h: side,
        },
        mark = roomMark(room, symbol);
      expect(overlap(mark, symbol), `${w} x ${h}`).toBe(0);
      expect(overlap(mark, room), `${w} x ${h}`).toBeCloseTo(mark.w * mark.h);
    }
  });
});
