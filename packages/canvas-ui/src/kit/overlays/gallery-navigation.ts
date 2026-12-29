import { drawSpecimens, type KitPage } from "../gallery-page";
import { fighter, inventoryRow, plates } from "./gallery-data";
import { drawButton } from "../display/button";
import { drawSettingList } from "../forms/setting-list";
import { drawSectionTitle } from "./dialog";
import { drawEdgeSheet } from "./edge-sheet";
import { createPaneLayout, drawSplitPane, type PaneNode } from "./panes";
import { colors, meter, plate, prose, textRight } from "./parts";
import { createSectionDrawer, createSidebar } from "./sidebar";
import {
  drawBottomTabBar,
  drawTabs,
  drawVerticalTabs,
  type NavItem,
  type NavSection,
} from "./tabs";
import {
  drawBreadcrumb,
  drawPager,
  drawToolbar,
  drawWizardSteps,
  type WizardStep,
} from "./toolbar";

const systems: readonly NavItem[] = [
  { id: "overview", label: "Overview", icon: "ship" },
  { id: "power", label: "Power", icon: "bolt", count: 3 },
  { id: "engines", label: "Engines", icon: "flame", marker: "error" },
  {
    id: "weapons",
    label: "Weapons",
    icon: "guns",
    disabledReason: "Fit a turret first",
  },
  { id: "cargo", label: "Cargo hold", icon: "cargo", count: 128 },
  { id: "crew", label: "Crew", icon: "heart" },
  { id: "life", label: "Life support", icon: "oxygen" },
  { id: "log", label: "Flight log", icon: "clock" },
];

const tabs: KitPage = {
  id: "tabs",
  title: "Tabs",
  create(ui) {
    let value = "power",
      pill = "all",
      side = "power",
      bottom = "ship",
      open = ["Wren", "Hauler mk2", "Untitled 3"],
      sheet = "Wren";
    return ({ area, reducedMotion }) => {
      ui.reducedMotion = () => reducedMotion;
      const sections: readonly NavSection[] = [
        { title: "Ship", items: systems.slice(0, 5) },
        { title: "People", items: systems.slice(5) },
      ];
      return drawSpecimens(
        ui,
        area,
        [
          {
            label: "Underline, with counts and states",
            height: 44,
            wide: true,
            draw: (r) =>
              drawTabs(
                ui,
                "sys",
                { ...r, h: 38 },
                { items: systems, value, change: (v) => (value = v) },
              ),
          },
          {
            label: "Too little room: the rest move into a menu",
            height: 44,
            draw: (r) =>
              drawTabs(
                ui,
                "sys-small",
                { ...r, w: Math.min(r.w, 330), h: 38 },
                { items: systems, value, change: (v) => (value = v) },
              ),
          },
          {
            label: "Pills",
            height: 44,
            draw: (r) =>
              drawTabs(
                ui,
                "filter",
                { ...r, h: 34 },
                {
                  variant: "pill",
                  items: [
                    { id: "all", label: "All" },
                    { id: "ships", label: "Ships", count: 4 },
                    { id: "stations", label: "Stations", count: 1 },
                  ],
                  value: pill,
                  change: (v) => (pill = v),
                },
              ),
          },
          {
            label: "Closable, with a new tab button",
            height: 44,
            wide: true,
            draw: (r) =>
              drawTabs(
                ui,
                "plans",
                { ...r, h: 38 },
                {
                  items: open.map((n) => ({
                    id: n,
                    label: n,
                    marker: n.startsWith("Untitled") ? "unsaved" : undefined,
                  })),
                  value: sheet,
                  change: (v) => (sheet = v),
                  close: (id) => {
                    const at = open.indexOf(id);
                    open = open.filter((n) => n !== id);
                    if (sheet === id)
                      sheet = open[Math.min(at, open.length - 1)] ?? "";
                  },
                  add: () => {
                    let n = 1;
                    while (open.includes(`Untitled ${n}`)) n++;
                    open = [...open, (sheet = `Untitled ${n}`)];
                  },
                },
              ),
          },
          {
            label: "Vertical",
            height: 384,
            draw: (r) => {
              drawVerticalTabs(
                ui,
                "side",
                { ...r, w: Math.min(230, r.w), h: 380 },
                { sections, value: side, change: (v) => (side = v) },
              );
            },
          },
          {
            label: "Vertical, icons only",
            height: 350,
            draw: (r) => {
              drawVerticalTabs(
                ui,
                "rail",
                { ...r, w: 48, h: 346 },
                {
                  sections,
                  value: side,
                  collapsed: true,
                  change: (v) => (side = v),
                },
              );
            },
          },
          {
            label: "Bottom bar for phones",
            height: 72,
            draw: (r) =>
              drawBottomTabBar(
                ui,
                "phone",
                { ...r, w: Math.min(r.w, 400), h: 64 },
                {
                  items: [
                    { id: "ship", label: "Ship", icon: "ship" },
                    { id: "map", label: "Map", icon: "heading" },
                    { id: "bag", label: "Cargo", icon: "cargo", count: 5 },
                    {
                      id: "crew",
                      label: "Crew",
                      icon: "heart",
                      marker: "error",
                    },
                  ],
                  value: bottom,
                  change: (v) => (bottom = v),
                },
              ),
          },
        ],
        300,
      );
    };
  },
};

const bars: KitPage = {
  id: "bars",
  title: "Toolbars, paths and steps",
  create(ui) {
    let tool = "wall",
      snap = true,
      page = 6,
      place = "panel",
      step = "weapons",
      last = "";
    const crumbs = [
      { id: "home", label: "Fleet", icon: "home" as const },
      {
        id: "wren",
        label: "Wren",
        siblings: [
          { id: "wren", label: "Wren" },
          { id: "hauler", label: "Hauler mk2" },
        ],
      },
      { id: "deck", label: "Main deck" },
      { id: "room", label: "Engine room" },
      { id: "panel", label: "Power panel" },
    ];
    const steps: readonly WizardStep[] = [
      { id: "hull", label: "Hull", detail: "Light scout" },
      {
        id: "engines",
        label: "Engines",
        detail: "No fuel line",
        status: "error",
      },
      { id: "weapons", label: "Weapons", detail: "Choose up to two" },
      { id: "paint", label: "Paint" },
      { id: "review", label: "Review" },
    ];
    const said = (text: string) => () => (last = text);
    return ({ area, reducedMotion }) => {
      ui.reducedMotion = () => reducedMotion;
      const tools = (width: number, id: string) => ({
        label: width ? "The same toolbar in 300 pixels" : "Toolbar",
        height: 52,
        wide: !width,
        draw: (r: { x: number; y: number; w: number; h: number }) => {
          drawToolbar(
            ui,
            id,
            { ...r, w: width ? Math.min(width, r.w) : r.w, h: 44 },
            [
              {
                id: "undo",
                label: "Undo",
                icon: "undo",
                shortcut: "mod+z",
                action: said("Undone"),
                priority: 5,
              },
              {
                id: "redo",
                label: "Redo",
                icon: "rotate",
                disabledReason: "Nothing to redo",
                action: () => {},
              },
              { kind: "separator", id: "a" },
              {
                kind: "group",
                id: "tool",
                label: "Tool",
                value: tool,
                change: (v) => (tool = v),
                priority: 9,
                items: [
                  { id: "wall", label: "Wall", icon: "grid" },
                  { id: "door", label: "Door", icon: "external" },
                  { id: "pipe", label: "Pipe", icon: "bolt" },
                ],
              },
              { kind: "separator", id: "b" },
              {
                kind: "toggle",
                id: "snap",
                label: "Snap to grid",
                icon: "tile",
                active: snap,
                change: (v) => (snap = v),
              },
              {
                kind: "menu",
                id: "view",
                label: "View",
                text: true,
                entries: [
                  { id: "top", label: "Top down", action: said("Top view") },
                  {
                    id: "side",
                    label: "From the side",
                    action: said("Side view"),
                  },
                ],
              },
              { kind: "space", id: "gap" },
              {
                id: "delete",
                label: "Delete part",
                icon: "close",
                danger: true,
                action: said("Deleted"),
              },
              {
                id: "publish",
                label: "Publish",
                text: true,
                icon: "external",
                action: said("Published"),
                priority: 8,
              },
            ],
            { frame: true },
          );
        },
      });
      return drawSpecimens(
        ui,
        area,
        [
          tools(0, "build"),
          tools(300, "build-small"),
          {
            label: "Last action",
            height: 52,
            draw: (r) =>
              ui.text(last || "None yet", r.x, r.y + 12, 15, colors.text, r.w),
          },
          {
            label: "Path",
            height: 40,
            wide: true,
            draw: (r) =>
              drawBreadcrumb(
                ui,
                "path",
                { ...r, h: 34 },
                crumbs.slice(0, crumbs.findIndex((c) => c.id === place) + 1),
                (v) => (place = crumbs.some((c) => c.id === v) ? v : place),
              ),
          },
          {
            label: "Path in a narrow space",
            height: 40,
            draw: (r) =>
              drawBreadcrumb(
                ui,
                "path-small",
                { ...r, w: Math.min(r.w, 260), h: 34 },
                crumbs,
                () => {},
              ),
          },
          {
            label: "Pages",
            height: 44,
            wide: true,
            draw: (r) =>
              drawPager(
                ui,
                "pages",
                { ...r, h: 36 },
                {
                  page,
                  pages: 18,
                  change: (v) => (page = v),
                  summary: "214 contacts",
                },
              ),
          },
          {
            label: "Pages in a narrow space",
            height: 44,
            draw: (r) =>
              drawPager(
                ui,
                "pages-small",
                { ...r, w: Math.min(260, r.w), h: 36 },
                { page, pages: 18, change: (v) => (page = v) },
              ),
          },
          {
            label: "Steps",
            height: 78,
            wide: true,
            draw: (r) =>
              drawWizardSteps(
                ui,
                "refit",
                { ...r, h: 70 },
                { steps, value: step, change: (v) => (step = v) },
              ),
          },
          {
            label: "Steps, vertical",
            height: 290,
            draw: (r) =>
              drawWizardSteps(
                ui,
                "refit-side",
                { ...r, h: 280 },
                {
                  steps,
                  value: step,
                  change: (v) => (step = v),
                  vertical: true,
                },
              ),
          },
        ],
        300,
      );
    };
  },
};

const layouts: KitPage = {
  id: "layouts",
  title: "Sidebars and panes",
  create(ui) {
    const sidebar = createSidebar(ui, "nav");
    const drawer = createSectionDrawer(ui, "nav-drawer");
    const panes = createPaneLayout(ui, "yard");
    let collapsed = false,
      value = "power",
      ratio = 0.4;
    let layout: PaneNode = {
      id: "root",
      split: "row",
      sizes: [0.24, 0.5, 0.26],
      children: [
        { id: "left", panels: ["parts", "layers"], active: "parts" },
        {
          id: "middle",
          split: "column",
          sizes: [0.7, 0.3],
          children: [
            { id: "plan", panels: ["plan"], active: "plan" },
            { id: "low", panels: ["problems", "log"], active: "problems" },
          ],
        },
        { id: "right", panels: ["details"], active: "details" },
      ],
    };
    const sections: readonly NavSection[] = [
      { title: "Ship", items: systems.slice(0, 5) },
      { title: "People", items: systems.slice(5) },
    ];
    const list = (r: { x: number; y: number; w: number; h: number }) => {
      let y = r.y + 4;
      for (const [item, amount, note] of plates.manifest) {
        if (y + 36 > r.y + r.h) break;
        y += inventoryRow(
          ui,
          { x: r.x + 10, y, w: r.w - 20, h: 36 },
          item,
          amount,
          note,
        );
      }
    };
    return ({ area, reducedMotion }) => {
      ui.reducedMotion = () => reducedMotion;
      const small = area.w < 560;
      const h = drawSpecimens(ui, area, [
        {
          label: small ? "On a phone the sidebar is a drawer" : "Sidebar",
          height: small ? 40 : 400,
          wide: true,
          draw: (r) => {
            if (small)
              return ui.button(
                "open-nav",
                "Ship systems",
                { ...r, w: 160, h: 40 },
                drawer.open,
              );
            const box = { ...r, h: 392 };
            plate(ui, box, { outline: true });
            const w = sidebar.draw(box, {
              title: "Wren",
              icon: "ship",
              sections,
              value,
              change: (v) => (value = v),
              collapsed,
              collapse: (v) => (collapsed = v),
              footer: {
                height: 44,
                draw: (f, slim) => {
                  ui.text(
                    slim ? "MV" : "Mara Voss",
                    f.x + 6,
                    f.y + 6,
                    14,
                    colors.text,
                    f.w - 8,
                  );
                  if (!slim)
                    ui.text(
                      "Captain",
                      f.x + 6,
                      f.y + 24,
                      12,
                      colors.textMuted,
                      f.w - 8,
                    );
                },
              },
            });
            const body = {
              x: box.x + w + 20,
              y: box.y + 18,
              w: box.w - w - 40,
              h: box.h - 36,
            };
            const item = systems.find((s) => s.id === value)!;
            drawSectionTitle(ui, item.label, { ...body, h: 22 });
            prose(
              ui,
              "The page fills the space the sidebar leaves.",
              body.x,
              body.y + 40,
              body.w,
              14,
              colors.textSecondary,
            );
          },
        },
        {
          label:
            "Split pane. Drag the bar, use the arrow keys, or press twice to reset",
          height: 220,
          wide: true,
          draw: (r) => {
            const box = { ...r, h: 212 };
            const { first, second } = drawSplitPane(ui, "split", box, {
              ratio,
              initial: 0.4,
              change: (v) => (ratio = v),
              minimum: [120, 130],
              label: "Resize the hold list",
            });
            plate(ui, first, { outline: true });
            plate(ui, second, { outline: true });
            list(first);
            fighter[0].media.draw!(
              ui,
              {
                x: second.x + 8,
                y: second.y + 8,
                w: second.w - 16,
                h: second.h - 16,
              },
              {
                status: "ready",
                disabled: false,
                tone: colors.primary,
                reducedMotion,
              },
            );
          },
        },
        {
          label: "Panes. Drag a tab to another edge to move it",
          height: 500,
          wide: true,
          draw: (r) =>
            panes.draw(
              { ...r, h: 490 },
              {
                layout,
                change: (v) => (layout = v),
                collapseBelow: 560,
                panels: {
                  parts: { title: "Parts", icon: "grid", draw: list },
                  layers: {
                    title: "Layers",
                    draw: (b) =>
                      ui.text(
                        "Main deck",
                        b.x + 10,
                        b.y + 10,
                        15,
                        colors.text,
                        b.w - 20,
                      ),
                  },
                  plan: {
                    title: "Plan",
                    icon: "ship",
                    marker: "unsaved",
                    closable: false,
                    draw: (b) =>
                      fighter[0].media.draw!(ui, b, {
                        status: "ready",
                        disabled: false,
                        tone: colors.primary,
                        reducedMotion,
                      }),
                  },
                  problems: {
                    title: "Problems",
                    icon: "warning",
                    marker: "error",
                    draw: (b) => {
                      ui.text(
                        "Aft thruster has no fuel line",
                        b.x + 12,
                        b.y + 10,
                        14,
                        colors.danger,
                        b.w - 24,
                      );
                      ui.text(
                        "Turret has no power",
                        b.x + 12,
                        b.y + 34,
                        14,
                        colors.warning,
                        b.w - 24,
                      );
                    },
                  },
                  log: {
                    title: "Log",
                    draw: (b) =>
                      ui.text(
                        "Placed wall at 4, 12",
                        b.x + 12,
                        b.y + 10,
                        14,
                        colors.textSecondary,
                        b.w - 24,
                      ),
                  },
                  details: {
                    title: "Details",
                    icon: "info",
                    draw: (b) => {
                      const rows = [
                        ["Mass", 0.62, "14.2 t"],
                        ["Power", 0.84, "33.6 MW"],
                        ["Crew", 0.66, "2 / 3"],
                      ] as const;
                      rows.forEach(([label, v, text], i) => {
                        const y = b.y + 12 + i * 44;
                        ui.text(
                          label,
                          b.x + 12,
                          y,
                          14,
                          colors.textSecondary,
                          b.w / 2,
                        );
                        textRight(ui, text, b.x + b.w - 12, y, 14, colors.text);
                        meter(
                          ui,
                          { x: b.x + 12, y: y + 22, w: b.w - 24, h: 5 },
                          v,
                          i === 1 ? colors.warning : colors.primary,
                        );
                      });
                    },
                  },
                },
              },
            ),
        },
      ]);
      drawer.draw({
        title: "Wren",
        icon: "ship",
        sections,
        value,
        change: (v) => (value = v),
      });
      return h;
    };
  },
};

/** The page at the right edge of the picture, with every kind of row a page of settings has. */
const edge: KitPage = {
  id: "edge-sheet",
  title: "Edge sheet and settings",
  create(ui) {
    let page = "display",
      open = true,
      light = 100,
      size = "1",
      labels = true;
    const again = () => {
      light = 100;
      size = "1";
      labels = true;
    };
    return ({ area }) => {
      const r = { ...area, h: 560 };
      if (!open) {
        const w = Math.min(200, r.w);
        drawButton(
          ui,
          "edge-open",
          "Open the sheet",
          { ...r, w, h: 38 },
          () => {
            open = true;
          },
        );
        return r.h;
      }
      const sheet = drawEdgeSheet(
        ui,
        "edge",
        {
          title: "Settings",
          close: () => (open = false),
          footer: true,
          tabs: {
            items: [
              { id: "display", label: "Display" },
              { id: "own", label: "Own mix" },
            ],
            value: page,
            change: (id) => (page = id),
          },
        },
        r,
      );
      drawSettingList(ui, sheet.page, [
        { kind: "head", label: "Picture" },
        {
          ...{ kind: "slider", id: "edge-light", label: "Brightness" },
          ...{ value: light, min: 50, max: 150 },
          reset: light === 100 ? undefined : () => (light = 100),
          change: (v: number) => (light = v),
        },
        {
          ...{ kind: "choice", id: "edge-size", label: "Interface size" },
          note: page === "own" ? "Own mix." : undefined,
          value: page === "own" ? "" : size,
          options: ["1", "1.25", "1.5"].map((value) => ({
            ...{ value, label: Number(value) * 100 + "%" },
          })),
          change: (v: string) => (size = v),
        },
        {
          ...{ kind: "switch", id: "edge-labels", label: "Loot labels" },
          ...{ note: "Names over things on the floor.", on: labels },
          change: (on: boolean) => (labels = on),
        },
        {
          ...{ kind: "switch", id: "edge-glow", label: "Glow", on: false },
          ...{ blocked: "Not available on this device.", change: () => {} },
        },
        { kind: "head", label: "Quality" },
        {
          ...{ kind: "press", id: "edge-find", label: "Not sure?" },
          ...{ note: "A short test picks one.", text: "Find the best" },
          run: again,
        },
      ]);
      drawButton(ui, "edge-reset", "Reset", { ...sheet.footer, w: 160 }, again);
      return r.h;
    };
  },
};

export const navigationPages: readonly KitPage[] = [tabs, bars, layouts, edge];
