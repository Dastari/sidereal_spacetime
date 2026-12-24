import type { KitPage } from "./kit/gallery-page";
import type { Rect } from "./layout";
import {
  createShipSystemsWindow,
  type ComponentDirectory,
  type ShipSystemsState,
} from "./ship-systems";

function makeSampleState(
  initialTab: "Hull" | "Mounts" | undefined,
  frame: () => Rect,
  invalidate: () => void,
) {
  let integrityA = 0.45;
  let integrityB = 0.2;
  let patchKits = 3;
  let fuelRemainingL = 42;
  const fuelCapacityL = 100;
  let canisterFuelL = 20;
  let frameInstalled = true;
  let socketedItemId: string | undefined;
  let socketedName: string | undefined;
  let error = "";

  const directory = (): ComponentDirectory => [
    ...(integrityA < 1
      ? [
          {
            id: "hull:ship-1:0:12:4:16",
            group: "Hull" as const,
            name: "Hull Deck 1 (0.8, 0.3)",
            status: `${Math.round(integrityA * 100)}% integrity · 1.8 m`,
            details: ["Cell 0:12:4:16 at (0.78, 0.28, 1.03) m"],
            links: [],
            ports: [],
            hullRepair: {
              spotId: "ship-1:0:12:4:16",
              deckIndex: 0,
              integrity: integrityA,
              distanceM: 1.8,
              reachM: 4,
              inReach: true,
              refusal:
                patchKits < 1
                  ? "No patch kit in your bag or aboard"
                  : undefined,
              materialNote: `1 PATCH KIT · YOU HAVE ${patchKits}`,
            },
          },
        ]
      : []),
    ...(integrityB < 1
      ? [
          {
            id: "hull:ship-1:0:84:12:16",
            group: "Hull" as const,
            name: "Hull Deck 1 (5.3, 0.8)",
            status: `${Math.round(integrityB * 100)}% integrity · 6.4 m`,
            details: ["Cell 0:84:12:16 at (5.28, 0.78, 1.03) m"],
            links: [],
            ports: [],
            hullRepair: {
              spotId: "ship-1:0:84:12:16",
              deckIndex: 0,
              integrity: integrityB,
              distanceM: 6.4,
              reachM: 4,
              inReach: false,
              refusal: "Move within 4.0 m of this damaged hull spot",
              materialNote: `1 PATCH KIT · YOU HAVE ${patchKits}`,
            },
          },
        ]
      : []),
    {
      id: "mount:aux-bat-1",
      group: "Mounts",
      name: "Auxiliary Power Bay",
      status: socketedItemId
        ? `Fitted · ${socketedName}`
        : frameInstalled
          ? "Empty frame · interior.sm"
          : "No frame installed",
      details: ["Interior utility mount on Deck 1"],
      links: ["Main power bus"],
      ports: ["power.in", "power.out"],
      mountFit: {
        mountId: "aux-bat-1",
        deckId: "deck-1",
        frameKind: "interior.sm",
        frameInstalled,
        socketedItemId,
        socketedName,
        canEdit: true,
        bagParts: [
          {
            itemId: "part-bat-1",
            name: "Compact Capacitor Cell",
            compatible: true,
          },
          {
            itemId: "part-drive-lg",
            name: "Large Main Drive",
            compatible: false,
            refusal:
              "Component size lg exceeds frame 'interior.sm' capacity (sm)",
          },
        ],
      },
    },
  ];

  const read = (): ShipSystemsState => ({
    ready: true,
    name: "Wren Freighter",
    status: "Within budget",
    power: "Power 120 / 180 kW",
    error,
    pending: "",
    budget: [
      { label: "Generation", value: "180 kW" },
      { label: "Demand", value: "120 kW" },
    ],
    issues: [],
    engines: [],
    fuel: {
      shipId: "ship-1",
      remainingL: fuelRemainingL,
      capacityL: fuelCapacityL,
      hasTank: true,
      tankDestroyed: false,
      canRefuel: true,
      canister:
        canisterFuelL > 0
          ? {
              containerId: "canister-1",
              amountLitres: canisterFuelL,
              capacityLitres: 20,
            }
          : undefined,
      canisterFuelL,
      canisterCount: 1,
    },
    canInspect: false,
    directoryKey: "sample-ship",
    directory: directory(),
  });

  const view = createShipSystemsWindow(
    read,
    {
      close: () => {},
      inspect: () => {},
      power: () => {},
      repairVoxel: (spotId, amount) => {
        error = "";
        if (patchKits < 1) {
          error = "No patch kit in your bag or aboard";
        } else if (spotId === "ship-1:0:12:4:16") {
          patchKits -= 1;
          integrityA = Math.min(1, integrityA + amount);
        } else if (spotId === "ship-1:0:84:12:16") {
          error = "Move within 4.0 m of the damaged hull voxel";
        }
        invalidate();
      },
      installFrame: () => {
        frameInstalled = true;
        error = "";
        invalidate();
      },
      socketPart: (_mountId, itemId) => {
        if (itemId === "part-bat-1") {
          socketedItemId = itemId;
          socketedName = "Compact Capacitor Cell";
          error = "";
        } else {
          error = "Component size lg exceeds frame capacity (sm)";
        }
        invalidate();
      },
      unsocketPart: () => {
        socketedItemId = undefined;
        socketedName = undefined;
        error = "";
        invalidate();
      },
      refuel: (_containerId, litres) => {
        const poured = Math.min(
          litres,
          canisterFuelL,
          fuelCapacityL - fuelRemainingL,
        );
        canisterFuelL = Math.max(0, canisterFuelL - poured);
        fuelRemainingL = Math.min(fuelCapacityL, fuelRemainingL + poured);
        error = "";
        invalidate();
      },
    },
    { initialGroup: initialTab, frame },
  );

  return view;
}

const page = (
  id: string,
  title: string,
  tab: "Hull" | "Mounts" | undefined,
): KitPage => ({
  id,
  title,
  create(ui) {
    let rect: Rect = { x: 0, y: 0, w: 780, h: 640 };
    const view = makeSampleState(
      tab,
      () => rect,
      () => ui.invalidate(),
    );
    return ({ area, viewport }) => {
      const h = Math.max(320, Math.min(640, viewport.h - 12));
      rect = {
        x: area.x,
        y: area.y,
        w: Math.min(area.w, 780),
        h,
      };
      view.draw(ui);
      return h + 16;
    };
  },
});

export const pages: readonly KitPage[] = [
  page("fuel", "Ship refuelling", undefined),
  page("hull", "Hand hull repair", "Hull"),
  page("mounts", "Fit ship parts", "Mounts"),
];
