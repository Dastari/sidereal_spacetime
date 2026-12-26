import type { InventoryState } from "@sidereal/canvas-ui";
import { fixtureSide } from "@sidereal/sim/station-armoury";
import { stationRacks } from "@sidereal/sim/station-racks";
import { stationStructure } from "@sidereal/sim/station-structure";
import { holdsWeapons } from "@sidereal/sim/storage-shortcuts";
import { expect, test } from "vitest";
import { readObjectTip } from "./object-tip";
import { rackShortcutsOf } from "./scoped-cargo";
import { droneName } from "./station-arena";
import { stationTips } from "./station-tips";

test("the desk in the room is the drone console: pointing at it offers to open it", () => {
  const station = stationStructure("keystone", 1)!,
    tips = stationTips(station, {
      spot: {
        station: { stationId: "s", planId: "keystone", planRevision: 1 },
        deck: 2,
        x: 114.5,
        y: 46.4,
      },
      people: [],
      lines: [],
    });
  const desk = tips.object("station:piece:ready/console.drone-1");
  expect(desk?.offers.map(({ label }) => label)).toEqual([
    "Open DRONE CONSOLE",
  ]);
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

test("somebody with a job comes before the bar stool, and only then", () => {
  const station = stationStructure("keystone", 1)!,
    at = { x: 214.4, y: 86 };
  const first = (work: ReadonlySet<string>, sentTo?: ReadonlySet<string>) => {
    const tips = stationTips(station, {
      spot: {
        station: { stationId: "s", planId: "keystone", planRevision: 1 },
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
    return readObjectTip({
      ...tips,
      actor: { pose: "standing" },
      at,
      facing: 0,
    })?.rows[0]?.label;
  };
  expect(first(new Set())).toBe("Sit on BAR STOOL");
  expect(first(new Set(["keystone.zenith-bar"]))).toMatch(/^Talk with /);
  // A quest that leads to them is as good as a sign over their head.
  expect(first(new Set(), new Set(["keystone.zenith-bar"]))).toMatch(
    /^Talk with /,
  );
});

test("a gun in a rack can be equipped where it hangs, and the rack still opens", () => {
  const station = stationStructure("keystone", 1)!,
    rack = [...stationRacks(station).values()].find(({ policy }) =>
      holdsWeapons(policy),
    )!,
    slotId = rack.slots.find(({ stock }) => stock)!.spec.slotId,
    { x, y } = fixtureSide(rack.crate, 0, 0),
    inventory = { items: [], containers: [] } as unknown as InventoryState;
  const tips = stationTips(station, {
    spot: {
      station: { stationId: "s", planId: "keystone", planRevision: 1 },
      deck: rack.crate.deck,
      x,
      y,
    },
    people: [],
    lines: [],
    rackShortcuts: (_, slot) => rackShortcutsOf(rack, [], inventory, slot),
  });
  const gun = tips.object(`station:good:armoury:${rack.id}|${slotId}`);
  expect(gun?.offers.map(({ label }) => label)).toEqual([
    expect.stringMatching(/^Open /),
    "Equip this weapon",
  ]);
  expect(gun?.offers[1]?.run).toMatchObject({
    kind: "storage",
    rackId: rack.id,
    shortcut: { id: "equip-weapon", slotId },
  });
});

test("the wall of screens in the security room goes to the next camera and back", () => {
  const station = stationStructure("keystone", 1)!,
    offers = (feeds: { screenId: string; slot: number; cameraId: string }[]) =>
      stationTips(station, {
        spot: {
          station: { stationId: "s", planId: "keystone", planRevision: 1 },
          deck: 3,
          x: 86,
          y: 45.1,
        },
        people: [],
        lines: [],
        feeds,
      }).object("station:piece:hq/screen.wall.4-1")?.offers ?? [];
  // Without power the server sends no pictures, and there is nothing to switch.
  expect(offers([])).toEqual([]);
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
