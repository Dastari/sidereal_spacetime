import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import {
  createWindowManager,
  type ManagedWindowSpec,
} from "../../window-manager";
import type { KitPage } from "../gallery-page";
import { createCommandPalette } from "./command-palette";
import { drawSectionTitle } from "./dialog";
import { createWindowSwitcher, dockSize, drawDock } from "./dock";
import { createSettings, drawShip, inventoryRow, plates } from "./gallery-data";
import { drawMenubar, drawMenuButton, type MenuEntry } from "./menu";
import { createPaneLayout, type PaneNode } from "./panes";
import { colors, meter, prose, rule, tag, textRight } from "./parts";
import { createSectionDrawer, createSidebar } from "./sidebar";
import type { NavSection } from "./tabs";
import { createToasts } from "./toast";
import { drawToolbar } from "./toolbar";

function reading(
  ui: CanvasUI,
  r: Rect,
  label: string,
  value: number,
  text: string,
  color: string = colors.primary,
) {
  ui.text(label, r.x, r.y, 14, colors.textSecondary, r.w * 0.6);
  textRight(ui, text, r.x + r.w, r.y, 14, colors.text);
  meter(ui, { x: r.x, y: r.y + 22, w: r.w, h: 5 }, value, color);
  return 42;
}
const power = [
  ["Reactor", 0.62, "24.8 MW", colors.primary],
  ["Shield battery", 0.41, "90 / 220", colors.warning],
  ["Engines", 0.78, "14.0 MW", colors.primary],
  ["Life support", 0.3, "1.2 MW", colors.success],
  ["Turret", 0, "No power", colors.danger],
] as const;

/** Several game windows on one desktop: tabs, work in progress, unsaved notes, a
 * pinned camera and a dock. */
const desktop: KitPage = {
  id: "desktop",
  title: "Window desktop",
  create(ui) {
    const manager = createWindowManager(ui, { layout: "free", dockId: "dock" });
    const place = manager.desktop!;
    const switcher = createWindowSwitcher(ui, "windows");
    const toasts = createToasts(ui, "desk-toasts");
    let tab = "power",
      sorted = false,
      notes = true,
      ready = false;
    const names = ["systems", "maker", "cargo", "notes", "camera"];
    const sizes: Record<string, Rect> = {
      systems: { x: 0, y: 0, w: 520, h: 420 },
      maker: { x: 0, y: 0, w: 440, h: 330 },
      cargo: { x: 0, y: 0, w: 430, h: 330 },
      notes: { x: 0, y: 0, w: 380, h: 270 },
      camera: { x: 0, y: 0, w: 420, h: 300 },
    };
    const open = (id: string) => manager.open(id, sizes[id]);
    const specs = (): ManagedWindowSpec[] => [
      {
        id: "systems",
        title: "Ship systems",
        icon: "ship",
        rect: sizes.systems,
        minimumWidth: 300,
        minimumHeight: 220,
        tabs: {
          items: [
            { id: "power", label: "Power", icon: "bolt" },
            { id: "engines", label: "Engines", marker: "error" },
            { id: "crew", label: "Crew", count: 2 },
            { id: "log", label: "Log" },
          ],
          value: tab,
          change: (v) => (tab = v),
        },
        draw: ({ content: r }) => {
          let y = r.y + 4;
          if (tab === "power")
            for (const [label, v, text, color] of power)
              y += reading(ui, { ...r, y }, label, v, text, color);
          else if (tab === "engines") {
            drawSectionTitle(ui, "Aft thruster", { ...r, y, h: 22 });
            y += 36;
            y +=
              prose(
                ui,
                "No fuel line reaches this thruster. Lay one from the tank under the main deck.",
                r.x,
                y,
                r.w,
                14,
              ) + 12;
            ui.button(
              "show-line",
              "Show the gap",
              { ...r, y, w: 150, h: 36 },
              () => {},
            );
            y += 44;
          } else if (tab === "crew") {
            y += reading(
              ui,
              { ...r, y },
              "Mara Voss",
              0.92,
              "At the helm",
              colors.success,
            );
            y += reading(
              ui,
              { ...r, y },
              "Ilen Tarrow",
              0.55,
              "Repairing",
              colors.warning,
            );
          } else
            for (const line of [
              "08:41 Docked at Orion Crest",
              "08:36 Shields lowered",
              "08:12 Port plate breached",
            ]) {
              ui.text(line, r.x, y, 14, colors.textSecondary, r.w);
              y += 26;
            }
          return y - r.y;
        },
      },
      {
        id: "maker",
        title: "Fabricator",
        icon: "repair",
        rect: sizes.maker,
        minimumWidth: 280,
        busy: 0.46,
        status: { tone: "primary", label: "46%" },
        headerActions: [
          {
            id: "maker-help",
            label: "What this machine makes",
            icon: "info",
            onActivate: () =>
              void toasts.push({
                title: "Makes plates, nozzles and fuel lines",
              }),
          },
        ],
        draw: ({ content: r }) => {
          let y = r.y + 2;
          ui.text("Thruster nozzle", r.x, y, 18, colors.text, r.w - 90);
          tag(ui, "Batch 2 / 4", r.x + r.w, y + 11, colors.primary);
          y += 34;
          y += reading(ui, { ...r, y }, "This part", 0.46, "1 min 12 s left");
          y += 6;
          rule(ui, r.x, y, r.w);
          y += 12;
          for (const [item, have] of [
            ["Titanium plate", "8 / 8"],
            ["Coolant flask", "1 / 2"],
          ]) {
            ui.text(item, r.x, y, 14, colors.textSecondary, r.w - 70);
            textRight(
              ui,
              have,
              r.x + r.w,
              y,
              14,
              have.startsWith("1") ? colors.warning : colors.success,
            );
            y += 24;
          }
          return y - r.y;
        },
      },
      {
        id: "cargo",
        title: "Cargo hold",
        icon: "cargo",
        rect: sizes.cargo,
        minimumWidth: 260,
        headerAction: {
          id: "cargo-sort",
          label: "Sort",
          onActivate: () => (sorted = !sorted),
        },
        draw: ({ content: r }) => {
          let y = r.y;
          y += reading(ui, { ...r, y }, "Used", 412 / 600, "412 / 600 kg");
          const rows = sorted
            ? [...plates.manifest].sort((a, b) => a[0].localeCompare(b[0]))
            : plates.manifest;
          for (const [item, amount, note] of rows)
            y += inventoryRow(ui, { ...r, y }, item, amount, note);
          return y - r.y;
        },
      },
      {
        id: "notes",
        title: "Refit notes",
        icon: "info",
        rect: sizes.notes,
        unsaved: notes && "The refit notes have changes that are not saved.",
        draw: ({ content: r }) => {
          const used = prose(
            ui,
            "Move the fuel tank one tile aft, then check that the engine room door still opens. The turret needs its own power line.",
            r.x,
            r.y,
            r.w,
            14,
          );
          ui.button(
            "save-notes",
            notes ? "Save notes" : "Saved",
            { x: r.x, y: r.y + used + 14, w: 130, h: 36 },
            () => (notes = false),
            { disabled: !notes },
          );
          return used + 56;
        },
      },
      {
        id: "camera",
        title: "Aft camera",
        icon: "scan",
        rect: sizes.camera,
        pip: { w: 250, h: 176 },
        draw: ({ viewport: r }) => {
          drawShip(ui, r, { tone: colors.success });
          return 0;
        },
      },
    ];
    return ({ viewport, reducedMotion }) => {
      ui.reducedMotion = () => reducedMotion;
      const small = viewport.w < 560;
      const closed = names.filter((n) => !manager.isOpen(n));
      const dockH = dockSize(ui);
      const list = specs();
      if (!ready)
        for (const id of ["notes", "maker", "cargo", "systems", "camera"])
          open(id);
      const work = {
        x: viewport.x,
        y: viewport.y + 46,
        w: viewport.w,
        h: viewport.h - 46 - dockH - 6,
      };
      ui.panels.push(work);
      drawToolbar(
        ui,
        "desk",
        { x: viewport.x, y: viewport.y, w: viewport.w, h: 40 },
        [
          {
            kind: "menu",
            id: "open",
            label: "Open window",
            text: true,
            icon: "plus",
            disabledReason: closed.length ? undefined : "Every window is open",
            entries: closed.map((id) => ({
              id,
              label: list.find((s) => s.id === id)!.title,
              action: () => open(id),
            })),
          },
          { kind: "space", id: "gap" },
          ...(small
            ? []
            : (
                [
                  ["cascade", "Cascade", "restore"],
                  ["columns", "Side by side", "sidebar"],
                  ["grid", "Grid", "tile"],
                  ["focus", "One large", "maximise"],
                ] as const
              ).map(([id, label, icon]) => ({
                id,
                label,
                icon,
                text: true,
                action: () => place.arrange(id),
              }))),
        ],
      );
      manager.draw(list, { bounds: work });
      if (!ready) {
        ready = true;
        place.snap("maker", "top-right");
        place.snap("systems", "top-left");
        place.snap("cargo", "bottom-left");
        if (!small) place.pin("camera", true);
        place.minimise("notes");
        manager.focus("systems");
        ui.invalidate();
      }
      const items = place.items();
      drawDock(
        ui,
        "dock",
        {
          x: viewport.x,
          y: viewport.y + viewport.h - dockH,
          w: viewport.w,
          h: dockH,
        },
        {
          items,
          activate: place.activate,
          menu: place.menu,
          switcher: () => switcher.open(),
        },
      );
      switcher.draw({
        items,
        choose: manager.focus,
        close: manager.close,
        rect: (id) => manager.stack.get(id)?.rect,
      });
      toasts.draw();
      return viewport.h;
    };
  },
};

/** A full page for ship work: menu bar, tools, sidebar and dockable panes. */
const workspace: KitPage = {
  id: "workspace",
  title: "Ship systems workspace",
  create(ui) {
    const sidebar = createSidebar(ui, "ws-nav");
    const drawer = createSectionDrawer(ui, "ws-drawer");
    const panes = createPaneLayout(ui, "ws");
    const settings = createSettings(ui, "ws-settings");
    const toasts = createToasts(ui, "ws-toasts");
    const palette = createCommandPalette(ui, "ws-palette");
    let page = "power",
      collapsed = false,
      mode = "select",
      live = true;
    let layout: PaneNode = {
      id: "root",
      split: "row",
      sizes: [0.66, 0.34],
      children: [
        {
          id: "main",
          split: "column",
          sizes: [0.7, 0.3],
          children: [
            { id: "plan", panels: ["plan", "circuit"], active: "plan" },
            { id: "low", panels: ["problems", "log"], active: "problems" },
          ],
        },
        { id: "right", panels: ["readings", "crew"], active: "readings" },
      ],
    };
    const sections: readonly NavSection[] = [
      {
        title: "Systems",
        items: [
          { id: "power", label: "Power", icon: "bolt", count: 5 },
          { id: "engines", label: "Engines", icon: "flame", marker: "error" },
          { id: "shields", label: "Shields", icon: "shield" },
          { id: "life", label: "Life support", icon: "oxygen" },
          { id: "weapons", label: "Weapons", icon: "guns" },
        ],
      },
      {
        title: "Ship",
        items: [
          { id: "cargo", label: "Cargo hold", icon: "cargo" },
          { id: "crew", label: "Crew", icon: "heart", count: 2 },
        ],
      },
    ];
    const done = (title: string) => () => void toasts.push({ title });
    const file: readonly MenuEntry[] = [
      {
        id: "save",
        label: "Save layout",
        shortcut: "mod+s",
        action: done("Layout saved"),
      },
      {
        id: "settings",
        label: "Settings…",
        icon: "gear",
        shortcut: "mod+,",
        action: settings.open,
      },
      { kind: "separator", id: "line" },
      {
        id: "undock",
        label: "Undock",
        icon: "ship",
        disabledReason: "Aft thruster has no fuel",
        action: () => {},
      },
    ];
    const commands = sections.flatMap((s) =>
      s.items.map((i) => ({
        id: i.id,
        label: `Go to ${i.label}`,
        icon: i.icon,
        group: s.title,
        run: () => (page = i.id),
      })),
    );
    return ({ viewport: v, reducedMotion }) => {
      ui.reducedMotion = () => reducedMotion;
      const small = v.w < 560;
      let y = v.y;
      const menus = [
        { id: "ship", label: "Ship", entries: file },
        {
          id: "view",
          label: "View",
          entries: [
            {
              kind: "check",
              id: "side",
              label: "Sidebar names",
              checked: !collapsed,
              change: (on: boolean) => (collapsed = !on),
            },
            {
              kind: "check",
              id: "live",
              label: "Live readings",
              checked: live,
              change: (on: boolean) => (live = on),
            },
          ] as MenuEntry[],
        },
        {
          id: "help",
          label: "Help",
          entries: [
            {
              id: "find",
              label: "Search commands",
              shortcut: "mod+k",
              action: palette.open,
            },
          ] as MenuEntry[],
        },
      ];
      if (small) {
        ui.button(
          "ws-open",
          "Systems",
          { x: v.x, y, w: 110, h: 40 },
          drawer.open,
        );
        drawMenuButton(
          ui,
          "ws-more",
          "Ship",
          { x: v.x + 118, y, w: 100, h: 40 },
          file,
        );
        y += 48;
      } else {
        drawMenubar(ui, "ws-menu", { x: v.x, y, w: v.w - 180, h: 34 }, menus);
        textRight(
          ui,
          live ? "Live from the Wren" : "Paused",
          v.x + v.w,
          y + 9,
          13,
          live ? colors.success : colors.textMuted,
        );
        y += 40;
        drawToolbar(
          ui,
          "ws-tools",
          { x: v.x, y, w: v.w, h: 44 },
          [
            {
              kind: "group",
              id: "mode",
              label: "Mode",
              value: mode,
              change: (m) => (mode = m),
              items: [
                { id: "select", label: "Select", icon: "crosshair" },
                { id: "route", label: "Lay cable", icon: "bolt" },
                { id: "repair", label: "Repair", icon: "repair" },
              ],
            },
            { kind: "separator", id: "a" },
            {
              kind: "toggle",
              id: "live",
              label: "Live readings",
              icon: live ? "pause" : "play",
              active: live,
              change: (on) => (live = on),
            },
            {
              id: "balance",
              label: "Balance power",
              text: true,
              icon: "bolt",
              action: done("Power balanced"),
            },
            { kind: "space", id: "gap" },
            {
              id: "find",
              label: "Search commands",
              icon: "search",
              shortcut: "mod+k",
              action: palette.open,
            },
            {
              id: "settings",
              label: "Settings",
              icon: "gear",
              action: settings.open,
            },
          ],
          { frame: true },
        );
        y += 52;
      }
      const body = { x: v.x, y, w: v.w, h: v.y + v.h - y };
      const left = small
        ? 0
        : sidebar.draw(body, {
            title: "Wren",
            icon: "ship",
            sections,
            value: page,
            change: (id) => (page = id),
            collapsed,
            collapse: (on) => (collapsed = on),
          }) + 10;
      const name = sections
        .flatMap((s) => s.items)
        .find((i) => i.id === page)!.label;
      panes.draw(
        { ...body, x: body.x + left, w: body.w - left },
        {
          layout,
          change: (next) => (layout = next),
          collapseBelow: 520,
          panels: {
            plan: {
              title: "Deck plan",
              icon: "ship",
              closable: false,
              draw: (r) => drawShip(ui, r),
            },
            circuit: {
              title: "Circuit",
              icon: "bolt",
              draw: (r) =>
                drawShip(ui, r, { grid: false, tone: colors.warning }),
            },
            problems: {
              title: "Problems",
              icon: "warning",
              marker: "error",
              draw: (r) => {
                const rows = [
                  ["Aft thruster", "No fuel line", colors.danger],
                  ["Turret", "No power", colors.danger],
                  ["Shield battery", "Charging slowly", colors.warning],
                ] as const;
                rows.forEach(([part, text, color], i) => {
                  const at = r.y + 10 + i * 30;
                  if (at + 24 > r.y + r.h) return;
                  ui.text(part, r.x + 12, at, 14, colors.text, r.w * 0.4);
                  ui.text(
                    text,
                    r.x + 12 + r.w * 0.42,
                    at,
                    14,
                    color,
                    r.w * 0.55,
                  );
                  rule(ui, r.x + 12, at + 24, r.w - 24);
                });
              },
            },
            log: {
              title: "Log",
              draw: (r) =>
                ui.text(
                  "08:41 Docked at Orion Crest",
                  r.x + 12,
                  r.y + 12,
                  14,
                  colors.textSecondary,
                  r.w - 24,
                ),
            },
            readings: {
              title: `${name} readings`,
              draw: (r) => {
                let at = r.y + 14;
                for (const [label, value, text, color] of power) {
                  if (at + 40 > r.y + r.h) break;
                  at += reading(
                    ui,
                    { x: r.x + 14, y: at, w: r.w - 28, h: 40 },
                    label,
                    value,
                    text,
                    color,
                  );
                }
              },
            },
            crew: {
              title: "Crew",
              draw: (r) =>
                void reading(
                  ui,
                  { x: r.x + 14, y: r.y + 14, w: r.w - 28, h: 40 },
                  "Mara Voss",
                  0.92,
                  "At the helm",
                  colors.success,
                ),
            },
          },
        },
      );
      drawer.draw({
        title: "Wren",
        icon: "ship",
        sections,
        value: page,
        change: (id) => (page = id),
      });
      settings.draw();
      palette.draw({ commands });
      toasts.draw();
      return v.h;
    };
  },
};

export const desktopPages: readonly KitPage[] = [desktop, workspace];
