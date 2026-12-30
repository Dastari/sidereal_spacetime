import { SHIP_PLANS } from "@sidereal/content/prefabs";
import { canvasPixels, fitScreen } from "@sidereal/content/screen-fit";
import { SCREEN_GLASS } from "@sidereal/content/station-screen-glass";
import { placeTheme } from "@sidereal/content/world-screens";
import { expect, test } from "vitest";
import { shipPageScreens, stationPageScreens } from "./page-screens";
import { stationStructure } from "./station-structure";

test("a board on a wall hangs beside the doors and never in one", () => {
  const station = stationStructure("keystone", 3)!,
    boards = stationPageScreens(station).filter((p) => p.mount === "wall");
  expect(boards.length).toBeGreaterThan(0);
  for (const { id, room, at, widthM } of boards)
    for (const door of station.plan.doors) {
      if (door.a !== room && door.b !== room) continue;
      const free = (widthM + door.width) / 2,
        [along, across] =
          door.axis === "x"
            ? [at[0] - door.at[0], at[1] - door.at[1]]
            : [at[1] - door.at[1], at[0] - door.at[0]];
      expect(
        Math.abs(along) >= free || Math.abs(across) > 1,
        `${id} in the door ${door.id}`,
      ).toBe(true);
    }
});

test("a room may look different from its station, and whoever runs it comes before the station", () => {
  const pirates = { screenTheme: "riftjack" } as const;
  expect(placeTheme(pirates, { district: "works" })).toBe("riftjack");
  expect(placeTheme(pirates, { factionId: "security" })).toBe("security");
  expect(placeTheme(pirates, { district: "medical" })).toBe("medical");
  expect(placeTheme(pirates, { screenTheme: "market" })).toBe("market");
  expect(placeTheme(undefined, undefined)).toBe("plain");
});

test("the pirate port has orange terminals for public directions", () => {
  const maps = stationPageScreens(stationStructure("nelcynda", 1)!).filter(
    (p) => p.page === "map",
  );
  expect(maps.length).toBeGreaterThan(0);
  for (const map of maps) expect(map.theme, map.id).toBe("riftjack");
});

test("every panel on the station walls has a page and looks into its room", () => {
  for (const id of ["keystone", "tumbe", "nelcynda"]) {
    const station = stationStructure(id, 1)!,
      panels = stationPageScreens(station).filter((p) => p.mount === "panel");
    // Nobody hangs panels in the old ore works: its pages are on desks.
    if (id === "nelcynda") expect(panels).toEqual([]);
    else expect(panels.length).toBeGreaterThan(3);
    for (const { id, deck, room, at, facingDeg } of panels) {
      const turn = (facingDeg * Math.PI) / 180,
        before = station.roomAt(
          deck,
          at[0] + Math.sin(turn) * 0.8,
          at[1] + Math.cos(turn) * 0.8,
        );
      expect(before?.id, id).toBe(room);
    }
  }
});

test("no two screens stand in each other", () => {
  const places = stationPageScreens(stationStructure("keystone", 3)!);
  for (const [i, a] of places.entries())
    for (const b of places.slice(i + 1))
      if (a.deck === b.deck && a.room === b.room)
        expect(
          Math.hypot(...a.at.map((v, axis) => v - b.at[axis]!)),
          `${a.id} ${b.id}`,
        ).toBeGreaterThan((a.widthM + b.widthM) / 2 - 0.05);
});

test("a page has the shape of its glass on every screen of the game", () => {
  const glasses = [
    ...Object.entries(SCREEN_GLASS).map(([id, glass]) => ({ id, ...glass })),
    ...["keystone", "tumbe", "nelcynda"].flatMap((id) =>
      stationPageScreens(stationStructure(id, 1)!),
    ),
    // Shapes that no part has yet.
    { id: "door sign", widthM: 0.5, heightM: 0.16 },
    { id: "square", widthM: 0.3, heightM: 0.3 },
    { id: "pillar", widthM: 0.4, heightM: 1.7 },
  ];
  for (const glass of glasses)
    for (const use of ["room", "use"] as const) {
      const shape = glass.widthM / glass.heightM,
        canvas = canvasPixels(glass, use),
        page = fitScreen(glass, use);
      expect(
        Math.abs(canvas.width / canvas.height / shape - 1),
        `${glass.id} ${use}`,
      ).toBeLessThan(0.01);
      expect(page.width / page.height).toBeCloseTo(shape, 5);
    }
});

test("authored glass gets one page per pane, with room and wing overrides", () => {
  const station = stationStructure("keystone", 3)!;
  const devices = stationPageScreens(station).filter((p) =>
    p.id.startsWith("device:"),
  );
  expect(new Set(devices.map((p) => p.id)).size).toBe(devices.length);
  expect(devices.find((p) => p.page === "vitals")).toMatchObject({
    theme: "medical",
    about: "",
  });
  expect(devices.find((p) => p.leanDeg === 90)).toMatchObject({
    page: "berths",
  });
  for (const widthM of [0.65, 0.19])
    expect(
      devices.some((p) => p.widthM === widthM && p.page === "shop" && p.about),
    ).toBe(true);
  const pair = devices.find((p) => p.widthM === 0.81)!;
  const other = devices.find((p) => p.id === pair.id.slice(0, -1) + "1")!;
  expect(other.page).toBe("map");
  expect(
    Math.hypot(pair.at[0] - other.at[0], pair.at[1] - other.at[1]),
  ).toBeCloseTo(0.96);
  const plan = {
    wings: [{ id: "a", factionId: "corsair" }],
    screenTheme: "plain",
  } as const;
  expect(placeTheme(plan, { wing: "a" })).toBe("corsair");
  expect(placeTheme(plan, { wing: "a", screenTheme: "market" })).toBe("market");
});

test("a power fixture uses the two existing panes at the height of its mounted glass", () => {
  const places = stationPageScreens(stationStructure("keystone", 3)!);
  const controls = places.filter((p) => p.page === "switches");
  expect(controls.length).toBeGreaterThan(0);
  for (const p of controls) {
    expect(p.mount).toBe("built");
    expect(p.at[2]).toBeCloseTo(0.939, 3);
    expect(places.find((m) => m.id === p.id + ":map")).toMatchObject({
      page: "map",
      heightM: p.heightM,
      room: p.room,
    });
  }
});

test("ship desk monitors carry only the owner's systems page and keep the ship look", () => {
  const doc = SHIP_PLANS.find((p) => p.name === "Wayfarer")!;
  const room = doc.rooms.find((r) => r.cargoGrid)!;
  const [x, y] = room.rect;
  const pages = shipPageScreens({
    ...doc,
    faction: "corsair",
    fixtures: [
      {
        id: "reader",
        design: "cabin.desk",
        at: [x + 1, y + 1],
        facing: "fore",
      },
      {
        id: "duty",
        design: "cabin.desk.custody",
        at: [x + 1, y + 2],
        facing: "starboard",
      },
    ],
  });
  expect(pages).toMatchObject([
    {
      id: "page:desk:reader",
      page: "power",
      theme: "corsair",
      widthM: 0.36,
      facingDeg: 0,
      room: room.id,
    },
    {
      id: "page:desk:duty",
      page: "power",
      theme: "corsair",
      widthM: 0.46,
      facingDeg: 270,
      room: room.id,
    },
  ]);
});

test("every bridge camera and power glass on Class M and L ships is individually selectable, and decorative consoles are not", () => {
  for (const name of ["Albatross", "Bastion", "Wayfarer", "Heron"]) {
    const plan = SHIP_PLANS.find((p) => p.name === name)!;
    const pages = shipPageScreens(plan);
    const ids = pages.map((p) => p.id);
    expect(ids, name).toEqual(
      expect.arrayContaining([
        "post-s/watch",
        "page:post-s/side",
        "post-front/port",
        "post-front/main",
        "post-front/starboard",
      ]),
    );
    expect(pages.find((p) => p.id === "post-s/watch")?.page, name).toBe(
      "cameras",
    );
    expect(pages.find((p) => p.id === "page:post-s/side")?.page, name).toBe(
      "power",
    );
    expect(pages.find((p) => p.id === "post-front/main")?.page, name).toBe(
      "cameras",
    );
    // Decorative starboard-facing side console (`post-p`) has no selectable glasses.
    expect(
      ids.some((id) => id.includes("post-p")),
      name,
    ).toBe(false);
    // Distinct glasses do not overlap in 3D space.
    for (const [i, a] of pages.entries())
      for (const b of pages.slice(i + 1))
        expect(
          Math.hypot(...a.at.map((v, axis) => v - b.at[axis]!)),
          `${name} ${a.id} vs ${b.id}`,
        ).toBeGreaterThan(0.2);
  }
});

test("Keystone public panels wear Federation colours, with local exceptions", () => {
  for (const revision of [1, 3]) {
    const pages = stationPageScreens(stationStructure("keystone", revision)!);
    expect(pages.some((p) => p.theme === "plain")).toBe(false);
    expect(pages.some((p) => p.theme === "security")).toBe(true);
    expect(pages.some((p) => p.theme === "medical")).toBe(true);
    expect(
      pages.some((p) => p.page === "berths" && p.theme === "federation"),
    ).toBe(true);
  }
});
