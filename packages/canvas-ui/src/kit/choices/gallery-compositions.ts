import { drawGroupMode, type GroupMode } from "../../fire-control";
import type { Rect } from "../../layout";
import { palette } from "../../toolkit";
import type { CanvasUI } from "../../toolkit";
import { drawSpecimens, type KitPage } from "../gallery-page";
import { createColorPicker } from "./color";
import { drawSwatchPicker } from "./swatch";
import { rememberColor } from "./color-math";
import { commodities, hullPaint } from "./gallery-data";
import {
  type ChoiceIcon,
  type ChoiceTone,
  colors,
  fade,
  hudChoiceIcon,
  inset,
  line,
} from "./paint";
import { createCombobox } from "./select";
import { drawFaderBank, drawRangeSlider } from "./sliders";
import {
  drawChips,
  drawRadioGroup,
  drawSegmented,
  drawSwitch,
} from "./toggles";

function heading(ui: CanvasUI, text: string, r: Rect, detail = "") {
  line(
    ui,
    text.toUpperCase(),
    { ...r, h: 20 },
    { size: 15, color: colors.primary },
  );
  if (detail) line(ui, detail, { ...r, h: 20 }, { align: "right", size: 14 });
}

const weapons = [
  { id: "v1", name: "Vulcan, port", kind: "guns", ammo: "840 rounds" },
  { id: "v2", name: "Vulcan, starboard", kind: "guns", ammo: "790 rounds" },
  { id: "g1", name: "Dorsal turret", kind: "guns", ammo: "260 rounds" },
  { id: "m1", name: "Lance rack, bow", kind: "missile", ammo: "8 missiles" },
  { id: "e1", name: "Arc disruptor", kind: "emp", ammo: "No power", off: true },
] as const;

/** Weapon rows against six fire groups. A weapon may be in several groups. */
function createWeaponGroups(ui: CanvasUI) {
  let groups: Record<string, readonly string[]> = {
    v1: ["1"],
    v2: ["1"],
    g1: ["1", "3"],
    m1: ["2"],
    e1: [],
  };
  let active = "1";
  const modes: Record<string, GroupMode> = {};
  return {
    height: (w: number) => 170 + weapons.length * (w < 520 ? 82 : 48),
    draw(r: Rect) {
      ui.panel(r);
      const body = inset(r, 16);
      const inGroup = weapons.filter((w) => groups[w.id].includes(active));
      heading(
        ui,
        "Weapon groups",
        body,
        `Group ${active}: ${inGroup.length} weapons`,
      );
      drawSegmented(
        ui,
        "wg-active",
        { x: body.x, y: body.y + 30, w: body.w, h: 38 },
        {
          label: "Active group",
          value: active,
          options: ["1", "2", "3", "4", "5", "6"].map((value) => ({
            value,
            label: value,
            count: weapons.filter((w) => groups[w.id].includes(value)).length,
          })),
          change: (v) => {
            active = v;
          },
        },
      );
      const stacked = body.w < 490;
      drawGroupMode(
        ui,
        { x: body.x, y: body.y + 78, w: body.w, h: 42 },
        Number(active),
        modes[active] ?? "Together",
        (mode) => {
          modes[active] = mode;
        },
      );
      let y = body.y + 134;
      for (const weapon of weapons) {
        const off = "off" in weapon;
        const row = { x: body.x, y, w: body.w, h: stacked ? 78 : 44 };
        const on = groups[weapon.id].includes(active);
        ui.ctx.fillStyle = fade(
          on ? colors.glow : colors.border,
          on ? 0.2 : 0.08,
        );
        ui.ctx.fillRect(row.x, row.y, row.w, row.h);
        if (on) {
          ui.ctx.fillStyle = colors.primary;
          ui.ctx.fillRect(row.x, row.y, 3, row.h);
        }
        hudChoiceIcon(weapon.kind)(
          ui,
          { x: row.x + 13, y: row.y + 10, w: 24, h: 24 },
          off ? colors.textMuted : on ? colors.primary : colors.textSecondary,
        );
        const right = stacked ? 0 : 252;
        line(
          ui,
          weapon.name,
          { x: row.x + 48, y: row.y + 5, w: row.w - right - 58, h: 18 },
          { color: off ? colors.textMuted : colors.text },
        );
        line(
          ui,
          weapon.ammo,
          { x: row.x + 48, y: row.y + 23, w: row.w - right - 58, h: 16 },
          {
            size: 13,
            color: off ? colors.warning : colors.textSecondary,
          },
        );
        drawChipsRow(
          ui,
          `wg-${weapon.id}`,
          stacked
            ? { x: row.x + 8, y: row.y + 44, w: row.w - 16, h: 30 }
            : { x: row.x + row.w - 248, y: row.y + 7, w: 242, h: 30 },
          weapon.name,
          groups[weapon.id],
          (next) => {
            groups = { ...groups, [weapon.id]: next };
          },
        );
        y += row.h + 4;
      }
    },
  };
}
function drawChipsRow(
  ui: CanvasUI,
  id: string,
  r: Rect,
  label: string,
  value: readonly string[],
  change: (value: string[]) => void,
) {
  const w = (r.w - 5 * 5) / 6;
  for (let i = 1; i <= 6; i++) {
    const key = String(i);
    const on = value.includes(key);
    ui.button(
      `${id}-${key}`,
      key,
      { x: r.x + (i - 1) * (w + 5), y: r.y, w, h: r.h },
      () =>
        change(on ? value.filter((v) => v !== key) : [...value, key].sort()),
      {
        variant: "ghost",
        selected: on,
        a11y: { role: "toggle", label: `${label}, group ${key}`, checked: on },
      },
    );
  }
}

const channels: readonly {
  id: string;
  label: string;
  need: number;
  tone?: ChoiceTone;
  icon: ChoiceIcon;
}[] = [
  { id: "engines", label: "Engines", need: 30, icon: hudChoiceIcon("heading") },
  { id: "shields", label: "Shields", need: 25, icon: hudChoiceIcon("shield") },
  { id: "weapons", label: "Weapons", need: 20, icon: hudChoiceIcon("guns") },
  {
    id: "life",
    label: "Life support",
    need: 10,
    tone: "success",
    icon: hudChoiceIcon("oxygen"),
  },
];
const profiles = {
  balanced: [30, 30, 25, 15],
  combat: [20, 35, 35, 10],
  travel: [60, 15, 5, 20],
} as const;
/** Four linked shares of one reactor. The total always stays at 100%. */
function createPowerDistribution(ui: CanvasUI) {
  const output = 480;
  let values: number[] = [...profiles.balanced];
  const locked = new Set<string>(["life"]);
  return (r: Rect) => {
    ui.panel(r);
    const body = inset(r, 16);
    heading(ui, "Power", body, `${output}\u2009kW`);
    const profile =
      (Object.keys(profiles) as (keyof typeof profiles)[]).find((k) =>
        profiles[k].every((v, i) => v === values[i]),
      ) ?? "custom";
    drawSegmented(
      ui,
      "power-profile",
      { x: body.x, y: body.y + 30, w: body.w, h: 36 },
      {
        label: "Profile",
        value: profile,
        options: [
          { value: "balanced", label: "Balanced" },
          { value: "combat", label: "Combat" },
          { value: "travel", label: "Travel" },
          ...(profile === "custom"
            ? [{ value: "custom" as const, label: "Custom" }]
            : []),
        ],
        change: (v) => {
          if (v !== "custom") values = [...profiles[v]];
        },
      },
    );
    // Shares of the reactor as one strip, so the total reads at a glance.
    let x = body.x;
    channels.forEach((ch, i) => {
      const w = (values[i] / 100) * body.w;
      ui.ctx.fillStyle = fade(
        ch.tone ? colors[ch.tone] : colors.primary,
        [0.95, 0.68, 0.44, 0.8][i],
      );
      ui.ctx.fillRect(x, body.y + 78, Math.max(0, w - 2), 8);
      x += w;
    });
    drawFaderBank(
      ui,
      "power",
      { x: body.x, y: body.y + 98, w: body.w, h: body.h - 130 },
      {
        channels: channels.map((ch, i) => ({
          ...ch,
          value: values[i],
          locked: locked.has(ch.id),
          tone: values[i] < ch.need / 2 ? "warning" : ch.tone,
        })),
        total: 100,
        unit: "%",
        change: (next) => {
          values = next;
        },
        lock: (id, on) => {
          if (on) locked.add(id);
          else locked.delete(id);
        },
      },
    );
    const low = channels.filter((ch, i) => values[i] < ch.need / 2);
    line(
      ui,
      low.length
        ? `Below minimum: ${low.map((c) => c.label).join(", ")}`
        : channels
            .map(
              (c, i) => `${c.label} ${Math.round((values[i] / 100) * output)}`,
            )
            .join("   ") + " kW",
      { x: body.x, y: body.y + body.h - 22, w: body.w, h: 20 },
      { size: 13, color: low.length ? colors.warning : colors.textSecondary },
    );
  };
}

const zones = [
  { id: "hull", label: "Hull", icon: hudChoiceIcon("ship") },
  { id: "trim", label: "Trim", icon: hudChoiceIcon("grid") },
  { id: "accent", label: "Accent", icon: hudChoiceIcon("flag") },
  { id: "lights", label: "Lights", icon: hudChoiceIcon("bolt") },
] as const;
const factory = {
  hull: "#edf5ff",
  trim: "#232840",
  accent: "#ff9a39",
  lights: "#37caff",
};
function createPaintSelection(ui: CanvasUI) {
  let zone: keyof typeof factory = "hull";
  let paint = { ...factory };
  let recent: readonly string[] = ["#2a5bd7", "#cd2747"];
  const picker = createColorPicker(ui, "paint-picker");
  return {
    height: (w: number) =>
      w < 640
        ? 270 + picker.height({ swatches: hullPaint, recent }, w - 32)
        : 480,
    draw(r: Rect) {
      ui.panel(r);
      const body = inset(r, 16);
      const changed = zones.filter((z) => paint[z.id] !== factory[z.id]).length;
      heading(ui, "Ship paint", body, changed ? `${changed} changed` : "");
      const stacked = r.w < 640;
      const left = { ...body, y: body.y + 32, w: stacked ? body.w : 250 };
      drawShip(ui, { ...left, h: 118 }, paint);
      drawSegmentedZones(ui, { ...left, y: left.y + 128, h: 38 }, zone, (z) => {
        zone = z;
      });
      ui.button(
        "paint-reset",
        "Factory paint",
        {
          x: left.x,
          y: stacked ? left.y + 176 : left.y + 182,
          w: left.w,
          h: 34,
        },
        () => {
          paint = { ...factory };
        },
        { variant: "ghost", disabled: !changed },
      );
      const at = stacked
        ? { ...body, y: left.y + 222 }
        : { ...body, x: body.x + 274, y: left.y, w: body.w - 274 };
      picker.draw(at, {
        label: zones.find((z) => z.id === zone)!.label,
        value: paint[zone],
        swatches: hullPaint,
        recent,
        change: (color) => {
          paint = { ...paint, [zone]: color };
        },
        commit: (color) => {
          recent = rememberColor(recent, color, 6);
        },
      });
    },
  };
}
function drawSegmentedZones(
  ui: CanvasUI,
  r: Rect,
  value: keyof typeof factory,
  change: (z: keyof typeof factory) => void,
) {
  drawSegmented(ui, "paint-zone", r, {
    label: "Painted part",
    value,
    options: zones.map((z) => ({ value: z.id, label: z.label, icon: z.icon })),
    change,
  });
}
function drawShip(ui: CanvasUI, r: Rect, paint: typeof factory) {
  const c = ui.ctx;
  c.fillStyle = colors.input;
  c.fillRect(r.x, r.y, r.w, r.h);
  c.save();
  c.translate(r.x + r.w / 2, r.y + r.h / 2);
  const s = Math.min(r.w / 240, r.h / 110);
  c.scale(s, s);
  const part = (color: string, points: number[][]) => {
    c.fillStyle = color;
    for (const flip of [1, -1]) {
      c.beginPath();
      points.forEach(([x, y], i) =>
        i ? c.lineTo(x, y * flip) : c.moveTo(x, y * flip),
      );
      c.closePath();
      c.fill();
    }
  };
  part(paint.trim, [
    [-62, 0],
    [-74, 40],
    [-28, 40],
    [12, 18],
    [12, 0],
  ]);
  part(paint.hull, [
    [-80, 0],
    [-80, 14],
    [-60, 22],
    [36, 22],
    [84, 8],
    [92, 0],
  ]);
  part(paint.accent, [
    [-40, 22],
    [-22, 22],
    [-10, 8],
    [-28, 8],
  ]);
  part(paint.trim, [
    [30, 0],
    [30, 10],
    [58, 7],
    [66, 0],
  ]);
  c.shadowBlur = 10;
  c.shadowColor = paint.lights;
  part(paint.lights, [
    [-88, 4],
    [-88, 12],
    [-80, 12],
    [-80, 4],
  ]);
  part(paint.lights, [
    [-66, 34],
    [-66, 38],
    [-40, 38],
    [-40, 34],
  ]);
  c.restore();
}

const kinds = [
  { value: "ore", label: "Ore", count: 42 },
  { value: "refined", label: "Refined", count: 18 },
  { value: "ammo", label: "Ammunition", count: 9 },
  { value: "medical", label: "Medical", count: 4 },
  { value: "parts", label: "Ship parts", count: 27 },
  { value: "food", label: "Food", count: 11 },
] as const;
function createCargoFilter(ui: CanvasUI) {
  let chosen: readonly string[] = ["ore", "refined"];
  let mass: [number, number] = [0, 500];
  let sort = "mass",
    owned = true;
  let item: string | null = null;
  const find = createCombobox(ui, "cargo-item");
  return {
    height: (w: number) => (w < 560 ? 420 : 300),
    draw(r: Rect) {
      ui.panel(r);
      const body = inset(r, 16);
      const total = kinds.reduce(
        (n, k) =>
          n + (!chosen.length || chosen.includes(k.value) ? k.count : 0),
        0,
      );
      heading(ui, "Cargo filter", body, `${total} stacks`);
      let y = body.y + 32;
      const used = drawChips(
        ui,
        "cargo-kind",
        { ...body, y },
        {
          label: "Kind",
          items: kinds,
          selected: chosen as readonly (typeof kinds)[number]["value"][],
          press: (v) => {
            chosen = chosen.includes(v)
              ? chosen.filter((c) => c !== v)
              : [...chosen, v];
          },
        },
      );
      y += used + 14;
      const narrow = body.w < 520;
      const w = narrow ? body.w : (body.w - 20) / 2;
      const second = (row: number) =>
        narrow
          ? { x: body.x, y: y + row, w, h: 38 }
          : { x: body.x + w + 20, y, w, h: 38 };
      find.draw(
        { x: body.x, y, w, h: 38 },
        {
          label: "Item",
          placeholder: "Any item",
          options: commodities,
          value: item,
          clear: () => {
            item = null;
          },
          change: (v) => {
            item = v;
          },
        },
      );
      drawSegmented(ui, "cargo-sort", second(48), {
        label: "Sort by",
        value: sort,
        options: [
          { value: "mass", label: "Mass" },
          { value: "value", label: "Value" },
          { value: "name", label: "Name" },
        ],
        change: (v) => {
          sort = v;
        },
      });
      y += narrow ? 104 : 56;
      drawRangeSlider(
        ui,
        "cargo-mass",
        { x: body.x, y, w, h: 0 },
        {
          label: "Stack mass",
          value: mass,
          min: 0,
          max: 1000,
          step: 25,
          unit: "kg",
          marks: [
            { value: 0, label: "0" },
            { value: 500, label: "500" },
            { value: 1000, label: "1,000" },
          ],
          change: (v) => {
            mass = v;
          },
        },
      );
      drawSwitch(
        ui,
        "cargo-owned",
        { ...second(72), ...(narrow ? {} : { y: y + 8 }) },
        {
          label: "Only my crew's cargo",
          on: owned,
          change: (v) => {
            owned = v;
          },
        },
      );
      y = r.y + r.h - 50;
      ui.button(
        "cargo-clear",
        "Clear filters",
        { x: body.x + body.w - 130, y, w: 130, h: 34 },
        () => {
          chosen = [];
          mass = [0, 1000];
          owned = false;
          item = null;
        },
        {
          variant: "secondary",
          disabled: !chosen.length && !owned && !item && mass[1] === 1000,
        },
      );
    },
  };
}

export const compositionPages: readonly KitPage[] = [
  {
    id: "weapons-power",
    title: "Weapon groups, power",
    create: (ui) => {
      const groups = createWeaponGroups(ui);
      const power = createPowerDistribution(ui);
      let stance = "hold";
      return ({ area }) => {
        const two = area.w > 1000;
        const w = two ? (area.w - 18) * 0.58 : area.w;
        const h = groups.height(w);
        groups.draw({ ...area, w, h });
        const box = two
          ? { x: area.x + w + 18, y: area.y, w: area.w - w - 18, h }
          : { ...area, y: area.y + h + 18, h: 376 };
        power(box);
        const y = box.y + box.h + 18;
        ui.text("Turret orders", area.x, y, 13, palette.muted, area.w);
        const used = drawRadioGroup(
          ui,
          "stance",
          { ...area, y: y + 21 },
          {
            label: "Turret orders",
            cards: true,
            value: stance,
            options: [
              {
                value: "hold",
                label: "Hold fire",
                icon: hudChoiceIcon("shield"),
                description: "Turrets track targets but never shoot",
              },
              {
                value: "defend",
                label: "Return fire",
                icon: hudChoiceIcon("crosshair"),
                description: "Shoot only at ships that have fired on you",
              },
              {
                value: "free",
                label: "Fire at will",
                icon: hudChoiceIcon("guns"),
                tone: "danger",
                description: "Shoot any hostile ship in range",
              },
            ],
            change: (v) => {
              stance = v;
            },
          },
        );
        return y + 21 + used + 16 - area.y;
      };
    },
  },
  {
    id: "paint-cargo",
    title: "Paint and cargo filter",
    create: (ui) => {
      const paint = createPaintSelection(ui);
      const cargo = createCargoFilter(ui);
      let armour: string | null = "#cd2747";
      return ({ area }) => {
        const h = paint.height(area.w);
        paint.draw({ ...area, h });
        const y = area.y + h + 18;
        const ch = cargo.height(area.w);
        cargo.draw({ ...area, y, h: ch });
        return (
          h +
          36 +
          ch +
          drawSpecimens(ui, { ...area, y: y + ch + 18 }, [
            {
              label: "Armour shell",
              height: 74,
              draw: (r) =>
                drawSwatchPicker(ui, "armour", r, {
                  label: "Armour shell",
                  none: "Factory paint",
                  swatches: hullPaint,
                  value: armour,
                  change: (v) => {
                    armour = v;
                  },
                }),
            },
          ])
        );
      };
    },
  },
];
