/**
 * Interactive component gallery specimen exercising the reusable window manager,
 * modal dialogs, and compact context menus across desktop and touch viewports.
 * Local sample state only; never mutates live game state.
 */
import type { ItemAction } from "./item-actions";
import { grid, type Rect } from "./layout";
import { createMachineDemo } from "./machines/gallery";
import { machineWindowSize } from "./machines/machine-window";
import { type CanvasUI, palette } from "./toolkit";
import { createWindowManager, type ManagedWindowSpec } from "./window-manager";

interface SampleCargo {
  readonly id: string;
  readonly name: string;
  readonly quantity: number;
  readonly detail: string;
  pinned: boolean;
  locked?: boolean;
}

const initialCargo = (): SampleCargo[] => [
  {
    id: "iron-ore",
    name: "Iron ore",
    quantity: 24,
    detail: "Smelter feedstock · 1 × 1",
    pinned: true,
  },
  {
    id: "nickel-ore",
    name: "Nickel ore",
    quantity: 15,
    detail: "Alloy feedstock · 1 × 1",
    pinned: false,
  },
  {
    id: "scanner",
    name: "Survey scanner",
    quantity: 1,
    detail: "Handheld tool · 1 × 2",
    pinned: false,
  },
  {
    id: "power-cell",
    name: "Power cell",
    quantity: 4,
    detail: "Reserve charge · 1 × 2",
    pinned: false,
    locked: true,
  },
  {
    id: "medkit",
    name: "Medkit",
    quantity: 2,
    detail: "Crew supply · 1 × 1",
    pinned: false,
  },
  {
    id: "raw-scrap",
    name: "Raw scrap",
    quantity: 11,
    detail: "Recycler input · 1 × 1",
    pinned: false,
  },
];

export function createWindowGallery(ui: CanvasUI) {
  let cargo = initialCargo();
  let smelter = createMachineDemo(ui, "small-smelter");
  let forceTouch = false;
  let revision = 0;
  let note =
    "Drag windows, right-click or use Actions for menus, and Esc to dismiss overlays.";

  const manager = createWindowManager(ui, {
    isolated: true,
    onFocusChange: (id) => {
      if (id === "wm-smelter") note = "Focused Small smelter.";
      else if (id === "wm-cargo") note = "Focused Cargo manifest.";
    },
  });

  const smelterRect: Rect = {
    x: 0,
    y: 0,
    ...machineWindowSize(smelter.bench.view(), Infinity, Infinity),
  };
  const cargoRect: Rect = { x: 0, y: 0, w: 320, h: 356 };

  const openDefaults = () => {
    manager.open("wm-smelter", smelterRect, 240);
    manager.open("wm-cargo", cargoRect, 240);
  };
  openDefaults();

  const bump = (message: string) => {
    revision++;
    note = message;
    ui.invalidate();
  };

  const reset = () => {
    manager.closeContextMenu();
    ui.closeDialog?.("invalidated");
    cargo = initialCargo();
    smelter = createMachineDemo(ui, "small-smelter");
    for (const win of [...manager.windows]) manager.close(win.id, true);
    openDefaults();
    bump("Reset sample windows and manifest.");
  };

  const confirmJettison = (item: SampleCargo, returnFocus?: string) => {
    manager.openDialog({
      id: `jettison-${item.id}`,
      title: `Jettison ${item.name}?`,
      message: `Remove ${item.quantity} × ${item.name} from the sample Cargo manifest. This example affects local gallery state only.`,
      tone: "danger",
      acceptLabel: "Jettison",
      cancelLabel: "Cancel",
      returnFocus,
      onAccept: () => {
        cargo = cargo.filter((entry) => entry.id !== item.id);
        bump(`Jettisoned ${item.name} from sample manifest.`);
      },
      onCancel: () => {
        note = `Kept ${item.name}.`;
        ui.invalidate();
      },
    });
  };

  const inspectItem = (item: SampleCargo, returnFocus?: string) => {
    manager.openDialog({
      id: `inspect-${item.id}`,
      title: item.name,
      message: `${item.detail}. Quantity: ${item.quantity}.${item.locked ? " Locked in manifest." : ""}`,
      tone: "primary",
      cancelLabel: "Close",
      dismissOnBackdrop: true,
      returnFocus,
      onCancel: () => {
        note = `Closed ${item.name} details.`;
        ui.invalidate();
      },
    });
  };

  const cargoMenuEntries = (
    itemId: string,
    triggerId: string,
  ): ItemAction[] | undefined => {
    const item = cargo.find((entry) => entry.id === itemId);
    if (!item) return undefined;
    return [
      {
        id: `wm-menu-inspect-${item.id}`,
        label: "Inspect details",
        hint: "Info",
        action: () => inspectItem(item, triggerId),
      },
      {
        id: `wm-menu-pin-${item.id}`,
        label: item.pinned ? "Pinned to top" : "Pin to top",
        checked: item.pinned,
        action: () => {
          item.pinned = !item.pinned;
          cargo.sort((a, b) => Number(b.pinned) - Number(a.pinned));
          bump(item.pinned ? `Pinned ${item.name}.` : `Unpinned ${item.name}.`);
        },
      },
      {
        id: `wm-menu-jettison-${item.id}`,
        label: "Jettison…",
        danger: true,
        disabled: !!item.locked,
        dividerBefore: true,
        action: () => confirmJettison(item, triggerId),
      },
    ];
  };

  return {
    manager,
    close() {
      manager.closeContextMenu();
      ui.closeDialog?.("invalidated");
    },
    scroll(delta: number, x?: number, y?: number) {
      return manager.scroll(delta, x, y);
    },
    draw(area: Rect) {
      const touch = forceTouch || ui.pointerType === "touch" || area.w < 540;
      const barH = touch ? 44 : 36;
      const cols = area.w < 430 ? 3 : 5;
      const rows = Math.ceil(5 / cols);
      const toolbarH = rows * barH + (rows - 1) * 6;
      const toolbarButtons = grid(
        { x: area.x, y: area.y, w: area.w, h: toolbarH },
        cols,
        5,
        6,
      );
      const barBottom = area.y + toolbarH + 8;
      const spare = cargo.find((item) => !item.locked);

      ui.button(
        "wm-toggle-smelter",
        area.w < 430 ? "Smelter" : "Small smelter",
        toolbarButtons[0],
        () => manager.toggle("wm-smelter", smelterRect, 240),
        { variant: "ghost", selected: manager.isOpen("wm-smelter") },
      );
      ui.button(
        "wm-toggle-cargo",
        area.w < 430 ? "Cargo" : "Cargo manifest",
        toolbarButtons[1],
        () => manager.toggle("wm-cargo", cargoRect, 240),
        { variant: "ghost", selected: manager.isOpen("wm-cargo") },
      );
      ui.button(
        "wm-open-dialog",
        "Dialog",
        toolbarButtons[2],
        () => confirmJettison(spare!, "wm-open-dialog"),
        { variant: "secondary", disabled: !spare },
      );
      ui.button(
        "wm-toggle-touch",
        forceTouch ? "Touch: on" : "Touch",
        toolbarButtons[3],
        () => {
          forceTouch = !forceTouch;
          note = forceTouch
            ? "Touch sizing forced for review."
            : "Automatic desktop / touch sizing.";
          ui.invalidate();
        },
        { variant: "ghost", selected: forceTouch },
      );
      ui.button("wm-reset", "Reset", toolbarButtons[4], reset, {
        variant: "ghost",
      });

      const footerH = 24;
      const workspace: Rect = {
        x: area.x,
        y: barBottom,
        w: area.w,
        h: Math.max(120, area.y + area.h - barBottom - footerH),
      };

      const specs: ManagedWindowSpec[] = [
        {
          id: "wm-smelter",
          title: "Small smelter",
          compactTitle: "Smelter",
          rect: smelterRect,
          minimumWidth: 240,
          headerAction: {
            id: "wm-smelter-actions",
            label: "Actions",
            onActivate: (anchor) =>
              manager.openContextMenu({
                id: "wm-smelter-menu",
                windowId: "wm-smelter",
                anchor,
                anchorId: "wm-smelter-actions",
                triggerId: "wm-smelter-actions",
                title: "Small smelter",
                placement: "below",
                revision: String(revision),
                entries: () => {
                  const { bench } = smelter,
                    { order, state } = bench.view();
                  return [
                    {
                      id: "wm-smelter-pause",
                      label:
                        state === "paused"
                          ? "Resume production"
                          : "Pause production",
                      disabled: !order?.active,
                      action: () => bench.actions.pause?.(state !== "paused"),
                    },
                    {
                      id: "wm-smelter-cancel",
                      label: "Stop production",
                      danger: true,
                      disabled: !order?.active,
                      dividerBefore: true,
                      action: () => bench.actions.cancel?.(),
                    },
                  ];
                },
              }),
          },
          draw: ({ content }) => smelter.draw(content),
        },
        {
          id: "wm-cargo",
          title: "Cargo manifest",
          compactTitle: "Cargo",
          rect: cargoRect,
          minimumWidth: 240,
          headerAction: {
            id: "wm-cargo-actions",
            label: "Actions",
            onActivate: (anchor) =>
              manager.openContextMenu({
                id: "wm-cargo-menu",
                windowId: "wm-cargo",
                anchor,
                anchorId: "wm-cargo-actions",
                triggerId: "wm-cargo-actions",
                title: "Cargo manifest",
                placement: "below",
                revision: String(revision),
                entries: () => [
                  {
                    id: "wm-cargo-restock",
                    label: "Restore manifest",
                    disabled: cargo.length === 6,
                    action: () => {
                      cargo = initialCargo();
                      bump("Restored sample cargo manifest.");
                    },
                  },
                  {
                    id: "wm-cargo-cycle",
                    label: "Focus Small smelter",
                    disabled: !manager.isOpen("wm-smelter"),
                    action: () => {
                      manager.focus("wm-smelter");
                    },
                  },
                ],
              }),
          },
          draw: ({ content, touch: isTouch, openContextMenu }) => {
            const rowH = isTouch ? 52 : 48;
            const gap = 6;
            const menuBtnW = isTouch ? 44 : 34;
            if (!cargo.length) {
              ui.text(
                "Manifest empty. Use Actions to restore.",
                content.x,
                content.y + 8,
                14,
                palette.muted,
                content.w,
              );
              return 40;
            }
            cargo.forEach((item, index) => {
              const rowY = content.y + index * (rowH + gap);
              const rowRect: Rect = {
                x: content.x,
                y: rowY,
                w: Math.max(1, content.w - menuBtnW - 6),
                h: rowH,
              };
              const btnId = `wm-cargo-row-${item.id}`;
              ui.listButton(
                btnId,
                `${item.pinned ? "★ " : ""}${item.name}  ×${item.quantity}`,
                item.detail,
                rowRect,
                () => inspectItem(item, btnId),
                item.pinned,
              );
              const rowHit = ui.hits.at(-1)!;
              rowHit.actionsOnActivate = true;
              rowHit.context = (event) => {
                openContextMenu({
                  id: `wm-cargo-item-menu-${item.id}`,
                  anchor: { x: event.x, y: event.y, w: 0, h: 0 },
                  triggerId: btnId,
                  title: item.name,
                  subtitle: `Qty ${item.quantity}${item.locked ? " · Locked" : ""}`,
                  revision: String(revision),
                  entries: () => cargoMenuEntries(item.id, btnId),
                });
              };
              const actionBtnId = `wm-cargo-more-${item.id}`;
              const actionRect: Rect = {
                x: content.x + content.w - menuBtnW,
                y: rowY,
                w: menuBtnW,
                h: rowH,
              };
              ui.button(
                actionBtnId,
                "⋯",
                actionRect,
                () =>
                  openContextMenu({
                    id: `wm-cargo-item-menu-${item.id}`,
                    anchor: actionRect,
                    anchorId: actionBtnId,
                    triggerId: actionBtnId,
                    title: item.name,
                    subtitle: `Qty ${item.quantity}${item.locked ? " · Locked" : ""}`,
                    revision: String(revision),
                    entries: () => cargoMenuEntries(item.id, actionBtnId),
                  }),
                {
                  variant: "ghost",
                  description: `Actions for ${item.name}`,
                },
              );
            });
            return cargo.length * (rowH + gap) + 4;
          },
        },
      ];

      if (!manager.isOpen()) {
        ui.text(
          "No sample windows open. Choose Small smelter or Cargo manifest above.",
          workspace.x + 8,
          workspace.y + 16,
          14,
          palette.muted,
          workspace.w - 16,
        );
      }

      manager.draw(specs, {
        bounds: workspace,
        touch,
        revision: String(revision),
      });

      ui.text(note, area.x, area.y + area.h - 18, 13, palette.muted, area.w);
    },
  };
}
