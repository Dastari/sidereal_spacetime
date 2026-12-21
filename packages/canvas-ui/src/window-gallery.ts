/**
 * Interactive component gallery specimen exercising the reusable window manager,
 * modal dialogs, and compact context menus across desktop and touch viewports.
 * Local sample state only; never mutates live game state.
 */
import { drawReadout } from "./glass-controls";
import type { ItemAction } from "./item-actions";
import { grid, type Rect } from "./layout";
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
  let smelterRunning = true;
  let queuedBatches = 3;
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

  const smelterRect: Rect = { x: 0, y: 0, w: 360, h: 356 };
  const cargoRect: Rect = { x: 0, y: 0, w: 380, h: 356 };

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
    smelterRunning = true;
    queuedBatches = 3;
    for (const win of [...manager.windows]) manager.close(win.id, true);
    openDefaults();
    bump("Reset sample windows and manifest.");
  };

  const confirmPurge = (returnFocus?: string) => {
    manager.openDialog({
      id: "purge-smelter",
      title: "Purge smelter queue?",
      message:
        "Clear all queued batches from the sample Small smelter. No live ship or stock is changed.",
      tone: "danger",
      acceptLabel: "Purge",
      cancelLabel: "Cancel",
      returnFocus,
      onAccept: () => {
        queuedBatches = 0;
        smelterRunning = false;
        bump("Confirmed: smelter queue purged.");
      },
      onCancel: () => {
        note = "Cancelled queue purge.";
        ui.invalidate();
      },
    });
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
        id: `wm-menu-transfer-${item.id}`,
        label: "Send to smelter",
        disabled: item.id !== "iron-ore" || !!item.locked,
        action: () => {
          queuedBatches++;
          bump(`Queued ${item.name} batch (${queuedBatches}).`);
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
        () => confirmPurge("wm-open-dialog"),
        { variant: "secondary" },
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
                entries: () => [
                  {
                    id: "wm-smelter-run",
                    label: smelterRunning ? "Set standby" : "Resume smelting",
                    checked: smelterRunning,
                    action: () => {
                      smelterRunning = !smelterRunning;
                      bump(
                        smelterRunning
                          ? "Small smelter resumed."
                          : "Small smelter on standby.",
                      );
                    },
                  },
                  {
                    id: "wm-smelter-queue",
                    label: "Queue batch",
                    hint: "+1",
                    action: () => {
                      queuedBatches++;
                      bump(`Queued batch (${queuedBatches}).`);
                    },
                  },
                  {
                    id: "wm-smelter-focus-next",
                    label: "Switch window",
                    disabled: manager.windows.length < 2,
                    action: () => {
                      manager.cycle(1);
                    },
                  },
                  {
                    id: "wm-smelter-purge",
                    label: "Purge queue…",
                    danger: true,
                    disabled: queuedBatches <= 0,
                    dividerBefore: true,
                    action: () => confirmPurge("wm-smelter-actions"),
                  },
                ],
              }),
          },
          draw: ({ content, touch: isTouch, openContextMenu }) => {
            const rowH = isTouch ? 44 : 36;
            drawReadout(
              ui,
              { x: content.x, y: content.y, w: content.w, h: 26 },
              "Status",
              smelterRunning ? "Active" : "Standby",
              smelterRunning ? palette.green : palette.gold,
            );
            drawReadout(
              ui,
              { x: content.x, y: content.y + 30, w: content.w, h: 26 },
              "Queued",
              `${queuedBatches} ${queuedBatches === 1 ? "batch" : "batches"}`,
            );
            const batchRect: Rect = {
              x: content.x,
              y: content.y + 66,
              w: content.w,
              h: rowH,
            };
            ui.button(
              "wm-smelter-batch",
              "Iron ore batch · right-click / tap",
              batchRect,
              () => {
                queuedBatches++;
                bump(`Queued iron batch (${queuedBatches}).`);
              },
              { variant: "secondary" },
            );
            const batchHit = ui.hits.at(-1)!;
            batchHit.actionsOnActivate = true;
            batchHit.context = (event) => {
              openContextMenu({
                id: "wm-batch-menu",
                anchor: { x: event.x, y: event.y, w: 0, h: 0 },
                triggerId: "wm-smelter-batch",
                title: "Iron ore batch",
                subtitle: `${queuedBatches} queued`,
                revision: String(revision),
                entries: () => [
                  {
                    id: "wm-batch-add",
                    label: "Add batch",
                    hint: "+1",
                    action: () => {
                      queuedBatches++;
                      bump(`Queued batch (${queuedBatches}).`);
                    },
                  },
                  {
                    id: "wm-batch-toggle",
                    label: smelterRunning ? "Standby" : "Resume",
                    checked: !smelterRunning,
                    action: () => {
                      smelterRunning = !smelterRunning;
                      bump(
                        smelterRunning
                          ? "Small smelter active."
                          : "Small smelter on standby.",
                      );
                    },
                  },
                  {
                    id: "wm-batch-purge",
                    label: "Purge queue…",
                    danger: true,
                    disabled: queuedBatches <= 0,
                    dividerBefore: true,
                    action: () => confirmPurge("wm-smelter-batch"),
                  },
                ],
              });
            };

            const btnY = content.y + 66 + rowH + 10;
            const halves = grid(
              { x: content.x, y: btnY, w: content.w, h: rowH },
              2,
              2,
              8,
            );
            ui.button(
              "wm-smelter-toggle",
              smelterRunning ? "Standby" : "Start",
              halves[0],
              () => {
                smelterRunning = !smelterRunning;
                bump(
                  smelterRunning
                    ? "Small smelter active."
                    : "Small smelter on standby.",
                );
              },
              { variant: smelterRunning ? "secondary" : "success" },
            );
            ui.button(
              "wm-smelter-purge-btn",
              "Purge",
              halves[1],
              () => confirmPurge("wm-smelter-purge-btn"),
              { variant: "danger", disabled: queuedBatches <= 0 },
            );
            return btnY + rowH - content.y + 12;
          },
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
