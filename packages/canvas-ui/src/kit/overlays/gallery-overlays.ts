import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { drawSpecimens, type KitPage } from "../gallery-page";
import { type ActionTipRow, drawActionRows, drawActionTip } from "./action-tip";
import {
  createCommandPalette,
  createShortcutOverview,
} from "./command-palette";
import {
  createAlertDialog,
  createDialog,
  createSheet,
  type DialogSize,
  type SheetSide,
} from "./dialog";
import { createImageViewer, createLightbox } from "./lightbox";
import {
  createRadialMenu,
  drawContextMenu,
  drawMenubar,
  drawMenuButton,
  type MenuEntry,
} from "./menu";
import { colors, plate, prose, textCentre } from "./parts";
import {
  createPopover,
  drawHoverCard,
  drawSummaryCard,
  drawTooltip,
  type SummaryCard,
} from "./popover";
import {
  createSettings,
  fighter,
  inventoryRow,
  plates,
  shipCard,
} from "./gallery-data";
import { drawConnectionLost } from "../../connection-lost";
import { drawDeckDragNote } from "../../deck-placement";
import { createToasts, drawBanner } from "./toast";
import { createTour } from "./tour";

/** Place buttons in as many columns as fit. */
export function buttonGrid(
  ui: CanvasUI,
  r: Rect,
  items: readonly { id: string; label: string; run: () => void }[],
  minimum = 128,
) {
  const cols = Math.max(1, Math.floor((r.w + 8) / (minimum + 8)));
  const w = (r.w - 8 * (cols - 1)) / cols;
  items.forEach((item, i) =>
    ui.button(
      item.id,
      item.label,
      {
        x: r.x + (i % cols) * (w + 8),
        y: r.y + Math.floor(i / cols) * 44,
        w,
        h: 36,
      },
      item.run,
      { variant: "secondary" },
    ),
  );
}

const menus: KitPage = {
  id: "menus",
  title: "Menus",
  create(ui) {
    let last = "Nothing chosen yet",
      grid = true,
      labels = false,
      camera = "chase";
    const said = (text: string) => () => {
      last = text;
    };
    const cargo: readonly MenuEntry[] = [
      { kind: "label", id: "stack", label: "Titanium plate" },
      {
        id: "use",
        label: "Load into fabricator",
        icon: "repair",
        shortcut: "e",
        action: said("Loaded 40 plates"),
      },
      {
        id: "split",
        label: "Split stack…",
        icon: "grid",
        shortcut: "shift+s",
        action: said("Split the stack"),
      },
      {
        kind: "submenu",
        id: "move",
        label: "Move to",
        icon: "cargo",
        entries: [
          {
            id: "hold",
            label: "Cargo hold",
            detail: "412 of 600 kg used",
            action: said("Moved to the cargo hold"),
          },
          {
            id: "locker",
            label: "Suit locker",
            detail: "Empty",
            action: said("Moved to the suit locker"),
          },
          {
            id: "drone",
            label: "Hauler drone",
            disabledReason: "Out of range",
            action: () => {},
          },
        ],
      },
      { kind: "separator", id: "line" },
      {
        id: "sell",
        label: "Sell",
        icon: "external",
        disabledReason: "Dock at a station first",
        action: () => {},
      },
      {
        id: "scrap",
        label: "Scrap",
        icon: "flame",
        danger: true,
        shortcut: "delete",
        action: said("Scrapped the stack"),
      },
    ];
    const viewEntries = (): readonly MenuEntry[] => [
      {
        kind: "check",
        id: "grid",
        label: "Build grid",
        checked: grid,
        shortcut: "g",
        change: (v) => (grid = v),
      },
      {
        kind: "check",
        id: "labels",
        label: "Part names",
        checked: labels,
        change: (v) => (labels = v),
      },
      { kind: "separator", id: "line" },
      { kind: "label", id: "cam", label: "Camera" },
      ...[
        ["chase", "Chase"],
        ["top", "Top down"],
        ["bridge", "Bridge"],
      ].map(([id, label]): MenuEntry => ({
        kind: "radio",
        id,
        label,
        checked: camera === id,
        change: () => (camera = id),
      })),
    ];
    const radial = createRadialMenu(ui, "crew-radial");
    return ({ area, reducedMotion }) => {
      ui.reducedMotion = () => reducedMotion;
      const height = drawSpecimens(ui, area, [
        {
          label: "Menu bar",
          height: 40,
          wide: true,
          draw: (r) =>
            drawMenubar(ui, "yard-menu", { ...r, h: 36 }, [
              {
                id: "file",
                label: "Blueprint",
                entries: [
                  {
                    id: "new",
                    label: "New blueprint",
                    shortcut: "mod+n",
                    action: said("New blueprint"),
                  },
                  {
                    id: "open",
                    label: "Open…",
                    shortcut: "mod+o",
                    action: said("Open"),
                  },
                  {
                    id: "save",
                    label: "Save",
                    shortcut: "mod+s",
                    action: said("Saved"),
                  },
                  { kind: "separator", id: "line" },
                  {
                    id: "publish",
                    label: "Publish to shipyard",
                    disabledReason: "Two parts are not connected",
                    action: () => {},
                  },
                ],
              },
              {
                id: "edit",
                label: "Edit",
                entries: [
                  {
                    id: "undo",
                    label: "Undo place wall",
                    icon: "undo",
                    shortcut: "mod+z",
                    action: said("Undone"),
                  },
                  {
                    id: "rotate",
                    label: "Rotate part",
                    icon: "rotate",
                    shortcut: "r",
                    action: said("Rotated"),
                  },
                  {
                    id: "flip",
                    label: "Mirror part",
                    icon: "flip",
                    shortcut: "f",
                    action: said("Mirrored"),
                  },
                ],
              },
              { id: "view", label: "View", entries: viewEntries() },
              { id: "crew", label: "Crew", disabled: true, entries: [] },
            ]),
        },
        {
          label: "Item menu with a submenu and reasons",
          height: 40,
          draw: (r) =>
            drawMenuButton(
              ui,
              "cargo-menu",
              "Titanium plate",
              { ...r, w: Math.min(r.w, 200), h: 36 },
              cargo,
              { icon: "cargo" },
            ),
        },
        {
          label: "Checks and single choice",
          height: 40,
          draw: (r) =>
            drawMenuButton(
              ui,
              "view-menu",
              "View",
              { ...r, w: 130, h: 36 },
              viewEntries(),
            ),
        },
        {
          label: "Disabled",
          height: 40,
          draw: (r) =>
            drawMenuButton(
              ui,
              "crew-menu",
              "Crew orders",
              { ...r, w: 160, h: 36 },
              [],
              { disabled: true },
            ),
        },
        {
          label: "Right-click, Shift+F10 or hold",
          height: 150,
          draw: (r) => {
            const box = { ...r, h: 144 };
            plate(ui, box, { outline: true });
            textCentre(
              ui,
              "Cargo pod 7",
              box.x + box.w / 2,
              box.y + 52,
              16,
              colors.text,
            );
            textCentre(
              ui,
              "Open the menu here",
              box.x + box.w / 2,
              box.y + 76,
              13,
              colors.textMuted,
            );
            drawContextMenu(ui, "pod", cargo, {
              area: box,
              label: "Cargo pod 7",
              title: "Cargo pod 7",
            });
          },
        },
        {
          label: "Radial menu",
          height: 150,
          draw: (r) => {
            ui.button(
              "open-radial",
              "Crew orders",
              { ...r, w: Math.min(180, r.w), h: 36 },
              () => radial.open(ui.width / 2, ui.height / 2),
            );
            prose(
              ui,
              "Hold a direction on a gamepad, or use the arrow keys.",
              r.x,
              r.y + 48,
              r.w,
              13,
              colors.textMuted,
            );
          },
        },
        {
          label: "Last choice",
          height: 40,
          draw: (r) => {
            ui.text(last, r.x, r.y + 8, 15, colors.text, r.w);
          },
        },
      ]);
      radial.draw(
        [
          {
            id: "follow",
            label: "Follow me",
            icon: "heading",
            action: said("Crew follows"),
          },
          {
            id: "guard",
            label: "Guard",
            icon: "shield",
            action: said("Crew guards"),
          },
          {
            id: "repair",
            label: "Repair",
            icon: "repair",
            action: said("Crew repairs"),
          },
          {
            id: "board",
            label: "Board ship",
            icon: "ship",
            disabledReason: "No ship in range",
            action: () => {},
          },
          {
            id: "scan",
            label: "Scan",
            icon: "scan",
            action: said("Crew scans"),
          },
          {
            id: "fire",
            label: "Open fire",
            icon: "crosshair",
            danger: true,
            action: said("Crew opens fire"),
          },
        ],
        { title: "Crew orders" },
      );
      return height;
    };
  },
};

const popovers: KitPage = {
  id: "popovers",
  title: "Popovers and cards",
  create(ui) {
    const sides = ["top", "bottom", "left", "right"] as const;
    const pop = Object.fromEntries(
      sides.map((side) => [side, createPopover(ui, `pop-${side}`)]),
    );
    const throttle = createPopover(ui, "pop-throttle");
    let power = 0.62,
      boost = true;
    const rifle: SummaryCard = {
      title: "Kestrel carbine",
      subtitle: "Two-handed energy rifle",
      badge: "Fitted",
      media: { draw: (u, r) => plates.gun(u, r) },
      meters: [
        {
          label: "Condition",
          value: 82,
          max: 100,
          unit: "%",
          color: colors.success,
        },
        {
          label: "Charge",
          value: 14,
          max: 40,
          unit: "cells",
          color: colors.warning,
        },
      ],
      rows: [
        { label: "Damage", value: "24 emp" },
        { label: "Range", value: "38 m" },
      ],
      note: "Needs a cell pack soon",
    };
    return ({ area, reducedMotion }) => {
      ui.reducedMotion = () => reducedMotion;
      const h = drawSpecimens(ui, area, [
        {
          label: "Popover on each side",
          height: 90,
          draw: (r) =>
            buttonGrid(
              ui,
              r,
              sides.map((side) => ({
                id: `open-${side}`,
                label: side[0].toUpperCase() + side.slice(1),
                run: () => pop[side].toggle(`open-${side}`),
              })),
              110,
            ),
        },
        {
          label: "Popover with controls",
          height: 40,
          draw: (r) =>
            ui.button(
              "open-throttle",
              "Reactor limit",
              { ...r, w: 170, h: 36 },
              () => throttle.toggle("open-throttle"),
              { selected: throttle.isOpen() },
            ),
        },
        {
          label: "Tooltips: name, shortcut and details",
          height: 40,
          draw: (r) => {
            const w = Math.min(120, (r.w - 16) / 3);
            const names = ["Scan", "Shields", "Hull"];
            names.forEach((name, i) =>
              ui.button(
                `tip-${i}`,
                name,
                { x: r.x + i * (w + 8), y: r.y, w, h: 36 },
                () => {},
                { variant: "secondary" },
              ),
            );
            drawTooltip(ui, "tip-0", "Scan nearby contacts");
            drawTooltip(ui, "tip-1", {
              title: "Raise shields",
              shortcut: "shift+q",
            });
            drawTooltip(ui, "tip-2", {
              title: "Hull integrity",
              text: "Falls while plates are breached.",
              tone: "warning",
              rows: [
                { label: "Forward", value: "96%" },
                { label: "Port", value: "41%", tone: colors.warning },
                { label: "Aft", value: "88%" },
              ],
            });
          },
        },
        {
          label: "Beside a dragged crate: it fits, or why not",
          height: 132,
          draw: (r) => {
            const page = ui.canvas.getBoundingClientRect();
            const at = (y: number) => ({
              clientX: page.left + r.x * ui.scale,
              clientY: page.top + y * ui.scale,
            });
            drawDeckDragNote(ui, at(r.y + 70), { status: "Fits here" });
            drawDeckDragNote(ui, at(r.y + 134), {
              status: "",
              problem: "Another container is there.",
            });
          },
        },
        {
          label: "Hover cards",
          height: 40,
          draw: (r) => {
            const w = Math.min(170, (r.w - 8) / 2);
            ui.button("card-ship", "Wren", { ...r, w, h: 36 }, () => {}, {
              variant: "ghost",
            });
            ui.button(
              "card-gun",
              "Kestrel carbine",
              { ...r, x: r.x + w + 8, w, h: 36 },
              () => {},
              { variant: "ghost" },
            );
            drawHoverCard(ui, "card-ship", shipCard);
            drawHoverCard(ui, "card-gun", rifle);
          },
        },
        {
          label: "Ship summary",
          height: 246,
          draw: (r) => {
            const box = { ...r, w: Math.min(r.w, 320), h: 240 };
            ui.panel(box);
            drawSummaryCard(
              ui,
              { x: box.x + 14, y: box.y + 14, w: box.w - 28, h: 0 },
              shipCard,
            );
          },
        },
        {
          label: "Item summary",
          height: 246,
          draw: (r) => {
            const box = { ...r, w: Math.min(r.w, 320), h: 240 };
            ui.panel(box);
            drawSummaryCard(
              ui,
              { x: box.x + 14, y: box.y + 14, w: box.w - 28, h: 0 },
              rifle,
            );
          },
        },
      ]);
      for (const side of sides)
        pop[side].draw({
          side,
          width: 230,
          arrow: true,
          title: "Docking clamp",
          draw: (r) => {
            const used = prose(
              ui,
              "Clamp 2 holds a Wren. Release it before you leave the berth.",
              r.x,
              r.y,
              r.w,
              14,
            );
            ui.button(
              `release-${side}`,
              "Release clamp",
              { x: r.x, y: r.y + used + 10, w: r.w, h: 34 },
              () => pop[side].close(),
            );
            return used + 46;
          },
        });
      throttle.draw({
        width: 290,
        arrow: true,
        title: "Reactor limit",
        draw: (r) => {
          ui.slider(
            "limit",
            "Maximum output",
            power,
            { ...r, h: 48 },
            (v) => (power = v),
            `${Math.round(power * 40)} MW`,
          );
          ui.toggle(
            "boost",
            "Allow short boost",
            boost,
            { ...r, y: r.y + 60, h: 34 },
            (v) => (boost = v),
          );
          return 96;
        },
      });
      return h;
    };
  },
};

const dialogs: KitPage = {
  id: "dialogs",
  title: "Dialogs and sheets",
  create(ui) {
    const sizes: DialogSize[] = ["sm", "md", "lg", "xl", "full"];
    const names = {
      sm: "Small",
      md: "Medium",
      lg: "Large",
      xl: "Extra large",
      full: "Full screen",
    };
    let size: DialogSize = "md",
      side: SheetSide = "right",
      name = "Kestrel",
      berth = "",
      tried = false,
      open = true,
      result = "Nothing done yet";
    const form = createDialog(ui, "charter");
    const scrap = createAlertDialog(ui, "scrap");
    const leave = createAlertDialog(ui, "leave");
    const sheet = createSheet(ui, "manifest");
    const contact = createSheet(ui, "contact");
    const settings = createSettings(ui, "settings");
    return ({ area, reducedMotion }) => {
      ui.reducedMotion = () => reducedMotion;
      const height = drawSpecimens(ui, area, [
        {
          label: "Dialog sizes with a form",
          height: 130,
          draw: (r) =>
            buttonGrid(
              ui,
              r,
              sizes.map((s) => ({
                id: `dialog-${s}`,
                label: names[s],
                run: () => {
                  size = s;
                  tried = false;
                  form.open();
                },
              })),
            ),
        },
        {
          label: "Questions that need an answer",
          height: 90,
          draw: (r) =>
            buttonGrid(ui, r, [
              { id: "ask-leave", label: "Leave the ship", run: leave.open },
              { id: "ask-scrap", label: "Scrap the ship", run: scrap.open },
            ]),
        },
        {
          label: "Sheets",
          height: 90,
          draw: (r) =>
            buttonGrid(
              ui,
              r,
              (["left", "right", "top", "bottom"] as const).map((s) => ({
                id: `sheet-${s}`,
                label: `From the ${s}`,
                run: () => {
                  side = s;
                  sheet.open();
                },
              })),
            ),
        },
        {
          label: "Sheet beside a working screen",
          height: 40,
          draw: (r) =>
            ui.button(
              "sheet-contact",
              "Contact details",
              { ...r, w: 170, h: 36 },
              contact.open,
            ),
        },
        {
          label: "Settings with vertical tabs",
          height: 40,
          draw: (r) =>
            ui.button(
              "open-settings",
              "Settings",
              { ...r, w: 170, h: 36 },
              settings.open,
            ),
        },
        {
          label: "Last result",
          height: 40,
          draw: (r) => {
            ui.text(result, r.x, r.y + 8, 15, colors.text, r.w);
          },
        },
      ]);
      const missing = tried && !berth.trim();
      form.draw({
        size,
        title: "Register a ship",
        subtitle: "Orion Crest yard, bay 4",
        icon: "ship",
        unsaved: name !== "Kestrel" || !!berth,
        actions: [
          { id: "later", label: "Cancel", variant: "ghost", action: () => {} },
          {
            id: "register",
            label: "Register",
            stay: !berth.trim(),
            action: () => {
              tried = true;
              if (berth.trim()) result = `Registered ${name} at berth ${berth}`;
            },
          },
        ],
        draw: (r) => {
          const two = r.w > 480;
          const w = two ? (r.w - 16) / 2 : r.w;
          const bx = two ? r.x + w + 16 : r.x,
            by = two ? r.y : r.y + 90;
          ui.text("Ship name", r.x, r.y, 13, colors.textSecondary, w);
          ui.text("Berth", bx, by, 13, colors.textSecondary, w);
          ui.input(
            "ship-name",
            "Ship name",
            name,
            { x: r.x, y: r.y + 20, w, h: 40 },
            (v) => (name = v),
          );
          ui.input(
            "ship-berth",
            "Berth",
            berth,
            { x: bx, y: by + 20, w, h: 40 },
            (v) => (berth = v),
          );
          let y = by + 66;
          if (missing)
            ui.text(
              "Enter a berth to register the ship.",
              bx,
              y,
              13,
              colors.danger,
              w,
            );
          y += 24;
          ui.toggle(
            "ship-open",
            "Let the crew board without asking",
            open,
            { x: r.x, y, w: r.w, h: 36 },
            (v) => (open = v),
          );
          y += 50;
          y += prose(
            ui,
            "The yard keeps the berth for two hours. Registration can be changed later at any yard.",
            r.x,
            y,
            r.w,
            14,
            colors.textSecondary,
          );
          return y - r.y + 4;
        },
      });
      leave.draw({
        title: "Leave the ship?",
        message:
          "The reactor is still warm. The ship stays powered for 20 minutes without a pilot.",
        tone: "warning",
        acceptLabel: "Leave ship",
        accept: () => (result = "Left the ship"),
      });
      scrap.draw({
        title: "Scrap the Wren?",
        message:
          "Its parts go to the yard and it cannot be rebuilt. Items in the hold are lost.",
        tone: "danger",
        facts: [
          { label: "Hull value", value: "18,400 cr" },
          { label: "Items in the hold", value: "12" },
        ],
        phrase: "WREN",
        acceptLabel: "Scrap ship",
        accept: () => (result = "Scrapped the Wren"),
      });
      sheet.draw({
        side,
        title: "Cargo manifest",
        subtitle: "Wren, 412 of 600 kg",
        icon: "cargo",
        snapPoints: side === "bottom" ? [0.5, 0.92] : undefined,
        actions: [{ id: "done", label: "Done", action: () => {} }],
        draw: (r) => {
          let y = r.y;
          for (const [item, amount, note] of plates.manifest)
            y += inventoryRow(ui, { ...r, y }, item, amount, note);
          return y - r.y;
        },
      });
      contact.draw({
        side: "right",
        size: 330,
        modal: false,
        title: "Docked alongside",
        subtitle: "Bay 3, starboard clamp",
        icon: "ship",
        draw: (r) => drawSummaryCard(ui, r, shipCard),
      });
      settings.draw();
      return height;
    };
  },
};

const feedback: KitPage = {
  id: "feedback",
  title: "Toasts, banners and tour",
  create(ui) {
    const toasts = createToasts(ui);
    const tour = createTour(ui, "first-flight");
    let banners = 290,
      hidden = false,
      job = 0;
    return ({ area, reducedMotion }) => {
      ui.reducedMotion = () => reducedMotion;
      const h = drawSpecimens(ui, area, [
        {
          label: "Toasts",
          height: area.w > 940 ? 44 : area.w > 540 ? 88 : 176,
          wide: true,
          draw: (r) =>
            buttonGrid(ui, r, [
              {
                id: "t-info",
                label: "Message",
                run: () =>
                  void toasts.push({
                    title: "Docked at Orion Crest",
                    detail: "Berth 4, clamps locked.",
                    icon: "ship",
                  }),
              },
              {
                id: "t-good",
                label: "Success",
                run: () =>
                  void toasts.push({
                    title: "Hull repaired",
                    detail: "Port plates back to 96%.",
                    tone: "success",
                  }),
              },
              {
                id: "t-warn",
                label: "Warning",
                run: () =>
                  void toasts.push({
                    title: "Oxygen below 30%",
                    tone: "warning",
                    icon: "oxygen",
                    action: { label: "Open vents", run: () => {} },
                  }),
              },
              {
                id: "t-bad",
                label: "Failure",
                run: () =>
                  void toasts.push({
                    title: "Could not transfer cargo",
                    detail: "The hauler moved out of range.",
                    tone: "danger",
                    action: { label: "Try again", run: () => {} },
                  }),
              },
              {
                id: "t-undo",
                label: "Undo",
                run: () => void toasts.undo("Scrapped 12 plates", () => {}),
              },
              {
                id: "t-job",
                label: job ? "Finish the job" : "Progress",
                run: () => {
                  if (job) {
                    toasts.update("smelt", {
                      title: "Smelting finished",
                      progress: undefined,
                      tone: "success",
                      duration: 5000,
                    });
                    job = 0;
                  } else {
                    job = 1;
                    toasts.push({
                      id: "smelt",
                      title: "Smelting ore",
                      detail: "Batch 3 of 5",
                      progress: 0.58,
                      icon: "flame",
                    });
                  }
                },
              },
              { id: "t-clear", label: "Clear all", run: toasts.clear },
            ]),
        },
        {
          label: "Banners",
          height: banners,
          wide: true,
          draw: (r) => {
            let y = r.y;
            y +=
              drawBanner(
                ui,
                "b-info",
                { ...r, y },
                {
                  title: "Yard closes in 20 minutes",
                  text: "Finish your refit or save it as a draft.",
                  icon: "clock",
                },
              ) + 10;
            if (!hidden)
              y +=
                drawBanner(
                  ui,
                  "b-warn",
                  { ...r, y },
                  {
                    title: "Two parts are not connected",
                    text: "The aft thruster has no fuel line and the turret has no power.",
                    tone: "warning",
                    actions: [
                      { id: "show", label: "Show parts", action: () => {} },
                    ],
                    dismiss: () => (hidden = true),
                  },
                ) + 10;
            y +=
              drawBanner(
                ui,
                "b-bad",
                { ...r, y },
                {
                  title: "Connection lost",
                  text: "Your ship holds position until the connection returns.",
                  tone: "danger",
                  actions: [
                    { id: "retry", label: "Reconnect", action: () => {} },
                  ],
                },
              ) + 10;
            y += drawBanner(
              ui,
              "b-good",
              { ...r, y },
              { title: "Blueprint published", tone: "success" },
            );
            // Wrapped text decides the height, so the page follows it.
            if (banners !== y - r.y + 8) ui.invalidate();
            banners = y - r.y + 8;
          },
        },
        {
          label: "Connection lost",
          height: 260,
          wide: true,
          draw: (r) =>
            void drawConnectionLost(
              ui,
              "gallery-lost",
              { ...r, h: 250 },
              { seconds: 72 },
              () => {},
            ),
        },
        {
          label: "Tour",
          height: 100,
          wide: true,
          draw: (r) => {
            const w = Math.min(150, (r.w - 24) / 4);
            ["Start tour", "Helm", "Shields", "Dock"].forEach((name, i) =>
              ui.button(
                `tour-${i}`,
                name,
                { x: r.x + i * (w + 8), y: r.y, w, h: 38 },
                () => {
                  if (!i)
                    tour.start([
                      {
                        title: "Your first flight",
                        text: "Three controls get you out of the bay. This takes a minute.",
                      },
                      {
                        target: "tour-1",
                        title: "Take the helm",
                        text: "Sit here to fly. Nobody else can steer while you hold it.",
                      },
                      {
                        target: "tour-2",
                        title: "Raise shields",
                        text: "Shields draw power from the engines, so expect to slow down.",
                        side: "bottom",
                      },
                      {
                        target: "tour-3",
                        title: "Dock",
                        text: "Come within 200 m of a berth, slow below 5 m/s and press Dock.",
                        side: "bottom",
                      },
                    ]);
                },
                { variant: i ? "secondary" : "primary" },
              ),
            );
          },
        },
      ]);
      toasts.draw();
      tour.draw();
      return h;
    };
  },
};

const finders: KitPage = {
  id: "finders",
  title: "Commands and pictures",
  create(ui) {
    let recent: readonly string[] = ["map", "hold"];
    const palette = createCommandPalette(ui, "palette", {
      recent: { load: () => recent, save: (ids) => (recent = ids) },
    });
    const shortcuts = createShortcutOverview(ui, "shortcuts");
    const box = createLightbox(ui, "photos");
    const viewer = createImageViewer(ui, "viewer");
    let index = 0,
      last = "No command run yet";
    const run = (text: string) => () => (last = text);
    return ({ area, reducedMotion }) => {
      ui.reducedMotion = () => reducedMotion;
      const h = drawSpecimens(
        ui,
        area,
        [
          {
            label: "Search commands, and list the keys",
            height: 70,
            draw: (r) => {
              buttonGrid(ui, r, [
                { id: "open-palette", label: "Commands", run: palette.open },
                { id: "open-keys", label: "Shortcuts", run: shortcuts.open },
              ]);
              ui.text(last, r.x, r.y + 46, 14, colors.textSecondary, r.w);
            },
          },
          {
            label: "Full-screen pictures",
            height: 70,
            draw: (r) =>
              buttonGrid(
                ui,
                r,
                fighter.map((f, i) => ({
                  id: `photo-${i}`,
                  label: f.title,
                  run: () => box.open(i),
                })),
              ),
          },
          {
            label: "Picture viewer: zoom, turn, mirror and browse",
            height: Math.min(430, Math.max(300, area.w * 0.6)),
            wide: true,
            draw: (r) =>
              viewer.draw(
                { ...r, h: Math.min(430, Math.max(300, area.w * 0.6)) },
                { images: fighter, index, change: (i) => (index = i) },
              ),
          },
        ],
        300,
      );
      palette.draw({
        placeholder: "Search commands, places and items",
        commands: [
          {
            id: "map",
            label: "Open star map",
            group: "Ship",
            icon: "heading",
            shortcut: "m",
            run: run("Opened the star map"),
          },
          {
            id: "hold",
            label: "Open cargo hold",
            group: "Ship",
            icon: "cargo",
            shortcut: "i",
            run: run("Opened the cargo hold"),
          },
          {
            id: "shields",
            label: "Raise shields",
            group: "Ship",
            icon: "shield",
            shortcut: "shift+q",
            run: run("Raised shields"),
          },
          {
            id: "vent",
            label: "Vent reactor heat",
            group: "Ship",
            icon: "flame",
            keywords: "cool temperature",
            run: run("Vented heat"),
          },
          {
            id: "dock",
            label: "Request docking",
            group: "Travel",
            icon: "ship",
            disabledReason: "No station within 5 km",
            run: () => {},
          },
          {
            id: "orion",
            label: "Set course: Orion Crest",
            detail: "Station, 42 km",
            group: "Travel",
            icon: "flag",
            run: run("Course set"),
          },
          {
            id: "belt",
            label: "Set course: Halden belt",
            detail: "Asteroid field, 118 km",
            group: "Travel",
            icon: "flag",
            run: run("Course set"),
          },
          {
            id: "plate",
            label: "Titanium plate",
            detail: "64 in the cargo hold",
            group: "Items",
            icon: "grid",
            run: run("Showed the plates"),
          },
          {
            id: "cell",
            label: "Cell pack",
            detail: "3 in the suit locker",
            group: "Items",
            icon: "bolt",
            run: run("Showed the cells"),
          },
        ],
      });
      shortcuts.draw([
        {
          title: "Flight",
          items: [
            { keys: ["w", "arrowup"], label: "Thrust forward" },
            { keys: ["s", "arrowdown"], label: "Slow down" },
            { keys: "shift+q", label: "Raise shields", when: "At the helm" },
            { keys: "0", label: "Fire" },
            { keys: "space", label: "Space brake" },
            { keys: "shift+space", label: "Emergency stop" },
          ],
        },
        {
          title: "On foot",
          items: [
            { keys: "e", label: "Use" },
            { keys: "r", label: "Reload", when: "Weapon in hand" },
            { keys: "f", label: "Suit lamp" },
          ],
        },
        {
          title: "Windows",
          items: [
            { keys: "mod+k", label: "Search commands" },
            { keys: "i", label: "Cargo and equipment" },
            { keys: "escape", label: "Close the front window" },
            {
              keys: "mod+arrowleft",
              label: "Snap to the left half",
              when: "Title selected",
            },
          ],
        },
      ]);
      box.draw(fighter);
      return h;
    };
  },
};

/** What an object in the scene offers, beside it (#864). */
const actionTips: KitPage = {
  id: "action-tips",
  title: "Actions beside an object",
  create(ui) {
    let last = "Nothing chosen yet";
    const far = "Too far away";
    const specimen = (
      id: string,
      name: string,
      rows: readonly ActionTipRow[],
      more: {
        note?: string;
        brief?: boolean;
        accent?: string;
        person?: boolean;
      } = {},
    ) => {
      return (r: Rect) => {
        const object = { x: r.x + 18, y: r.y + r.h / 2 - 20, w: 44, h: 40 };
        plate(ui, object, { outline: true });
        const person = {
          x: object.x + 58,
          y: object.y - 14,
          w: 30,
          h: 62,
        };
        if (more.person) {
          plate(ui, person, { outline: true, tone: colors.textMuted });
          textCentre(
            ui,
            "You",
            person.x + 15,
            person.y + 24,
            12,
            colors.textMuted,
          );
        }
        drawActionTip(ui, `gallery-tip-${id}`, {
          anchor: object,
          name,
          rows,
          note: more.note,
          brief: more.brief,
          accent: more.accent,
          avoid: more.person ? [person] : [],
          bounds: r,
          choose: (row) => {
            last = `${name}: ${rows.find((o) => o.id === row)!.label}`;
          },
        });
      };
    };
    const locker: readonly ActionTipRow[] = [
      {
        id: "open",
        label: "Open",
        object: "Suit locker",
        key: "E",
        allowed: true,
      },
      { id: "suit", label: "Equip armour", key: "X", allowed: true },
      { id: "lock", label: "Lock", object: "Suit locker", allowed: true },
    ];
    const rack: readonly ActionTipRow[] = [
      {
        id: "take",
        label: "Take",
        object: "5.7 mm Rifle",
        key: "E",
        allowed: true,
      },
      {
        id: "open",
        label: "Open",
        object: "Gun locker",
        key: "X",
        allowed: true,
      },
    ];
    return ({ area }) => {
      const used = drawSpecimens(
        ui,
        area,
        [
          {
            label: "Close by: press +1 for the other action",
            height: 90,
            draw: specimen("brief", "Suit locker", locker, { brief: true }),
          },
          {
            label: "Selected: everything it offers",
            height: 120,
            draw: specimen("full", "Suit locker", locker),
          },
          {
            label: "Another thing than the heading: its name stays",
            height: 110,
            draw: specimen("rack", "Gun locker", rack),
          },
          {
            label: "Not possible now, and why",
            height: 170,
            draw: specimen("mixed", "Bunk", [
              { id: "lie", label: "Lie down", key: "E", allowed: true },
              { id: "sit", label: "Sit on the edge", key: "X", allowed: true },
              { id: "store", label: "Open drawer", allowed: false, why: far },
              { id: "lamp", label: "Turn on lamp", allowed: false, why: far },
            ]),
          },
          {
            label: "Seated: another chair. The way up has its own place",
            height: 100,
            draw: specimen("seated", "Chair", [
              {
                id: "sit",
                label: "Sit down",
                allowed: false,
                why: "Stand up first",
              },
            ]),
          },
          {
            label: "Somebody at work: who they are under the name",
            height: 120,
            draw: specimen(
              "keeper",
              "Name Surname",
              [{ id: "trade", label: "Trade", key: "E", allowed: true }],
              { note: "Shopkeeper, General store" },
            ),
          },
          {
            label: "Nothing is possible",
            height: 100,
            draw: specimen("shut", "Security door", [
              {
                id: "open",
                label: "Open door",
                allowed: false,
                why: "Staff only",
              },
            ]),
          },
          {
            label: "Never over the character",
            height: 220,
            draw: specimen("person", "Suit locker", locker, { person: true }),
          },
          {
            label: "Out of the picture: at a fixed place",
            height: 90,
            draw: (r) => {
              drawActionTip(ui, "gallery-tip-dock", {
                name: "Seat",
                rows: [
                  { id: "up", label: "Stand up", key: "E", allowed: true },
                ],
                brief: true,
                dock: { x: r.x, y: r.y, w: r.w, h: r.h - 12 },
                choose: () => {
                  last = "Seat: Stand up";
                },
              });
            },
          },
          {
            label: "The same rows in a window",
            height: 130,
            draw: (r) => {
              drawActionRows(
                ui,
                "gallery-card",
                { x: r.x, y: r.y + 4, w: Math.min(300, r.w) },
                [
                  ...locker,
                  {
                    id: "store",
                    label: "Open drawer",
                    allowed: false,
                    why: far,
                  },
                ],
                {
                  row: 34,
                  gap: 6,
                  heading: "Suit locker",
                  outline: true,
                  choose: (id) => {
                    last = `Window: ${id}`;
                  },
                },
              );
            },
          },
          {
            label: "In the owner's colour",
            height: 110,
            draw: specimen("owner", "Suit locker", locker, {
              accent: colors.warning,
            }),
          },
        ],
        330,
      );
      prose(ui, last, area.x, area.y + used, area.w, 14, colors.textSecondary);
      return used + 24;
    };
  },
};
export const overlayPages: readonly KitPage[] = [
  menus,
  actionTips,
  popovers,
  dialogs,
  feedback,
  finders,
];
