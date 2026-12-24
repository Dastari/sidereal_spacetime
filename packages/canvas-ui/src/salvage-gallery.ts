import {
  CHARACTER_CARRY_LIMIT_KG,
  inventoryDefinition,
} from "@sidereal/content/inventory";
import { SALVAGE_LIMITS } from "@sidereal/sim/salvage";
import {
  createInventoryUI,
  inventoryPlacement,
  type InventoryContainer,
  type InventoryItem,
  type InventoryState,
} from "./inventory";
import { drawButton } from "./kit/display/button";
import { drawText } from "./kit/display/text";
import type { KitPage } from "./kit/gallery-page";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";

function itemMass(item: InventoryItem) {
  return (
    (inventoryDefinition(item.definitionId)?.massKg ?? 1) * (item.quantity ?? 1)
  );
}

function firstSlot(
  state: InventoryState,
  item: InventoryItem,
  container: InventoryContainer,
) {
  for (const rotated of [false, true]) {
    for (let y = 0; y < container.height; y++) {
      for (let x = 0; x < container.width; x++) {
        if (!inventoryPlacement(state, item, container, x, y, rotated))
          return { x, y, rotated };
      }
    }
  }
  return undefined;
}

/** Interactive gallery sample of salvage looting beside personal inventory. */
export function createSalvageSample(
  ui: CanvasUI,
  kind: "ship_wreck" | "corpse",
) {
  const salvageId = kind === "ship_wreck" ? "wreck-sample" : "corpse-sample";
  const initial = (): InventoryState => {
    const items: InventoryItem[] = [
      {
        id: "own-pack",
        definitionId: "field-pack",
        containerId: "",
        equipmentSlot: "back",
        x: 0,
        y: 0,
        rotated: false,
      },
      {
        id: "own-med",
        definitionId: "medkit",
        containerId: "pack",
        equipmentSlot: "",
        x: 0,
        y: 0,
        rotated: false,
        quantity: 1,
      },
      ...(kind === "ship_wreck"
        ? ([
            {
              id: "loot-rifle",
              definitionId: "rifle",
              containerId: salvageId,
              equipmentSlot: "",
              x: 0,
              y: 0,
              rotated: false,
              quantity: 1,
            },
            {
              id: "loot-med",
              definitionId: "medkit",
              containerId: salvageId,
              equipmentSlot: "",
              x: 0,
              y: 2,
              rotated: false,
              quantity: 1,
            },
            {
              id: "loot-scanner",
              definitionId: "scanner",
              containerId: salvageId,
              equipmentSlot: "",
              x: 2,
              y: 2,
              rotated: false,
              quantity: 1,
            },
          ] as InventoryItem[])
        : ([
            {
              id: "loot-med-body",
              definitionId: "medkit",
              containerId: salvageId,
              equipmentSlot: "",
              x: 0,
              y: 0,
              rotated: false,
              quantity: 1,
            },
            {
              id: "loot-scanner-body",
              definitionId: "scanner",
              containerId: salvageId,
              equipmentSlot: "",
              x: 2,
              y: 0,
              rotated: false,
              quantity: 1,
            },
          ] as InventoryItem[])),
    ];
    const carriedMassKg = items
      .filter((i) => i.equipmentSlot || i.containerId === "pack")
      .reduce((sum, i) => sum + itemMass(i), 0);
    return {
      revision: "1",
      carriedMassKg,
      carryLimitKg: CHARACTER_CARRY_LIMIT_KG,
      hotbar: [],
      containers: [
        {
          id: "pockets",
          parentItemId: "",
          kind: "grid",
          name: "Pockets",
          width: 4,
          height: 2,
          maxMassKg: 10,
          capacityLitres: 0,
          amountLitres: 0,
          liquidType: "",
          carried: true,
        },
        {
          id: "pack",
          parentItemId: "own-pack",
          kind: "grid",
          name: "Backpack",
          width: 6,
          height: 6,
          maxMassKg: 40,
          capacityLitres: 0,
          amountLitres: 0,
          liquidType: "",
          carried: true,
        },
        {
          id: salvageId,
          parentItemId: "",
          kind: "grid",
          name: kind === "ship_wreck" ? "Wren Wreck" : "Pilot's Corpse",
          width: SALVAGE_LIMITS.gridWidth,
          height: SALVAGE_LIMITS.gridHeight,
          maxMassKg: kind === "ship_wreck" ? SALVAGE_LIMITS.maxMassKg : 500,
          capacityLitres: 0,
          amountLitres: 0,
          liquidType: "",
          placementId: `ground:${salvageId}`,
          scopedCargo: true,
          takeOnly: true,
          salvageKind: kind,
          expiresAtMs: Date.now() + (kind === "ship_wreck" ? 42 : 24) * 60_000,
          carried: false,
        },
      ],
      items,
    };
  };

  let state = initial();
  let error = "";
  let frameBounds: Rect = { x: 0, y: 0, w: 920, h: 640 };

  const recalcMass = () => {
    const carriedIds = new Set(
      state.containers.filter((c) => c.carried).map((c) => c.id),
    );
    state.carriedMassKg = state.items
      .filter((i) => i.equipmentSlot || carriedIds.has(i.containerId))
      .reduce((sum, i) => sum + itemMass(i), 0);
  };

  const bump = () => {
    state.revision = String(Number(state.revision) + 1);
    recalcMass();
    ui.invalidate();
  };

  const moveOne = (
    itemId: string,
    destinationId: string,
    exact?: { x: number; y: number; rotated: boolean },
  ) => {
    error = "";
    const item = state.items.find((i) => i.id === itemId);
    if (!item) return;
    if (destinationId === salvageId) {
      error = "Items can only be taken out of salvage.";
      ui.invalidate();
      return;
    }
    const candidates = destinationId
      ? state.containers.filter((c) => c.id === destinationId)
      : state.containers
          .filter((c) => c.carried && c.kind === "grid")
          .reverse();
    for (const dest of candidates) {
      const place =
        exact &&
        !inventoryPlacement(state, item, dest, exact.x, exact.y, exact.rotated)
          ? exact
          : firstSlot(state, item, dest);
      if (!place) continue;
      const addedMass =
        dest.carried && item.containerId === salvageId ? itemMass(item) : 0;
      if (state.carriedMassKg + addedMass > state.carryLimitKg + 1e-6) {
        error = "Character carry weight limit exceeded.";
        ui.invalidate();
        return;
      }
      item.containerId = dest.id;
      item.x = place.x;
      item.y = place.y;
      item.rotated = place.rotated;
      bump();
      return;
    }
    error = "No room in target container.";
    ui.invalidate();
  };

  const inventory = createInventoryUI(
    ui,
    {
      moveItem: (m) =>
        moveOne(m.itemId, m.containerId, {
          x: m.x,
          y: m.y,
          rotated: m.rotated,
        }),
      transferItem: (itemId, destinationId) => moveOne(itemId, destinationId),
      takeAll: (sourceId) => {
        const ids = state.items
          .filter((i) => i.containerId === sourceId)
          .map((i) => i.id);
        for (const id of ids) moveOne(id, "");
      },
      claimKit: () => {},
      equipItem: () => {},
      assignHotbar: () => {},
      activateHotbar: () => {},
    },
    undefined,
    {
      bounds: () => frameBounds,
      hideHotbar: true,
    },
  );

  let opened = false;
  return {
    reset() {
      state = initial();
      error = "";
      opened = false;
      ui.invalidate();
    },
    draw(area: Rect, viewport: Rect) {
      const h = Math.max(540, Math.min(640, viewport.h - 46));
      drawText(
        ui,
        kind === "ship_wreck"
          ? "Wreck in EVA beside inventory: drag items out, Shift-click, or Take all."
          : "Body on foot beside inventory: drag items out, Shift-click, or Take all.",
        area.x,
        area.y + 8,
        { size: 14, color: palette.muted, width: area.w - 220 },
      );
      drawButton(
        ui,
        `salvage-sample-refusal-${kind}`,
        "Show refusal",
        { x: area.x + area.w - 210, y: area.y + 2, w: 112, h: 30 },
        () => {
          error =
            kind === "ship_wreck"
              ? "Move within 6 m in EVA to loot this salvage."
              : "No room in target container.";
          ui.invalidate();
        },
        { variant: "ghost", fontSize: 13 },
      );
      drawButton(
        ui,
        `salvage-sample-reset-${kind}`,
        "Reset",
        { x: area.x + area.w - 90, y: area.y + 2, w: 86, h: 30 },
        () => {
          state = initial();
          error = "";
          inventory.openContainer(salvageId, state);
          ui.invalidate();
        },
        { variant: "ghost", fontSize: 13 },
      );
      frameBounds = { x: area.x, y: area.y + 40, w: area.w, h };
      if (!opened) {
        opened = true;
        inventory.openContainer(salvageId, state);
      }
      inventory.draw(
        state,
        frameBounds,
        "Pilot",
        () => {},
        false,
        error,
        () => {
          error = "";
          ui.invalidate();
        },
      );
      return h + 56;
    },
  };
}

export const pages: readonly KitPage[] = [
  {
    id: "wreck",
    title: "Loot a ship wreck",
    create(ui) {
      const sample = createSalvageSample(ui, "ship_wreck");
      return ({ area, viewport }) => sample.draw(area, viewport);
    },
  },
  {
    id: "corpse",
    title: "Loot a body",
    create(ui) {
      const sample = createSalvageSample(ui, "corpse");
      return ({ area, viewport }) => sample.draw(area, viewport);
    },
  },
];
