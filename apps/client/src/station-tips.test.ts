import { describe, expect, it } from "vitest";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { KEYSTONE_SERVICES } from "@sidereal/content/station-services";
import { npcsOf, shopNpc } from "@sidereal/content/npcs";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { STATION_SHOPS, stationShop } from "@sidereal/content/station-shops";
import {
  stationPieceRows,
  stationThingId,
} from "@sidereal/content/station-things";
import type { BodyPose } from "@sidereal/sim/object-actions";
import { allStationSeats, type StationSeat } from "@sidereal/sim/station-seats";
import {
  stationStructure,
  wingToStation,
} from "@sidereal/sim/station-structure";
import { pointerOffers, readObjectTip } from "./object-tip";
import { stationTips, type StationTipsInput } from "./station-tips";

const row = { stationId: "s", planId: "keystone", planRevision: 1 },
  station = stationStructure("keystone", 1)!;
type Place = { deck: number; x: number; y: number };
const tipsAt = (at: Place, more: Partial<StationTipsInput> = {}) =>
  stationTips(station, {
    spot: { station: row, ...at },
    people: [],
    lines: [],
    ...more,
  });
/** The tooltip of somebody there, who may have clicked on something. */
const tipAt = (
  at: Place,
  more: Partial<StationTipsInput> = {},
  ask: { pose?: BodyPose; selected?: string; previous?: string } = {},
) =>
  readObjectTip({
    ...tipsAt(at, { sitting: ask.pose === "seated", ...more }),
    actor: { pose: ask.pose ?? "standing" },
    at,
    facing: 0,
    ...ask,
  });
const says = (tip: ReturnType<typeof readObjectTip>) =>
  tip?.rows.map(({ label, why, key }) => [label, why ?? key]);
const chairs = [...allStationSeats(station)].filter(
  ({ spec, main }) => spec.pose === "sit" && main,
);
const gap = (a: Place, b: Place) =>
  a.deck === b.deck ? Math.hypot(a.x - b.x, a.y - b.y) : Infinity;
const pieceId = (seat: StationSeat) => stationThingId("piece", seat.piece);

describe("seats of a station", () => {
  // The two chairs of the station that stand closest together.
  const [seat, beside] = chairs
      .flatMap((a) =>
        chairs.filter((b) => b.piece > a.piece).map((b) => [a, b] as const),
      )
      .reduce((a, b) => (gap(...b) < gap(...a) ? b : a)),
    on = { deck: seat.deck, x: seat.x, y: seat.y };

  it("offers a chair to whoever stands beside it, and says when it is far", () => {
    const object = tipsAt(on).object(pieceId(seat))!;
    expect(object.offers[0]).toMatchObject({
      verb: "sit",
      run: { kind: "seat", objectId: `s/seat/${seat.id}` },
    });
    const far = tipAt({ ...on, x: on.x + 30 }, {}, { selected: pieceId(seat) });
    expect(far?.by).toBe("selected");
    expect(far?.rows[0]).toMatchObject({ allowed: false, why: "Too far away" });
  });
  it("lets nobody change chairs without getting up", () => {
    // By itself it offers the way up only.
    const own = tipAt(on, {}, { pose: "seated" });
    expect(own?.object.id).toBe(pieceId(seat));
    expect(says(own)).toEqual([["Stand up", "E"]]);
    expect(own?.commands.get("stand")).toEqual({ kind: "stand" });
    // Asked for, the chair beside it says why not, with the answer under it.
    const other = tipAt(on, {}, { pose: "seated", selected: pieceId(beside) })!;
    expect(other.rows.map(({ why, key }) => why ?? key)).toEqual([
      "Stand up first",
      "E",
    ]);
    expect([...other.commands.keys()]).toEqual(["stand"]);
  });
  it("knows when somebody sits there", () => {
    const single = chairs.find(
      (a) => !chairs.some((b) => b.id !== a.id && b.piece === a.piece),
    )!;
    const at = { deck: single.deck, x: single.x + 0.6, y: single.y },
      people = [{ localX: single.x, localY: single.y }];
    expect(
      tipsAt(at, { people }).object(pieceId(single))!.offers[0]!.refusal,
    ).toBe("Taken");
    // A chair that is taken shows that by itself, so it does not come up.
    expect(tipAt(at, { people })?.object.id).not.toBe(pieceId(single));
  });
  it("reaches a switch, a door and a screen from the seat, by an arm's length", () => {
    const door = {
      ways: {
        near: [],
        call: () => undefined,
        door: () => ({
          id: "door",
          verb: "door" as const,
          label: "Open door",
          distanceM: 1.1,
          reachM: 2.2,
          run: { kind: "door" as const, id: "d" },
        }),
      },
    };
    const opening = station.decks.get(on.deck)!.openings[0]!,
      selected = stationThingId("door", opening.id);
    expect(says(tipAt(on, door, { pose: "seated", selected }))).toEqual([
      ["Open door", "E"],
      ["Stand up", "X"],
    ]);
  });
});

describe("what else a station offers", () => {
  const near = (at: Place, more: Partial<StationTipsInput> = {}) =>
    tipsAt(at, more).near.flatMap(({ offers }) =>
      offers
        .filter((o) => !o.blocked && o.distanceM <= o.reachM)
        .map(({ label }) => label),
    );
  it("the shuttle at the berth boards, and nowhere else (#772)", () => {
    const shuttle = (x: number, y: number, deck = 2) =>
      near({ deck, x, y }, { shuttle: true }).includes("Shuttle to your ship");
    // The Wharf's two boards and the one in the Arrivals hall.
    for (const [x, y] of [
      [122, 133],
      [127, 135],
      [181, 132],
      [121, 112],
    ] as const) {
      expect(shuttle(x, y), `${x} ${y}`).toBe(true);
      // The own ship is docked here: one walks aboard.
      expect(near({ deck: 2, x, y })).not.toContain("Shuttle to your ship");
    }
    expect(shuttle(122, 133, 3)).toBe(false);
    expect(shuttle(134, 137)).toBe(false);
    expect(shuttle(100, 136)).toBe(false);
  });
  it("the map at every kiosk, and only beside one on the same deck", () => {
    const kiosks = KEYSTONE_PLAN.fixtures.filter(
      ({ kind }) => kind === "map-kiosk",
    );
    expect(kiosks.length).toBeGreaterThan(5);
    for (const { id, at, room, wing } of kiosks) {
      const { deck } = KEYSTONE_PLAN.rooms.find((r) => r.id === room)!,
        [x, y] = wingToStation(
          KEYSTONE_PLAN.wings.find((w) => w.id === wing)!,
          at,
        );
      const open = (dx: number, dy: number, d = deck) =>
        near({ deck: d, x: x + dx, y: y + dy }).includes("Open the map");
      expect(
        [open(0, -1.4), open(0, 1.4), open(1.4, 0), open(-1.4, 0)],
        id,
      ).toContain(true);
      expect(open(0, -6.4), id).toBe(false);
      expect(open(0, 1.4, 9), id).toBe(false);
    }
  });
  it("the power console in the reactor hall, from where the server takes it", () => {
    const { deck, at } = KEYSTONE_SERVICES.consoles.find(
        (c) => c.room === "plant",
      )!,
      [x, y] = at;
    expect(near({ deck, x, y: y - 1.6 })).toContain("Open POWER CONSOLE");
    expect(near({ deck, x, y: y - 6 })).not.toContain("Open POWER CONSOLE");
  });
  it("a shop at its counter, and what is on show in front of it", () => {
    const shop = stationShop("weapons")!,
      layout = shopLayout(station, shop)!,
      wing = station.plan.wings.find((w) => w.id === layout.wing)!,
      place = ([x, y]: readonly [number, number]) => {
        const p = wingToStation(wing, [x, y]);
        return { deck: layout.deck, x: p[0], y: p[1] };
      };
    const shops = {
      counter: () => ({
        panel: "shop:weapons",
        label: "Shop at Weapons",
      }),
      ware: (_: unknown, definitionId: string) => ({
        panel: `shop:weapons:${definitionId}`,
        label: `Buy ${definitionId}`,
      }),
    };
    const desk = place(layout.desks[0]!.at);
    expect(near(desk, { shops })).toContain("Talk with AISHA");
    // A counter is a row of parts: each of them is the counter.
    const part = stationPieceRows(station.furnish, "guns").find(
        ({ row }) => /^(till|hero|bar)\.mid/.test(row[0]) && !row[3],
      )!,
      id = stationThingId("piece", part.id);
    expect(tipsAt(desk, { shops }).object(id)).toEqual(
      expect.objectContaining({
        id,
        name: "Aisha Masuda",
        note: `Armourer, ${shop.name}`,
      }),
    );
    // The only thing one does with her, close by and when asked for.
    for (const selected of [undefined, id]) {
      const tip = tipAt(desk, { shops }, { selected })!;
      expect(says(tip)).toEqual([["Talk with AISHA", "E"]]);
      expect(tip.commands.get("talk")).toEqual({
        kind: "panel",
        panel: "talk:keystone.weapons",
      });
    }
    const stand = layout.displays.find((d) =>
        d.piece.includes("/stand.plinth-"),
      )!,
      at = place([stand.at[0], stand.at[1] - 0.9]);
    expect(near(at, { shops })).toContain(`Buy ${stand.definitionId}`);
    expect(near({ ...at, deck: 3 }, { shops })).toEqual([]);
    // Without news of the shops nothing is for sale.
    expect(near(at).filter((label) => label.startsWith("Buy"))).toEqual([]);
    const staff = tipsAt(at, { shops }).object(
      stationThingId("staff", "weapons"),
    );
    expect(staff?.offers.map(({ id }) => id)).toEqual(["talk"]);
  });
  it("whoever serves sells nothing by the piece in their tooltip (#915)", () => {
    const shops = {
      counter: (shop: { id: string; name: string }) => ({
        panel: shop.id,
        label: `Shop at ${shop.name}`,
      }),
      ware: (_: unknown, id: string) => ({ panel: id, label: `Buy ${id}` }),
    };
    let kiosks = 0;
    for (const shop of STATION_SHOPS) {
      const layout = shop.closed ? undefined : shopLayout(station, shop);
      if (!layout) continue;
      const wing = station.plan.wings.find((w) => w.id === layout.wing)!,
        [x, y] = wingToStation(wing, [...layout.desks[0]!.at]),
        at = { deck: layout.deck, x, y },
        first = shopNpc(shop)!.name.split(" ")[0];
      const things = [stationThingId("staff", shop.id)];
      if ("fixture" in shop.place) {
        kiosks++;
        things.push(stationThingId("fixture", shop.place.fixture));
      }
      for (const selected of things) {
        expect(says(tipAt(at, { shops }, { selected })), selected).toEqual([
          [`Talk with ${first.toUpperCase()}`, "E"],
        ]);
        // From afar it is one line, and says once that it is too far.
        expect(
          says(tipAt({ ...at, x: x + 30 }, { shops }, { selected })),
          selected,
        ).toEqual([[`Talk with ${first.toUpperCase()}`, "Too far away"]]);
      }
    }
    expect(kiosks).toBeGreaterThan(5);
  });
  it("who serves gives their counter its name, and nothing else (#915)", () => {
    const names = new Set(npcsOf("keystone").map(({ name }) => name)),
      titles = new Set<string>();
    for (const shop of STATION_SHOPS) {
      const layout = shop.closed ? undefined : shopLayout(station, shop);
      if (!layout) continue;
      const wing = station.plan.wings.find((w) => w.id === layout.wing)!,
        [x, y] = wingToStation(wing, [...layout.desks[0]!.at]),
        { object } = tipsAt({ deck: layout.deck, x, y }),
        tip = object(stationThingId("staff", shop.id))!;
      expect(names, shop.id).toContain(tip.name);
      expect(tip.note, shop.id).toContain(shop.name);
      titles.add(tip.name);
      for (const { piece } of layout.displays) {
        const shelf = object(stationThingId("piece", piece));
        if (shelf && shelf.id !== tip.id)
          expect(names, piece).not.toContain(shelf.name);
      }
    }
    expect(titles.size).toBeGreaterThan(20);
  });
  it("every shop at its counter", () => {
    const shops = {
      counter: (shop: { name: string }) => ({
        panel: "",
        label: `At ${shop.name}`,
      }),
      ware: () => undefined,
    };
    for (const shop of STATION_SHOPS) {
      const layout = shop.closed ? undefined : shopLayout(station, shop);
      if (!layout) continue;
      const wing = station.plan.wings.find((w) => w.id === layout.wing)!;
      for (const desk of layout.desks) {
        const [x, y] = wingToStation(wing, [...desk.at]);
        expect(near({ deck: layout.deck, x, y }, { shops }), desk.id).toContain(
          `Talk with ${shopNpc(shop)!.name.split(" ")[0]!.toUpperCase()}`,
        );
      }
    }
  });
  it("a hatch, with what stops one from going out", () => {
    const hatchId = station.decks
      .get(2)!
      .openings.find((o) =>
        tipsAt({ deck: 2, x: 134, y: 136 }).object(
          stationThingId("door", o.id),
        ),
      )!.id;
    const airlock = (refusal?: string) => ({
      airlock: { stationId: "s", hatchId, label: "Go out into space", refusal },
    });
    const at = { deck: 2, x: 134, y: 136 };
    const ask = (refusal?: string) =>
      tipAt(at, airlock(refusal), {
        selected: stationThingId("door", hatchId),
      });
    expect(says(ask("Put on a space suit"))).toEqual([
      ["Go out into space", "Put on a space suit"],
    ]);
    const free = ask()!;
    expect(free.rows[0]!.allowed).toBe(true);
    expect(free.commands.get("airlock")).toEqual({
      kind: "airlock",
      stationId: "s",
    });
  });
  it("nothing for an id that is not of this station", () => {
    const { object } = tipsAt({ deck: 2, x: 134, y: 130 });
    for (const id of ["", "prefab:door:a", "station:piece:nowhere/thing-1"])
      expect(object(id)).toBeUndefined();
  });
});

describe("what the pointer outlines (#916)", () => {
  const shops = {
    counter: () => ({ panel: "shop", label: "Trade" }),
    ware: () => undefined,
  };
  /** From beside the thing, or as far away as asked. */
  const outlined = (
    id: string,
    awayM = 0.5,
    more: Partial<StationTipsInput> = {},
  ) => {
    // Its deck and place are known by its own answer.
    const offering = [...station.decks.keys()]
      .flatMap((deck) => {
        const { object } = tipsAt({ deck, x: 0, y: 0 }, { shops, ...more });
        return object(id) ? [{ deck, box: object(id)!.box }] : [];
      })
      .flatMap(({ deck, box }) =>
        [
          [box[3] + awayM, (box[1] + box[4]) / 2],
          [box[0] - awayM, (box[1] + box[4]) / 2],
          [(box[0] + box[3]) / 2, box[4] + awayM],
          [(box[0] + box[3]) / 2, box[1] - awayM],
        ].map(([x, y]) => ({ deck, x: x!, y: y! })),
      );
    return offering.some((at) =>
      pointerOffers(
        { ...tipsAt(at, { shops, ...more }), actor: { pose: "standing" }, at },
        id,
      ),
    );
  };
  const pieces = [...station.rooms.keys()].flatMap((room) =>
      stationPieceRows(station.furnish, room),
    ),
    fixture = (kind: string) =>
      stationThingId(
        "fixture",
        KEYSTONE_PLAN.fixtures.find((f) => f.kind === kind)!.id,
      );
  const button = (verb: "door" | "lift") => ({
      id: verb,
      verb,
      label: verb,
      distanceM: 0.5,
      reachM: 2.2,
      run: { kind: "door" as const, id: "d" },
    }),
    ways = {
      near: [],
      call: () => button("lift"),
      door: () => button("door"),
    },
    { openings, links } = station.decks.get(2)!,
    door = stationThingId("door", openings[0]!.id),
    lift = stationThingId("link", links[0]!.id);

  it("has a line round what one can use", () => {
    expect(outlined(pieceId(chairs[0]!))).toBe(true);
    expect(outlined(fixture("map-kiosk"))).toBe(true);
    expect(outlined(fixture("power-console"))).toBe(true);
    expect(outlined(door, 0.5, { ways })).toBe(true);
    expect(outlined(lift, 0.5, { ways })).toBe(true);
    expect(outlined(stationThingId("staff", "weapons"))).toBe(true);
  });
  it("has none round it from too far away for a tooltip", () => {
    expect(outlined(pieceId(chairs[0]!), 4.5)).toBe(false);
    expect(outlined(fixture("map-kiosk"), 4.5)).toBe(false);
    expect(outlined(door, 4.5, { ways })).toBe(false);
  });
  it("has none round what one can only look at", () => {
    // A door that opens by itself, a flight of stairs.
    expect(outlined(door)).toBe(false);
    expect(outlined(lift)).toBe(false);
    for (const what of [/plant|planter|tree/, /lamp|light/, /barrel|bin\./]) {
      const seen = pieces.filter(({ row }) => what.test(row[0])).slice(0, 5);
      expect(seen.length, `${what}`).toBeGreaterThan(0);
      for (const { id } of seen)
        expect(outlined(stationThingId("piece", id)), id).toBe(false);
    }
    // Drones, cameras and people passing by have no tooltip at all.
    for (const id of ["drone:1", "station:person:1", "station:staff:none"])
      expect(outlined(id)).toBe(false);
  });
  it("covers a small part of what stands on a station", () => {
    const all = pieces.map(({ id }) => stationThingId("piece", id)),
      { object } = tipsAt({ deck: 2, x: 0, y: 0 }, { shops }),
      use = all.filter((id) => object(id)?.offers.length);
    expect(use.length).toBeGreaterThan(50);
    expect(use.length / all.length).toBeLessThan(0.5);
  });
});

it("does not jump between several things that stand close together", () => {
  // Beside a row of chairs, a little to and fro.
  const at = chairs[0]!;
  let previous: string | undefined,
    changes = 0;
  for (let i = 0; i <= 40; i++) {
    const shake = (i % 2) * 0.1,
      tip = tipAt(
        { deck: at.deck, x: at.x + 0.5 + shake, y: at.y },
        {},
        {
          previous,
        },
      );
    if (previous && tip?.object.id !== previous) changes++;
    previous = tip?.object.id;
  }
  expect(previous).toBeDefined();
  expect(changes).toBe(0);
});
