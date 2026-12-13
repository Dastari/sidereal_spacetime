import { createGearPaintControls, paintViewport } from "./gear-paint-controls";
import { crewSource, crewViewport, drawCrewPreview } from "./crew-preview";
import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import type { EquipmentSlot } from "@sidereal/content/character-components";
import type { CrewAppearance } from "@sidereal/render/crew/appearance";
import type { InventoryState } from "./inventory";
import {
  type InventoryDefinition,
  characterEquipmentFromInventory,
} from "@sidereal/content/inventory";
import { drawResourceMeter } from "./glass-controls";
import { CanvasUI, palette } from "./toolkit";
import type { Rect } from "./layout";

import { itemRarity } from "./character-data";
import {
  drawItemFrame,
  ITEM_RARITY_PALETTES,
  type ItemRarity,
} from "./item-frame";
import { drawHudIcon } from "./hud-icons";
import { drawAppearanceIcon } from "./appearance-icons";
import { availableGear, drawGearRow, gearRowHeight } from "./gear-list";
import { drawCountTabs } from "./inventory-controls";
import { evaMeters, type EvaReserves } from "./eva-reserves";
import {
  evaSuitCheck,
  EVA_SUIT_REQUIRED,
  EVA_SUIT_NAMES,
  isMaglockBoots,
} from "@sidereal/content/crew-wardrobe";
import { evaExposureKind } from "@sidereal/sim/eva-suit";
import type { createCharacterPreview } from "@sidereal/render/character-preview";

export type CharacterCosmetics = {
  presets: readonly string[];
  selected: () => string;
  label?: (preset: string) => string;
  select: (preset: string) => void;
  reducedMotion?: () => boolean;
  appearance?: () => CrewAppearance;
  change?: (patch: CrewAppearance) => void;
  onRegisterRelease?: (release: () => void) => void;
};
export type LiveHealth = { health: number; maxHealth: number };
export type CrewStatus = {
  connected: boolean;
  health?: LiveHealth;
  location: string;
  suit?: {
    reserves: EvaReserves;
    helmetSealed: boolean;
    sealIntegrity: number;
    maglockActive: boolean;
    maglockRequested: boolean;
  };
  openSuit?: () => void;
};

export function drawVitalBars(
  ui: CanvasUI,
  r: Rect,
  compact = false,
  live?: LiveHealth,
) {
  drawResourceMeter(
    ui,
    { ...r, h: compact ? 25 : 40 },
    evaMeters(undefined, live)[0],
  );
}

export function protectionReport(state: InventoryState, status?: CrewStatus) {
  const worn = state.items
    .filter((i) => i.equipmentSlot)
    .map((i) => ({ slot: i.equipmentSlot, id: i.definitionId }));
  const check = evaSuitCheck(worn);
  const boots = worn.some((i) => i.slot === "boots" && isMaglockBoots(i.id));
  const suit = status?.connected ? status.suit : undefined;
  const exposure =
    suit &&
    evaExposureKind({
      suitReady: check.ready,
      helmetSealed: suit.helmetSealed,
      sealIntegrity: suit.sealIntegrity,
      oxygenLitres: suit.reserves.oxygenLitres.current,
      powerJ: suit.reserves.batteryKJ.current * 1000,
    });
  return { ...check, suit, boots, exposure };
}

function section(ui: CanvasUI, r: Rect, title: string) {
  const panelCount = ui.panels.length;
  ui.panel(r);
  // The outer floating window owns input; clipped interior sections do not.
  ui.panels.length = panelCount;
  ui.text(title, r.x + 10, r.y + 7, 16, palette.blue, r.w - 20);
  ui.ctx.fillStyle = "#2676a877";
  ui.ctx.fillRect(r.x + 10, r.y + 29, r.w - 20, 1);
}
type PreviewModule = typeof import("@sidereal/render/character-preview");
let previewModule: Promise<PreviewModule> | undefined;
/**
 * The portrait renderer is a separate lazily loaded chunk. Fetch it as soon as the HUD exists,
 * not when the sheet first opens: a client deploy replaces every hashed chunk, and a tab that
 * outlived one gets the host's HTML page for the old chunk URL, so a late import always failed
 * ("Character preview unavailable") until the page was reloaded. A failed attempt is forgotten
 * so a later open can retry.
 */
export function loadCharacterPreviewModule() {
  previewModule ??= import("@sidereal/render/character-preview").catch(
    (reason: unknown) => {
      previewModule = undefined;
      throw reason;
    },
  );
  return previewModule;
}
/** A module fetch failure means this tab is older than the deployed client. */
export function previewNeedsReload(reason: unknown) {
  return /dynamically imported module|module script|MIME type|Importing a module|error loading dynamically/i.test(
    String((reason as Error)?.message ?? reason),
  );
}
const gearTypes = [
  { label: "All", glyph: "grid" },
  { label: "Hand", glyph: "gear" },
  { label: "Outfit", glyph: "shield" },
  { label: "Packs", glyph: "cargo" },
] as const;
type GearType = (typeof gearTypes)[number]["label"];
function gearType(slot: EquipmentSlot | undefined): GearType {
  return slot === "hand" ? "Hand" : slot === "back" ? "Packs" : "Outfit";
}

export function createCharacterSheet(
  ui: CanvasUI,
  options: {
    cosmetics?: CharacterCosmetics;
    icon: (
      ui: CanvasUI,
      d: InventoryDefinition,
      r: Rect,
      paint?: CrewAppearance,
    ) => void;
    equipment: (slot: EquipmentSlot) => void;
    equip?: (id: string, revision: string) => void;
    onPageChange?: () => void;
    equipmentHit?: (slot: EquipmentSlot, box: Rect) => void;
  },
) {
  let preview: ReturnType<typeof createCharacterPreview> | undefined;
  let loading = false,
    disposed = false,
    previewFailed = false,
    staleClient = false,
    retryAt = 0,
    reportedError = "",
    rotation = -0.3,
    filter: EquipmentSlot | undefined,
    category: GearType = "All",
    gearPage = 0,
    page = "Equipment",
    previewGeneration = 0;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const cancelDeadline = () => {
    clearTimeout(deadline);
    deadline = undefined;
  };
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let viewport: Rect | undefined;
  const cancelIdleInvalidation = () => {
    if (idleTimer !== undefined) {
      clearTimeout(idleTimer);
      idleTimer = undefined;
    }
  };
  const scheduleIdleInvalidation = (delayMs: number) => {
    if (disposed || idleTimer !== undefined) return;
    const generation = previewGeneration;
    idleTimer = setTimeout(
      () => {
        idleTimer = undefined;
        if (!disposed && preview && generation === previewGeneration)
          ui.invalidate();
      },
      Math.max(1, Math.ceil(delayMs)),
    );
  };
  const releasePreview = () => {
    cancelDeadline();
    cancelIdleInvalidation();
    if (!preview && !loading) return;
    previewGeneration++;
    loading = false;
    reportedError = "";
    const current = preview;
    preview = undefined;
    current?.dispose();
  };
  const failPreview = (reason: unknown) => {
    releasePreview();
    previewFailed = true;
    staleClient = previewNeedsReload(reason);
    retryAt = performance.now() + 5000;
    ui.invalidate();
  };
  options.cosmetics?.onRegisterRelease?.(releasePreview);
  if (typeof document !== "undefined")
    void loadCharacterPreviewModule().catch(() => {});
  const ensurePreview = () => {
    if (preview || loading || disposed || typeof document === "undefined")
      return;
    if (previewFailed && performance.now() < retryAt) return;
    const generation = ++previewGeneration;
    loading = true;
    void loadCharacterPreviewModule()
      .then(({ createCharacterPreview }) => {
        if (disposed || generation !== previewGeneration) return;
        const created = createCharacterPreview({
          width: 360,
          height: 540,
          loadout: true,
          onInvalidate: () => {
            if (!disposed && generation === previewGeneration) ui.invalidate();
          },
        });
        if (disposed || generation !== previewGeneration) {
          loading = false;
          created.dispose();
          return;
        }
        loading = false;
        previewFailed = staleClient = false;
        preview = created;
        preview.setRotation(rotation);
        void preview.ready
          .then(() => {
            if (!disposed && generation === previewGeneration) ui.invalidate();
          })
          .catch(() => {
            if (!disposed && generation === previewGeneration) ui.invalidate();
          });
        ui.invalidate();
      })
      .catch((reason: unknown) => {
        if (disposed || generation !== previewGeneration) return;
        console.warn("Character preview could not load:", reason);
        failPreview(reason);
      });
  };
  function navigate(
    next: string,
    slot?: EquipmentSlot,
    type: GearType = "All",
  ) {
    category = type;
    gearPage = 0;
    page = next;
    filter = slot;
    options.onPageChange?.();
    ui.invalidate();
  }
  function vitals(
    r: Rect,
    name: string,
    state: InventoryState,
    status?: CrewStatus,
  ) {
    const { suit, boots, missing, exposure } = protectionReport(state, status);
    const live = status?.connected;
    const title =
      exposure === "none"
        ? "Vacuum protection active"
        : exposure === "hypoxia"
          ? "Life support offline"
          : !suit
            ? "Suit readings unavailable"
            : "No vacuum protection";
    const color =
      exposure === "none"
        ? palette.green
        : exposure === "hypoxia"
          ? palette.red
          : palette.gold;
    const { x, y, w } = r;
    section(ui, { ...r, h: 143 }, name);
    ui.text(
      live ? status.location : "Disconnected",
      x + 12,
      y + 37,
      14,
      palette.blue,
      w - 24,
    );
    const [health, ...resources] = evaMeters(
      suit?.reserves,
      live ? status.health : undefined,
    );
    drawResourceMeter(ui, { x: x + 12, y: y + 61, w: w - 24, h: 36 }, health);
    drawResourceMeter(
      ui,
      { x: x + 12, y: y + 101, w: w - 24, h: 36 },
      {
        label: "Carried · kg",
        icon: "cargo",
        color: palette.blue,
        current: live ? Number(state.carriedMassKg.toFixed(1)) : undefined,
        max: live ? state.carryLimitKg : undefined,
      },
    );
    section(ui, { ...r, y: y + 152, h: 336 }, "EVA SUIT");
    drawHudIcon(ui, { x: x + 11, y: y + 190, w: 22, h: 22 }, "shield", {
      color,
      glow: true,
    });
    ui.text(title, x + 42, y + 192, 16, color, w - 52);
    const cw = (w - 32) / 3;
    EVA_SUIT_REQUIRED.forEach((part, i) => {
      const ok = live && !missing.includes(part);
      const left = x + 12 + i * (cw + 4);
      ui.ctx.fillStyle = ok ? "#114438" : "#182e4a";
      ui.ctx.fillRect(left, y + 222, cw, 44);
      ui.text(
        EVA_SUIT_NAMES[part].toUpperCase(),
        left + 6,
        y + 228,
        w > 360 ? 12 : 10,
        palette.text,
        cw - 12,
      );
      ui.text(
        !live ? "Unknown" : ok ? "Equipped" : "Missing",
        left + 6,
        y + 245,
        12,
        ok ? palette.green : palette.gold,
        cw - 12,
      );
    });
    ui.text(
      !suit
        ? "Helmet seal unknown"
        : missing.includes("helmet")
          ? "No helmet"
          : (suit.helmetSealed ? "Sealed" : "Open") +
            " · " +
            Math.round(100 * suit.sealIntegrity) +
            "% integrity",
      x + 12,
      y + 277,
      12,
      palette.text,
      w - 24,
    );
    ui.text(
      !suit
        ? "Mag boots unknown"
        : !boots
          ? "Mag boots optional"
          : suit.maglockActive
            ? "Mag boots engaged"
            : suit.maglockRequested
              ? "Mag boots armed"
              : "Mag boots off",
      x + 12,
      y + 295,
      12,
      palette.muted,
      w - 24,
    );
    ui.text(
      missing.length ? "Stored reserves · suit incomplete" : "Suit reserves",
      x + 12,
      y + 315,
      12,
      palette.blue,
      w - 24,
    );
    resources.forEach((v, i) =>
      drawResourceMeter(
        ui,
        { x: x + 12, y: y + 339 + i * 35, w: w - 24, h: 35 },
        v,
      ),
    );
    const bw = (w - 32) / 2;
    ui.button(
      "character-find-gear",
      "Find gear",
      { x: x + 12, y: y + 448, w: bw, h: 31 },
      () => navigate("Gear"),
    );
    ui.button(
      "character-suit",
      "Suit controls",
      { x: x + 20 + bw, y: y + 448, w: bw, h: 31 },
      () => status?.openSuit?.(),
      { disabled: !live || !status.openSuit, variant: "primary" },
    );
    return 496;
  }
  const drawPaint = createGearPaintControls("character-paint");
  function equipment(
    r: Rect,
    state: InventoryState,
    pending: boolean,
    name: string,
  ) {
    const painting = page === "Paint";
    const body = { x: r.x + 10, y: r.y + 36, w: r.w - 20, h: 444 };
    section(ui, { ...r, h: 490 }, painting ? "Suit paint" : name);
    const cardW = Math.min(59, Math.max(40, Math.floor(r.w * 0.245)));
    const view = painting
      ? paintViewport(body)
      : {
          x: r.x + cardW + 12,
          y: r.y + 36,
          w: r.w - 2 * cardW - 24,
          h: Math.min(383, Math.max(96, (viewport?.h ?? 546) - 130)),
        };
    const visible =
      !viewport ||
      (view.y + view.h > viewport.y && view.y < viewport.y + viewport.h);
    if (visible) ensurePreview();
    const preset = options.cosmetics?.selected() ?? "crew";
    const held = state.items.find((i) => i.equipmentSlot === "hand");
    const heldDef = itemDefinitionOf(held);
    const reducedMotion = options.cosmetics?.reducedMotion?.() ?? false;
    if (preview && visible) {
      try {
        const now = performance.now() / 1000;
        const surface = crewViewport(view);
        preview.resize(
          Math.round(surface.w * 1.5),
          Math.round(surface.h * 1.5),
        );
        preview.setAppearance(preset, {
          ...options.cosmetics?.appearance?.(),
          civilianBase: true,
          equippedComponents: characterEquipmentFromInventory(state.items),
          weapon: heldDef?.pose ?? "none",
          backpack: state.items.some((i) => i.equipmentSlot === "back"),
          backpackStyle: "utility",
          equipmentAsset: heldDef?.assetId,
          equipmentItem: heldDef?.crewItemId,
        });
        if (preview.render(now, reducedMotion)) cancelIdleInvalidation();
        if (
          preview.presentationStatus === "error" &&
          preview.error &&
          preview.error !== reportedError
        ) {
          reportedError = preview.error;
          console.warn("Character preview failed:", preview.error);
        }
        if (preview.presentationStatus === "error") {
          cancelIdleInvalidation();
        } else if (preview.needsRender) {
          cancelIdleInvalidation();
          ui.invalidate();
        } else if (!reducedMotion && preview.presentationStatus === "ready") {
          scheduleIdleInvalidation(
            preview.nextRenderDelayMs?.(now) ?? Math.ceil(1000 / 30),
          );
        } else {
          cancelIdleInvalidation();
        }
      } catch (reason) {
        failPreview(reason);
      }
    } else {
      cancelIdleInvalidation();
    }
    const status = visible
      ? drawCrewPreview(
          ui,
          view,
          crewSource(
            preview?.canvas,
            preview?.presentationStatus,
            previewFailed,
          ),
          reducedMotion,
        )
      : "empty";
    if (status !== "pending") cancelDeadline();
    else if (deadline === undefined && (loading || preview)) {
      const generation = previewGeneration;
      deadline = setTimeout(() => {
        deadline = undefined;
        if (
          !disposed &&
          generation === previewGeneration &&
          preview?.presentationStatus !== "ready"
        )
          failPreview(new Error("Character preview timed out"));
      }, 30000);
    }
    if (status === "error") {
      const w = Math.min(140, view.w - 6);
      if (staleClient)
        ui.text(
          "Reload to restore preview",
          view.x + 4,
          view.y + view.h - 30,
          11,
          palette.gold,
          view.w - 8,
        );
      else
        ui.button(
          "character-retry",
          "Retry preview",
          { x: view.x + (view.w - w) / 2, y: view.y + view.h - 38, w, h: 32 },
          () => {
            releasePreview();
            previewFailed = false;
            ensurePreview();
            ui.invalidate();
          },
        );
    }
    if (status === "ready")
      ui.drag(
        "character-rotate",
        "Rotate character preview",
        crewViewport(view),
        (dx) => {
          cancelIdleInvalidation();
          rotation += dx * 0.015;
          preview?.setRotation(rotation);
          ui.invalidate();
        },
      );
    const slots: [string, ItemRarity, EquipmentSlot][] = [
      ["Helmet", "epic", "helmet"],
      ["Shoulders", "rare", "shoulders"],
      ["Hand", "legendary", "hand"],
      ["Gloves", "rare", "gloves"],
      ["Legs", "rare", "legs"],
      ["Uniform", "uncommon", "uniform"],
      ["Visor", "rare", "visor"],
      ["Chest", "uncommon", "chest"],
      ["Backpack", "rare", "back"],
      ["Belt", "common", "belt"],
      ["Boots", "uncommon", "boots"],
    ];
    // Two columns of cards in the same 395 px band (six rows since the uniform slot).
    const rows = Math.ceil(slots.length / 2),
      step = Math.min(79, Math.floor(395 / rows));
    if (painting && options.cosmetics?.change)
      drawPaint(
        ui,
        body,
        options.cosmetics.appearance?.() ?? {},
        options.cosmetics.change,
        pending,
      );
    else
      slots.forEach(([label, rarity, slot], i) => {
        const col = i < rows ? 0 : 1,
          row = i % rows;
        const box = {
          x: col ? r.x + r.w - cardW - 8 : r.x + 8,
          y: r.y + 36 + row * step,
          w: cardW,
          h: cardW,
        };
        const item = slot
          ? state.items.find((it) => it.equipmentSlot === slot)
          : undefined;
        const d = itemDefinitionOf(item);
        const id = slot ? "equip-slot-" + slot : "appearance-slot-" + i;
        drawItemFrame(ui, box, {
          rarity: d ? itemRarity(d.id) : rarity,
          hovered: ui.hover === id,
          focused: ui.focus === id,
          empty: !!slot && !item,
        });
        if (slot)
          ui.hits.push({
            id,
            rect: box,
            label: `${slot}: ${d?.name ?? "empty"}${d ? " · " + ITEM_RARITY_PALETTES[itemRarity(d.id)].label : ""}`,
            disabled: pending,
            action: () =>
              item ? options.equipment(slot) : navigate("Gear", slot),
          });
        options.equipmentHit?.(slot, box);
        const showLabel = box.w >= 50;
        const glyph = {
          x: box.x + 4,
          y: box.y + 3,
          w: box.w - 8,
          h: box.h - (showLabel ? 19 : 6),
        };
        if (d) {
          ui.ctx.save();
          ui.ctx.fillStyle = palette.blue;
          ui.ctx.globalAlpha *= 0.1;
          ui.ctx.fillRect(glyph.x, glyph.y, glyph.w, glyph.h);
          ui.ctx.restore();
          options.icon(ui, d, glyph, options.cosmetics?.appearance?.());
        } else {
          ui.ctx.save();
          ui.ctx.globalAlpha = ui.hover === id || ui.focus === id ? 0.85 : 0.42;
          if (slot === "hand") drawHudIcon(ui, glyph, "gear");
          else drawAppearanceIcon(ui, glyph, slot);
          ui.ctx.restore();
        }
        if (showLabel)
          ui.text(
            label,
            box.x + 4,
            box.y + box.h - 15,
            10,
            d ? palette.blue : palette.muted,
            box.w - 8,
          );
      });
    if (status !== "ready") return;
    const compactPreview = view.h < 383;
    const controlsY = painting
      ? view.y + view.h + 5
      : compactPreview
        ? view.y + view.h + 26
        : r.y + 450;
    const controlsX = compactPreview ? view.x + 8 : r.x + 12;
    const controlsWidth = compactPreview ? view.w - 16 : r.w - 24;
    ui.text(
      "Drag to rotate",
      controlsX + 38,
      controlsY + 7,
      12,
      palette.blue,
      controlsWidth - 76,
    );
    ui.button(
      "character-turn-left",
      "‹",
      { x: controlsX, y: controlsY, w: 28, h: 27 },
      () => {
        cancelIdleInvalidation();
        rotation -= Math.PI / 6;
        preview?.setRotation(rotation);
        ui.invalidate();
      },
    );
    ui.button(
      "character-turn-right",
      "›",
      { x: controlsX + controlsWidth - 28, y: controlsY, w: 28, h: 27 },
      () => {
        cancelIdleInvalidation();
        rotation += Math.PI / 6;
        preview?.setRotation(rotation);
        ui.invalidate();
      },
    );
  }
  function choices(r: Rect, state: InventoryState, disabled: boolean) {
    const candidates = availableGear(state, filter);
    const rows =
      category === "All"
        ? candidates
        : candidates.filter(
            (row) => gearType(row.definition.equipSlot) === category,
          );
    const revision = state.revision;
    const h = viewport?.h ?? r.h - 40;
    const titleH = filter ? 84 : 93;
    // Render whole rows only. The floating window clips offscreen controls
    // from keyboard traversal, so keep page navigation above the list.
    const stride = gearRowHeight(r.w - 18) + 3;
    const perPage = Math.max(1, Math.floor((h - titleH - 5) / stride));
    const pages = Math.max(1, Math.ceil(rows.length / perPage));
    gearPage = Math.min(gearPage, pages - 1);
    const start = gearPage * perPage;
    const shown = rows.slice(start, start + perPage);
    // An equip acknowledgement or lost locker access can remove the active
    // row. Keep the next Enter on navigation, never another equip action.
    if (
      ui.keyboard &&
      !ui.modal &&
      !disabled &&
      ((ui.focus.startsWith("gear-equip-") &&
        !shown.some((row) => "gear-equip-" + row.id === ui.focus)) ||
        (ui.focus === "gear-clear" && !filter) ||
        (filter && ui.focus.startsWith("equip-slot-")) ||
        (ui.focus === "gear-next" && gearPage === pages - 1) ||
        (ui.focus === "gear-prev" && gearPage === 0))
    )
      ui.focus = filter ? "gear-clear" : "gear-type-" + category;
    const height = titleH + (shown.length ? shown.length * stride : 78);
    const header = filter
      ? filter.toUpperCase()
      : r.w < 310
        ? "GEAR"
        : "AVAILABLE GEAR";
    section(ui, { ...r, h: height }, header + " · " + rows.length);
    if (pages > 1) {
      const turn = (delta: number) => {
        gearPage = Math.max(0, Math.min(pages - 1, gearPage + delta));
        if (ui.keyboard && !disabled && options.equip)
          ui.focus = "gear-equip-" + rows[gearPage * perPage].id;
        ui.invalidate();
      };
      const x = r.x + r.w - 127;
      ui.button(
        "gear-prev",
        "‹",
        { x, y: r.y + 1, w: 29, h: 28 },
        () => turn(-1),
        { disabled: gearPage === 0, description: "Previous gear page" },
      );
      ui.text(
        gearPage + 1 + " / " + pages,
        x + 38,
        r.y + 7,
        14,
        palette.text,
        47,
      );
      ui.button(
        "gear-next",
        "›",
        { x: x + 92, y: r.y + 1, w: 29, h: 28 },
        () => turn(1),
        { disabled: gearPage === pages - 1, description: "Next gear page" },
      );
    }
    if (filter) {
      ui.button(
        "gear-clear",
        "Show all gear",
        { x: r.x + 9, y: r.y + 37, w: r.w - 18, h: 35 },
        () => navigate("Gear"),
      );
    } else {
      const counts = { All: candidates.length, Hand: 0, Outfit: 0, Packs: 0 };
      for (const row of candidates)
        counts[gearType(row.definition.equipSlot)]++;
      drawCountTabs(
        ui,
        "gear-type",
        { x: r.x + 9, y: r.y + 37, w: r.w - 18, h: 49 },
        gearTypes.map((t) => ({ ...t, count: counts[t.label] })),
        category,
        (type) => navigate("Gear", undefined, type),
      );
    }
    if (!rows.length)
      ui.paragraph(
        "No matching gear here. Open your inventory or walk closer to a locker.",
        { x: r.x + 12, y: r.y + titleH, w: r.w - 24, h: 78 },
        14,
        palette.muted,
      );
    shown.forEach((row, i) =>
      drawGearRow(
        ui,
        {
          x: r.x + 9,
          y: r.y + titleH + i * stride,
          w: r.w - 18,
          h: stride - 3,
        },
        row,
        options.icon,
        () => options.equip?.(row.id, revision),
        disabled || !options.equip,
      ),
    );
    return height + 5;
  }
  return {
    draw(
      state: InventoryState,
      r: Rect,
      name: string,
      pending: boolean,
      visibleViewport?: Rect,
      status?: CrewStatus,
    ) {
      viewport = visibleViewport
        ? {
            ...visibleViewport,
            y: visibleViewport.y + 40,
            h: visibleViewport.h - 40,
          }
        : undefined;
      const tabs = ["Equipment", "Suit & vitals", "Gear"];
      if (options.cosmetics?.change) tabs.push("Paint");
      const pitch = (r.w + 6) / tabs.length;
      tabs.forEach((label, i) =>
        ui.button(
          "character-page-" + i,
          pitch < 111 ? (["Worn", "Vitals"][i] ?? label) : label,
          { x: r.x + i * pitch, y: r.y, w: pitch - 6, h: 30 },
          () => {
            navigate(label);
          },
          { selected: page === label },
        ),
      );
      const body = { ...r, y: r.y + 40 };
      if (page === "Equipment" || page === "Paint") {
        equipment(
          { ...body, h: 490 },
          state,
          pending || (page === "Paint" && !status?.connected),
          name,
        );
        return 538;
      }
      cancelIdleInvalidation();
      cancelDeadline();
      return (
        40 +
        (page === "Gear"
          ? choices(body, state, pending || !status?.connected)
          : vitals(body, name, state, status))
      );
    },
    dispose() {
      disposed = true;
      previewGeneration++;
      releasePreview();
    },
  };
}
