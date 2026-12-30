import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { drawSpecimens, type KitPage } from "../gallery-page";
import {
  createColorField,
  createColorPicker,
  createGradientPicker,
  drawColorWheel,
} from "./color";
import { drawColorSwatch, drawSwatchPicker } from "./swatch";
import { type Gradient, rememberColor } from "./color-math";
import {
  createDateField,
  createDateRangeField,
  createDateTimeField,
  createDurationPicker,
  createTimeField,
} from "./dates";
import { formatTimeSpan } from "./date-math";
import { drawAngleDial, drawKnob, drawPad2D, drawThrottle } from "./dials";
import { compositionPages } from "./gallery-compositions";
import {
  clocks,
  commodities,
  deckTree,
  destinations,
  factions,
  hullPaint,
  modules,
} from "./gallery-data";
import {
  createIconPicker,
  createReactionBar,
  drawRating,
  iconCatalogue,
  reactionCatalogue,
} from "./glyph-pickers";
import { type ChoiceOption, filterOptions } from "./options";
import { hudChoiceIcon } from "./paint";
import { createQuantityPicker } from "./quantity";
import {
  createAutocomplete,
  createCombobox,
  createMultiSelect,
  createOptionSearch,
  createSelect,
} from "./select";
import {
  drawFaderBank,
  drawRangeSlider,
  drawSlider,
  drawVerticalSlider,
} from "./sliders";
import {
  drawCheckbox,
  drawCheckboxGroup,
  drawChips,
  drawRadioGroup,
  drawSegmented,
  drawSwitch,
  drawToggleGroup,
} from "./toggles";
import { createCascader, createTransferList, createTreeSelect } from "./trees";
import { stationClockOptions } from "./world-options";

/** Local sample state for one page. Setting a key repaints. */
function store<T extends object>(ui: CanvasUI, initial: T) {
  const state = { ...initial };
  return {
    state,
    set:
      <K extends keyof T>(key: K) =>
      (value: T[K]) => {
        state[key] = value;
        ui.invalidate();
      },
  };
}
const field = (r: Rect, h = 38): Rect => ({ ...r, h });
/** A specimen may return the height it used, which replaces the estimate. */
type Specimen = Omit<Parameters<typeof drawSpecimens>[2][number], "draw"> & {
  readonly draw: (r: Rect) => number | void;
};
const page = (
  id: string,
  title: string,
  create: (ui: CanvasUI) => (frame: { area: Rect }) => readonly Specimen[],
  minimum?: number,
): KitPage => ({
  id,
  title,
  create: (ui) => {
    const specimens = create(ui);
    const used = new Map<number, number>();
    return (frame) =>
      drawSpecimens(
        ui,
        frame.area,
        specimens(frame).map((s, i) => ({
          ...s,
          height: used.get(i) ?? s.height,
          draw: (r) => {
            const h = s.draw(r);
            if (typeof h !== "number" || h === used.get(i)) return;
            used.set(i, h);
            ui.invalidate();
          },
        })),
        minimum,
      );
  },
});

const togglesPage = page("toggles", "Checks and switches", (ui) => {
  const { state: s, set } = store(ui, {
    agree: true,
    alerts: ["hull", "oxygen"] as string[],
    view: "third",
    dock: "auto",
    assist: true,
    lamps: false,
    transponder: true,
  });
  return () => [
    {
      label: "Checkbox states",
      height: 210,
      draw: (r) => {
        let y = r.y;
        const row = (
          id: string,
          p: Partial<Parameters<typeof drawCheckbox>[3]>,
        ) => {
          y += drawCheckbox(
            ui,
            id,
            { ...r, y },
            {
              label: "",
              checked: false,
              change: () => {},
              ...p,
            },
          );
        };
        row("agree", {
          label: "Share sensor data with the fleet",
          checked: s.agree,
          change: set("agree"),
        });
        row("clear", { label: "Lock doors when leaving" });
        row("mixed", { label: "Some doors locked", checked: "mixed" });
        row("invalid", { label: "Accept docking terms", invalid: true });
        row("waiting", { label: "Seal airlock", checked: true, pending: true });
        row("closed", {
          label: "Vent the hold",
          disabled: true,
          reason: "Crew inside",
        });
        return y - r.y;
      },
    },
    {
      label: "Group with select all",
      height: 210,
      draw: (r) =>
        drawCheckboxGroup(ui, "alerts", r, {
          all: "All alerts",
          value: s.alerts,
          change: set("alerts"),
          options: [
            { value: "hull", label: "Hull breach" },
            { value: "oxygen", label: "Low oxygen" },
            { value: "fuel", label: "Low fuel" },
            { value: "contact", label: "New contact" },
            {
              value: "distress",
              label: "Distress calls",
              disabled: true,
              reason: "Needs a long-range antenna",
            },
          ],
        }),
    },
    {
      label: "Radio group",
      height: 210,
      draw: (r) =>
        drawRadioGroup(ui, "view", r, {
          label: "Camera",
          value: s.view,
          change: set("view"),
          options: [
            { value: "first", label: "First person" },
            { value: "third", label: "Third person" },
            { value: "deck", label: "Deck view", description: "Roof hidden" },
            {
              value: "drone",
              label: "Drone",
              disabled: true,
              reason: "No drone fitted",
            },
          ],
        }),
    },
    {
      label: "Switches",
      height: 260,
      draw: (r) => {
        let y = r.y;
        const row = (
          id: string,
          p: Partial<Parameters<typeof drawSwitch>[3]>,
        ) => {
          y += drawSwitch(
            ui,
            id,
            { ...r, y },
            {
              label: "",
              on: false,
              change: () => {},
              ...p,
            },
          );
        };
        row("assist", {
          label: "Flight assist",
          description: "Cancels sideways drift",
          on: s.assist,
          change: set("assist"),
        });
        row("lamps", {
          label: "Hull lamps",
          offText: "Off",
          on: s.lamps,
          change: set("lamps"),
        });
        row("transponder", {
          label: "Transponder",
          description: "Other ships see your name",
          on: s.transponder,
          tone: "success",
          change: set("transponder"),
        });
        row("gravity", {
          label: "Artificial gravity",
          on: true,
          pending: true,
        });
        row("cloak", {
          label: "Cloak",
          disabled: true,
          reason: "Shields must be down",
        });
        return y - r.y;
      },
    },
    {
      label: "Radio cards",
      height: 260,
      wide: true,
      draw: (r) =>
        drawRadioGroup(ui, "dock", r, {
          label: "Docking",
          cards: true,
          minimum: 200,
          value: s.dock,
          change: set("dock"),
          options: [
            {
              value: "auto",
              label: "Autopilot",
              icon: hudChoiceIcon("heading"),
              description: "The ship approaches and docks by itself",
            },
            {
              value: "guided",
              label: "Guided",
              icon: hudChoiceIcon("scan"),
              description: "You fly, with a marked corridor and speed limit",
            },
            {
              value: "manual",
              label: "Manual",
              icon: hudChoiceIcon("ship"),
              description: "No guidance and no speed limit",
            },
            {
              value: "tug",
              label: "Tug",
              icon: hudChoiceIcon("cargo"),
              disabled: true,
              reason: "No tug at this station",
            },
          ],
        }),
    },
  ];
});

const segmentsPage = page("segments", "Segments and chips", (ui) => {
  const { state: s, set } = store(ui, {
    mode: "cruise",
    queue: "open",
    tool: "scan",
    layers: ["power", "air"] as string[],
    tags: [
      "Titanium",
      "Grade A",
      "Lot 04",
      "Halcyon Ring",
      "Under 500 kg",
      "Not reserved",
      "Last 7 days",
    ],
    kinds: ["hostile"] as string[],
  });
  return () => [
    {
      label: "Segmented control",
      height: 40,
      draw: (r) =>
        drawSegmented(ui, "mode", field(r, 38), {
          label: "Flight mode",
          value: s.mode,
          change: set("mode"),
          options: [
            { value: "precision", label: "Precision" },
            { value: "cruise", label: "Cruise" },
            { value: "combat", label: "Combat" },
          ],
        }),
    },
    {
      label: "Counts, dropped when they do not fit",
      height: 40,
      draw: (r) =>
        drawSegmented(ui, "queue", field(r, 38), {
          label: "Orders",
          value: s.queue,
          change: set("queue"),
          options: [
            { value: "open", label: "Open", count: 12 },
            { value: "making", label: "Making", count: 3 },
            { value: "done", label: "Done", count: 1204 },
          ],
        }),
    },
    {
      label: "Icons when labels do not fit",
      height: 40,
      draw: (r) =>
        drawSegmented(
          ui,
          "tool",
          { ...r, w: Math.min(r.w, 190), h: 38 },
          {
            label: "Tool",
            value: s.tool,
            change: set("tool"),
            options: [
              { value: "scan", label: "Scanner", icon: hudChoiceIcon("scan") },
              {
                value: "repair",
                label: "Repair",
                icon: hudChoiceIcon("repair"),
              },
              { value: "cut", label: "Cutter", icon: hudChoiceIcon("flame") },
              {
                value: "medic",
                label: "Medical",
                icon: hudChoiceIcon("medkit"),
                disabled: true,
                reason: "None carried",
              },
            ],
          },
        ),
    },
    {
      label: "List when nothing else fits",
      height: 40,
      draw: (r) =>
        drawSegmented(
          ui,
          "mode-narrow",
          { ...r, w: 150, h: 38 },
          {
            label: "Flight mode",
            value: s.mode,
            change: set("mode"),
            options: [
              { value: "precision", label: "Precision" },
              { value: "cruise", label: "Cruise" },
              { value: "combat", label: "Combat" },
            ],
          },
        ),
    },
    {
      label: "Invalid",
      height: 40,
      draw: (r) =>
        drawSegmented(ui, "mode-invalid", field(r, 38), {
          label: "Flight mode",
          value: s.mode,
          change: set("mode"),
          invalid: true,
          options: [
            { value: "precision", label: "Precision" },
            { value: "cruise", label: "Cruise" },
          ],
        }),
    },
    {
      label: "Disabled",
      height: 40,
      draw: (r) =>
        drawSegmented(ui, "mode-off", field(r, 38), {
          label: "Flight mode",
          value: "cruise",
          change: () => {},
          disabled: true,
          options: [
            { value: "precision", label: "Precision" },
            { value: "cruise", label: "Cruise" },
            { value: "combat", label: "Combat" },
          ],
        }),
    },
    {
      label: "Toggle group, several at once",
      height: 44,
      wide: true,
      draw: (r) =>
        drawToggleGroup(
          ui,
          "layers",
          { ...r, w: Math.min(r.w, 620), h: 40 },
          {
            label: "Map layer",
            value: s.layers,
            change: set("layers"),
            options: [
              { value: "power", label: "Power", icon: hudChoiceIcon("bolt") },
              { value: "air", label: "Air", icon: hudChoiceIcon("oxygen") },
              { value: "heat", label: "Heat", icon: hudChoiceIcon("flame") },
              { value: "crew", label: "Crew", icon: hudChoiceIcon("heart") },
              {
                value: "radiation",
                label: "Radiation",
                icon: hudChoiceIcon("radiation"),
                disabled: true,
                reason: "No detector",
              },
            ],
          },
        ),
    },
    {
      label: "Filter chips",
      height: 70,
      wide: true,
      draw: (r) =>
        drawChips(ui, "kinds", r, {
          label: "Contacts",
          selected: s.kinds,
          press: (v) =>
            set("kinds")(
              s.kinds.includes(v)
                ? s.kinds.filter((k) => k !== v)
                : [...s.kinds, v],
            ),
          items: [
            {
              value: "hostile",
              label: "Hostile",
              count: 2,
              tone: "danger",
              icon: hudChoiceIcon("crosshair"),
            },
            {
              value: "friendly",
              label: "Friendly",
              count: 5,
              tone: "success",
              icon: hudChoiceIcon("flag"),
            },
            {
              value: "wreck",
              label: "Wrecks",
              count: 17,
              icon: hudChoiceIcon("ship"),
            },
            {
              value: "asteroid",
              label: "Asteroids",
              count: 1204,
              icon: hudChoiceIcon("grid"),
            },
            { value: "station", label: "Stations", count: 0, disabled: true },
          ],
        }),
    },
    {
      label: "Removable chips",
      height: 100,
      draw: (r) =>
        drawChips(ui, "tags", r, {
          label: "Filter",
          remove: (v) => set("tags")(s.tags.filter((t) => t !== v)),
          items: s.tags.map((t) => ({ value: t, label: t })),
        }),
    },
    {
      label: "One line, the rest folded",
      height: 100,
      draw: (r) =>
        drawChips(ui, "tags-fold", r, {
          label: "Filter",
          lines: 1,
          more: () => {},
          remove: (v) => set("tags")(s.tags.filter((t) => t !== v)),
          items: s.tags.map((t) => ({ value: t, label: t })),
        }),
    },
  ];
});

const slidersPage = page("sliders", "Sliders", (ui) => {
  const { state: s, set } = store(ui, {
    volume: 62,
    range: [120, 420] as [number, number],
    quality: 2,
    trim: -12,
    coolant: 55,
    level: 70,
    mix: [40, 65, 30, 80] as number[],
  });
  const quality = ["Low", "Medium", "High", "Ultra"];
  return () => [
    {
      label: "Value bubble on hover, focus and drag",
      height: 74,
      draw: (r) => {
        drawSlider(ui, "volume", r, {
          label: "Radio volume",
          value: s.volume,
          unit: "%",
          bubble: true,
          change: set("volume"),
        });
      },
    },
    {
      label: "Range",
      height: 74,
      draw: (r) => {
        drawRangeSlider(ui, "range", r, {
          label: "Engagement distance",
          value: s.range,
          min: 0,
          max: 600,
          step: 10,
          gap: 20,
          unit: "m",
          marks: [
            { value: 0, label: "0" },
            { value: 300, label: "300" },
            { value: 600, label: "600" },
          ],
          change: set("range"),
        });
      },
    },
    {
      label: "Named steps",
      height: 74,
      draw: (r) => {
        drawSlider(ui, "quality", r, {
          label: "Hull detail",
          value: s.quality,
          min: 0,
          max: 3,
          step: 1,
          fineStep: 1,
          format: (v) => quality[v],
          marks: quality.map((label, value) => ({ value, label })),
          change: set("quality"),
        });
      },
    },
    {
      label: "Balance from the centre",
      height: 74,
      draw: (r) => {
        drawSlider(ui, "trim", r, {
          label: "Lateral trim",
          value: s.trim,
          min: -50,
          max: 50,
          origin: 0,
          format: (v) =>
            v ? `${Math.abs(v)}% ${v < 0 ? "port" : "starboard"}` : "Centred",
          marks: [
            { value: -50, label: "Port" },
            { value: 0, label: "0" },
            { value: 50, label: "Starboard" },
          ],
          change: set("trim"),
        });
      },
    },
    {
      label: "Setting and measured value",
      height: 74,
      draw: (r) => {
        drawSlider(ui, "coolant", r, {
          label: "Coolant flow",
          value: s.coolant,
          actual: 41,
          unit: "%",
          change: set("coolant"),
        });
      },
    },
    {
      label: "Disabled",
      height: 74,
      draw: (r) => {
        drawSlider(ui, "off", r, {
          label: "Shield output",
          value: 35,
          unit: "%",
          disabled: true,
          reason: "Generator offline",
          change: () => {},
        });
      },
    },
    {
      label: "Vertical",
      height: 210,
      draw: (r) => {
        const w = Math.min(130, r.w / 2);
        drawVerticalSlider(
          ui,
          "level",
          { ...r, w, h: 200 },
          {
            label: "Lights",
            value: s.level,
            unit: "%",
            change: set("level"),
            marks: [
              { value: 0, label: "Off" },
              { value: 50, label: "Dim" },
              { value: 100, label: "Full" },
            ],
          },
        );
        drawVerticalSlider(
          ui,
          "level-off",
          { ...r, x: r.x + w, w, h: 200 },
          {
            label: "Heat",
            value: 24,
            unit: "%",
            disabled: true,
            change: () => {},
          },
        );
      },
    },
    {
      label: "Fader bank",
      height: 210,
      draw: (r) =>
        drawFaderBank(
          ui,
          "mix",
          { ...r, h: 200 },
          {
            unit: "%",
            change: set("mix"),
            channels: ["Voice", "Radio", "Ship", "Music"].map((label, i) => ({
              id: label.toLowerCase(),
              label,
              value: s.mix[i],
            })),
          },
        ),
    },
  ];
});

const controlsPage = page(
  "ship-controls",
  "Knobs, throttle, pad",
  (ui) => {
    const { state: s, set } = store(ui, {
      gain: 40,
      balance: 0,
      thrust: 45,
      heading: 32,
      bearing: 250,
      stick: { x: 0.35, y: -0.2 },
      rcs: { x: 0, y: 0 },
    });
    return () => [
      {
        label: "Knobs",
        height: 132,
        draw: (r) => {
          const w = r.w / 3;
          drawKnob(
            ui,
            "gain",
            { ...r, w },
            {
              label: "Sensor gain",
              value: s.gain,
              unit: "%",
              reset: 40,
              change: set("gain"),
            },
          );
          drawKnob(
            ui,
            "balance",
            { ...r, x: r.x + w, w },
            {
              label: "Yaw trim",
              value: s.balance,
              min: -15,
              max: 15,
              step: 0.5,
              origin: 0,
              reset: 0,
              format: (v) => `${v > 0 ? "+" : ""}${v}°`,
              change: set("balance"),
            },
          );
          drawKnob(
            ui,
            "gain-off",
            { ...r, x: r.x + 2 * w, w },
            {
              label: "Cloak",
              value: 20,
              unit: "%",
              disabled: true,
              change: () => {},
            },
          );
        },
      },
      {
        label: "Heading dials",
        height: 132,
        draw: (r) => {
          const w = r.w / 2;
          drawAngleDial(
            ui,
            "heading",
            { ...r, w },
            {
              label: "Set heading",
              value: s.heading,
              actual: 58,
              change: set("heading"),
            },
          );
          drawAngleDial(
            ui,
            "bearing",
            { ...r, x: r.x + w, w },
            {
              label: "Turret bearing",
              value: s.bearing,
              step: 5,
              change: set("bearing"),
            },
          );
        },
      },
      {
        label: "Two-axis pad",
        height: 190,
        draw: (r) => {
          drawPad2D(
            ui,
            "stick",
            { ...r, w: (r.w - 18) * 0.58, h: 190 },
            {
              label: "Crane",
              labels: { x: "Slew", y: "Reach" },
              value: s.stick,
              change: set("stick"),
            },
          );
          drawPad2D(
            ui,
            "rcs",
            {
              ...r,
              x: r.x + (r.w - 18) * 0.58 + 18,
              w: (r.w - 18) * 0.42,
              h: 190,
            },
            {
              label: "Thrusters",
              labels: { x: "Side", y: "Fore" },
              round: true,
              sprung: true,
              tone: "warning",
              value: s.rcs,
              change: set("rcs"),
            },
          );
        },
      },
      {
        label: "Throttle with stops and boost",
        height: 300,
        draw: (r) =>
          drawThrottle(ui, "thrust", r, {
            label: "Main thrust",
            value: s.thrust,
            actual: 31,
            min: -40,
            max: 120,
            step: 5,
            boost: 100,
            unit: "%",
            detents: [
              { value: -40, label: "Reverse" },
              { value: 0, label: "Idle" },
              { value: 50, label: "Cruise" },
              { value: 100, label: "Full" },
              { value: 120, label: "Boost" },
            ],
            change: set("thrust"),
          }),
      },
    ];
  },
  300,
);

const selectPage = page("select", "Select and pickers", (ui) => {
  const { state: s, set } = store(ui, {
    module: "vulcan" as string | null,
    empty: null as string | null,
    faction: "federation" as string | null,
    clock: "halcyon" as string | null,
    icon: "shield" as (typeof iconCatalogue)[number]["value"] | null,
    big: commodities[40].value as string | null,
  });
  const a = createSelect(ui, "module"),
    b = createSelect(ui, "empty"),
    c = createSelect(ui, "invalid"),
    d = createSelect(ui, "disabled"),
    e = createSelect(ui, "faction"),
    f = createSelect(ui, "clock"),
    g = createIconPicker<(typeof iconCatalogue)[number]["value"]>(ui, "icon"),
    h = createSelect(ui, "big");
  let minute = -1,
    clockRows: readonly ChoiceOption[] = [];
  return () => {
    // A fixed moment keeps captures comparable.
    if (minute < 0) {
      minute = Date.UTC(2412, 2, 14, 9, 42) / 60_000;
      clockRows = stationClockOptions(clocks, minute * 60_000);
    }
    return [
      {
        label: "Groups, counts and a locked row",
        height: 40,
        draw: (r) =>
          a.draw(field(r), {
            label: "Module",
            options: modules,
            value: s.module,
            change: set("module"),
          }),
      },
      {
        label: "Nothing chosen",
        height: 40,
        draw: (r) =>
          b.draw(field(r), {
            label: "Module",
            placeholder: "Choose a module",
            options: modules,
            value: s.empty,
            change: set("empty"),
            clear: () => set("empty")(null),
          }),
      },
      {
        label: "Faction with emblem",
        height: 40,
        draw: (r) =>
          e.draw(field(r), {
            label: "Faction",
            options: factions,
            value: s.faction,
            change: set("faction"),
          }),
      },
      {
        label: "Station clock",
        height: 40,
        draw: (r) =>
          f.draw(field(r), {
            label: "Clock",
            options: clockRows,
            value: s.clock,
            change: set("clock"),
          }),
      },
      {
        label: "Icon",
        height: 40,
        draw: (r) =>
          g.draw(field(r), {
            label: "Group icon",
            options: iconCatalogue,
            value: s.icon,
            placeholder: "Choose an icon",
            clearable: true,
            change: set("icon"),
          }),
      },
      {
        label: `${commodities.length.toLocaleString("en-AU")} rows`,
        height: 40,
        draw: (r) =>
          h.draw(field(r), {
            label: "Commodity",
            options: commodities,
            value: s.big,
            change: set("big"),
          }),
      },
      {
        label: "Invalid",
        height: 40,
        draw: (r) =>
          c.draw(field(r), {
            label: "Dock",
            placeholder: "Choose a dock",
            options: modules,
            value: null,
            invalid: true,
            change: () => {},
          }),
      },
      {
        label: "Disabled with a reason",
        height: 40,
        draw: (r) =>
          d.draw(field(r), {
            label: "Dock",
            options: modules,
            value: null,
            disabled: true,
            reason: "Undock first",
            change: () => {},
          }),
      },
    ];
  };
});

const searchPage = page("search", "Search and multi-select", (ui) => {
  const { state: s, set } = store(ui, {
    item: null as string | null,
    channel: "trade" as string | null,
    channels: [
      { value: "trade", label: "Trade", icon: hudChoiceIcon("cargo") },
      { value: "fleet", label: "Fleet", icon: hudChoiceIcon("flag") },
      { value: "rescue", label: "Rescue", icon: hudChoiceIcon("medkit") },
    ] as readonly ChoiceOption[],
    beacon: "",
    crew: ["dastari", "nova", "rook", "imani", "tomas"] as string[],
    remote: null as string | null,
  });
  const crew: readonly ChoiceOption[] = [
    ["dastari", "Dastari", "Explorer", "heading"],
    ["nova", "Nova", "Engineer", "repair"],
    ["rook", "Rook", "Security", "shield"],
    ["imani", "Imani Okoro", "Medic", "medkit"],
    ["tomas", "Tomas Vale", "Gunner", "guns"],
    ["wren", "Wren Sato", "Pilot", "ship"],
    ["ilse", "Ilse Brandt", "Quartermaster", "cargo"],
  ].map(([value, label, description, icon]) => ({
    value,
    label,
    description,
    icon: hudChoiceIcon(icon as "ship"),
  }));
  const beacons: readonly ChoiceOption[] = [
    "Halcyon approach",
    "Halcyon departures",
    "Kestrel gate",
    "Meridian tugs",
    "Ossuary warning",
    "Tern fuel line",
  ].map((label) => ({ value: label, label }));
  const wait = (ms: number, signal: AbortSignal) =>
    new Promise<void>((done, fail) => {
      const timer = setTimeout(done, ms);
      signal.addEventListener("abort", () => {
        clearTimeout(timer);
        fail(new Error("aborted"));
      });
    });
  const remote = createOptionSearch(
    ui,
    async (query, signal) => {
      await wait(500, signal);
      if (query.toLowerCase() === "error") throw new Error("offline");
      return { options: filterOptions(commodities, query).slice(0, 40) };
    },
    { minimum: 0 },
  );
  const a = createCombobox(ui, "item"),
    b = createCombobox(ui, "channel"),
    c = createAutocomplete(ui, "beacon"),
    d = createMultiSelect(ui, "crew"),
    e = createCombobox(ui, "remote"),
    f = createCombobox(ui, "loading");
  return () => [
    {
      label: "Combobox",
      height: 40,
      draw: (r) =>
        a.draw(field(r), {
          label: "Commodity",
          placeholder: "Search commodities",
          options: commodities,
          value: s.item,
          change: set("item"),
          clear: () => set("item")(null),
        }),
    },
    {
      label: "Create an option",
      height: 40,
      draw: (r) =>
        b.draw(field(r), {
          label: "Radio channel",
          options: s.channels,
          value: s.channel,
          change: set("channel"),
          create: (label) => {
            set("channels")([...s.channels, { value: label, label }]);
            set("channel")(label);
          },
        }),
    },
    {
      label: "Autocomplete, any text",
      height: 40,
      draw: (r) =>
        c.draw(field(r), {
          label: "Beacon name",
          placeholder: "Beacon name",
          options: beacons,
          value: s.beacon,
          change: set("beacon"),
        }),
    },
    {
      label: "Multi-select",
      height: 40,
      draw: (r) =>
        d.draw(field(r), {
          label: "Away team",
          placeholder: "Choose crew",
          options: crew,
          value: s.crew,
          limit: 6,
          change: set("crew"),
        }),
    },
    {
      label: "Remote search (type “error” to fail)",
      height: 40,
      draw: (r) =>
        e.draw(field(r), {
          label: "Market listing",
          placeholder: "Search the market",
          ...remote.state,
          retry: remote.retry,
          search: remote.search,
          value: s.remote,
          change: set("remote"),
        }),
    },
    {
      label: "Loading",
      height: 40,
      draw: (r) =>
        f.draw(field(r), {
          label: "Contacts",
          placeholder: "Contacts",
          options: none,
          loading: true,
          value: null,
          change: () => {},
        }),
    },
  ];
});
const none: readonly ChoiceOption[] = [];

const nestedPage = page("nested", "Tree, cascader, transfer", (ui) => {
  const { state: s, set } = store(ui, {
    device: "reactor" as string | null,
    devices: ["helm", "sensors", "reactor", "rack-a"] as string[],
    dock: "halcyon-7" as string | null,
    loadout: ["vulcan", "bulwark"] as string[],
  });
  const a = createTreeSelect(ui, "device"),
    b = createTreeSelect(ui, "devices"),
    c = createCascader(ui, "dock"),
    d = createTransferList(ui, "loadout");
  return () => [
    {
      label: "Tree select",
      height: 40,
      draw: (r) =>
        a.draw(field(r), {
          label: "Device",
          nodes: deckTree,
          expanded: ["deck-1"],
          value: s.device,
          change: set("device"),
        }),
    },
    {
      label: "Tree with ticks",
      height: 40,
      draw: (r) =>
        b.draw(field(r), {
          label: "Powered devices",
          nodes: deckTree,
          multiple: true,
          expanded: ["deck-1", "engineering"],
          value: s.devices,
          change: set("devices"),
        }),
    },
    {
      label: "Cascader",
      height: 40,
      draw: (r) =>
        c.draw(field(r), {
          label: "Destination",
          nodes: destinations,
          value: s.dock,
          change: (v) => set("dock")(v),
        }),
    },
    {
      label: "Transfer list",
      height: 560,
      wide: true,
      draw: (r) =>
        d.draw(
          { ...r, w: Math.min(r.w, 860), h: r.w < 460 ? 560 : 400 },
          {
            label: "Loadout",
            titles: ["Storage", "Fitted"],
            options: modules,
            value: s.loadout,
            limit: 6,
            change: set("loadout"),
          },
        ),
    },
  ];
});

const scoresPage = page("scores", "Rating, reactions, amount", (ui) => {
  const { state: s, set } = store(ui, {
    service: 4 as number | null,
    half: 3.5 as number | null,
    amount: 60,
    rounds: 1,
    reactions: [
      { value: "confirm", count: 4, mine: true },
      { value: "salute", count: 2 },
      { value: "alert", count: 1 },
    ] as { value: string; count: number; mine?: boolean }[],
  });
  const bar = createReactionBar(ui, "react"),
    seen = createReactionBar(ui, "react-read");
  const amount = createQuantityPicker(ui, "amount"),
    rounds = createQuantityPicker(ui, "rounds"),
    full = createQuantityPicker(ui, "full");
  return () => [
    {
      label: "Rating",
      height: 34,
      draw: (r) =>
        drawRating(ui, "service", field(r, 30), {
          label: "Dock service",
          value: s.service,
          clearable: true,
          change: set("service"),
        }),
    },
    {
      label: "Half steps",
      height: 34,
      draw: (r) =>
        drawRating(ui, "half", field(r, 30), {
          label: "Item condition",
          value: s.half,
          step: 0.5,
          tone: "primary",
          change: set("half"),
        }),
    },
    {
      label: "Read-only average",
      height: 34,
      draw: (r) =>
        drawRating(ui, "average", field(r, 30), {
          label: "Station",
          value: 4.3,
          detail: "4.3 · 128",
        }),
    },
    {
      label: "Reactions",
      height: 34,
      draw: (r) =>
        bar.draw(r, {
          label: "Reactions",
          options: reactionCatalogue,
          reactions: s.reactions,
          toggle: (value) => {
            const has = s.reactions.find((q) => q.value === value);
            set("reactions")(
              has
                ? s.reactions
                    .map((q) =>
                      q.value === value
                        ? {
                            value,
                            count: q.count + (q.mine ? -1 : 1),
                            mine: !q.mine,
                          }
                        : q,
                    )
                    .filter((q) => q.count > 0)
                : [...s.reactions, { value, count: 1, mine: true }],
            );
          },
        }),
    },
    {
      label: "Read-only reactions",
      height: 34,
      draw: (r) =>
        seen.draw(r, {
          label: "Reactions",
          options: reactionCatalogue,
          reactions: [
            { value: "thanks", count: 12 },
            { value: "laugh", count: 3 },
          ],
        }),
    },
    {
      label: "Amount of a stack",
      height: 170,
      draw: (r) =>
        amount.draw(r, {
          label: "Move",
          value: s.amount,
          max: 240,
          unit: "kg",
          change: set("amount"),
        }),
    },
    {
      label: "Limited by free space",
      height: 170,
      draw: (r) =>
        rounds.draw(r, {
          label: "Load",
          value: s.rounds,
          max: 8,
          limit: "8 tubes free",
          change: set("rounds"),
        }),
    },
    {
      label: "Nothing to move",
      height: 170,
      draw: (r) =>
        full.draw(r, {
          label: "Move",
          value: 0,
          max: 0,
          limit: "Hold is full",
          change: () => {},
        }),
    },
  ];
});
const colourPage = page(
  "colour",
  "Colour and gradient",
  (ui) => {
    const { state: s, set } = store(ui, {
      hull: "#2a5bd7",
      tint: "#37caffb0",
      recent: ["#2a5bd7", "#cd2747", "#ffd560"] as readonly string[],
      swatch: "#ff9a39" as string | null,
      wheel: { hue: 205, amount: 0.62 },
      plume: {
        kind: "linear",
        angle: 90,
        stops: [
          { color: "#ffffff", position: 0 },
          { color: "#37caff", position: 28 },
          { color: "#2a5bd7", position: 64 },
          { color: "#02091b", position: 100 },
        ],
      } as Gradient,
    });
    const inline = createColorPicker(ui, "tint"),
      drop = createColorField(ui, "hull"),
      off = createColorField(ui, "hull-off"),
      plume = createGradientPicker(ui, "plume");
    return () => [
      {
        label: "Picker with opacity",
        height: 440,
        draw: (r) =>
          inline.draw(
            { ...r, w: Math.min(r.w, 330) },
            {
              label: "Visor tint",
              value: s.tint,
              alpha: true,
              swatches: hullPaint,
              change: set("tint"),
            },
          ),
      },
      {
        label: "Gradient",
        height: 440,
        draw: (r) => {
          const used = plume.draw(r, {
            label: "Engine plume",
            value: s.plume,
            swatches: hullPaint,
            change: set("plume"),
          });
          drawColorWheel(
            ui,
            "wheel",
            { ...r, y: r.y + used + 16, h: 170 },
            {
              label: "Cabin light",
              value: s.wheel,
              change: set("wheel"),
            },
          );
          return used + 186;
        },
      },
      {
        label: "Colour field",
        height: 40,
        draw: (r) =>
          drop.draw(field(r), {
            label: "Hull colour",
            value: s.hull,
            swatches: hullPaint,
            recent: s.recent,
            change: set("hull"),
            commit: (v) => set("recent")(rememberColor(s.recent, v)),
          }),
      },
      {
        label: "Disabled",
        height: 40,
        draw: (r) =>
          off.draw(field(r), {
            label: "Trim colour",
            value: "#8b98ab",
            disabled: true,
            reason: "Faction paint is fixed",
            change: () => {},
          }),
      },
      {
        label: "Swatches",
        height: 80,
        draw: (r) =>
          drawSwatchPicker(ui, "swatch", r, {
            label: "Trim",
            none: "Factory paint",
            swatches: hullPaint,
            value: s.swatch,
            change: set("swatch"),
          }),
      },
      {
        label: "One swatch: rest, pointer, keys, chosen, chosen by keys, off",
        height: 88,
        draw: (r) =>
          ["#1d1a1c", "#f2f0ea"].forEach((color, row) =>
            [
              {},
              { hovered: true },
              { focused: true },
              { selected: true },
              { selected: true, focused: true },
              { disabled: true },
            ].forEach((state, i) =>
              drawColorSwatch(
                ui,
                { x: r.x + i * 46, y: r.y + row * 44, w: 40, h: 38 },
                color,
                state,
              ),
            ),
          ),
      },
    ];
  },
  300,
);

const datesPage = page("dates", "Dates and durations", (ui) => {
  const { state: s, set } = store(ui, {
    day: "2412-03-20" as string | null,
    span: { from: "2412-03-04", to: "2412-03-11" } as {
      from: string;
      to: string;
    } | null,
    time: "09:30" as string | null,
    when: "2412-03-18T14:15" as string | null,
    burn: 5400,
  });
  const today = "2412-03-14";
  const a = createDateField(ui, "day"),
    b = createDateRangeField(ui, "span"),
    c = createTimeField(ui, "time"),
    d = createDateTimeField(ui, "when"),
    e = createDurationPicker(ui, "burn"),
    f = createDateField(ui, "day-off"),
    g = createDateField(ui, "day-bad");
  return () => [
    {
      label: "Date, with closed and marked days",
      height: 40,
      draw: (r) =>
        a.draw(field(r), {
          label: "Departure",
          today,
          min: "2412-03-05",
          max: "2412-06-30",
          unavailable: (day) => day === "2412-03-17" || day === "2412-03-24",
          marked: (day) => day === "2412-03-20" || day === "2412-03-27",
          value: s.day,
          change: set("day"),
          clearable: true,
        }),
    },
    {
      label: "Date range",
      height: 40,
      draw: (r) =>
        b.draw(field(r), {
          label: "Log dates",
          today,
          max: today,
          value: s.span,
          change: set("span"),
          clearable: true,
          presets: [
            { id: "week", label: "Last 7 days", from: "2412-03-08", to: today },
            { id: "month", label: "This month", from: "2412-03-01", to: today },
          ],
        }),
    },
    {
      label: "Time",
      height: 40,
      draw: (r) =>
        c.draw(field(r), {
          label: "Watch starts",
          value: s.time,
          change: set("time"),
          clearable: true,
        }),
    },
    {
      label: "Date and time",
      height: 40,
      draw: (r) =>
        d.draw(field(r), {
          label: "Convoy leaves",
          today,
          value: s.when,
          step: 15,
          zone: r.w > 280 ? "Halcyon" : undefined,
          change: set("when"),
        }),
    },
    {
      label: "Disabled",
      height: 40,
      draw: (r) =>
        f.draw(field(r), {
          label: "Arrival",
          value: null,
          disabled: true,
          reason: "Set a departure first",
          change: () => {},
        }),
    },
    {
      label: "Invalid",
      height: 40,
      draw: (r) =>
        g.draw(field(r), {
          label: "Contract ends",
          value: "2412-03-01",
          today,
          invalid: true,
          change: () => {},
        }),
    },
    {
      label: `Duration: ${formatTimeSpan(s.burn)}`,
      height: 150,
      draw: (r) =>
        e.draw(r, {
          label: "Burn time",
          seconds: s.burn,
          presets: [900, 3600, 28800, 86400],
          max: 7 * 86400,
          change: set("burn"),
        }),
    },
  ];
});

/** Gallery pages for this section. Each component needs a specimen here. */
export const pages: readonly KitPage[] = [
  togglesPage,
  segmentsPage,
  slidersPage,
  controlsPage,
  selectPage,
  searchPage,
  nestedPage,
  scoresPage,
  colourPage,
  datesPage,
  ...compositionPages,
];
