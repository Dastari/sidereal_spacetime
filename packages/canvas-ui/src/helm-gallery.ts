import { drawHelmStrip, helmStripRect, type HelmActions } from "./helm-strip";
import { drawSpecimens, type KitPage } from "./kit/gallery-page";
import type { ShipHudState } from "./ship-hud";
import type { ShipTrouble, ShipTroubleState } from "./ship-trouble";

const calm: ShipHudState = {
    ...{ flight: "Core powered", cruiseAvailable: true, cruiseActive: false },
    propellant: { remainingL: 820, capacityL: 1200 },
  },
  hole: ShipTrouble = {
    id: "room:cabin",
    icon: "hull",
    title: "Hull open",
    detail: "Cabin",
    danger: true,
  };
/** The strip of the ship at the helm in all that it can say. */
export const helmPage: KitPage = {
  id: "helm",
  title: "At the helm",
  create(ui) {
    let cruise = false;
    const run = () => {},
      actions: HelmActions = {
        cruise: () => {
          cruise = !cruise;
          ui.invalidate();
        },
        ...{ supercruise: run, autopilot: run, comms: run, map: run },
        ...{ navigation: run, systems: run, factions: run },
      };
    const says: [
      string,
      Partial<ShipHudState>,
      ShipTroubleState?,
      HelmActions?,
    ][] = [
      ["Nothing happens", {}],
      [
        "The ship flies by itself",
        {
          cruiseActive: true,
          route: { goal: "Keystone", left: "40 s left", progress: 0.72 },
        },
        undefined,
        { pilotActive: true },
      ],
      ["The field charges", { cruiseActive: true, transitSpeed: 48_000 }],
      [
        "The burner runs hot",
        { afterburner: { active: true, locked: false, heat: 0.72 } },
      ],
      ["Space brake held", { brake: { mode: "brake", stopM: 84 } }],
      [
        "Emergency stop burning",
        {
          afterburner: {
            active: true,
            locked: false,
            heat: 0.58,
            brakeMode: "emergency",
          },
          brake: { mode: "emergency", stopM: 42, flipping: true },
        },
      ],
      [
        "Damage takes the line, and a press opens the list",
        {},
        { items: [hole] },
      ],
      [
        "No fuel, and every way to fly says so",
        {
          cruiseAvailable: false,
          propellant: { remainingL: 0, capacityL: 1200 },
        },
        undefined,
        { cruise: undefined, supercruise: undefined, autopilot: undefined },
      ],
    ];
    return ({ area }) =>
      drawSpecimens(
        ui,
        area,
        says.map(([label, state, trouble, more]) => ({
          ...{ label, height: 68 },
          draw: (r) =>
            drawHelmStrip(
              ui,
              { ...helmStripRect(r.w + 91), x: r.x, y: r.y },
              "Wayfarer",
              { ...calm, cruiseActive: cruise, ...state },
              { ...actions, ...more },
              { state: trouble, toggle: run },
            ),
        })),
        330,
      );
  },
};
