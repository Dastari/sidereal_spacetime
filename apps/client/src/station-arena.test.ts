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
  fixtureOffer,
  openableFixtures,
  openDroneService,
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
  const fixtures = openableFixtures(hosted);
  const offer = (id: string, here: { deck: number; x: number; y: number }) =>
    fixtureOffer(
      hosted,
      fixtures.find((f) => f.id === id)!,
      here,
    );
  for (const id of crates.keys()) {
    const at = offer(id, beside(id));
    expect(at, id).toMatchObject({
      verb: "rack",
      blocked: false,
      run: { kind: "fixture", action: { id, service: "armoury" } },
    });
    expect(at.distanceM, id).toBeLessThanOrEqual(at.reachM);
  }
  // What hangs in a rack changes, so the offer does not name it.
  const rack = beside("armoury/rack.gun-1");
  expect(offer("armoury/rack.gun-1", rack).label).toBe("Open gun rack");
  expect(
    offer("armoury/rack.gun-1", { ...rack, deck: rack.deck + 1 }).distanceM,
  ).toBe(Infinity);
  // Everything in reach that no wall is between, by its words.
  const near = (deck: number, x: number, y: number) =>
    fixtures.flatMap((f) => {
      const { blocked, distanceM, reachM, label } = fixtureOffer(hosted, f, {
        deck,
        x,
        y,
      });
      return !blocked && distanceM <= reachM ? [label] : [];
    });
  expect(near(2, 114, 46.2)).toContain("Open drone console");
  expect(near(3, 113.8, 45)).toContain("Open drone console");
  expect(near(2, 124, 50.2)).toContain("Open damage board");
  // Through the wall, on another deck and in the middle of the arena: nothing.
  expect(near(3, 114, 46.2 + 6)).toEqual([]);
  expect(near(2, 144, 30)).toEqual([]);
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

it("has every armoury entry in some case", () => {
  const all = [...crates.values()].flatMap((c) => c.entries.map((e) => e.id));
  expect(all.sort()).toEqual(ARMOURY_ENTRIES.map((e) => e.id).sort());
});

it("shows the warning of the Watch that a drone in sight carries", () => {
  expect(watchNotice([])).toBeUndefined();
  expect(watchNotice([{ notice: "" }])).toBeUndefined();
  expect(watchNotice([{ notice: "wary" }])?.stage).toBe("wary");
  expect(watchNotice([{ notice: "" }, { notice: "warned" }])).toEqual({
    kind: "watch",
    stage: "warned",
  });
});
