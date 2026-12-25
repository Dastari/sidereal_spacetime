import { stationStructure } from "@sidereal/sim/station-structure";
import { expect, test } from "vitest";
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
