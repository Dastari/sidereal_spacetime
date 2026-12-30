import { expect, test, vi } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import type { ShipComponentDefinition } from "@sidereal/content/ship-components";
import { SHIP_RIGHT, SHIP_ROLES } from "@sidereal/sim/passenger-admission";
import { prefabShipSystemsInput } from "@sidereal/sim/prefab-ship-systems";
import {
  SHIELD_FIELD_M2,
  shieldStrength,
} from "@sidereal/sim/shield-endurance";
import { powerDevices } from "@sidereal/sim/ship-power";
import { compileShipSystems } from "@sidereal/sim/ship-systems";
import { shipPart } from "@sidereal/content/ship-part-items";
import { partFacts, partState, readShip, shipWindowOf } from "./ship-window";

const doc = prefabById("fed.m.wayfarer-plan")!,
  catalog = defaultPrefabComponentCatalog().revision;
/** Tables of the server as this player is shown them. What is not named is empty. */
const world = (rows: Record<string, object[]>) =>
  new Proxy({} as never, {
    get: (_, name: string) => ({
      iter: () => (rows[name] ?? []).values(),
      id: { find: () => undefined },
    }),
  });
const ship = {
  ownCharacters: [
    { id: "me", connected: true, shipId: "ship", localX: 0, localY: 0 },
  ],
  ownConstructionInstances: [
    {
      ...{ id: "ship", revision: 1n },
      documentJson: JSON.stringify({ prefab: { document: doc, catalog } }),
    },
  ],
};
const grant = (rights: number) => ({
  ...{ id: "g", issuedByYou: false, granteeId: "me", shipId: "ship" },
  ...{ duty: "crew", rights },
});
const own = { ownShips: [{ id: "ship" }] };

test("the owner reads every part, each told apart by its place, with no button that the server does not offer", () => {
  const owner = readShip(world({ ...ship, ...own }))!;
  expect(owner.parts.map((p) => p.id).sort()).toEqual(
    doc.mounts.map((m) => `mount:${m.id}`).sort(),
  );
  expect(new Set(owner.parts.map((p) => p.name + p.place)).size).toBe(
    doc.mounts.length,
  );
  expect(owner.parts.filter((p) => p.switch || p.repair)).toEqual([]);
});

// The server lets a person through by `allowsAboard` (`mayAboard`), and so do the buttons.
const { board, cargo, machines } = SHIP_RIGHT,
  pass = [{ shipId: "ship", granteeId: "me", revoked: false }];
test.each<[string, Record<string, object[]>, string | undefined, boolean]>([
  ["the owner", own, "owner", true],
  ["crew", { ownPassengerGrants: [grant(SHIP_ROLES.Crew)] }, "crew", true],
  [
    "crew without the cargo",
    { ownPassengerGrants: [grant(board | machines)] },
    "crew",
    true,
  ],
  [
    "a second in command",
    { ownPassengerGrants: [grant(SHIP_ROLES["Second in command"])] },
    "crew",
    true,
  ],
  [
    "a pilot",
    { ownPassengerGrants: [grant(SHIP_ROLES.Pilot)] },
    "pilot",
    false,
  ],
  [
    "a gunner",
    { ownPassengerGrants: [grant(SHIP_ROLES.Gunner)] },
    undefined,
    false,
  ],
  [
    "a guest",
    { ownPassengerGrants: [grant(SHIP_ROLES.Guest)] },
    undefined,
    false,
  ],
  [
    "a guest who may use the cargo",
    {
      ownPassengerGrants: [grant(board | cargo)],
      ownShipInventoryGrants: pass,
    },
    undefined,
    false,
  ],
  [
    "crew of an old invitation with a cargo pass",
    { ownPassengerGrants: [grant(0)], ownShipInventoryGrants: pass },
    "crew",
    true,
  ],
  [
    "a guest of an old one",
    { ownPassengerGrants: [grant(0)] },
    undefined,
    false,
  ],
  ["a stranger", {}, undefined, false],
])("rights: %s", (_, rows, access, works) => {
  const [hurt] = doc.mounts,
    read = readShip(
      world({
        ...ship,
        ...rows,
        // The server sends these to those who work here. They must be no button for anybody else.
        ownShipSwitches: works
          ? [
              {
                ...{ shipId: "ship", mountId: hurt!.id, deviceId: "d" },
                enabled: true,
                revision: 1n,
                atConsole: true,
              },
            ]
          : [],
        ownShipComponentDamage: [
          {
            ...{ shipId: "ship", objectId: `mount:${hurt!.id}` },
            ...{ componentId: hurt!.component, state: "damaged" },
            ...{ hp: 10, maxHp: 100, performance: 0.5 },
          },
        ],
      }),
    );
  expect(read?.access).toBe(access);
  expect(read?.parts.filter((p) => p.repair).length ?? 0).toBe(works ? 1 : 0);
  expect(read?.parts.filter((p) => p.switch).length ?? 0).toBe(works ? 1 : 0);
  if (access === "pilot") {
    // What the server does not tell a pilot is not made up.
    expect(read!.cooling).toBeUndefined();
    expect(read!.parts.every((p) => p.tone !== "good")).toBe(true);
  }
});

test.each([
  "fed.m.wayfarer-plan",
  "au.l.cathedral-plan",
  "fed.l.bastion-plan",
  "fed.s.wren-plan",
])(
  "%s: the figures are those of the simulation, broken and switched-off parts count for nothing",
  (id) => {
    const plan = prefabById(id)!,
      input = prefabShipSystemsInput(plan, catalog),
      defs = new Map(input.catalog.components.map((d) => [d.id, d])),
      of = (test: (d: ShipComponentDefinition) => unknown) =>
        input.components.filter((c) => test(defs.get(c.componentId)!)),
      [lost, weak] = of((d) => d.heat.rejectionKw > 0),
      [off] = of((d) => d.power.storageKwh > 0),
      hit = (id: string, performance: number) => ({
        ...{ shipId: "ship", objectId: id, performance, componentId: "x" },
        ...{ hp: performance * 100, maxHp: 100 },
        state: performance ? "damaged" : "destroyed",
      }),
      damage = [
        lost && hit(lost.id, 0),
        weak && weak !== lost && hit(weak.id, 0.4),
      ].filter((d) => !!d),
      performance = Object.fromEntries(
        damage.map((d) => [d.objectId, d.performance]),
      ),
      devices = powerDevices({ ...input, performance }).filter(
        (d) => d.id !== off?.id,
      ),
      read = readShip(
        world({
          ...own,
          ownCharacters: ship.ownCharacters,
          ownConstructionInstances: [
            {
              ...{ id: "ship", revision: 1n },
              documentJson: JSON.stringify({
                prefab: { document: plan, catalog },
              }),
            },
          ],
          ownShipComponentDamage: damage,
          ownShipSwitches: off
            ? [
                {
                  ...{ shipId: "ship", deviceId: "d", revision: 1n },
                  mountId: off.id.slice(6),
                  enabled: false,
                },
              ]
            : [],
          ownShipPowerDevices: input.components.map((c) => ({
            ...{ shipId: "ship", mountId: c.id, definition: c.componentId },
            ...{ energyJ: 0, flowW: 0, running: true },
          })),
        }),
      )!;
    // Heat: what the compiled ship gives away without those parts.
    const report = compileShipSystems({
      ...input,
      performance,
      components: input.components.filter((c) => c.id !== off?.id),
    });
    expect(read.cooling!.kw).toBeCloseTo(
      report.heat.modes.combat.rejectionKw,
      1,
    );
    const sum = (key: "capacityJ" | "generationW" | "demandW") =>
      devices.filter((d) => d.alive).reduce((n, d) => n + d[key], 0) / 1000;
    expect((read.battery?.full ?? 0) + (read.capacitor?.full ?? 0)).toBeCloseTo(
      sum("capacityJ"),
    );
    expect(read.makers.kw).toBeCloseTo(sum("generationW"));
    expect(read.parts.reduce((n, p) => n + p.needsKw, 0)).toBeCloseTo(
      sum("demandW"),
    );
    // No gun of a ship reaches farther than its shots fly.
    const guns = read.parts.filter((p) => p.group === "weapons"),
      reach = guns.flatMap((p) =>
        p.facts
          .filter(([label]) => label === "Reach")
          .map(([, value]) => value),
      );
    expect(reach.filter((value) => /km/.test(value))).toEqual([]);
    expect(guns.filter((p) => /\bkm\b/.test(p.does))).toEqual([]);
    // The shield of all generators together is the one that the server fills.
    const shields = of((d) => (d.shield?.capacityHp ?? 0) > 0),
      told = read.parts
        .flatMap((p) => p.facts)
        .filter(([label]) => label === "Shield")
        .reduce((n, [, value]) => n + Number(value.replace(/,/g, "")), 0),
      strength = shieldStrength(
        shields.map((c) => {
          const d = defs.get(c.componentId)!;
          return { sizeClass: d.sizeClass, ...d.shield! };
        }),
        input.hull.outerAreaM2 ?? 0,
      );
    expect(
      Math.abs(told - strength.chargePerM2 * SHIELD_FIELD_M2),
    ).toBeLessThan(shields.length + 1);
  },
);

test("the window outlives the ship under it, and takes the picture of a renderer that starts later", () => {
  vi.useFakeTimers();
  const rows: Record<string, object[]> = { ...ship, ...own },
    listeners = new Set<() => void>(),
    on = (tell: () => void) => void listeners.add(tell),
    gone = (tell: () => void) => void listeners.delete(tell),
    picture = { read: vi.fn(() => "picture" as never), watch: () => () => {} };
  let map: typeof picture | undefined;
  const window = shipWindowOf(
    {
      db: new Proxy({} as never, {
        get: (_, name: string) => ({
          iter: () => (rows[name] ?? []).values(),
          ...{ onInsert: on, onDelete: on, onUpdate: on },
          ...{
            removeOnInsert: gone,
            removeOnDelete: gone,
            removeOnUpdate: gone,
          },
        }),
      }),
      subscriptionBuilder: () => {
        const builder = {
          onApplied: () => builder,
          onError: () => builder,
          subscribe: () => ({ isActive: () => false }),
        };
        return builder;
      },
    } as never,
    () => map as never,
  )(
    () => {},
    () => {},
  );
  expect(window.picture(500)).toBeUndefined();
  map = picture;
  expect(window.picture(500)).toBe("picture");
  const before = window.read()!.parts;
  // Nothing changed: nothing is worked out again.
  vi.advanceTimersByTime(3000);
  expect(window.read()!.parts).toBe(before);
  rows.ownConstructionInstances = [];
  for (const tell of listeners) tell();
  vi.advanceTimersByTime(1000);
  expect(window.picture(500)).toBeUndefined();
  expect(window.read()).toBeUndefined();
  window.dispose();
  expect(listeners.size).toBe(0);
  vi.useRealTimers();
});

test("a ship without power has one trouble, and a part that is gone cannot be switched", () => {
  const entry = {
    tone: "danger" as const,
    state: "No power",
    missing: ["No power arrives on its power line"],
    on: true,
  };
  expect(partState(entry, 1, false, true).tone).toBe("off");
  expect(partState(entry, 1, false).tone).toBe("danger");
  expect(partState(entry, 0.4, false, true).tone).toBe("danger");
  const gun = doc.mounts.find(
      (m) =>
        m.component.startsWith("autocannon") || m.component.startsWith("laser"),
    )!,
    read = readShip(
      world({
        ...ship,
        ownShips: [{ id: "ship" }],
        ownShipSwitches: [
          {
            shipId: "ship",
            mountId: gun.id,
            deviceId: "d",
            enabled: true,
            revision: 1n,
            atConsole: true,
          },
        ],
        ownShipComponentDamage: [
          {
            shipId: "ship",
            objectId: `mount:${gun.id}`,
            componentId: gun.component,
            hp: 0,
            state: "detached",
            performance: 0,
          },
        ],
      }),
    )!.parts.find((p) => p.id === `mount:${gun.id}`)!;
  expect(read).toMatchObject({ state: "Gone", switch: undefined });
});

test("fitting inspection distinguishes independent and grouped tractor capacity", () => {
  const twin = partFacts(shipPart("part.tractor-projector.t3.sm")!);
  expect(twin).toContainEqual(["Independent pulls", "2"]);
  expect(twin.some(([label]) => label === "Grouped pulls")).toBe(false);
  expect(partFacts(shipPart("part.tractor-projector.t5.lg")!)).toContainEqual([
    "Grouped pulls",
    "Up to 6 in 90°",
  ]);
});
