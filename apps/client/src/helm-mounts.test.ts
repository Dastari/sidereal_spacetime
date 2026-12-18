import { expect, it } from "vitest";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { helmMountIds } from "./helm-mounts";

it("groups only the three Wren roof weapons at the helm", () => {
  expect(helmMountIds(undefined)).toEqual([]);
  expect(
    helmMountIds({
      doc: PREFAB_SHIPS.find((d) => d.id === "fed.s.wren")!,
      catalog: defaultPrefabComponentCatalog(),
      furnishings: {},
    }).sort(),
  ).toEqual(["guns-a", "guns-b", "turret"]);
});

import { batteries, helmLayout, helmTrigger } from "./helm-mounts";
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
