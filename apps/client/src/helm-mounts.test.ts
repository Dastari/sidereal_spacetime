import { expect, it } from "vitest";
import { PREFAB_SHIPS, prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { helmMountIds } from "./helm-mounts";

it("groups only the three Wren roof weapons at the helm", () => {
  expect(helmMountIds(undefined)).toEqual([]);
  expect(
    helmMountIds({
      doc: prefabById("fed.s.wren")!,
      catalog: defaultPrefabComponentCatalog(),
      furnishings: {},
    }).sort(),
  ).toEqual(["guns-a", "guns-b", "turret"]);
});

import { batteries, helmLayout, helmTrigger, mountShots } from "./helm-mounts";
import { vi } from "vitest";
const layout = helmLayout({
  doc: PREFAB_SHIPS.find((d) => d.id === "rj.m.marauder")!,
  catalog: defaultPrefabComponentCatalog(),
  furnishings: {},
})!;
it("separates gun and missile banks and excludes destroyed, empty and mismatched sockets", () => {
  const mounts = layout();
  const weapons = batteries(mounts, "missiles", [
    { objectId: "mount:missiles", hp: 0 },
  ]);
  expect(weapons.missiles).toMatchObject({
    count: 1,
    blocked: "Destroyed",
    enabled: [],
  });
  expect(weapons.guns.enabled.map((m) => m.mount)).toEqual(["guns", "flak"]);
  const slot = {
    mountId: "missiles",
    socketedItemId: "",
    componentDefinitionId: "missile-pod.md",
    frameKind: "roof.fixed.md",
  };
  for (const bad of [
    slot,
    { ...slot, socketedItemId: "item", frameKind: "roof.turret.md" },
  ]) {
    expect(batteries(layout([bad]), "missiles", [])).toMatchObject({
      selected: "guns",
      missiles: { count: 0, blocked: "Not fitted" },
    });
  }
  const installed = layout([{ ...slot, socketedItemId: "item" }]);
  expect(
    batteries(installed, "missiles", []).missiles.enabled[0],
  ).toMatchObject({ mount: "missiles", cadenceMs: 12050 });
});
it("holds through slew and lost arc, limiting each mount until acknowledgement and cooldown", async () => {
  const trigger = helmTrigger();
  const mounts = layout().filter((m) => m.group === "missiles");
  const fire = vi.fn(async () => {}),
    fail = vi.fn();
  const step = (now: number, dir: number | "turning" | undefined) =>
    trigger.offer("ship", now, mounts, () => dir, fire, fail);
  trigger.hold("mouse", true);
  step(0, "turning");
  step(50, undefined);
  expect(fire).not.toHaveBeenCalled();
  step(100, 0.02);
  step(13000, 0.01);
  expect(fire).toHaveBeenCalledExactlyOnceWith(mounts[0], 0.02);
  await new Promise((resolve) => setTimeout(resolve, 0));
  step(12149, 0.01);
  expect(fire).toHaveBeenCalledTimes(1);
  step(12150, 0.01);
  expect(fire).toHaveBeenCalledTimes(2);
  trigger.cancel();
  await new Promise((resolve) => setTimeout(resolve, 0));
  step(40000, 0);
  expect(fire).toHaveBeenCalledTimes(2);
  expect(fail).not.toHaveBeenCalled();
});

it.each(["Laser charging", "Weapon overheated"])(
  "keeps a held trigger through transient %s responses",
  async (message) => {
    const trigger = helmTrigger(),
      gun = layout().slice(0, 1),
      fail = vi.fn();
    const fire = vi
      .fn()
      .mockRejectedValueOnce(new Error(message))
      .mockResolvedValue(undefined);
    trigger.hold("mouse", true);
    const step = (at: number) =>
      trigger.offer("ship", at, gun, () => 0, fire, fail);
    step(0);
    await new Promise((resolve) => setTimeout(resolve, 0));
    step(300);
    expect(fire).toHaveBeenCalledTimes(1);
    step(420);
    expect(fire).toHaveBeenCalledTimes(2);
    expect(fail).not.toHaveBeenCalled();
  },
);

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
it.each([
  "Ship power state is stale; wait for the next server power tick",
  "Steering command arrived too late; send the current controls again",
  "Ship systems recalculating after damage",
])(
  "uses the current bearing after a temporary pilot refusal: %s",
  async (message) => {
    const trigger = helmTrigger(),
      mounts = helmLayout({
        doc: prefabById("fed.m.wayfarer-plan")!,
        catalog: defaultPrefabComponentCatalog(),
        furnishings: {},
      })!(),
      fail = vi.fn(),
      fire = vi
        .fn()
        .mockRejectedValueOnce(new Error("SenderError: " + message))
        .mockResolvedValue(undefined);
    const aim = (now: number, heading: number | undefined) =>
      trigger.offer("ship", now, mounts, () => heading, fire, fail);
    trigger.hold("mouse", true);
    aim(0, 0);
    await settle();
    expect(fail).not.toHaveBeenCalled();
    expect(fire).toHaveBeenCalledTimes(2);
    aim(50, 0.1);
    aim(100, undefined);
    expect(fire).toHaveBeenCalledTimes(2);
    aim(100, 0.3);
    expect(fire.mock.calls.slice(2)).toEqual([[mounts[0], 0.3]]);
    await settle();
    aim(3000, 0.6);
    expect(fire.mock.calls.slice(3)).toEqual(mounts.map((m) => [m, 0.6]));
    trigger.hold("mouse", false);
    await settle();
    aim(6000, 0.8);
    expect(fire).toHaveBeenCalledTimes(5);
  },
);

it("stops the whole group when the server refuses pilot control", async () => {
  const trigger = helmTrigger(),
    fail = vi.fn(),
    refusal = new Error("Current pilot control required"),
    fire = vi.fn().mockRejectedValue(refusal);
  trigger.hold("mouse", true);
  trigger.offer("ship", 0, layout().slice(0, 1), () => 0, fire, fail);
  await settle();
  expect(trigger.held).toBe(false);
  expect(fail).toHaveBeenCalledWith(refusal);
});

it("chains rotary bursts through slow acknowledgements and timer drift", async () => {
  const trigger = helmTrigger();
  const gun = {
    ...layout()[0],
    rotary: true,
    chargeMs: 0,
    cadenceMs: 200,
  };
  const pending: (() => void)[] = [];
  const times: number[] = [];
  let now = 0;
  const fire = vi.fn(() => {
    times.push(now);
    return new Promise<void>((resolve) => pending.push(resolve));
  });
  trigger.hold("mouse", true);
  for (let i = 0; i <= 12; i++) {
    now = i * 50 + (i % 2 ? 4 : -3) + 3;
    trigger.offer("ship", now, [gun], () => 0, fire, vi.fn());
  }
  // Nothing was acknowledged, yet the first three bursts stayed on schedule.
  expect(times).toEqual([0, 200, 400]);
  for (const done of pending) done();
  await settle();
  trigger.offer("ship", 650, [gun], () => 0, fire, vi.fn());
  expect(fire).toHaveBeenCalledTimes(4);
});
it("holds a railgun through charge, discharge and the next charge", async () => {
  const trigger = helmTrigger();
  const gun = {
    ...layout()[0],
    rotary: false,
    chargeMs: 1500,
    cadenceMs: 6050,
  };
  let charging = false;
  const fire = vi.fn(async () => {
    charging = !charging;
  });
  const fail = vi.fn();
  const times: number[] = [];
  trigger.hold("key", true);
  for (let now = 0; now <= 9000; now += 50) {
    const before = fire.mock.calls.length;
    trigger.offer(
      "ship",
      now,
      [gun],
      () => 0,
      fire,
      fail,
      () => charging,
    );
    if (fire.mock.calls.length > before) times.push(now);
    await settle();
  }
  expect(times).toEqual([0, 1550, 6150, 7700]);
  fire.mockRejectedValueOnce(new Error("Rail charging"));
  trigger.offer(
    "ship",
    20000,
    [gun],
    () => 0,
    fire,
    fail,
    () => charging,
  );
  await settle();
  expect(trigger.held).toBe(true);
  expect(fail).not.toHaveBeenCalled();
});

it("clears held fire, cadence and stale in-flight rejections on disconnect reset", async () => {
  const gun = {
    ...layout()[0],
    rotary: false,
    chargeMs: 0,
    cadenceMs: 1000,
  };
  const trigger = helmTrigger();
  let rejectOld!: (err: Error) => void;
  const fire = vi.fn(
    () =>
      new Promise<void>((_, reject) => {
        rejectOld = reject;
      }),
  );
  const fail = vi.fn();
  trigger.hold("mouse", true);
  trigger.offer("ship", 0, [gun], () => 0, fire, fail);
  expect(fire).toHaveBeenCalledTimes(1);

  // Disconnect clears held trigger and invalidates in-flight call.
  trigger.reset();
  expect(trigger.held).toBe(false);
  rejectOld(new Error("UnknownCallResultError"));
  await settle();
  expect(fail).not.toHaveBeenCalled();

  // Recovery starts fresh without waiting on old cadence or leaked busy count.
  fire.mockResolvedValue(undefined);
  trigger.hold("mouse", true);
  trigger.offer("ship", 10, [gun], () => 0, fire, fail);
  expect(fire).toHaveBeenCalledTimes(2);
});

it("puts the side guns that are fitted into the banks", () => {
  const ship = PREFAB_SHIPS.find((d) => d.id === "rj.m.marauder")!;
  const fitted = helmLayout({
    doc: {
      ...ship,
      mounts: [
        ...ship.mounts,
        {
          id: "side",
          component: "side-cannon.sm",
          attach: "face",
          at: [0.5, 0],
          normal: "starboard",
        },
      ],
    },
    catalog: defaultPrefabComponentCatalog(),
    furnishings: {},
  })!;
  const slot = (component: string) => [
    {
      mountId: "side",
      frameKind: "hull.face.md",
      socketedItemId: component && "item",
      componentDefinitionId: component,
    },
  ];
  const side = (component: string) =>
    fitted(slot(component)).find((m) => m.mount === "side");
  expect(side("side-cannon.md")).toMatchObject({ group: "guns", arcDeg: 90 });
  expect(side("torpedo-launcher.md")).toMatchObject({ group: "missiles" });
  expect(side("rcs.sm")).toBeUndefined();
  expect(side("")).toBeUndefined();
});

it("shows the own shot at once and the shots of others as the world step tells them", () => {
  const shot = (key: string, sequence: bigint) => ({ key, sequence }),
    barrel = (key: string, sequence: bigint, barrelMask: number) => ({
      ...shot(key, sequence),
      component: "gun",
      barrelMask,
    }),
    told = [shot("own/a", 1n), shot("own/b", 5n), shot("other/a", 7n)],
    barrels = new Map(
      [barrel("own/a", 1n, 1), barrel("other/a", 7n, 1)].map((b) => [b.key, b]),
    );
  const seen = mountShots({
    visibleShipMountTraces: { iter: () => told },
    visibleShipBarrels: { key: { find: (key: string) => barrels.get(key) } },
    // The first gun has fired again since, and the row of the second one is late.
    ownShipShots: {
      iter: () => [barrel("own/a", 2n, 2), barrel("own/b", 4n, 1)],
    },
  });
  expect(seen).toMatchObject([
    { key: "own/a", sequence: 2n, componentId: "gun", barrelMask: 2 },
    { key: "own/b", sequence: 5n },
    { key: "other/a", sequence: 7n, componentId: "gun", barrelMask: 1 },
  ]);
  expect(seen[1]!.componentId).toBeUndefined();
});
