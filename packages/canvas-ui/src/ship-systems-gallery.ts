import {
  drawAbilitySlot,
  drawHelmAbilities,
  drawSkillNote,
} from "./ability-bar";
import { drawSpecimens, type KitPage } from "./kit/gallery-page";
import type { Rect } from "./layout";
import {
  createShipSystemsWindow,
  type ComponentDirectory,
  type ShipSystemsState,
} from "./ship-systems";
import { helmPage } from "./helm-gallery";
import { troublePage } from "./ship-trouble-gallery";

function makeSampleState(
  initialTab: "Hull" | "Mounts" | undefined,
  frame: () => Rect,
  invalidate: () => void,
) {
  let integrityA = 0.45;
  let integrityB = 0.2;
  let patchKits = 3;
  let fuelRemainingL = 42;
  let credits = 500;
  const fuelCapacityL = 100;
  let quantumL = 30,
    quantumCanisters = 3;
  let canisterFuelL = 20;
  let frameInstalled = true;
  let socketedItemId: string | undefined;
  let socketedName: string | undefined;
  let error = "";

  let reactor = 0;
  let bayOn = true;
  const directory = (): ComponentDirectory => [
    ...(reactor < 1
      ? [
          {
            id: "part:mount:reactor",
            group: "Hull" as const,
            name: "Fusion reactor",
            status: `${reactor > 0 ? "Damaged" : "Broken"} · 1.2 m`,
            details: [],
            links: [],
            ports: [],
            partRepair: {
              targetId: "mount:reactor",
              condition: reactor,
              distanceM: 1.2,
              reachM: 4,
              kitsNeeded: 3,
              kitsHave: patchKits,
              patchS: 12,
              repairS: 9,
              donors: [
                {
                  id: "mount:reactor-2",
                  name: "Fusion reactor 2",
                  condition: 0.8,
                },
              ],
            },
          },
        ]
      : []),
    ...(integrityA < 1
      ? [
          {
            id: "hull:bridge-port",
            group: "Hull" as const,
            name: "Hull at the bridge, port side",
            status: "1.8 m",
            details: [],
            links: [],
            ports: [],
            hullRepair: {
              spotId: "bridge-port",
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
              patchS: integrityA > 0 ? undefined : 5,
            },
          },
        ]
      : []),
    ...(integrityB < 1
      ? [
          {
            id: "hull:engine-starboard",
            group: "Hull" as const,
            name: "Hull at the engine room, starboard side",
            status: "6.4 m",
            details: [],
            links: [],
            ports: [],
            hullRepair: {
              spotId: "engine-starboard",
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
          ? "Empty frame"
          : "No frame installed",
      details: ["Interior utility mount on Deck 1"],
      links: ["Main power bus"],
      ports: ["Power · in", "Power · out"],
      mountFit: {
        mountId: "aux-bat-1",
        deckId: "deck-1",
        frameKind: "interior.sm",
        frameLabel: "Small interior mount",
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
            refusal: "Too large for a small interior mount.",
          },
        ],
      },
    },
    {
      id: "mount:drones",
      group: "Mounts",
      name: "Drone bay MD",
      place: "Roof, midships, starboard",
      status: "Works",
      details: ["Stands on the roof"],
      links: [],
      ports: ["Power · in", "Data · in"],
      repairBay: {
        ...{ deviceId: "bay-1", enabled: bayOn, patches: 4 },
        inReach: true,
      },
    },
  ];

  let mended = 0;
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
      { label: "Shield", value: "None" },
      { label: "Plasma storm", value: "Nothing holds it off" },
      {
        label: "One more generator S",
        value: "0.9 per m², with an emitter. Edge: 37 s, heart: 7 s",
      },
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
      sale: {
        stationId: "sample-station",
        stationName: "Keystone",
        credits,
      },
    },
    repair:
      mended < 9
        ? {
            ...{ stationId: "sample-station", stationName: "Keystone" },
            ...{ repairs: 9 - mended, possible: 8 - mended },
            ...{ possibleCredits: 1840, affordable: mended ? 2 : 6 },
            ...{ credits: mended ? 380 : 1460, seconds: 250 },
            goods: [
              { name: "alloy sheet", quantity: 86 },
              { name: "metal frame", quantity: 40 },
            ],
            short: ["glass"],
          }
        : undefined,
    quantum: {
      ...{ shipId: "ship-1", fuelL: quantumL, capacityL: 140, canisterL: 10 },
      ...{ tankDestroyed: false, canFill: true, canisters: quantumCanisters },
      canisterId: quantumCanisters ? "quantum-1" : undefined,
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
        } else if (spotId === "bridge-port") {
          patchKits -= 1;
          integrityA = Math.min(1, integrityA + amount);
        } else if (spotId === "engine-starboard") {
          error = "Move within 4.0 m of this damaged hull spot";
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
          error = "Too large for a small interior mount.";
        }
        invalidate();
      },
      unsocketPart: () => {
        socketedItemId = undefined;
        socketedName = undefined;
        error = "";
        invalidate();
      },
      openRepairBay: () => {},
      switchRepairBay: (_deviceId, on) => {
        bayOn = on;
        invalidate();
      },
      workByHand: (_targetId, withKits) => {
        if (withKits) patchKits -= 3;
        reactor = withKits ? 1 : 0.05;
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
      buyFuel: (litres, price) => {
        credits -= price;
        fuelRemainingL = Math.min(fuelCapacityL, fuelRemainingL + litres);
        invalidate();
      },
      buyRepair: (price) => {
        credits = Math.max(0, credits - price);
        mended = mended ? 9 : 6;
        invalidate();
      },
      fillQuantum: () => {
        quantumL += 10;
        quantumCanisters -= 1;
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

/** The buttons of learned skills, at the helm and on foot (#471). */
const skills: KitPage = {
  id: "skills",
  title: "Skill buttons",
  create(ui) {
    const ready = new Map<string, number>();
    const state = (id: string, slot: number) => ({
        ...{ id, slot },
        readyAt: ready.get(id) ?? 0,
      }),
      use = (id: string) => {
        ready.set(id, performance.now() + 12_000);
        ui.invalidate();
      };
    return ({ area }) =>
      drawSpecimens(
        ui,
        area,
        [
          {
            label: "At the helm: two of these. Press one to start its wait",
            height: 60,
            draw: (r) =>
              drawHelmAbilities(
                ui,
                r.x,
                r.y + 52,
                [state("shift-shields", 0), state("redline+", 1)],
                use,
              ) &&
              drawHelmAbilities(
                ui,
                r.x + 130,
                r.y + 52,
                [state("called-shot", 0)],
                use,
              ),
          },
          {
            label: "On foot: three of these lie in the action bar",
            height: 70,
            draw: (r) =>
              [
                "brace",
                "cover-me",
                "throw-medkit",
                "slow-dose",
                "jury-rig",
                "push-it",
                "map-swap",
                "throw-line",
              ].forEach((id, slot) =>
                drawAbilitySlot(
                  ui,
                  { x: r.x + slot * 60, y: r.y, w: 54, h: 62 },
                  "foot",
                  slot,
                  state(id, slot),
                  use,
                ),
              ),
          },
          {
            label: "Above them while a skill runs: what it does now",
            height: 34,
            draw: (r) =>
              drawSkillNote(
                ui,
                r.x,
                r.y + 30,
                "People within 4 m can take your map now",
              ),
          },
        ],
        250,
      );
  },
};

export const pages: readonly KitPage[] = [
  skills,
  helmPage,
  troublePage,
  page("fuel", "Ship refuelling", undefined),
  page("hull", "Repair by hand", "Hull"),
  page("mounts", "Fit ship parts", "Mounts"),
];
