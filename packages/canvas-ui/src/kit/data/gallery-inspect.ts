import { drawSpecimens, type KitPage } from "../gallery-page";
import {
  createChangeList,
  createTextDiff,
  diffLines,
  type ChangeItem,
} from "./diff-view";
import { cargoLots, type CargoLot } from "./fixtures";
import {
  drawMilestones,
  drawQuestSteps,
  type QuestStep,
} from "./milestone-track";
import { createPivotGrid } from "./pivot-grid";
import { createPropertyGrid, type PropertyField } from "./property-grid";

const refit: readonly ChangeItem[] = [
  {
    id: "drive",
    group: "Fittings",
    label: "Main drive",
    icon: "flame",
    before: "Kestrel M2",
    after: "Kestrel M4",
    delta: "+18 kN",
    better: true,
  },
  {
    id: "turret",
    group: "Fittings",
    label: "Dorsal turret",
    after: "20 mm pair",
    delta: "+2 guns",
    better: true,
  },
  {
    id: "pod",
    group: "Fittings",
    label: "Survey pod",
    before: "Long range Mk 1",
  },
  {
    id: "lab",
    group: "Fittings",
    label: "Medical bay",
    before: "One bed",
    after: "Two beds",
    problem: "Needs a free 2 by 3 room",
  },
  {
    id: "mass",
    group: "Handling",
    label: "Hull mass",
    before: "184 t",
    after: "203 t",
    delta: "+19 t",
    better: false,
  },
  {
    id: "turn",
    group: "Handling",
    label: "Turn rate",
    before: "24 °/s",
    after: "22 °/s",
    delta: "−2 °/s",
    better: false,
  },
  {
    id: "crew",
    group: "Handling",
    label: "Crew needed",
    before: "4",
    after: "4",
  },
];
const orderBefore = `WATCH ORDER 14
Shields at 80 % in the outer ring
Survey dish active
Turrets safe
Watch changes at 18:00
Report contacts within 40 km`.split("\n");
const orderAfter = `WATCH ORDER 15
Shields at 100 % in the outer ring
Turrets armed, fire on order only
Watch changes at 18:00
Report contacts within 40 km
Keep airlock 2 sealed`.split("\n");

export const changesPage: KitPage = {
  id: "changes",
  title: "Changes",
  create: (ui) => {
    const list = createChangeList(ui, "refit", { label: "Refit changes" });
    const unified = createTextDiff(ui, "order", { label: "Watch order" });
    const split = createTextDiff(ui, "order-split", {
      label: "Watch order, side by side",
    });
    const lines = diffLines(orderBefore, orderAfter);
    let selected = "drive";
    return ({ area }) =>
      drawSpecimens(
        ui,
        area,
        [
          {
            label: "Ship refit, before and after",
            height: 400,
            wide: true,
            draw: (r) =>
              list.draw(r, {
                changes: refit,
                selected,
                onSelect: (id) => {
                  selected = id;
                },
              }),
          },
          {
            label: "Side by side",
            height: 180,
            wide: true,
            draw: (r) => split.draw(r, { lines, split: true }),
          },
          {
            label: "In one column",
            height: 210,
            draw: (r) => unified.draw(r, { lines }),
          },
        ],
        420,
      );
  },
};

export const pivotPage: KitPage = {
  id: "pivot",
  title: "Pivot grid",
  create: (ui) => {
    const lots = cargoLots(10_000, 11);
    const grid = createPivotGrid<CargoLot>(ui, "cargo-pivot", {
      label: "Cargo value by kind and state",
      expanded: "none",
    });
    grid.setExpanded(["Medical"], true);
    let last = "";
    return ({ area }) =>
      drawSpecimens(ui, area, [
        {
          label: `10,000 lots by kind, name and state${last}`,
          height: 460,
          wide: true,
          draw: (r) =>
            grid.draw(r, {
              data: lots,
              rows: [
                { label: "Kind", of: (l) => l.kind },
                { label: "Name", of: (l) => l.name },
              ],
              column: {
                label: "State",
                of: (l) => l.status,
                order: ["Stowed", "Loading", "Held", "Damaged"],
              },
              measure: {
                label: "Value",
                of: (l) => l.value,
                format: (v) => `${(v / 1e6).toFixed(2)} M`,
              },
              heat: true,
              onOpen: (cell) => {
                last = `. ${[...cell.path, cell.column ?? "Total"].join(", ")}: ${cell.items.length} lots`;
              },
            }),
        },
      ]);
  },
};

export const missionSteps: readonly QuestStep[] = [
  {
    id: "find",
    title: "Find the wreck of the Orion Crest",
    state: "done",
  },
  {
    id: "power",
    title: "Restore power to the aft section",
    state: "done",
  },
  {
    id: "crates",
    title: "Recover sealed crates from the hold",
    detail: "The hold is open to space. Wear a suit.",
    state: "active",
    count: { value: 3, of: 5 },
  },
  {
    id: "log",
    title: "Copy the flight recorder",
    state: "failed",
    detail: "The recorder burned out when the reactor restarted.",
    optional: true,
  },
  {
    id: "return",
    title: "Return to Meridian Yard",
    state: "waiting",
  },
];

export const progressPage: KitPage = {
  id: "progress",
  title: "Milestones and quests",
  create: (ui) => {
    let step = "crates";
    return ({ area }) =>
      drawSpecimens(
        ui,
        area,
        [
          {
            label: "Milestones with others on the same scale",
            height: 140,
            wide: true,
            draw: (r) =>
              drawMilestones(ui, "standing", r, {
                label: "Standing with Meridian Yard",
                value: 3450,
                max: 6000,
                milestones: [
                  { id: "dock", label: "Free docking", at: 500 },
                  { id: "parts", label: "Parts market", at: 1500 },
                  { id: "refit", label: "Refit bay", at: 3000 },
                  { id: "hull", label: "Hull licence", at: 4000 },
                  { id: "partner", label: "Partner", at: 6000 },
                ],
                markers: [
                  { id: "nova", label: "Kestrel Han", at: 2100 },
                  {
                    id: "rival",
                    label: "Red Lantern",
                    at: 4700,
                    tone: "danger",
                  },
                ],
                onPress: () => {},
              }),
          },
          {
            label: "Quest steps",
            height: 330,
            draw: (r) =>
              drawQuestSteps(ui, "wreck", r, {
                steps: missionSteps,
                selected: step,
                onPress: (s) => {
                  step = s.id;
                },
              }),
          },
          {
            label: "Crowded thresholds become a list",
            height: 330,
            draw: (r) =>
              drawMilestones(ui, "tiers", r, {
                label: "Pilot licence",
                value: 13,
                max: 40,
                tone: "success",
                milestones: [
                  { id: "t1", label: "Docking computer", at: 5 },
                  { id: "t2", label: "Night flight rating", at: 8 },
                  { id: "t3", label: "Convoy escort permit", at: 11 },
                  { id: "t4", label: "Heavy hull rating", at: 14 },
                  { id: "t5", label: "Instructor", at: 17 },
                ],
              }),
          },
        ],
        330,
      );
  },
};

export const propertyPage: KitPage = {
  id: "properties",
  title: "Property grid",
  create: (ui) => {
    const start = {
      name: "Port thruster",
      power: 72,
      gimbal: 12.5,
      auto: true,
      mode: "balanced",
      trim: 4,
    };
    const v = { ...start };
    const grid = createPropertyGrid(ui, "thruster", { label: "Thruster" });
    const several = createPropertyGrid(ui, "several", {
      label: "Three lamps",
    });
    const reset = <K extends keyof typeof v>(key: K) =>
      v[key] === start[key]
        ? undefined
        : () => {
            v[key] = start[key];
          };
    let brightness = 60,
      mixed = true;
    v.power = 80;
    const modes = [
      { value: "economy", label: "Economy" },
      { value: "balanced", label: "Balanced" },
      { value: "full", label: "Full power" },
    ];
    return ({ area }) =>
      drawSpecimens(
        ui,
        area,
        [
          {
            label: "One object",
            height: 500,
            draw: (r) =>
              grid.draw(r, {
                groups: [
                  {
                    id: "general",
                    title: "General",
                    icon: "gear",
                    fields: [
                      {
                        id: "name",
                        label: "Name",
                        kind: "text",
                        value: v.name,
                        onChange: (name) => {
                          v.name = name;
                        },
                        onReset: reset("name"),
                      },
                      {
                        id: "mode",
                        label: "Mode",
                        kind: "choice",
                        value: v.mode,
                        options: modes,
                        onChange: (mode) => {
                          v.mode = mode;
                        },
                        onReset: reset("mode"),
                      },
                      {
                        id: "auto",
                        label: "Automatic trim",
                        kind: "toggle",
                        value: v.auto,
                        onChange: (auto) => {
                          v.auto = auto;
                        },
                        onReset: reset("auto"),
                      },
                    ],
                  },
                  {
                    id: "output",
                    title: "Output",
                    icon: "flame",
                    fields: [
                      {
                        id: "power",
                        label: "Power limit",
                        kind: "slider",
                        value: v.power,
                        min: 0,
                        max: 100,
                        step: 5,
                        unit: "%",
                        onChange: (power) => {
                          v.power = power;
                        },
                        onReset: reset("power"),
                      },
                      {
                        id: "gimbal",
                        label: "Gimbal range",
                        kind: "number",
                        value: v.gimbal,
                        min: 0,
                        max: 30,
                        step: 0.5,
                        unit: "°",
                        invalid:
                          v.gimbal > 12
                            ? "Hits the cargo pod above 12°"
                            : undefined,
                        onChange: (gimbal) => {
                          v.gimbal = gimbal;
                        },
                        onReset: reset("gimbal"),
                      },
                      {
                        id: "trim",
                        label: "Manual trim",
                        kind: "number",
                        value: v.trim,
                        disabled: v.auto,
                        description: v.auto
                          ? "Set by automatic trim"
                          : undefined,
                        onChange: (trim) => {
                          v.trim = trim;
                        },
                      },
                      {
                        id: "heat",
                        label: "Nozzle heat",
                        kind: "level",
                        value: 0.71,
                        text: "1,420 K",
                        tone: "warning",
                      },
                      {
                        id: "hours",
                        label: "Running time",
                        kind: "fact",
                        value: "312 h",
                      },
                    ],
                  },
                ],
              }),
          },
          {
            label: "Several objects with different values",
            height: 240,
            draw: (r) =>
              several.draw(r, {
                groups: [
                  {
                    id: "lamp",
                    title: "3 lamps",
                    fields: [
                      {
                        id: "bright",
                        label: "Brightness",
                        kind: "number",
                        value: brightness,
                        mixed,
                        unit: "%",
                        min: 0,
                        max: 100,
                        onChange: (next) => {
                          brightness = next;
                          mixed = false;
                        },
                      } satisfies PropertyField,
                      {
                        id: "colour",
                        label: "Colour",
                        kind: "fact",
                        mixed: true,
                      },
                      {
                        id: "saving",
                        label: "Circuit",
                        kind: "text",
                        value: "Deck lights A",
                        pending: true,
                        onChange: () => {},
                      },
                    ],
                  },
                ],
              }),
          },
        ],
        330,
      );
  },
};
