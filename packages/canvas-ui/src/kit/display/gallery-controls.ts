import type { ControlVariant } from "@sidereal/ui/theme";
import { drawAimGlow } from "../../aim-glow";
import { canvasPen } from "../../line-pen";
import { drawBar } from "../../bar";
import { grid } from "../../layout";
import { drawSlot } from "../../slot-grid";
import { palette } from "../../toolkit";
import { drawSpecimens, type KitPage } from "../gallery-page";
import {
  buttonWidth,
  createCopyButton,
  createHoldButton,
  createSplitButton,
  drawActionTile,
  drawButton,
  drawButtonGroup,
  drawCooldownButton,
  drawCooldownSweep,
  drawFloatingAction,
  drawIconButton,
  drawLink,
  drawToggleButton,
} from "./button";
import { page } from "./gallery-samples";
import { drawIcon, iconGroups, iconNames, type KitIcon } from "./icon";
import {
  drawHintRow,
  drawInputHint,
  hintWidth,
  type InputHint,
  type PadButton,
} from "./input-hint";
import { autoGrid, controlHeight, wrapRow } from "./layout";
import { drawSectionHeading, drawText, fitText } from "./text";

const variants: readonly ControlVariant[] = [
  "primary",
  "secondary",
  "ghost",
  "danger",
  "warning",
  "success",
];

const buttons = page("buttons", "Buttons", (ui) => {
  let presses = 0;
  const count = () => {
    presses++;
    ui.invalidate();
  };
  const states = [
    { label: "Rest", options: {} },
    { label: "Borderless", options: { bare: true } },
    { label: "Selected", options: { selected: true } },
    { label: "Pending", options: { pending: true } },
    { label: "Disabled", options: { disabled: true } },
  ];
  return ({ area }) =>
    drawSpecimens(ui, area, [
      ...states.map(({ label, options }) => ({
        label: label === "Rest" ? `Rest. Pressed ${presses} times` : label,
        height: 122,
        draw: (r: Parameters<typeof grid>[0]) =>
          grid({ ...r, h: 120 }, 2, 6, 8).forEach((cell, i) =>
            ui.button(
              `button-${label}-${variants[i]}`,
              variants[i][0].toUpperCase() + variants[i].slice(1),
              { ...cell, h: 34 },
              count,
              { variant: variants[i], ...options },
            ),
          ),
      })),
      {
        label: "Sizes",
        height: area.w < 500 ? 120 : 58,
        wide: true,
        draw: (r) => {
          const sizes = ["sm", "md", "lg", "xl"] as const;
          const widths = sizes.map((size) =>
            buttonWidth(ui, "Undock", { icon: "undock", size }),
          );
          wrapRow(r, widths, 54, 12).rects.forEach((cell, i) => {
            const h = controlHeight(ui, sizes[i]);
            drawButton(
              ui,
              "size-" + sizes[i],
              "Undock",
              { ...cell, y: cell.y + (54 - h) / 2, h },
              count,
              { icon: "undock", size: sizes[i] },
            );
          });
        },
      },
      {
        label: "Screen actions",
        height: ui.width < 580 ? 234 : 54,
        wide: true,
        draw: (r) => {
          const actions = [
            ["Play", "play", "primary"],
            ["New character", "add", "secondary"],
            ["Customize", "repair", "secondary"],
            ["Back", "chevron-left", "secondary"],
          ] as const;
          autoGrid(r, 4, { minimum: 170, height: 52, gap: 8 }).rects.forEach(
            (cell, i) =>
              drawButton(ui, "screen-" + i, actions[i][0], cell, count, {
                icon: actions[i][1],
                variant: actions[i][2],
                uppercase: true,
                align: "spread",
              }),
          );
        },
      },
      {
        label: "Icon, key hint and trailing icon",
        height: 170,
        draw: (r) => {
          const w = Math.min(r.w, 240);
          drawButton(ui, "hint-repair", "Repair", { ...r, w, h: 34 }, count, {
            icon: "repair",
            hint: "R",
          });
          drawButton(
            ui,
            "hint-dock",
            "Request docking",
            { ...r, y: r.y + 42, w, h: 34 },
            count,
            { icon: "dock", hint: { pad: "x" } },
          );
          drawButton(
            ui,
            "hint-wiki",
            "Ship manual",
            { ...r, y: r.y + 84, w, h: 34 },
            count,
            { trailingIcon: "external-link", variant: "ghost" },
          );
          drawButton(
            ui,
            "hint-enter",
            "Enter",
            { ...r, y: r.y + 126, w, h: 40 },
            count,
            {
              variant: "primary",
              align: "balanced",
              uppercase: true,
              hint: { key: "↵" },
            },
          );
        },
      },
      {
        label: "Disabled with a reason. Hover to read it",
        height: 70,
        draw: (r) =>
          drawButton(ui, "reason", "Jump", { ...r, w: 140, h: 36 }, () => {}, {
            icon: "warp",
            disabled: true,
            reason: "Needs 40 more fuel",
          }),
      },
    ]);
});

const actions = page("actions", "Action buttons", (ui) => {
  const split = createSplitButton(ui),
    hold = createHoldButton(ui),
    copy = createCopyButton(ui);
  let view = "list",
    lights = true,
    autopilot = false,
    jettisoned = 0,
    last = "None",
    pending = false;
  const say = (value: string) => () => {
    last = value;
    ui.invalidate();
  };
  return ({ area }) =>
    drawSpecimens(
      ui,
      area,
      [
        {
          label: "Icon only. The label shows on hover or focus",
          height: 84,
          draw: (r) => {
            const icons: readonly [KitIcon, string][] = [
              ["repair", "Repair"],
              ["scan", "Scan"],
              ["map-pin", "Set waypoint"],
              ["trash", "Delete"],
            ];
            icons.forEach(([icon, label], i) =>
              drawIconButton(
                ui,
                "icon-" + icon,
                icon,
                label,
                { x: r.x + i * 46, y: r.y, w: 38, h: 38 },
                say(label),
                {
                  variant: icon === "trash" ? "danger" : "secondary",
                  selected: i === 1,
                },
              ),
            );
            drawIconButton(
              ui,
              "icon-mail",
              "mail",
              "Mail, 3 unread",
              { x: r.x + 184, y: r.y, w: 38, h: 38 },
              say("Mail"),
              { badge: 3 },
            );
          },
        },
        {
          label: "Pending",
          height: 84,
          draw: (r) => {
            drawButton(
              ui,
              "load",
              pending ? "Saving" : "Save design",
              { ...r, w: 150, h: 38 },
              () => {
                pending = true;
                ui.invalidate();
                setTimeout(() => {
                  pending = false;
                  ui.invalidate();
                }, 1500);
              },
              { icon: "save", pending },
            );
            drawIconButton(
              ui,
              "load-icon",
              "refresh",
              "Refreshing",
              { x: r.x + 158, y: r.y, w: 38, h: 38 },
              () => {},
              { pending: true },
            );
          },
        },
        {
          label: "Toggles",
          height: 84,
          draw: (r) => {
            drawToggleButton(
              ui,
              "lights",
              "Lights",
              lights,
              { ...r, w: 116, h: 36 },
              (v) => {
                lights = v;
                ui.invalidate();
              },
              { icon: "lightbulb" },
            );
            drawToggleButton(
              ui,
              "autopilot",
              "Autopilot",
              autopilot,
              { ...r, x: r.x + 124, w: 130, h: 36 },
              (v) => {
                autopilot = v;
                ui.invalidate();
              },
              { icon: "autopilot" },
            );
          },
        },
        {
          label: "Group. Arrow keys move inside it",
          height: 84,
          draw: (r) =>
            drawButtonGroup(
              ui,
              "view",
              { ...r, w: Math.min(r.w, 270), h: 36 },
              (["list", "grid", "map"] as const).map((id) => ({
                id,
                label: id[0].toUpperCase() + id.slice(1),
                icon: (
                  {
                    list: "list-ordered",
                    grid: "grid",
                    map: "star-map",
                  } as const
                )[id],
                selected: view === id,
                action: () => {
                  view = id;
                  ui.invalidate();
                },
              })),
            ),
        },
        {
          label: `Split button. Last: ${last}`,
          height: 84,
          draw: (r) =>
            split.draw(
              "split",
              "Launch",
              { ...r, w: 170, h: 38 },
              say("Launch"),
              [
                {
                  id: "quiet",
                  label: "Launch silent",
                  icon: "eye-off",
                  action: say("Launch silent"),
                },
                {
                  id: "escort",
                  label: "Launch with escort",
                  icon: "users",
                  action: say("Launch with escort"),
                },
                {
                  id: "abort",
                  label: "Abort launch",
                  icon: "close",
                  variant: "danger",
                  action: say("Abort launch"),
                },
              ],
              { icon: "rocket", variant: "primary" },
            ),
        },
        {
          label: `Hold to confirm. Jettisoned ${jettisoned}`,
          height: 84,
          draw: (r) =>
            hold.draw(
              "jettison",
              "Jettison cargo",
              { ...r, w: 200, h: 40 },
              () => {
                jettisoned++;
                ui.invalidate();
              },
              { icon: "cargo", variant: "danger" },
            ),
        },
        {
          label: "Copy",
          height: 60,
          draw: (r) =>
            copy.draw(
              "copy",
              "KX-4471-LYRA",
              { ...r, w: 190, h: 36 },
              {
                label: "Copy ship ID",
              },
            ),
        },
        {
          label: "Links",
          height: 60,
          draw: (r) => {
            drawText(ui, "Built at", r.x, r.y + 8, {
              size: 15,
              color: palette.muted,
            });
            const w = drawLink(
              ui,
              "link-yard",
              "Orion Crest Yard",
              r.x + 58,
              r.y + 6,
              say("Orion Crest Yard"),
            );
            void w;
            drawLink(
              ui,
              "link-off",
              "Closed market",
              r.x + 58,
              r.y + 32,
              () => {},
              { disabled: true },
            );
          },
        },
        {
          label: "Floating action",
          height: 64,
          draw: (r) => {
            drawFloatingAction(
              ui,
              "fab",
              { right: r.x + 52, bottom: r.y + 56 },
              "locate",
              "Centre on ship",
              say("Centre on ship"),
            );
            drawFloatingAction(
              ui,
              "fab-long",
              { right: r.x + 220, bottom: r.y + 56 },
              "add",
              "Waypoint",
              say("Waypoint"),
              { extended: true },
            );
          },
        },
        {
          label: "Action tiles",
          height: area.w < 676 ? 208 : 64,
          wide: true,
          draw: (r) => {
            autoGrid(r, 3, { minimum: 220, height: 64, gap: 8 }).rects.forEach(
              (cell, i) => {
                const items = [
                  {
                    label: "Repair hull",
                    detail: "12 plates needed",
                    value: "84%",
                    icon: "hull" as KitIcon,
                  },
                  {
                    label: "Refuel",
                    detail: "Tank 2 is empty",
                    value: "38%",
                    icon: "fuel" as KitIcon,
                    variant: "warning" as const,
                  },
                  {
                    label: "Resupply oxygen",
                    detail: "Full",
                    icon: "oxygen" as KitIcon,
                    disabled: true,
                  },
                ][i];
                drawActionTile(ui, "tile-" + i, cell, {
                  ...items,
                  action: say(items.label),
                });
              },
            );
          },
        },
      ],
      250,
    );
});

const abilities = page("abilities", "Abilities and tiles", (ui) => {
  const used = new Map<string, number>();
  const list = [
    {
      id: "shield",
      icon: "shield",
      label: "Shield boost",
      hint: "Digit1",
      duration: 8,
    },
    {
      id: "scan",
      icon: "scan",
      label: "Deep scan",
      hint: "Digit2",
      duration: 12,
    },
    {
      id: "missile",
      icon: "missile",
      label: "Missile",
      hint: "Digit3",
      duration: 3,
      charges: 4,
    },
    { id: "warp", icon: "warp", label: "Warp", hint: "Digit4", duration: 20 },
  ] as const;
  return ({ area }) =>
    drawSpecimens(
      ui,
      area,
      [
        {
          label: "Ability bar. Press one to start its cooldown",
          height: 76,
          wide: true,
          draw: (r) =>
            list.forEach((item, i) => {
              const at = used.get(item.id);
              const remaining =
                at === undefined
                  ? 0
                  : Math.max(
                      0,
                      item.duration - (performance.now() - at) / 1000,
                    );
              drawCooldownButton(
                ui,
                "ability-" + item.id,
                { x: r.x + i * 72, y: r.y, w: 64, h: 64 },
                () => {
                  used.set(item.id, performance.now());
                  ui.invalidate();
                },
                {
                  ...item,
                  remaining,
                },
              );
            }),
        },
        {
          label: "Cooldown states",
          height: area.w < 424 ? 136 : 76,
          wide: true,
          draw: (r) => {
            const states = [
              { icon: "shield", label: "Ready" },
              { icon: "shield", label: "Active", active: true },
              {
                icon: "shield",
                label: "Quarter left",
                remaining: 2,
                duration: 8,
              },
              {
                icon: "shield",
                label: "Three quarters left",
                remaining: 6,
                duration: 8,
              },
              { icon: "shield", label: "No charges", charges: 0 },
              { icon: "shield", label: "Disabled", disabled: true },
            ] as const;
            wrapRow(
              r,
              states.map(() => 64),
              64,
              8,
            ).rects.forEach((cell, i) =>
              drawCooldownButton(ui, "cool-" + i, cell, () => {}, states[i]),
            );
          },
        },
        {
          label: "The same wait on an item slot",
          height: 76,
          wide: true,
          draw: (r) =>
            [20, 12.5, 1.4].forEach((remaining, i) => {
              const box = { x: r.x + i * 72, y: r.y, w: 64, h: 64 };
              drawSlot(ui, box, {});
              drawIcon(
                ui,
                { x: box.x + 18, y: box.y + 18, w: 28, h: 28 },
                "medkit",
                { color: palette.text },
              );
              drawCooldownSweep(ui, box, remaining, 20);
            }),
        },
        {
          label: "Fire control · rail charge and projected range",
          height: 152,
          draw: (r) => {
            const point = (x: number, y: number) => ({
              x: r.x + r.w / 2 + x,
              y: r.y + 148 - y,
            });
            const ring = (radius: number) =>
              Array.from({ length: 21 }, (_, i) => {
                const a = ((i - 10) * Math.PI) / 48;
                return point(radius * Math.sin(a), radius * Math.cos(a));
              });
            const outer = ring(138);
            drawAimGlow(
              canvasPen(ui.ctx),
              {
                component: "railgun.md",
                charge: 0.7,
                origin: point(0, 0),
                inner: ring(100),
                outer,
                edges: [outer[0], outer[20]],
                arc: 75,
                range: 138,
                effective: 100,
                distance: 80,
                damage: 1,
                inside: true,
                pointer: point(0, 80),
                aimFraction: 0.5,
                contacts: [],
              },
              1,
              1,
              palette.blue,
            );
          },
        },
        {
          label: "Hotbar · clipped corners, cooldown and weapon readouts",
          height: 102,
          wide: true,
          draw: (r) => {
            const now = ui.now;
            drawBar(ui, r, [
              {
                id: "gal-guns",
                label: "Group 1",
                hint: "1",
                icon: "guns",
                on: true,
                badge: { text: "120", tone: "normal" },
                warning: { text: "2/3", tone: "low" },
                tip: {
                  title: "Group 1",
                  text: "Energy for 2 of 3 shots · 120 / 300 loaded · 600 aboard",
                },
              },
              {
                id: "gal-missiles",
                label: "Group 2",
                hint: "2",
                icon: "missile",
                badge: { text: "2/4", tone: "low" },
                timer: { startedAt: now - 7200, readyAt: now + 2800 },
                tip: {
                  title: "Group 2",
                  text: "2 / 4 tubes · 8 aboard",
                  waitPrefix: true,
                },
              },
              {
                id: "gal-energy",
                label: "Group 4",
                hint: "4",
                icon: "guns",
                warning: { text: "PWR", tone: "empty" },
                badge: { text: "18", tone: "normal" },
                timer: { startedAt: now - 500, readyAt: now + 1300 },
                tip: {
                  title: "Group 4",
                  text: "Not enough energy for a shot",
                  waitPrefix: true,
                },
              },
              {
                id: "gal-empty",
                label: "Group 3",
                hint: "3",
                icon: "guns",
                badge: { text: "0", tone: "empty" },
                tip: { title: "Group 3", text: "EMPTY · 0 aboard" },
              },
              {
                id: "gal-ping",
                label: "Sensor ping",
                hint: "9",
                icon: "scan",
                small: true,
                apart: true,
                timer: { startedAt: now - 4000, readyAt: now + 8000 },
                lockWhileWaiting: true,
                tip: { title: "Sensor ping", text: "Sweep for contacts" },
              },
            ]);
          },
        },
        {
          label: "Equipment tiles",
          height: 100,
          wide: true,
          draw: (r) =>
            wrapRow(r, [80, 80, 80, 80], 88, 8).rects.forEach((cell, i) => {
              const items: readonly [string, KitIcon][] = [
                ["Jetpack", "jetpack"],
                ["Scanner", "scan"],
                ["Oxygen mask", "oxygen"],
                ["Explorer's instinct", "crosshair"],
              ];
              drawActionTile(ui, "perk-" + i, cell, {
                label: items[i][0],
                icon: items[i][1],
                layout: "tile",
                selected: i === 1,
                action: () => {},
              });
            }),
        },
      ],
      300,
    );
});

const icons = page("icons", "Icons", (ui) => ({ area, viewport }) => {
  let y = area.y;
  drawText(ui, `${iconNames.length} icons, drawn at 24 px`, area.x, y, {
    size: 14,
    color: palette.muted,
  });
  y += 28;
  for (const group of iconGroups) {
    drawSectionHeading(ui, { ...area, y, h: 20 }, group.title);
    y += 30;
    const cells = autoGrid({ ...area, y }, group.icons.length, {
      minimum: 84,
      height: 58,
      gap: 4,
    });
    cells.rects.forEach((cell, i) => {
      if (cell.y + cell.h < viewport.y || cell.y > viewport.y + viewport.h)
        return;
      const name = group.icons[i];
      drawIcon(
        ui,
        { x: cell.x + cell.w / 2 - 12, y: cell.y + 4, w: 24, h: 24 },
        name,
        { color: palette.text },
      );
      drawText(
        ui,
        fitText(ui, name, cell.w - 4, 12),
        cell.x + cell.w / 2,
        cell.y + 36,
        { size: 12, align: "center", color: palette.muted },
      );
    });
    y += cells.height + 14;
  }
  return y - area.y;
});

const iconSizes = page(
  "icon-sizes",
  "Icon sizes",
  (ui) =>
    ({ area }) =>
      drawSpecimens(
        ui,
        area,
        [14, 16, 20, 24, 32].map((size) => ({
          label: size + " px",
          height:
            Math.ceil(40 / Math.floor(area.w / (size + 12))) * (size + 12),
          wide: true,
          draw: (r) => {
            const names =
              `ship fighter thruster reactor fuel shield turret missile scan crosshair cargo crate ore smelter fabricator credits user users helmet oxygen heart stamina bolt repair gear lock unlock warning error success info clock mail bell map-pin compass globe play add close`.split(
                " ",
              ) as KitIcon[];
            wrapRow(
              r,
              names.map(() => size),
              size,
              12,
            ).rects.forEach((cell, i) =>
              drawIcon(ui, cell, names[i], { color: palette.text }),
            );
          },
        })),
      ),
);

const hints = page("input-hints", "Input hints", (ui) => ({ area }) => {
  const set = (list: readonly InputHint[]) => ({
    draw: (r: { x: number; y: number; w: number; h: number }) =>
      wrapRow(
        r,
        list.map((hint) => hintWidth(ui, hint, 26)),
        26,
        10,
      ).rects.forEach((cell, i) =>
        drawInputHint(ui, cell.x, cell.y, list[i], { size: 26 }),
      ),
  });
  const pad = (names: string) =>
    names.split(" ").map((name) => ({ pad: name as PadButton }));
  return drawSpecimens(ui, area, [
    {
      label: "Keyboard",
      height: 70,
      ...set([
        "E",
        "Digit4",
        "Shift",
        "Control",
        " ",
        "Escape",
        "Tab",
        "ArrowUp",
        "ArrowLeft",
      ]),
    },
    {
      label: "Mouse",
      height: 70,
      ...set([
        { mouse: "left" },
        { mouse: "right" },
        { mouse: "middle" },
        { mouse: "wheel" },
      ]),
    },
    {
      label: "Controller buttons",
      height: 70,
      ...set(pad("a b x y menu view")),
    },
    {
      label: "Controller triggers and sticks",
      height: 70,
      ...set(pad("lb rb lt rt ls rs dpad up down left right")),
    },
    {
      label: "Hint row",
      height: 40,
      wide: true,
      draw: (r) =>
        void drawHintRow(ui, { ...r, h: 26 }, [
          { hint: "E", label: "Board" },
          { hint: ["Shift", "W"], label: "Boost" },
          { hint: { mouse: "right" }, label: "Aim" },
          { hint: { pad: "a" }, label: "Select" },
          { hint: { pad: "b" }, label: "Back" },
          { hint: "KeyR", label: "Reload", disabled: true },
        ]),
    },
  ]);
});

export const controlPages: readonly KitPage[] = [
  buttons,
  actions,
  abilities,
  icons,
  iconSizes,
  hints,
];
