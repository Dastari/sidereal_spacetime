import { KEYSTONE_PLAN, NELCYNDA_PLAN } from "@sidereal/content/station-plan";
import { npcPlaces } from "@sidereal/sim/npc-places";
import type { InventoryState } from "@sidereal/canvas-ui";
import { fixtureSide } from "@sidereal/sim/station-armoury";
import {
  stationPieceRows,
  stationThingId,
} from "@sidereal/content/station-things";
import { lineDesign } from "@sidereal/sim/factory-line-designs";
import { machineScreens, stationPageScreens } from "@sidereal/sim/page-screens";
import { stationRacks } from "@sidereal/sim/station-racks";
import { stationSeat, stationSeatExits } from "@sidereal/sim/station-seats";
import {
  compileStation,
  stationDeckId,
  stationStructure,
  wingToStation,
} from "@sidereal/sim/station-structure";
import { holdsWeapons } from "@sidereal/sim/storage-shortcuts";
import { expect, test } from "vitest";
import { pointerOffers, readObjectTip } from "./object-tip";
import {
  pageScreenThing,
  readScreenPanel,
  readPageThing,
} from "./page-screens";
import { rackShortcutsOf } from "./scoped-cargo";
import { droneName } from "./station-arena";
import { BENCH_PANEL, stationTips } from "./station-tips";

test("the desk in the room is the drone console: pointing at it offers to open it", () => {
  const station = stationStructure("keystone", 3)!,
    tips = stationTips(station, {
      spot: {
        station: { stationId: "s", planId: "keystone", planRevision: 3 },
        deck: 2,
        x: 114.5,
        y: 46.4,
      },
      people: [],
      lines: [],
    });
  const desk = tips.object("station:piece:ready/console.drone-1");
  expect(desk?.offers.map(({ label, object }) => [label, object])).toEqual([
    ["Open", "Drone console"],
    ["Use the screen", undefined],
  ]);
  expect(readPageThing(desk)).toMatchObject({
    id: "console:drone-console-ready",
    usable: true,
    outOfReach: false,
    blocked: undefined,
  });
  expect(
    stationPageScreens(station).filter((p) => p.page === "switches"),
  ).toHaveLength(2);
});

test("whoever has no ship here gets the shuttle at the departures board, not the seats before it", () => {
  const station = stationStructure(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!,
    // Between the board of the arrivals and the row of seats under it.
    at = { deck: 2, x: 121, y: 112.5 },
    says = (shuttle: boolean) =>
      readObjectTip({
        ...stationTips(station, {
          spot: {
            station: {
              stationId: "s",
              planId: station.plan.id,
              planRevision: station.plan.revision,
            },
            ...at,
          },
          people: [],
          lines: [],
          shuttle,
        }),
        actor: { pose: "standing" },
        at,
        facing: Math.PI,
      })?.rows[0]?.label;
  expect(says(true)).toBe("Shuttle to your ship");
  expect(says(false)).toBe("Sit");
});

test("a hit on a drone names the drone", () => {
  const drones = [
    { id: "a", droneType: "trooper", paint: "" },
    { id: "b", droneType: "trooper", paint: "orion-crest" },
  ];
  expect(droneName(drones, "a")).toBe("Trooper drone");
  expect(droneName(drones, "b")).toBe("Sentry drone");
  expect(droneName(drones, "gone")).toBe("Drone");
});

test("Market Row: aiming at the clerk or walking up from behind offers Talk, without desk services", () => {
  const station = stationStructure("keystone", 3)!;
  const npc = npcPlaces(station).get("keystone.freight")!;
  const pointer = stationThingId("staff", "freight");
  function read(y: number, evacuated = false) {
    const at = { x: npc.x, y };
    const tips = stationTips(station, {
      spot: {
        station: { stationId: "s", planId: "keystone", planRevision: 3 },
        deck: npc.deck,
        ...at,
      },
      people: [],
      lines: [],
      evacuated,
      sentTo: new Set([npc.id]),
      shops: {
        counter: (shop) => ({ panel: shop.id, label: "Open", trade: "Trade" }),
        ware: () => undefined,
      },
    });
    return {
      ...tips,
      at,
      actor: { pose: "standing" as const },
      facing: Math.PI,
    };
  }
  const behind = read(npc.y + 1);
  for (const input of [
    behind,
    { ...behind, mode: "pointer" as const, pointer },
    { ...behind, selected: pointer },
  ]) {
    const tip = readObjectTip(input)!;
    expect(tip.rows).toMatchObject([{ id: "talk", key: "E", allowed: true }]);
    expect(tip.commands.get("talk")).toEqual({
      kind: "panel",
      panel: "talk:keystone.freight",
    });
  }
  expect(behind.object(pointer)?.offers[0]?.distanceM).toBeCloseTo(1);
  expect(read(npc.y + 1, true).object(pointer)).toBeUndefined();
  const front = read(npc.y - 3);
  expect(
    readObjectTip({
      ...front,
      actor: { pose: "seated" },
      pointer,
    })?.commands.has("talk"),
  ).toBe(true);
  expect(
    readObjectTip({
      ...front,
      actor: { pose: "lying" },
      pointer,
    })?.commands.has("talk"),
  ).toBe(false);
  expect(
    readObjectTip({ ...read(npc.y - 3.9), pointer })?.commands.has("talk"),
  ).toBe(false);
});
test("a visiting captain's prompt follows the latest port position and deck", () => {
  const station = stationStructure("tumbe", 3)!;
  const captain = {
    stationId: "s",
    npcId: "captain.redwing",
    room: "hall",
    deck: 2,
    x: 19.9,
    y: 10.9,
  };
  const at = { x: 19.9, y: 11.55 };
  const pointer = stationThingId("staff", captain.npcId);
  function talk(changes: Partial<typeof captain>) {
    const tips = stationTips(station, {
      spot: {
        station: { stationId: "s", planId: "tumbe", planRevision: 3 },
        deck: 2,
        ...at,
      },
      people: [],
      lines: [],
      captains: [{ ...captain, ...changes }],
    });
    return readObjectTip({
      ...tips,
      at,
      actor: { pose: "standing" },
      facing: 0,
      selected: pointer,
      mode: "pointer",
    })?.commands.get("talk");
  }
  expect(talk({})).toEqual({ kind: "panel", panel: "talk:captain.redwing" });
  expect(talk({ x: 25 })).toBeUndefined();
  expect(talk({ deck: 1 })).toBeUndefined();
  expect(talk({ stationId: "another" })).toBeUndefined();
});

test("open trade leaves E for the messenger at both port counters", () => {
  const plan = NELCYNDA_PLAN,
    station = stationStructure(plan.id, plan.revision)!;
  for (const id of ["outpost-trader", "freight"]) {
    const npc = npcPlaces(station).get(plan.id + "." + id)!,
      [x, y] = npc.desks[0]!,
      trade = id === "freight" ? "Sell Bilgefire" : "Buy Bilgefire",
      tips = stationTips(station, {
        spot: {
          station: {
            stationId: "s",
            planId: plan.id,
            planRevision: plan.revision,
          },
          deck: npc.deck,
          x,
          y,
        },
        sitting: false,
        people: [],
        lines: [],
        sentTo: new Set([npc.id]),
        shops: {
          counter: (shop) => ({ panel: shop.id, label: "Open", trade }),
          ware: () => undefined,
        },
      }),
      tip = readObjectTip({
        ...tips,
        actor: { pose: "standing" },
        at: { x, y },
        facing: 0,
      });
    expect(tip?.rows.slice(0, 2)).toMatchObject([
      { id: "talk", key: "E", allowed: true },
      { id: "contraband", label: trade, key: "X", allowed: true },
    ]);
    expect(tip?.commands.get("contraband")).toEqual({
      kind: "panel",
      panel: "contraband",
    });
  }
});

test("somebody with a job comes before the bar stool, and only then", () => {
  const station = stationStructure("keystone", 3)!,
    at = { x: 214.4, y: 86 };
  const first = (work: ReadonlySet<string>, sentTo?: ReadonlySet<string>) => {
    const tips = stationTips(station, {
      spot: {
        station: { stationId: "s", planId: "keystone", planRevision: 3 },
        deck: 3,
        ...at,
      },
      people: [],
      lines: [],
      shops: {
        counter: (shop) => ({ panel: shop.id, label: "Open" }),
        ware: () => undefined,
      },
      work,
      sentTo,
    });
    const row = readObjectTip({
      ...tips,
      actor: { pose: "standing" },
      at,
      facing: 0,
    })?.rows[0];
    return row
      ? `${row.label}${row.object ? ` ${row.object}` : ""}`
      : undefined;
  };
  expect(first(new Set())).toBe("Sit Bar stool");
  expect(first(new Set(["keystone.zenith-bar"]))).toMatch(/^Talk /);
  // A quest that leads to them is as good as a sign over their head.
  expect(first(new Set(), new Set(["keystone.zenith-bar"]))).toMatch(/^Talk /);
});

test("one can sit down on the ring round the tree of the atrium", () => {
  const station = stationStructure("keystone", 3)!,
    seat = stationSeat(station, "tree-127/1")!,
    out = stationSeatExits(station, seat)[0]!;
  const tips = stationTips(station, {
    spot: {
      station: { stationId: "s", planId: "keystone", planRevision: 3 },
      deck: seat.deck,
      ...out,
    },
    people: [],
    lines: [],
  });
  const [sit] = tips.object("station:fixture:tree-127")!.offers;
  expect(sit).toMatchObject({
    label: "Sit",
    object: "Tree ring",
    run: { kind: "seat", objectId: "s/seat/tree-127/1" },
  });
  expect([sit!.blocked, sit!.refusal]).toEqual([false, undefined]);
});

test("the large crates of a line open for whoever may use them, and nobody else hears of them (#1900)", () => {
  const station = stationStructure("keystone", 3)!,
    design = lineDesign("keystone-crystals")!,
    [x, y] = design.origin,
    id = stationThingId("store", "l#ore"),
    row = {
      ...{ id: "l", instanceId: "s", deckId: stationDeckId("s", 1), x, y },
      ...{ designId: design.id, name: design.name, stateJson: "{}" },
      ...{ layoutJson: JSON.stringify(design.layout), stockJson: "{}" },
      ...{ savedMicros: 0n, mayOrder: true },
    };
  const crate = (cratesJson: string, opens: boolean) =>
    stationTips(station, {
      spot: {
        station: { stationId: "s", planId: "keystone", planRevision: 3 },
        ...{ deck: 1, x: x + 2, y: y + 7.5 },
      },
      people: [],
      lines: [{ ...row, cratesJson }],
      opens: (container) => opens && container === "box",
    }).object(id);
  expect(crate('{"ore":"box"}', true)?.offers).toMatchObject([
    {
      label: "Open",
      object: "Quartz crate",
      run: { kind: "container", id: "box" },
      distanceM: 0,
    },
  ]);
  expect(crate('{"ore":"box"}', false)?.offers[0]).toMatchObject({
    blocked: true,
  });
  expect(crate("{}", false)).toBeUndefined();
});

test("the first press equips the gun in a rack that is pointed at, and the rack still opens", () => {
  const station = stationStructure("keystone", 3)!,
    rack = [...stationRacks(station).values()].find(({ policy }) =>
      holdsWeapons(policy),
    )!,
    slotId = rack.slots.find(({ stock }) => stock)!.spec.slotId,
    { x, y } = fixtureSide(rack.crate, 0, 0),
    inventory = { items: [], containers: [] } as unknown as InventoryState;
  const tips = stationTips(station, {
    spot: {
      station: { stationId: "s", planId: "keystone", planRevision: 3 },
      deck: rack.crate.deck,
      x,
      y,
    },
    people: [],
    lines: [],
    rackShortcuts: (_, slot) => rackShortcutsOf(rack, [], inventory, slot),
  });
  const gun = tips.object(`station:good:armoury:${rack.id}|${slotId}`);
  expect(gun?.offers).toMatchObject([
    { label: "Take", object: expect.any(String) },
    { label: "Open", object: expect.any(String) },
  ]);
  expect(gun?.offers[0]?.run).toMatchObject({
    kind: "storage",
    rackId: rack.id,
    shortcut: { id: "equip-weapon", slotId },
  });
});

test("whoever stands at the drill panel starts the drill, and ends it there", () => {
  const station = stationStructure("keystone", 3)!,
    at = { x: 95.6, y: 52.4 };
  const first = (drill: boolean) =>
    readObjectTip({
      ...stationTips(station, {
        spot: {
          station: { stationId: "s", planId: "keystone", planRevision: 3 },
          deck: 3,
          ...at,
        },
        people: [],
        lines: [],
        drill,
      }),
      actor: { pose: "standing" },
      at,
      facing: 90,
    })?.rows[0];
  expect(first(false)).toMatchObject({ label: "Start a drill" });
  expect(first(true)).toMatchObject({ label: "End the drill" });
});

test("the wall of screens in the security room goes to the next camera and back", () => {
  const station = stationStructure("keystone", 3)!,
    offers = (feeds: { screenId: string; slot: number; cameraId: string }[]) =>
      stationTips(station, {
        spot: {
          station: { stationId: "s", planId: "keystone", planRevision: 3 },
          deck: 3,
          x: 86,
          y: 45.1,
        },
        people: [],
        lines: [],
        feeds,
      }).object("station:piece:hq/screen.wall.4-1")?.offers ?? [];
  // Without power the server sends no pictures, and there is nothing to switch.
  expect(offers([]).map((o) => o.id)).toEqual(["use-lock"]);
  const at = { screenId: "screen-hq-wall", slot: 0 },
    [next] = offers([{ ...at, cameraId: "cam-atrium-1" }]);
  expect(next).toMatchObject({ label: "Next camera", blocked: false });
  const { cameraId } = next!.run as { cameraId: string };
  expect(cameraId).not.toBe("cam-atrium-1");
  expect(offers([{ ...at, cameraId }])[1]!.run).toEqual({
    ...{ kind: "screen", cameraId: "cam-atrium-1" },
    ...at,
  });
});

test("the terminal of a shop and the board of its jobs open their page, each from its own place", () => {
  let lit = false;
  const station = stationStructure("keystone", 3)!,
    offers = (id: string, metresBefore: number) => {
      const place = stationPageScreens(station).find((p) => p.id === id)!,
        turn = (place.facingDeg * Math.PI) / 180,
        at = {
          x: place.at[0] + Math.sin(turn) * metresBefore,
          y: place.at[1] + Math.cos(turn) * metresBefore,
        },
        tips = stationTips(station, {
          spot: {
            station: { stationId: "s", planId: "keystone", planRevision: 3 },
            ...{ deck: place.deck, ...at },
          },
          people: [],
          lines: [],
          shops: {
            counter: (shop) => ({ panel: shop.id, label: "Open" }),
            ware: () => undefined,
          },
        });
      lit = pointerOffers(
        { ...tips, at, actor: { pose: "standing" } },
        pageScreenThing(id),
      );
      return tips.object(pageScreenThing(id))!.offers.map((offer) => ({
        near: !offer.blocked && offer.distanceM <= offer.reachM,
        page: offer.run.kind === "panel" && readScreenPanel(offer.run.panel),
      }));
    };
  expect(offers("page:orion-quartermaster", 0.8)).toEqual([
    {
      near: true,
      page: {
        ...{ id: "page:orion-quartermaster", page: "shop" },
        panel: "shop:orion-quartermaster",
      },
    },
  ]);
  // From across the room it only lights up under the pointer.
  expect(offers("page:orion-quartermaster", 9)[0]!.near).toBe(false);
  expect(lit).toBe(true);
  expect(offers("page:orion-quartermaster:board", 2.5)).toMatchObject([
    { near: true, page: { page: "jobs" } },
  ]);
});

test("E talks with whoever one stands before, also over a computer on the desk", () => {
  const missed: string[] = [];
  for (const planId of ["keystone", "nelcynda"] as const) {
    const plan = planId === "nelcynda" ? NELCYNDA_PLAN : undefined,
      station = stationStructure(planId, plan?.revision ?? 3)!;
    for (const npc of npcPlaces(station).values()) {
      const [x, y] = npc.shopId ? npc.desks[0]! : npc.faces,
        far = npc.shopId ? 1 : 1.9 / Math.hypot(x - npc.x, y - npc.y),
        at = { x: npc.x + (x - npc.x) * far, y: npc.y + (y - npc.y) * far };
      const tip = readObjectTip({
        ...stationTips(station, {
          spot: {
            station: {
              stationId: "s",
              planId,
              planRevision: station.plan.revision,
            },
            deck: npc.deck,
            ...at,
          },
          sitting: false,
          people: [],
          lines: [],
          shops: {
            counter: (shop) => ({ panel: shop.id, label: "Open" }),
            ware: () => undefined,
          },
        }),
        actor: { pose: "standing" },
        at,
        facing: Math.atan2(npc.x - at.x, npc.y - at.y),
      });
      // At a bar one sits down first, unless there is a job.
      const row = tip?.rows[0];
      if (!(
        row?.label === "Talk" ||
        (row?.label === "Sit" && row?.object === "Bar stool")
      ))
        missed.push(`${npc.id}: ${row?.label} ${row?.object ?? ""}`);
    }
  }
  expect(missed).toEqual([]);
});

test("Use lock belongs to the door or vault in reach, Use Terminal to the desk", () => {
  const station = stationStructure("keystone", 3)!;
  for (const [id, x, y, label] of [
    ["council--traffic", 134, 127, "Use lock"],
    ["hq/top.monitor-1", 97.6, 49.4, "Use Terminal"],
    ["hq/locker.row.2-1", 92, 37.7, "Use lock"],
  ] as const) {
    const tips = stationTips(station, {
      spot: {
        station: { stationId: "s", planId: "keystone", planRevision: 3 },
        deck: 3,
        x,
        y,
      },
      people: [],
      lines: [],
      ways: {
        near: [{ sort: "door", id: "council--traffic" }],
        door: () => undefined,
        call: () => undefined,
      },
    });
    expect(
      tips.near
        .flatMap((o) => o.offers)
        .filter((o) => o.run.kind === "lock")
        .map((o) => [o.run, o.label]),
    ).toContainEqual([{ kind: "lock", id }, label]);
  }
});

test("a workbench of the own hangar mends the ship on the pad, and is furniture while that is whole (#2528)", () => {
  const { id: planId, revision: planRevision } = KEYSTONE_PLAN,
    station = stationStructure(planId, planRevision)!,
    room = [...station.rooms.values()].find((r) =>
      r.id.startsWith("own-hangar-"),
    )!,
    wing = station.plan.wings.find((w) => w.id === room.wing)!,
    bench = stationPieceRows(station.furnish, room.id).find(({ row }) =>
      row[0].startsWith("bench.work."),
    )!,
    [bx, by] = wingToStation(wing, [bench.row[1], bench.row[2]]);
  const tips = (mend?: string) =>
    stationTips(station, {
      spot: {
        station: { stationId: "s", planId, planRevision },
        ...{ deck: room.deck, x: bx, y: by },
      },
      ...{ people: [], lines: [], mend },
    }).object(stationThingId("piece", bench.id));
  expect(tips()?.offers ?? []).toEqual([]);
  expect(tips("Wren")!.offers).toMatchObject([
    {
      label: "Repair",
      object: "Wren",
      run: { kind: "panel", panel: BENCH_PANEL },
    },
  ]);
});

test("a glass and its computer are one thing, and the key goes to the page on it", () => {
  const station = stationStructure("keystone", 3)!,
    places = stationPageScreens(station);
  for (const [id, metresBefore] of [
    ["device:guns:35:0", 0.9],
    ["device:h2:33:0", 0.9],
    ["panel:h2:7", 1],
  ] as const) {
    const place = places.find((p) => p.id === id)!,
      turn = (place.facingDeg * Math.PI) / 180,
      at = {
        x: place.at[0] + Math.sin(turn) * metresBefore,
        y: place.at[1] + Math.cos(turn) * metresBefore,
      },
      tips = stationTips(station, {
        spot: {
          station: { stationId: "s", planId: "keystone", planRevision: 3 },
          ...{ deck: place.deck, ...at },
        },
        people: [],
        lines: [],
        shops: {
          counter: (shop) => ({ panel: shop.id, label: "Open" }),
          ware: () => undefined,
        },
      }),
      tip = readObjectTip({
        ...{ ...tips, at, actor: { pose: "standing" }, facing: 0 },
        pointer: pageScreenThing(id),
      });
    expect(
      tip?.rows.map(({ key, label }) => [key, label]),
      id,
    ).toEqual([
      ["E", "Use the screen"],
      ["X", "Use Terminal"],
    ]);
    // Beside it there is no second thing with the same computer.
    expect(
      tips.near.filter((o) =>
        o.offers.some(
          ({ run }) =>
            run.kind === "panel" && readScreenPanel(run.panel)?.id === id,
        ),
      ),
      id,
    ).toHaveLength(1);
  }
});

test("an upgraded machine opens its window with E and the page on its small glass with X", () => {
  const station = stationStructure("keystone", 3)!,
    at = { x: 135.4, y: 58.6 },
    line = {
      ...{ id: "line", deckId: "s/deck-1", x: 126, y: 57 },
      ...{ designId: "", name: "", stateJson: "{}", stockJson: "{}" },
      cratesJson: "{}",
      layoutJson: JSON.stringify({
        ...{ bounds: { x0: 0, y0: 0, x1: 21, y1: 9 }, pieces: [], stores: [] },
        machines: [
          {
            ...{ id: "forge", facility: "smelter", size: "md", technology: 3 },
            ...{ x: 9.5, y: 3.5, turns: 0 },
          },
        ],
      }),
    } as never,
    machinePages = machineScreens([line], "s/deck-1", 1, station),
    tips = stationTips(station, {
      spot: {
        station: { stationId: "s", planId: "keystone", planRevision: 3 },
        ...{ deck: 1, ...at },
      },
      ...{ people: [], lines: [line], machinePages },
    });
  expect(machinePages).toHaveLength(1);
  const tip = readObjectTip({
    ...{ ...tips, at, actor: { pose: "standing" }, facing: 0 },
  });
  expect(
    tip?.rows.map(({ key, label, object }) => [key, label, object]),
  ).toEqual([
    ["E", "Open", expect.stringMatching(/smelter/i)],
    ["X", "Use the screen", undefined],
  ]);
});

test("a desk with a glass offers its page wherever one points at it", () => {
  const station = stationStructure("keystone", 3)!;
  for (const [desk, glass, rows] of [
    [
      "factory/crane.desk-1",
      "device:factory:64:0",
      [
        ["E", "Open", "Crane desk"],
        ["X", "Use the screen", undefined],
      ],
    ],
    [
      "traffic/console.desk.2-1",
      "device:traffic:0:0",
      [["E", "Use the screen", undefined]],
    ],
  ] as const) {
    const {
        deck,
        at: place,
        facingDeg,
      } = stationPageScreens(station).find(({ id }) => id === glass)!,
      turn = (facingDeg * Math.PI) / 180,
      at = {
        x: place[0] + Math.sin(turn) * 0.9,
        y: place[1] + Math.cos(turn) * 0.9,
      },
      tips = stationTips(station, {
        spot: {
          station: { stationId: "s", planId: "keystone", planRevision: 3 },
          ...{ deck, ...at },
        },
        ...{ people: [], lines: [] },
      });
    expect(
      readObjectTip({
        ...{ ...tips, at, actor: { pose: "standing" }, facing: 0 },
        pointer: "station:piece:" + desk,
      })?.rows.map(({ key, label, object }) => [key, label, object]),
      desk,
    ).toEqual(rows);
  }
});

test("a station that is new here is worked out over some pictures and offers the same in the end", () => {
  const known = stationStructure("keystone", 3)!,
    // A copy of its own: nobody has worked this one out.
    station = compileStation(known.plan, known.furnish),
    asked = {
      spot: {
        station: { stationId: "s", planId: "keystone", planRevision: 3 },
        deck: 2,
        x: 114.5,
        y: 46.4,
      },
      people: [],
      lines: [],
    },
    soon = () => stationTips(station, { ...asked, withinMs: 0 });
  expect(soon().near).toEqual([]);
  let pictures = 1;
  while (!soon().near.length && pictures < 9_999) pictures++;
  expect(pictures).toBeGreaterThan(20);
  expect(soon().near.map(({ id }) => id)).toEqual(
    stationTips(station, asked).near.map(({ id }) => id),
  );
});

test("the force curtain offers an immediate way back out while room objects are still loading", () => {
  const station = compileStation(KEYSTONE_PLAN);
  const tips = stationTips(station, {
    spot: {
      station: {
        stationId: "s",
        planId: "keystone",
        planRevision: KEYSTONE_PLAN.revision,
      },
      deck: 2,
      x: 41,
      y: 143.35,
    },
    people: [],
    lines: [],
    withinMs: 0,
    airlock: {
      stationId: "s",
      hatchId: "C1",
      label: "Go out into space",
      curtain: [41, 144],
    },
  });
  expect(tips.near.flatMap((thing) => thing.offers)).toContainEqual(
    expect.objectContaining({ run: { kind: "airlock", stationId: "s" } }),
  );
});

test("a hurt visitor sees the clinic bill before lying down and can still rest for free", () => {
  const station = stationStructure("nelcynda", 3)!;
  const seat = stationSeat(station, "clinic/bed.medical-1/1")!;
  const offers = (patientCredits?: bigint) =>
    stationTips(station, {
      spot: {
        station: { stationId: "port", planId: "nelcynda", planRevision: 3 },
        deck: seat.deck,
        ...stationSeatExits(station, seat)[0]!,
      },
      patientCredits,
      people: [],
      lines: [],
    }).object("station:piece:clinic/bed.medical-1")!.offers;
  expect(offers(40n).slice(0, 2)).toMatchObject([
    { label: "Rest for free", run: { kind: "seat" } },
    {
      label: "Treatment · 40 credits",
      run: {
        kind: "treatment",
        expectedPrice: 40,
        objectId: "port/seat/clinic/bed.medical-1/1",
      },
    },
  ]);
  expect(offers(0n)[1]).toMatchObject({
    label: "Free treatment",
    run: { expectedPrice: 0 },
  });
  expect(offers().some((o) => o.id === "treatment")).toBe(false);
});
