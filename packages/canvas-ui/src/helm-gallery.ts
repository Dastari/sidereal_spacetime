import {
  attackQueueHeight,
  drawAttackQueuePanel,
  type AttackQueueHudState,
} from "./attack-queue";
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
    let queueTargets = [
      { id: "pirate-1", name: "Jackal Raider", distance: "340 m" },
      { id: "pirate-2", name: "Corsair Scout", distance: "620 m" },
      { id: "pirate-3", name: "Raider Skiff", distance: "890 m" },
    ];
    let queueNote = "Added 3 targets";
    const queueState = (): AttackQueueHudState => ({
      active: queueTargets[0],
      next: queueTargets[1],
      remainingCount: Math.max(0, queueTargets.length - 1),
      total: queueTargets.length,
      status: queueTargets.length ? "Engaging" : "Idle",
      assignedCount: queueTargets.length ? 2 : 0,
      note: queueNote || undefined,
    });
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
    return ({ area }) => {
      const liveQueue = queueState();
      const manualQueue: AttackQueueHudState = {
        active: { id: "pirate-9", name: "Heavy Raider", distance: "710 m" },
        remainingCount: 0,
        total: 1,
        status: "Manual weapons only",
        assignedCount: 0,
        note: "Charge & release railgun manually",
      };
      return drawSpecimens(
        ui,
        area,
        [
          ...says.map(([label, state, trouble, more]) => ({
            ...{ label, height: 68 },
            draw: (r: { x: number; y: number; w: number; h: number }) =>
              drawHelmStrip(
                ui,
                { ...helmStripRect(r.w + 91), x: r.x, y: r.y },
                "Wayfarer",
                { ...calm, cruiseActive: cruise, ...state },
                { ...actions, ...more },
                { state: trouble, toggle: run },
              ),
          })),
          {
            label: "Targeting computer queue (interactive Skip / Clear)",
            height: attackQueueHeight(liveQueue) + 6,
            draw: (r) =>
              drawAttackQueuePanel(
                ui,
                {
                  x: r.x,
                  y: r.y,
                  w: Math.min(268, r.w),
                  h: attackQueueHeight(liveQueue),
                },
                liveQueue,
                {
                  skip: () => {
                    queueTargets = queueTargets.slice(1);
                    queueNote = queueTargets.length
                      ? "Skipped target"
                      : "Skipped last target";
                    ui.invalidate();
                  },
                  clear: () => {
                    queueTargets = [];
                    queueNote = "Queue cleared";
                    ui.invalidate();
                  },
                  select: () => {},
                },
              ),
          },
          {
            label: "Targeting computer with manual charged weapons only",
            height: attackQueueHeight(manualQueue) + 6,
            draw: (r) =>
              drawAttackQueuePanel(
                ui,
                {
                  x: r.x,
                  y: r.y,
                  w: Math.min(268, r.w),
                  h: attackQueueHeight(manualQueue),
                },
                manualQueue,
                { skip: run, clear: run },
              ),
          },
        ],
        330,
      );
    };
  },
};
