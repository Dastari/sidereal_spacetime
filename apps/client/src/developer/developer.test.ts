import { expect, test, vi } from "vitest";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import type { SceneState } from "@sidereal/render";
import type { InspectAnswer, LookAnswer, LookPerson } from "./answers";
import { createDeveloperFeed } from "./feed";
import { GATE_LOOKS } from "@sidereal/content/jump-gates";
import { distance, readNodeId, worldNodes } from "./list";
import { EVERYTHING, inspectorPages, rowName } from "./pages";
import { pickPressed, pickSeen } from "./pick";
import {
  developerScene,
  keptDeck,
  stationDecks,
  stationMiddle,
  vesselInputOf,
} from "./scene";

const still = { vx: 0, vy: 0, heading: 0, omega: 0 };
const ship = (id: string, x = 0) => ({
  ...{ id, name: "Wren " + id, x, y: 0, ...still },
  ...{ asset: "hull", assetRevision: 1 },
});
const station = {
  ...{ id: "keystone", name: "Keystone", x: 500, y: 20, heading: 0.3 },
  ...{ planId: KEYSTONE_PLAN.id, planRevision: KEYSTONE_PLAN.revision },
  factionId: "fed",
  ...{ stage: "public", revision: 1 },
};
const person = (id: string, over: Partial<LookPerson> = {}): LookPerson => ({
  ...{ id, characterId: id, name: id, localX: 1, localY: 2, elevation: 0.1875 },
  ...{ deck: 0, connected: true, sprinting: false, outside: false },
  ...{ dead: false, seated: false, aimActive: false, aimAngle: 0 },
  ...{ shotSequence: "0", shotX: 0, shotY: 0, shotStruck: false },
  ...{ appearanceJson: "{}", equipmentJson: "{}" },
  ...over,
});
const look = (over: Partial<LookAnswer> = {}): LookAnswer => ({
  ...{ micros: "1000000", tick: "10", ships: [], stations: [] },
  ...{ people: [], outside: [] },
  ...over,
});

test("answers become the ships and bodies the renderer draws, and gone ones go", () => {
  const feed = createDeveloperFeed(),
    count = () => {
      const s = feed.store.getSnapshot();
      return [s.shipMotion.length, s.bodyMotion.length, feed.rocks().length];
    };
  const body = {
    ...{ id: "sun", name: "Sun", kind: "star", appearance: "sun", seed: 1 },
    ...{ radius: 9, height: 0, x: 0, y: 0, ...still },
  };
  const rock = { id: "r", x: 1, y: 2, height: 0, radius: 3, seed: 4 };
  feed.accept(
    look({ ships: [ship("a"), ship("b")], bodies: [body], rocks: [rock] }),
    "one",
  );
  expect(count()).toEqual([2, 1, 1]);
  // Bodies are not in every answer; they stay until the next one that has them.
  feed.accept(look({ tick: "12", ships: [ship("a", 5)] }), "one");
  expect(count()).toEqual([1, 1, 1]);
  expect(feed.store.getSnapshot().shipMotion[0].x).toBe(5);
  feed.accept(look({ tick: "3" }), "two");
  expect(count()).toEqual([0, 0, 0]);
  expect(feed.store.getSnapshot().admission[0].systemId).toBe("two");
});

const answer: InspectAnswer = {
  micros: "5000000",
  tables: [
    {
      table: "shipWorldMotion",
      total: 1,
      rows: [{ shipId: "a", x: 12, vx: 3 }],
    },
    {
      table: "shipPowerDevice",
      total: 5,
      rows: [1, 2, 3, 4, 5].map((n) => ({
        key: `a:pump-${n}`,
        shipId: "a",
        drawW: n * 100,
      })),
    },
  ],
  unread: ["fieldAsteroid"],
};
test("values are on the page they belong to, with a name and a unit", () => {
  const choose = vi.fn(),
    pages = inspectorPages(answer, "ship", "a", { choose });
  expect(pages.map((p) => p.id)).toEqual([
    ...["main", "motion", "power"],
    EVERYTHING,
  ]);
  expect(pages[0].groups![0].fields).toContainEqual(
    expect.objectContaining({ label: "X", value: "12 m" }),
  );
  expect(pages[1].groups![0].fields[0]).toMatchObject({
    label: "X",
    value: "12 m",
  });
  const [power] = pages[2].groups!;
  expect(power.title).toBe("Ship power device (5)");
  expect(power.fields[0]).toMatchObject({
    label: "Pump 1",
    value: "draw 100 W",
  });
});
test("the last page has every row of the chosen table in full", () => {
  const choose = vi.fn(),
    groups = inspectorPages(answer, "ship", "a", {
      table: "shipPowerDevice",
      choose,
    }).at(-1)!.groups!;
  expect(groups).toHaveLength(6);
  expect(groups[1].fields.map((f) => f.label)).toEqual([
    "Draw",
    "Key",
    "Ship ID",
  ]);
  const [table, unread] = groups[0].fields;
  if (table.kind !== "choice") throw Error("no choice");
  table.onChange("shipWorldMotion");
  expect(choose).toHaveBeenCalledWith("shipWorldMotion");
  expect(unread).toMatchObject({ value: "Field asteroid" });
});
test("a row without a name goes by the end of its ID", () => {
  expect(rowName({ key: "a:door-4" }, "a")).toBe("Door 4");
  expect(rowName({ shipId: "a" }, "a")).toBe("Entry");
});

test("the list sorts names as people do and loads people when asked", () => {
  const { nodes, total } = worldNodes(
    look({ ships: [ship("10"), ship("9")], stations: [station] }),
    [],
    new Map([
      ["9", [{ kind: "person", id: "p|1", name: "Ada", detail: "here now" }]],
    ]),
  );
  expect(total).toBe(3);
  const ships = nodes[1].children!;
  expect(ships.map((n) => n.label)).toEqual(["WREN 9", "WREN 10"]);
  expect(readNodeId(ships[0].children![0].id)).toEqual({
    kind: "person",
    id: "p|1",
  });
  expect(ships[1].hasChildren).toBe(true);
});
test("the two solid halves of a jump gate say that they are one gate", () => {
  const planId = GATE_LOOKS.halves!.plan.id,
    half = (n: number) => ({ ...station, id: "gate-one-" + n, planId }),
    { nodes } = worldNodes(
      look({ ships: [], stations: [half(2), station, half(1)] }),
      [],
      new Map(),
    );
  const words = nodes[0]!.children!.map((n) => n.detail);
  expect(words.filter(Boolean)).toEqual([
    "Jump gate, part 1 of 2",
    "Jump gate, part 2 of 2",
  ]);
});
test("distances read at every size", () => {
  expect([12, 2_400, 412_300, 2.5e9].map(distance)).toEqual([
    "12 m",
    "2.4 km",
    "412 km",
    "2.5 million km",
  ]);
});

test("a press picks the small thing on the large one", () => {
  const at = (kind: "ship" | "person", x: number, size: number) => ({
    ...{ kind, id: kind, name: kind, x, y: 0, size },
  });
  const seen = [at("ship", 0, 200), at("person", 60, 5)];
  expect(pickSeen(seen, 62, 3)?.kind).toBe("person");
  expect(pickSeen(seen, 120, 0)?.kind).toBe("ship");
  expect(pickSeen(seen, 900, 0)).toBeUndefined();
  // Near the floor of a large station the eye is inside of it, so it is not in the list.
  const floor = { id: "keystone", name: "Keystone" };
  expect(pickPressed(seen, 900, 0, floor)).toMatchObject({ kind: "station" });
  expect(pickPressed(seen, 62, 3, floor)?.kind).toBe("person");
  expect(pickPressed(seen, 900, 0, undefined)).toBeUndefined();
});

const game = {
  ...{ x: 7, y: 8, heading: 1, localX: 2, localY: 3, interior: true },
  ...{ inspect: false, grid: false, seated: true, constructionDeckId: "deck" },
  selectedObject: "door",
} as unknown as SceneState;
const at = { x: 40, y: 3, halfExtent: 20 };
const built = { built: true, rooms: true, at };
test("in the own vessel the game's picture goes on, without its cursor and seat", () => {
  const scene = developerScene(
    game,
    { kind: "own", id: "a" },
    look({ ships: [ship("a")], people: [person("me")] }),
    built,
  );
  expect(scene).toMatchObject({ x: 7, interior: true, seated: false });
  expect(scene.selectedObject).toBeUndefined();
  expect(scene.crewmates).toHaveLength(1);
});
test("another ship is shown with its rooms only once it is built", () => {
  const place = {
      kind: "ship" as const,
      id: "b",
      ship: {
        ...{ instanceId: "b", name: "", revision: 1, documentJson: "{}" },
        ...{ deckId: "main", floorM: 0.1875, furnishingsJson: "{}" },
        furnishingRevision: 2,
      },
    },
    seen = look({ ships: [ship("b", 40)] });
  expect(
    developerScene(game, place, seen, { ...built, built: false }),
  ).toMatchObject({ x: 40, interior: false, mountShipId: "b" });
  expect(developerScene(game, place, seen, built)).toMatchObject({
    interior: true,
    // Rooms are built round the camera, not round a body.
    ...{ localX: 0, localY: 3 },
    constructionDeckId: "main",
    furnishings: { instanceId: "b", revision: 2n },
  });
  expect(vesselInputOf(place, []).construction?.instanceId).toBe("b");
});
test("a station shows the people of the deck that is open", () => {
  const decks = stationDecks(station)!;
  const other = decks.decks.find((d) => d !== decks.dock)!,
    seen = look({
      stations: [station],
      people: [
        person("dock", { elevation: decks.floorM(decks.dock) }),
        person("other", { elevation: decks.floorM(other) }),
        person("space", { outside: true }),
      ],
    });
  const names = (deck?: number) =>
    developerScene(game, { kind: "station", id: "keystone" }, seen, {
      ...built,
      deck,
    }).crewmates!.map((p) => p.id);
  expect(names()).toEqual(["dock"]);
  expect(names(other)).toEqual(["other"]);
});
test("the open deck stays when the station has changed, as long as it is there", () => {
  const here = { kind: "station", id: "keystone" } as const,
    { decks, dock } = stationDecks(station)!,
    other = decks.find((d) => d !== dock)!;
  expect(keptDeck(here, here, other, station)).toBe(other);
  expect(keptDeck(here, here, 99, station)).toBeUndefined();
  expect(
    keptDeck({ ...here, id: "elsewhere" }, here, other, station),
  ).toBeUndefined();
});
test("a station is looked at in its middle, whichever way it is turned", () => {
  const { x, y, radius } = stationMiddle(station),
    away = Math.hypot(x - station.x, y - station.y);
  expect(radius).toBeGreaterThan(50);
  expect(away).toBeLessThan(radius * 1.5);
  const turned = stationMiddle({ ...station, heading: station.heading + 1 });
  expect(turned.radius).toBe(radius);
  expect(Math.hypot(turned.x - station.x, turned.y - station.y)).toBeCloseTo(
    away,
  );
  expect(stationMiddle({ ...station, planId: "unknown" })).toMatchObject({
    ...{ x: station.x, y: station.y },
  });
});
