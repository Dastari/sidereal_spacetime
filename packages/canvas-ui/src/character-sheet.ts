import { createStorySheet, type SheetBiography } from "./entry-background";
import { drawSlot, type SlotFeedback } from "./slot-grid";
import { createGearPaintControls, paintViewport } from "./gear-paint-controls";
import { crewSource, crewViewport, drawCrewPreview } from "./crew-preview";
import {
  itemDefinitionOf,
  itemRollOf,
} from "@sidereal/content/item-presentation";
import { ITEM_STATS, type ItemStat } from "@sidereal/content/item-rolls";
import { gearFigures } from "@sidereal/sim/item-rolls";
import type { EquipmentSlot } from "@sidereal/content/character-components";
import {
  wornColours,
  type CrewAppearance,
} from "@sidereal/render/crew/appearance";
import type { InventoryState } from "./inventory";
import {
  type InventoryDefinition,
  characterEquipmentFromInventory,
} from "@sidereal/content/inventory";
import {
  characterArmorMitigation,
  calibreBallisticsForWeapon,
} from "@sidereal/sim/combat-damage";
import { drawButton, drawIconButton } from "./kit/display/button";
import { drawEmptyState, drawFacts } from "./kit/display/card";
import { drawVital } from "./kit/display/composed";
import { drawIcon, type KitIcon } from "./kit/display/icon";
import { controlHeight } from "./kit/display/layout";
import { drawHoloFrame } from "./kit/display/stage";
import {
  drawSeparator,
  drawText,
  drawTextTip,
  nameText,
} from "./kit/display/text";
import { drawTabs } from "./kit/overlays/tabs";
import { vitalColors } from "./kit/charts/colors";
import { CanvasUI, palette } from "./toolkit";
import { createEntryEditor } from "./entry-editor";
import { itemRarity, rarityLabel } from "./item-frame";
import type { Rect } from "./layout";
import { availableGear, drawGearRow, gearRowHeight } from "./gear-list";
import { drawCountTabs } from "./inventory-controls";
import { healthColor, type EvaReserves } from "./eva-reserves";
import { evaSuitCheck, isMaglockBoots } from "@sidereal/content/crew-wardrobe";
import { evaExposureKind } from "@sidereal/sim/eva-suit";
import type { createCharacterPreview } from "@sidereal/render/character-preview";

export type CharacterCosmetics = {
  presets: readonly string[];
  biography?: () => SheetBiography | undefined;
  selected: () => string;
  label?: (preset: string) => string;
  select: (preset: string) => void;
  reducedMotion?: () => boolean;
  appearance?: () => CrewAppearance;
  change?: (patch: CrewAppearance) => void;
  onRegisterRelease?: (release: () => void) => void;
};
/** The look the game draws for the worn items: the same colours on the paper doll, its
 * slots and the equipped icons. */
export function wornLook(
  cosmetics: CharacterCosmetics | undefined,
  items: InventoryState["items"],
): CrewAppearance {
  const look = cosmetics?.appearance?.() ?? {};
  return { ...look, ...wornColours(look, items) };
}
/** The person beside the choices, or above them where it is narrow. */
function looksLayout(r: Rect, room: number) {
  if (r.w >= 470) {
    const height = Math.max(360, room - 4),
      w = Math.floor(r.w * 0.42);
    return {
      height,
      view: { ...r, w, h: height },
      editor: { x: r.x + w + 16, y: r.y, w: r.w - w - 16, h: height },
    };
  }
  const h = Math.max(170, Math.min(230, room * 0.4)),
    rest = Math.max(260, room - h - 16);
  return {
    height: h + 12 + rest,
    view: { ...r, h },
    editor: { ...r, y: r.y + h + 12, h: rest },
  };
}
export type LiveHealth = { health: number; maxHealth: number };
export type CrewStatus = {
  connected: boolean;
  health?: LiveHealth;
  location: string;
  canDrop?: boolean;
  suit?: {
    reserves: EvaReserves;
    helmetSealed: boolean;
    outside?: boolean;
    canToggleBoots?: boolean;
    sealIntegrity: number;
    maglockActive: boolean;
    maglockRequested: boolean;
  };
  openSuit?: () => void;
  openWallet?: () => void;
  /** Own level (#471). Absent until the server sends it. */
  progress?: {
    level: number;
    into: number;
    step: number;
    free: number;
    owned?: readonly string[];
  };
  openSkills?: () => void;
};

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

/** Rule and heading, as on the character select screen. Returns its height. */
function section(ui: CanvasUI, r: Rect, title: string) {
  drawSeparator(ui, { x: r.x, y: r.y, w: r.w, h: 1 });
  drawText(ui, title, r.x, r.y + 13, {
    size: 18,
    color: palette.blue,
    tracking: 0.8,
    width: r.w,
  });
  return 42;
}
const slots: readonly [string, EquipmentSlot, KitIcon][] = [
  ["Helmet", "helmet", "equipment-helmet"],
  ["Shoulders", "shoulders", "equipment-shoulders"],
  ["Hand", "hand", "pistol"],
  ["Gloves", "gloves", "equipment-gloves"],
  ["Legs", "legs", "equipment-legs"],
  ["Uniform", "uniform", "shirt"],
  ["Visor", "visor", "equipment-visor"],
  ["Neck", "neck", "equipment-neck"],
  ["Chest", "chest", "equipment-chest"],
  ["Backpack", "back", "equipment-back"],
  ["Belt", "belt", "equipment-belt"],
  ["Boots", "boots", "equipment-boots"],
];
const slotLabel = (slot: EquipmentSlot) =>
  slots.find((s) => s[1] === slot)?.[0] ?? slot;
/** Six slots a side in one column, or in two on a short screen where one
 * column would leave them too small to read or press. */
export function paperDoll(r: { w: number; h: number }) {
  const gap = 8;
  const rows = Math.ceil(slots.length / 2);
  const size = (columns: number) => {
    const n = Math.ceil(rows / columns);
    return Math.floor(
      Math.min(
        86,
        (r.w * (columns === 1 ? 0.23 : 0.27)) / columns,
        (r.h - gap * (n - 1)) / n,
      ),
    );
  };
  const columns = size(2) >= size(1) * 1.35 ? 2 : 1;
  const slot = size(columns);
  return { gap, columns, slot, side: columns * (slot + gap) };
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
const ROW_GAP = 4;
const gearTypes = [
  { label: "All", glyph: "grid" },
  { label: "Hand", glyph: "pistol" },
  { label: "Outfit", glyph: "shirt" },
  { label: "Packs", glyph: "backpack" },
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
    holdingItem?: () => boolean;
    equipmentFeedback?: (slot: EquipmentSlot) => SlotFeedback | undefined;
    compatibleSlot?: () => EquipmentSlot | undefined;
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
    // Asked for by every picture: a call to the browser each time would cost.
    if (deadline === undefined) return;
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
  const storySheet = createStorySheet(ui, () => options.onPageChange?.());
  function vitals(r: Rect, state: InventoryState, status?: CrewStatus) {
    if (!status?.connected) {
      drawEmptyState(
        ui,
        "vitals-offline",
        { ...r, h: 190 },
        {
          icon: "offline",
          title: "Offline",
          detail: "Vitals show again after you reconnect.",
        },
      );
      return 190;
    }
    const { progress, openSkills, openSuit, openWallet } = status,
      top = r.y;
    // What belongs to the person and opens a window of its own.
    const doors = [
      ["vitals-suit", "EVA suit", "helmet", openSuit],
      ["vitals-wallet", "Wallet", "coins", openWallet],
    ] as const;
    const shown = doors.filter((d) => d[3]);
    if (shown.length) {
      const h = ui.phone ? 48 : 40,
        w = Math.min(200, (r.w - 8) / 2);
      shown.forEach(([id, label, icon, open], i) =>
        drawButton(
          ...([ui, id, label] as const),
          { x: r.x + i * (w + 8), y: r.y, w, h },
          open!,
          { icon },
        ),
      );
      r = { ...r, y: r.y + h + 16, h: r.h - h - 16 };
    }
    if (progress) {
      const button = openSkills ? 104 : 0;
      drawText(ui, `Level ${progress.level}`, r.x, r.y, { size: 20 });
      drawText(
        ui,
        progress.free
          ? `${progress.free} ${progress.free === 1 ? "point" : "points"} to spend`
          : progress.step
            ? `${progress.into} of ${progress.step} to level ${progress.level + 1}`
            : "Highest level",
        r.x,
        r.y + 25,
        {
          size: 14,
          color: progress.free ? palette.gold : palette.muted,
          width: r.w - button - 10,
        },
      );
      if (openSkills)
        drawButton(
          ui,
          "vitals-skills",
          "Skills",
          { x: r.x + r.w - button, y: r.y, w: button, h: 44 },
          openSkills,
          { icon: "star" },
        );
      drawSeparator(ui, { x: r.x, y: r.y + 54, w: r.w, h: 1 });
      return (
        r.y -
        top +
        68 +
        readings({ ...r, y: r.y + 68, h: r.h - 68 }, state, status)
      );
    }
    return r.y - top + readings(r, state, status);
  }
  function readings(r: Rect, state: InventoryState, status: CrewStatus) {
    const wide = r.w >= 500;
    const gap = 28;
    const w = wide ? (r.w - gap) / 2 : r.w;
    const worn = state.items.filter((item) => item.equipmentSlot);
    const rolled = gearFigures(worn.flatMap((item) => itemRollOf(item) ?? []));
    const armor = characterArmorMitigation(worn, rolled.armour / 100);
    const held = itemDefinitionOf(worn.find((i) => i.equipmentSlot === "hand"));
    const calibre = held && calibreBallisticsForWeapon(held.id);
    let y = r.y;
    drawIcon(ui, { x: r.x, y: y + 4, w: 28, h: 28 }, "map-pin", {
      color: palette.text,
    });
    drawText(ui, "Location", r.x + 38, y, { size: 14, color: palette.muted });
    drawText(ui, status.location, r.x + 38, y + 18, {
      size: 17,
      color: palette.blue,
      width: w - 38,
    });
    y += 52;
    const reserves = status.suit?.reserves;
    const vital = (
      icon: KitIcon,
      label: string,
      reading: { current: number; max: number } | undefined,
      color: string,
      format: { unit?: string; decimals?: number } = {},
    ) => {
      y +=
        drawVital(
          ui,
          { x: r.x, y, w, h: 28 },
          {
            label,
            icon,
            value: reading?.current ?? NaN,
            maximum: reading?.max ?? 0,
            color,
            ...format,
          },
        ) + 11;
    };
    const { health } = status;
    vital(
      "heart",
      "Health",
      health && { current: health.health, max: health.maxHealth },
      healthColor(health && health.health / health.maxHealth),
    );
    if (reserves) {
      vital("oxygen", "Suit oxygen", reserves.oxygenLitres, palette.blue, {
        unit: "L",
      });
      vital("bolt", "Suit power", reserves.batteryKJ, vitalColors.energy, {
        unit: "kJ",
      });
      vital("flame", "Propellant", reserves.propellantKg, vitalColors.stamina, {
        unit: "kg",
        decimals: 1,
      });
    }
    vital(
      "cargo",
      "Carried",
      { current: state.carriedMassKg, max: state.carryLimitKg },
      palette.blue,
      { unit: "kg", decimals: 1 },
    );
    const left = y;
    const x = wide ? r.x + w + gap : r.x;
    y = wide ? r.y : y + 6;
    const facts = (
      title: string,
      rows: readonly { label: string; value: string }[],
    ) => {
      y += section(ui, { x, y, w, h: 0 }, title);
      y += drawFacts(ui, { x, y, w, h: 0 }, rows) + 14;
    };
    facts("DEFENCE", [
      {
        label: "Armour reduction",
        value: Number((armor.mitigation * 100).toFixed(2)) + "%",
      },
      { label: "Armoured pieces", value: String(armor.pieces) },
      {
        label: "Equipped mass",
        value:
          worn
            .reduce((kg, i) => kg + (itemDefinitionOf(i)?.massKg ?? 0), 0)
            .toFixed(1) + " kg",
      },
    ]);
    facts("COMBAT", [
      { label: "In hand", value: held ? nameText(held.name) : "Unarmed" },
      { label: "Calibre", value: calibre?.label ?? "None" },
      {
        label: "Armour penetration",
        value: calibre
          ? Math.round(calibre.characterArmorPenetration * 100) + "%"
          : "None",
      },
    ]);
    // Added up over all pieces, and never above the limit of a character.
    const bonuses = (Object.keys(ITEM_STATS) as ItemStat[]).filter(
      (stat) => rolled[stat],
    );
    if (bonuses.length)
      facts(
        "BONUSES OF YOUR GEAR",
        bonuses.map((stat) => {
          const { label, unit, limit } = ITEM_STATS[stat];
          return {
            label: label[0]!.toUpperCase() + label.slice(1),
            value:
              `+${rolled[stat]}${unit}` +
              (rolled[stat] === limit ? ", the most" : ""),
          };
        }),
      );
    return Math.max(left - 11, y - 14) - r.y;
  }
  const drawPaint = createGearPaintControls("character-paint");
  const drawLooks = createEntryEditor(ui, () => ui.invalidate(), {
    tabs: ["body", "face", "hair"],
    custom: false,
  });
  function equipment(
    r: Rect,
    state: InventoryState,
    pending: boolean,
    liveStatus?: CrewStatus,
  ) {
    const painting = page === "Paint",
      looks = page === "Looks";
    const { gap, columns, slot: cell, side } = paperDoll(r);
    const controls = ui.phone ? 48 : controlHeight(ui);
    const parts = looks && looksLayout(r, viewport?.h ?? r.h);
    const view = parts
      ? parts.view
      : painting
        ? paintViewport(r, controlHeight(ui))
        : {
            x: r.x + side,
            y: r.y,
            w: r.w - 2 * side,
            h: r.h - controls - 6,
          };
    const visible =
      !viewport ||
      (view.y + view.h > viewport.y && view.y < viewport.y + viewport.h);
    if (visible) ensurePreview();
    const preset = options.cosmetics?.selected() ?? "crew";
    const held = state.items.find((i) => i.equipmentSlot === "hand");
    const heldDef = itemDefinitionOf(held);
    const reducedMotion = options.cosmetics?.reducedMotion?.() ?? false;
    // Reuse the last complete portrait while the pointer moves an item.
    // Resume idle animation after drop, and allow a loading rig to finish.
    const frozen =
      options.holdingItem?.() &&
      preview?.presentationStatus === "ready" &&
      !preview.needsRender;
    if (preview && visible && !frozen) {
      try {
        const now = performance.now() / 1000;
        const surface = crewViewport(view);
        preview.resize(
          Math.round(surface.w * 1.5),
          Math.round(surface.h * 1.5),
        );
        preview.setAppearance(preset, {
          ...wornLook(options.cosmetics, state.items),
          visorOpen: liveStatus?.suit && !liveStatus.suit.helmetSealed,
          civilianBase: true,
          // Face and hair are chosen without the helmet over them.
          equippedComponents: characterEquipmentFromInventory(
            looks
              ? state.items.filter((i) => i.equipmentSlot !== "helmet")
              : state.items,
          ),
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
    if (visible) drawHoloFrame(ui, view);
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
          false,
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
      const w = Math.min(150, view.w - 16);
      if (staleClient)
        drawText(
          ui,
          "Reload the page to load it",
          view.x + view.w / 2,
          view.y + view.h - 32,
          {
            size: 14,
            color: palette.gold,
            align: "center",
            width: view.w - 16,
          },
        );
      else
        drawButton(
          ui,
          "character-retry",
          "Try again",
          {
            x: view.x + (view.w - w) / 2,
            y: view.y + view.h - controls - 8,
            w,
            h: controls,
          },
          () => {
            releasePreview();
            previewFailed = false;
            ensurePreview();
            ui.invalidate();
          },
          { icon: "refresh" },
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
    let height = r.h;
    const look = wornLook(options.cosmetics, state.items);
    if (parts && options.cosmetics?.change) {
      height = parts.height;
      drawLooks.draw(
        parts.editor,
        options.cosmetics.appearance?.() ?? {},
        options.cosmetics.change,
        { disabled: pending, compact: !ui.phone },
      );
    } else if (painting && options.cosmetics?.change)
      height = drawPaint(
        ui,
        r,
        options.cosmetics.appearance?.() ?? {},
        options.cosmetics.change,
        pending,
      );
    else
      slots.forEach(([label, slot, glyph], i) => {
        const half = Math.ceil(slots.length / 2);
        const right = i >= half;
        const n = right ? i - half : i;
        const rows = Math.ceil((right ? slots.length - half : half) / columns);
        const col = n % columns;
        const box = {
          x: (right ? r.x + r.w - side + gap : r.x) + col * (cell + gap),
          y:
            r.y +
            Math.round((r.h + gap - rows * (cell + gap)) / 2) +
            Math.floor(n / columns) * (cell + gap),
          w: cell,
          h: cell,
        };
        const item = state.items.find((it) => it.equipmentSlot === slot);
        const d = itemDefinitionOf(item);
        const id = "equip-slot-" + slot;
        const compatible = slot === options.compatibleSlot?.();
        const over = ui.hover === id && !ui.keyboard;
        const focused = ui.focus === id && ui.keyboard;
        drawSlot(ui, box, {
          feedback: options.equipmentFeedback?.(slot),
          compatible,
          hovered: ui.hover === id,
          focused: ui.focus === id,
          empty: !item,
          rarity: item && itemRarity(item.definitionId, item.id),
        });
        ui.hits.push({
          id,
          rect: box,
          label: `${label}: ${d?.name ?? "empty"}${d ? rarityLabel(d.id, ", ", item?.id) : ""}`,
          disabled: pending,
          action: () =>
            item ? options.equipment(slot) : navigate("Gear", slot),
        });
        options.equipmentHit?.(slot, box);
        // Inventory supplies the held icon over the target. Keep the bevel,
        // but avoid a second icon underneath it.
        if (compatible && over) return;
        const inset = Math.max(4, Math.round(cell * 0.08));
        if (d)
          options.icon(
            ui,
            d,
            {
              x: box.x + inset,
              y: box.y + inset,
              w: cell - inset * 2,
              h: cell - inset * 2,
            },
            look,
          );
        else {
          const lit = over || focused;
          // The gear marks are small pictures, so fade them or they look worn.
          const picture = glyph.startsWith("equipment-");
          const size = Math.round(cell * (picture ? 0.62 : 0.5));
          const at = (cell - size) / 2;
          ui.ctx.save();
          if (picture) ui.ctx.globalAlpha *= lit ? 0.85 : 0.4;
          drawIcon(
            ui,
            { x: box.x + at, y: box.y + at, w: size, h: size },
            glyph,
            { color: lit ? palette.blue : palette.line },
          );
          ui.ctx.restore();
          if (
            !options.holdingItem?.() &&
            (focused || (over && ui.pointerType === "mouse"))
          )
            drawTextTip(ui, "equip-slot-tip", box, `${label}: choose gear`);
        }
      });
    if (status !== "ready") return height;
    // Beside the paint controls there is no room under the portrait.
    const controlsY = view.y + view.h + (painting || looks ? -controls - 6 : 6);
    const controlsWidth =
      painting || looks ? view.w - 12 : Math.min(240, view.w);
    const controlsX = view.x + (view.w - controlsWidth) / 2;
    if (!painting && !looks && controlsWidth - controls * 2 >= 96)
      drawText(
        ui,
        "Drag to turn",
        view.x + view.w / 2,
        controlsY + (controls - 14) / 2,
        { size: 14, color: palette.muted, align: "center" },
      );
    const turn = (angle: number) => {
      cancelIdleInvalidation();
      rotation += angle;
      preview?.setRotation(rotation);
      ui.invalidate();
    };
    drawIconButton(
      ui,
      "character-turn-left",
      "rotate-ccw",
      "Turn left",
      { x: controlsX, y: controlsY, w: controls, h: controls },
      () => turn(-Math.PI / 6),
    );
    drawIconButton(
      ui,
      "character-turn-right",
      "rotate-cw",
      "Turn right",
      {
        x: controlsX + controlsWidth - controls,
        y: controlsY,
        w: controls,
        h: controls,
      },
      () => turn(Math.PI / 6),
    );
    return height;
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
    const h = viewport?.h ?? r.h;
    const control = controlHeight(ui);
    const typesH = filter ? control : Math.max(40, control);
    const titleH = control + 8 + typesH + 8;
    // Render whole rows only, and keep page navigation above the list so it
    // stays put as the number of rows changes.
    const stride = gearRowHeight(ui, r.w) + ROW_GAP;
    const perPage = Math.max(1, Math.floor((h - titleH + ROW_GAP) / stride));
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
    drawIconButton(
      ui,
      "gear-back",
      "chevron-left",
      "Back to equipment",
      { x: r.x, y: r.y, w: control, h: control },
      () => navigate("Equipment"),
    );
    const pager = pages > 1 ? control * 2 + 54 : 0;
    const title = filter ? slotLabel(filter) : "Available gear";
    drawText(
      ui,
      rows.length ? `${title}: ${rows.length}` : title,
      r.x + control + 10,
      r.y + (control - 18) / 2,
      { size: 18, color: palette.text, width: r.w - control - 18 - pager },
    );
    if (pager) {
      const turn = (delta: number) => {
        gearPage = Math.max(0, Math.min(pages - 1, gearPage + delta));
        if (ui.keyboard && !disabled && options.equip)
          ui.focus = "gear-equip-" + rows[gearPage * perPage].id;
        ui.invalidate();
      };
      const x = r.x + r.w - pager;
      drawIconButton(
        ui,
        "gear-prev",
        "chevron-left",
        "Previous page",
        { x, y: r.y, w: control, h: control },
        () => turn(-1),
        { disabled: gearPage === 0 },
      );
      drawText(
        ui,
        gearPage + 1 + " / " + pages,
        x + pager / 2,
        r.y + (control - 15) / 2,
        { size: 15, color: palette.text, align: "center", width: 50 },
      );
      drawIconButton(
        ui,
        "gear-next",
        "chevron-right",
        "Next page",
        { x: x + pager - control, y: r.y, w: control, h: control },
        () => turn(1),
        { disabled: gearPage === pages - 1 },
      );
    }
    const second = { x: r.x, y: r.y + control + 8, w: r.w, h: typesH };
    if (filter)
      drawButton(ui, "gear-clear", "Show all gear", second, () =>
        navigate("Gear"),
      );
    else {
      const counts = { All: candidates.length, Hand: 0, Outfit: 0, Packs: 0 };
      for (const row of candidates)
        counts[gearType(row.definition.equipSlot)]++;
      drawCountTabs(
        ui,
        "gear-type",
        second,
        gearTypes.map((t) => ({ ...t, count: counts[t.label] })),
        category,
        (type) => navigate("Gear", undefined, type),
      );
    }
    if (!rows.length) {
      const emptyH = Math.max(100, Math.min(170, h - titleH));
      drawEmptyState(
        ui,
        "gear-empty",
        { x: r.x, y: r.y + titleH, w: r.w, h: emptyH },
        {
          icon: "shirt",
          title: "No gear to equip",
          detail: "Gear you carry or that is in a nearby locker shows here.",
        },
      );
      return titleH + emptyH;
    }
    shown.forEach((row, i) =>
      drawGearRow(
        ui,
        {
          x: r.x,
          y: r.y + titleH + i * stride,
          w: r.w,
          h: stride - ROW_GAP,
        },
        row,
        options.icon,
        () => options.equip?.(row.id, revision),
        disabled || !options.equip,
      ),
    );
    return titleH + shown.length * stride - ROW_GAP;
  }
  return {
    backGear() {
      if (page !== "Gear") return false;
      navigate("Equipment");
      return true;
    },
    draw(
      state: InventoryState,
      r: Rect,
      _name: string,
      pending: boolean,
      visibleViewport?: Rect,
      status?: CrewStatus,
    ) {
      const tabs = ui.phone ? 48 : controlHeight(ui);
      const top = tabs + 12;
      viewport = visibleViewport
        ? {
            ...visibleViewport,
            y: visibleViewport.y + top,
            h: visibleViewport.h - top,
          }
        : undefined;
      const pages: [string, string, KitIcon][] = [
        ["Equipment", "Equipment", "shirt"],
        ["Vitals", "Vitals", "heart"],
      ];
      if (options.cosmetics?.change)
        pages.push(["Looks", "Looks", "user"], ["Paint", "Paint", "palette"]);
      const biography = options.cosmetics?.biography?.();
      if (biography) pages.push(["Story", "Story", "book"]);
      const shown = page === "Gear" ? "Equipment" : page;
      if (ui.phone)
        ui.phone.pageLinks(
          ui,
          "character-page",
          r,
          pages.map((p) => p[0]),
          shown,
          (next) => navigate(next),
        );
      else
        drawTabs(
          ui,
          "character-page",
          { x: r.x, y: r.y, w: r.w, h: tabs },
          {
            items: pages.map(([, label, icon], i) => ({
              id: String(i),
              label,
              // Tabs paint their own small icon set; this lends them the full one.
              icon:
                r.w >= 340
                  ? (canvas: CanvasUI, box: Rect, color: string) =>
                      drawIcon(canvas, box, icon, { color })
                  : undefined,
            })),
            value: String(pages.findIndex(([id]) => id === shown)),
            change: (i) => navigate(pages[Number(i)][0]),
          },
        );
      const body = {
        ...r,
        y: r.y + top,
        h: Math.max(r.h - top, page === "Paint" ? 0 : 240),
      };
      const own = page === "Paint" || page === "Looks";
      if (page === "Equipment" || own)
        return (
          top +
          equipment(body, state, pending || (own && !status?.connected), status)
        );
      cancelIdleInvalidation();
      cancelDeadline();
      if (page === "Story" && biography)
        return top + storySheet(body, biography);
      return (
        top +
        (page === "Gear"
          ? choices(body, state, pending || !status?.connected)
          : vitals(body, state, status))
      );
    },
    dispose() {
      disposed = true;
      previewGeneration++;
      releasePreview();
    },
  };
}
