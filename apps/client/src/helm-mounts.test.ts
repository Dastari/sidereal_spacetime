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

import {
  groupIntent,
  batteries,
  helmLayout,
  helmTrigger,
  mountShots,
} from "./helm-mounts";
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
it.each(["mouse", "key", "button", "gamepad"] as const)(
  "sends %s trigger edges, a bounded heartbeat and fresh release aim",
  (source) => {
    const t = helmTrigger(),
      sent = vi.fn(async (_action: string) => {}),
      final = vi.fn(async () => {});
    t.hold(source, true);
    for (const now of [0, 1, 20, 49, 50, 99, 450])
      t.update("s", now, sent, vi.fn());
    expect(sent.mock.calls.flat()).toEqual(["begin", "hold", "hold"]);
    t.update("s", 451, final, vi.fn(), source);
    t.update("s", 451, final, vi.fn(), source);
    expect(final).toHaveBeenCalledExactlyOnceWith("release");
    expect(t.held).toBe(false);
  },
);
it("keeps one lease for concurrent sources and cancels on scope changes, control loss and pointer cancellation", () => {
  const t = helmTrigger(),
    sent = vi.fn(async (_action: string) => {});
  for (const why of ["scope", "blur", "pointer"]) {
    t.hold("key", true);
    t.hold("mouse", true);
    t.update("ship", 0, sent, vi.fn());
    t.update("ship", 10, sent, vi.fn(), "key");
    expect(t.held).toBe(true);
    if (why === "scope") t.update("other", 15, sent, vi.fn());
    else if (why === "blur") t.reset();
    else t.hold("mouse", false);
    t.update("ship", 20, sent, vi.fn(), "mouse");
    expect(t.held).toBe(false);
  }
  expect(sent.mock.calls.flat()).toEqual(
    Array(3).fill(["begin", "cancel"]).flat(),
  );
});
it("stops on a seat refusal and ignores stale failures after disconnect", async () => {
  const t = helmTrigger(),
    refused = vi.fn(async () => {
      throw Error("No pilot control");
    }),
    fail = vi.fn();
  t.hold("key", true);
  t.update("s", 0, refused, fail);
  t.reset();
  t.hold("key", true);
  t.update("s", 1, refused, fail);
  await Promise.resolve();
  expect(fail).toHaveBeenCalledOnce();
  expect(t.held).toBe(false);
});
it("sends full configuration including unavailable members, without client dispatch", () => {
  const members = layout();
  const intent = groupIntent(3, "Round robin", members, (m) => ({
    heading: m.mount === "guns" ? 1 : "turning",
    distance: 52,
  }));
  expect(intent).toMatchObject({ group: 3, mode: "round_robin" });
  expect(JSON.parse(intent.membersJson)).toEqual(
    members.map((m) => ({
      mountId: m.mount,
      localHeading: m.mount === "guns" ? 1 : 0,
      aimM: 52,
      aimValid: m.mount === "guns",
    })),
  );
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

it("retries only a rejected begin while slewing, never repeats an accepted charge", async () => {
  const t = helmTrigger(),
    commands = vi
      .fn(async (_edge: string) => {})
      .mockRejectedValueOnce(Error("Outside firing arc"));
  t.hold("button", true);
  for (const now of [0, 10, 50, 100, 150]) {
    t.update("s", now, commands, vi.fn());
    await Promise.resolve();
  }
  expect(commands.mock.calls.flat()).toEqual([
    "begin",
    "begin",
    "hold",
    "hold",
  ]);
});
