import { stationStructure } from "@sidereal/sim/station-structure";
import { expect, test } from "vitest";
import { readObjectTip } from "./object-tip";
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
  const first = (work: ReadonlySet<string>) => {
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
});
