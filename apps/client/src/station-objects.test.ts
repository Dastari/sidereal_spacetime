import { describe, expect, it, vi } from "vitest";
import * as manufacturing from "@sidereal/content/manufacturing";
import { STATION_SHOPS } from "@sidereal/content/station-shops";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { stationSigns } from "@sidereal/content/station-wayfinding";
import { stationThingId } from "@sidereal/content/station-things";
import { stationServicesOf } from "@sidereal/content/station-services";
import { stationBatteries } from "@sidereal/sim/station-guns";
import { stationRacks } from "@sidereal/sim/station-racks";
import { hostedStation } from "@sidereal/sim/station-structure";
import {
  groundItemDetails,
  stationObjectDetails,
  shipLineDetails,
  stationOutsideDetails,
} from "./station-objects";

const STATION_ROW = {
  stationId: "keystone-1",
  name: "Keystone",
  factionId: "federation",
  planId: "keystone",
  planRevision: 3,
};

describe("stationObjectDetails / groundItemDetails / stationOutsideDetails (#742)", () => {
  const station = hostedStation(STATION_ROW)!;
  const baseInput = {
    spot: { deck: 2, x: 134, y: 117, station: STATION_ROW },
    drones: [],
    people: [],
    doors: [],
    lifts: [],
    sections: [],
    lines: [
      {
        id: "line-1",
        instanceId: "keystone-1",
        designId: "",
        name: "",
        deckId: "station:keystone-1:2",
        x: 50,
        y: 50,
        layoutJson: JSON.stringify({
          bounds: { x0: 0, y0: 0, x1: 6, y1: 4 },
          machines: [],
          pieces: [
            { kind: "straight", x: 1, y: 1, level: 0, turns: 0 },
            {
              kind: "sorter",
              x: 2,
              y: 1,
              level: 0,
              turns: 0,
              filter: ["iron-ore#G3", "iron-ore", "medkit", "unlisted"],
            },
          ],
          tanks: [],
          stores: [{ id: "ore", x: 4, y: 2, turns: 0 }],
        }),
        stateJson: "{}",
        stockJson: "{}",
        savedMicros: 0n,
        cratesJson: "[]",
        mayOrder: false,
      },
    ],
  };

  it("shares product names across sorter and crate refreshes without keeping the selection", ({
    onTestFinished,
  }) => {
    const build = vi.spyOn(manufacturing, "manufacturingCatalog");
    onTestFinished(() => build.mockRestore());
    const { lines } = baseInput;
    const belt = stationObjectDetails(
      stationThingId("belt", "line-1#1"),
      baseInput,
    );
    expect(belt?.stats).toContainEqual({
      label: "Sorts",
      value: "IRON ORE · G3, IRON ORE · G1, FIELD MEDKIT, UNLISTED",
    });
    const crate = stationThingId("crate", "line-1#0:nickel-ore");
    for (const distance of [0, 3]) {
      expect(
        shipLineDetails(crate, { lines, from: { x: 53 + distance, y: 52 } }),
      ).toMatchObject({
        name: "NICKEL ORE · G1",
        distance,
      });
    }
    expect(
      shipLineDetails(crate, { lines: [], from: baseInput.spot }),
    ).toBeUndefined();
    expect(build.mock.calls.length).toBeLessThanOrEqual(1);
  });

  it("formats shop goods, armoury items, loose floor items, belts, crates, signs, and outside defences with public info and no buy actions", () => {
    const kiosk = STATION_SHOPS.find((s) => s.id === "kiosk-4")!;
    const layout = shopLayout(station, kiosk)!;
    const display = layout.displays[0]!;
    const shopGood = stationObjectDetails(
      stationThingId("good", `shop:${kiosk.id}|${display.id}`),
      baseInput,
    );
    expect(shopGood).toBeDefined();
    expect(shopGood!.actions).toEqual([]);
    expect(shopGood!.about).toContain("shopkeeper");
    expect(shopGood!.stats.some((s) => s.label === "Shop")).toBe(true);

    const [rack] = [...stationRacks(station).values()];
    const [slot] = rack!.slots;
    const armouryGood = stationObjectDetails(
      stationThingId("good", `armoury:${rack!.id}|${slot!.spec.slotId}`),
      baseInput,
    );
    expect(armouryGood).toBeDefined();
    expect(armouryGood!.actions).toEqual([]);
    // Emptied rack slot returns undefined (nothing there to inspect).
    expect(
      stationObjectDetails(
        stationThingId("good", `armoury:${rack!.id}|${slot!.spec.slotId}`),
        {
          ...baseInput,
          rackSlots: [
            { rackId: rack!.id, slotId: slot!.spec.slotId, definitionId: "" },
          ],
        },
      ),
    ).toBeUndefined();

    const belt = stationObjectDetails(
      stationThingId("belt", "line-1#1"),
      baseInput,
    );
    expect(belt?.name).toBe("Belt sorter");
    expect(belt?.actions).toEqual([]);

    // The same line aboard a ship, where there is no station around it (#1536).
    const aboard = shipLineDetails(stationThingId("belt", "line-1#1"), {
      lines: baseInput.lines,
      from: { x: 52.5, y: 54.5 },
    });
    expect(aboard).toMatchObject({ name: "Belt sorter", distance: 3 });

    const crate = stationObjectDetails(
      stationThingId("crate", "line-1#0:iron-ore"),
      baseInput,
    );
    expect(crate).toBeDefined();
    expect(
      crate!.stats.some(
        (s) => s.label === "Carrying" && s.value === "IRON ORE · G1",
      ),
    ).toBe(true);
    expect(crate!.actions).toEqual([]);

    // The key of graded goods and the id of a line hold the same signs (#2381).
    for (const id of ["line-1", "ship-1/built:room#2"])
      for (const grade of ["G2", "G3"]) {
        const lines = [{ ...baseInput.lines[0]!, id }],
          graded = stationThingId("crate", `${id}#0:iron-ore#${grade}`),
          name = "IRON ORE · " + grade;
        expect(
          shipLineDetails(graded, { lines, from: baseInput.spot }),
        ).toMatchObject({ name });
        expect(
          stationObjectDetails(graded, { ...baseInput, lines }),
        ).toMatchObject({ name });
      }

    const large = shipLineDetails(stationThingId("store", "line-1#ore"), {
      lines: baseInput.lines,
      from: { x: 54, y: 54 },
    });
    expect(large).toMatchObject({ name: "Line crate" });

    const sign = stationSigns(station.plan)[0]!;
    const signDetails = stationObjectDetails(
      stationThingId("sign", sign.id),
      baseInput,
    );
    expect(signDetails?.name).toBe("Overhead sign");
    expect(signDetails!.stats.some((s) => s.label === "Shows")).toBe(true);

    const ground = groundItemDetails(
      "ground:drop-1",
      {
        id: "drop-1",
        definitionId: "medkit",
        quantity: 2,
        localX: 134,
        localY: 117,
      },
      { x: 134, y: 117 },
      { spot: baseInput.spot, name: "Keystone", factionId: "federation" },
    );
    expect(ground.name).not.toBe("Ground item");
    expect(ground.stats.some((s) => s.label === "Where")).toBe(true);
    expect(
      ground.stats.some((s) => s.label === "Quantity" && s.value === "2"),
    ).toBe(true);

    const services = stationServicesOf(station.plan.id, station.plan.revision)!;
    const gun = stationBatteries(station.plan, services)[0]!.guns[0]!;
    const outsideInput = {
      stations: [{ ...STATION_ROW, x: 100, y: 200, heading: 0 }],
      from: { x: 0, y: 0 },
    };
    const gunDetails = stationOutsideDetails(
      stationThingId("gun", `${STATION_ROW.stationId}/${gun.mount}`),
      outsideInput,
    );
    expect(gunDetails?.category).toBe("Defence");
    expect(gunDetails?.actions).toEqual([]);
    const pylon = station.plan.outside?.find((o) => o.kind === "shield-pylon");
    if (pylon) {
      const pylonDetails = stationOutsideDetails(
        stationThingId("pylon", `${STATION_ROW.stationId}/${pylon.id}`),
        outsideInput,
      );
      expect(pylonDetails?.name).toBe("SHIELD PYLON");
      expect(pylonDetails?.actions).toEqual([]);
    }
  });
});
