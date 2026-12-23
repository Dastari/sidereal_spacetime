import { expect, it, vi } from "vitest";
import { ARMOURY_ENTRIES } from "@sidereal/content/gear-sets";
import { inventoryDefinition } from "@sidereal/content/inventory";
import type { DbConnection } from "@sidereal/net";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { armouryOf, fixtureSide } from "@sidereal/sim/station-armoury";
import { stationStructure } from "@sidereal/sim/station-structure";
import { serviceTestUi } from "@sidereal/canvas-ui/test-ui";
import {
  DRONE_ARMOUR_CHOICES,
  openArmouryService,
  openDroneService,
  stationFixtureAction,
  watchNotice,
} from "./station-arena";

vi.stubGlobal(
  "Image",
  class {
    complete = false;
  },
);
const station = {
    stationId: "s",
    planId: KEYSTONE_PLAN.id,
    planRevision: KEYSTONE_PLAN.revision,
  },
  hosted = stationStructure(station.planId, station.planRevision)!,
  crates = armouryOf(hosted);
/** Just beside a fixture, on the side facing its room's middle. */
function beside(id: string) {
  const crate = crates.get(id)!,
    room = hosted.plan.rooms.find((r) => r.id === crate.room)! as {
      rect?: number[];
    },
    [x0, y0, x1, y1] = room.rect!;
  const side = fixtureSide(crate, (x0! + x1!) / 2, (y0! + y1!) / 2);
  return { station, ...side };
}

it("offers each case, the consoles and the board from beside them", () => {
  for (const [id, crate] of crates) {
    const action = stationFixtureAction(beside(id));
    expect(action?.service, id).toBe("armoury");
    expect(armouryOf(hosted).get(action!.id)!.room).toBe(crate.room);
  }
  const near = (deck: number, x: number, y: number) =>
    stationFixtureAction({ station, deck, x, y })?.label;
  expect(near(2, 114, 46.2)).toBe("Drone console");
  expect(near(3, 113.8, 45)).toBe("Drone console");
  expect(near(2, 124, 50.2)).toBe("Damage board");
  // Through the wall, on another deck and in the middle of the arena: nothing.
  expect(near(3, 114, 46.2 + 6)).toBeUndefined();
  expect(near(2, 144, 30)).toBeUndefined();
  expect(stationFixtureAction(undefined)).toBeUndefined();
});

type Tables = DbConnection["db"];
type RowOf<K extends keyof Tables> = Tables[K] extends {
  iter(): Iterable<infer Row>;
}
  ? Row
  : never;
/** Rows under their real column names; a test leaves out what it does not need. */
const db = (tables: {
  [K in keyof Tables]?: () => Partial<RowOf<K>>[];
}) =>
  Object.fromEntries(
    Object.entries({ ownProgress: () => [], ...tables }).map(([name, rows]) => [
      name,
      { iter: () => (rows as () => unknown[])().values() },
    ]),
  );
function shown(service: { display: { draw(ui: never): void } }) {
  const buttons = new Map<string, { run: () => void; off: boolean }>();
  const ui = serviceTestUi({
    button: (
      id: string,
      _l: string,
      _r: unknown,
      run: () => void,
      o?: { disabled?: boolean },
    ) => void buttons.set(id, { run, off: !!o?.disabled }),
  });
  service.display.draw(ui as never);
  return buttons;
}

it("asks the server for drones with the settings on screen", async () => {
  const reducers = {
    spawnDrones: vi.fn(() => Promise.reject(new Error("The arena is full"))),
    clearDrones: vi.fn(() => Promise.resolve()),
    setArenaAmmo: vi.fn(() => Promise.resolve()),
  };
  const invalidate = vi.fn();
  const service = openDroneService(
    {
      isActive: true,
      reducers,
      db: db({
        arenaBoard: () => [
          {
            usable: true,
            standing: 1,
            room: 19,
            wave: 0,
            endlessAmmo: false,
            scores: [],
            deaths: [],
          },
        ],
      }),
    } as never,
    vi.fn(),
    invalidate,
  );
  shown(service).get("drone-setup-spawn")!.run();
  expect(reducers.spawnDrones).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ droneType: "trooper", count: 3, level: 0 }),
  );
  // While one request is out the next press does nothing.
  shown(service).get("drone-setup-clear")?.run();
  expect(reducers.clearDrones).not.toHaveBeenCalled();
  await vi.waitFor(() =>
    expect(shown(service).get("drone-setup-spawn")!.off).toBe(false),
  );
  expect(DRONE_ARMOUR_CHOICES.length).toBeGreaterThan(5);
});

it("names the drone and the weapon of each fall, not their ids", () => {
  const painted: string[] = [];
  const service = openDroneService(
    {
      isActive: true,
      reducers: {},
      db: db({
        arenaBoard: () => [
          {
            usable: true,
            scores: [],
            deaths: [
              {
                id: "d",
                name: "Ash",
                droneType: "trooper",
                number: 2,
                level: 1,
                weaponId: "carbine",
                how: "melee",
                distanceM: 3,
                seconds: 10,
                atMs: 0,
              },
            ],
          },
        ],
      }),
    } as never,
    vi.fn(),
    vi.fn(),
    "board",
  );
  const ui = serviceTestUi({});
  const { ctx } = ui;
  Object.assign(ui, {
    ctx: new Proxy(ctx, {
      get: (target, key) =>
        key === "fillText"
          ? (text: string) => void painted.push(text)
          : Reflect.get(target, key),
    }),
  });
  ui.text = ((text: string) => void painted.push(text)) as typeof ui.text;
  service.display.draw(ui);
  const all = painted.join(" ");
  expect(all).toContain("Trooper 2");
  expect(all).toContain(inventoryDefinition("carbine")!.name);
  expect(all).toContain("close up");
});

/** Everything the window writes. */
function words(service: ReturnType<typeof openArmouryService>) {
  const painted: string[] = [],
    ui = serviceTestUi({});
  const { ctx } = ui;
  Object.assign(ui, {
    ctx: new Proxy(ctx, {
      get: (target, key) =>
        key === "fillText"
          ? (text: string) => void painted.push(text)
          : Reflect.get(target, key),
    }),
  });
  ui.text = ((text: string) => void painted.push(text)) as typeof ui.text;
  service.display.draw(ui);
  return painted.join(" ");
}

it("takes from the case in reach and gives everything back", async () => {
  const reducers = {
    takeFromArmoury: vi.fn(() => Promise.resolve()),
    returnTestItems: vi.fn(() => Promise.resolve()),
  };
  const [id, crate] = [...crates].find(
      ([, c]) => c.entries[0]!.group === "weapon",
    )!,
    entry = crate.entries[0]!;
  const held = {
    id: "item",
    definitionId: entry.items[0],
    equipmentSlot: "hand",
    containerId: "",
  };
  let testing: { itemId: string }[] = [],
    here = beside(id);
  const service = openArmouryService(
    {
      isActive: true,
      reducers,
      db: db({
        ownTestItems: () => testing,
        ownInventoryItems: () => [
          held,
          { id: "worn", definitionId: "field-pack", equipmentSlot: "back" },
          { id: "packed", definitionId: "field-pack", containerId: "bag" },
        ],
        ownInventoryState: () => [{ revision: 4n, pocketsId: "pockets" }],
        ownInventoryContainers: () => [
          { id: "bag", parentItemId: "worn", carried: true },
          { id: "spare", parentItemId: "packed", carried: true },
          { id: "floor", parentItemId: "", carried: false },
        ],
      }),
    } as never,
    vi.fn(),
    vi.fn(),
    () => here,
    () => id,
  );
  const card = `armoury-${entry.id}`;
  expect(shown(service).get("armoury-return")!.off).toBe(true);
  shown(service).get(card)!.run();
  expect(reducers.takeFromArmoury).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      crateId: id,
      entryId: entry.id,
      expectedRevision: 4n,
    }),
  );
  await vi.waitFor(() => expect(shown(service).get(card)!.off).toBe(false));
  // An own copy of the item does not count: only a test copy is "had".
  testing = [{ itemId: "item" }];
  expect(shown(service).get(card)!.off).toBe(true);
  expect(words(service)).toContain("In your hands");
  // Put away, the window says where, and it can be taken out again.
  Object.assign(held, { equipmentSlot: "", containerId: "spare" });
  expect(shown(service).get(card)!.off).toBe(false);
  expect(words(service)).toContain("In a packed bag");
  held.containerId = "bag";
  expect(words(service)).toContain("In your backpack");
  held.containerId = "pockets";
  expect(words(service)).toContain("In your pockets");
  held.containerId = "floor";
  expect(words(service)).toContain("Put down nearby");
  expect(shown(service).get(card)!.off).toBe(true);
  shown(service).get("armoury-return")!.run();
  expect(reducers.returnTestItems).toHaveBeenCalledOnce();
  testing = [];
  here = { ...beside(id), x: 144, y: 30 };
  await vi.waitFor(() => expect(shown(service).get(card)!.off).toBe(true));
});

it("has every armoury entry in some case", () => {
  const all = [...crates.values()].flatMap((c) => c.entries.map((e) => e.id));
  expect(all.sort()).toEqual(ARMOURY_ENTRIES.map((e) => e.id).sort());
});

it("shows the warning of the Watch that a drone in sight carries", () => {
  expect(watchNotice([])).toBeUndefined();
  expect(watchNotice([{ notice: "" }])).toBeUndefined();
  expect(watchNotice([{ notice: "" }, { notice: "warned" }])).toEqual({
    kind: "watch",
    stage: "warned",
  });
});
