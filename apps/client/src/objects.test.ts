import { expect, test } from "vitest";
import { objectDetails } from "./objects";
import { LAB_FLIGHT_ACTUATORS } from "@sidereal/content/flight";
import { LAB_STORAGE_FIXTURES } from "../../../packages/content/src/storage-fixtures";
import type { EquipmentCatalog } from "./objects";
const placementId = LAB_STORAGE_FIXTURES[0].placementId;
const catalog: EquipmentCatalog = {
  entries: [
    {
      asset: {
        id: "approved-crate",
        label: "Cargo",
        category: "cargo",
        nodes: [],
        bounds: { min: [0, 0, 0], max: [0.48, 0.4, 0.48] },
      },
      placements: [
        {
          id: placementId,
          assetId: "approved-crate",
          position: [-3.6875, 2.0625, 0.25],
          rotation: 0,
          flipped: false,
          removedCells: [],
        },
      ],
    },
  ],
};
test("storage is in reach only from its server-projected placement binding", () => {
  const container = {
    id: "server-uuid",
    placementId,
    parentItemId: "",
    name: "Supply crate",
    kind: "grid" as const,
    width: 6,
    height: 6,
    maxMassKg: 500,
    capacityLitres: 0,
    amountLitres: 0,
    liquidType: "",
    carried: false,
  };
  const reachable = (containers: (typeof container)[]) =>
    objectDetails(placementId, catalog, [], undefined, [], containers)
      ?.reachable;
  expect(reachable([container])).toBe(true);
  expect(reachable([])).toBe(false);
  expect(reachable([{ ...container, placementId: "another-placement" }])).toBe(
    false,
  );
});

test("native engine inspection retains its placed UUID while resolving accepted source telemetry", () => {
  const nativeId = "new-instance-engine";
  const nativeCatalog: EquipmentCatalog = {
    entries: [
      {
        ...catalog.entries[0],
        placements: [{ ...catalog.entries[0].placements[0], id: nativeId }],
      },
    ],
  };
  const sourceId = LAB_FLIGHT_ACTUATORS.find((d) =>
    d.id.startsWith("drives-main"),
  )!.id;
  const details = objectDetails(
    nativeId,
    nativeCatalog,
    [],
    undefined,
    [{ actuatorId: sourceId, throttle: 0.5 }],
    [],
    [{ placedObjectId: nativeId, sourceDeviceId: sourceId }],
  );
  expect(details?.placementId).toBe(nativeId);
  expect(details?.name).toBe("Main engine");
  expect(details?.stats.find((s) => s.label === "Throttle")?.value).toBe("50%");
  expect(
    objectDetails(nativeId, nativeCatalog, [])?.stats.some(
      (s) => s.label === "Rated thrust",
    ),
  ).toBe(false);
});
