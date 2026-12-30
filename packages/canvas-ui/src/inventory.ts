import { gradeMark, gradedMaterial } from "@sidereal/content/material-stock";
import { downloads } from "@sidereal/render/asset-downloads";
import { uiTheme } from "@sidereal/ui/theme";
import {
  drawRepairStock,
  stockSource,
  stockWindow,
  withdrawStock,
  type RepairStock,
  type RepairTransfer,
} from "./repair-stock";
import type { RepairPace } from "@sidereal/sim/manufacturing";
import {
  drawSlot,
  drawForbidden,
  slotGrid,
  slotGrab,
  snapSlot,
  wireSlotDrag,
  slotDestination,
  holdStack,
  heldStack,
  registerGridReceiver,
  isTransferSlot,
  slotRefusal,
  SLOT_SIZE,
  type SlotFilter,
  type SlotStack,
} from "./slot-grid";
import { paintedIcon, paintKey } from "./gear-paint";
import { drawGlassMedia } from "./glass-media";
import { fixedPicture } from "./ink";
import { buttonWidth, drawButton, drawIconButton } from "./kit/display/button";
import { drawCallout, drawEmptyState } from "./kit/display/card";
import { drawIcon, type KitIcon } from "./kit/display/icon";
import { controlHeight, row } from "./kit/display/layout";
import {
  actionLabel,
  actionSpoken,
  clampLines,
  alpha,
  drawText,
  nameLines,
  nameText,
  textWidth,
} from "./kit/display/text";
import { scrollView } from "./kit/overlays/parts";
import { popupPanel } from "./kit/overlays/place";
import { drawTabs } from "./kit/overlays/tabs";
import {
  drawStackBadge,
  drawPlacementTarget,
  drawCapacity,
  drawCountTabs,
  drawSearchField,
} from "./inventory-controls";
import {
  FIRST_GEAR_ICONS,
  GEAR_ICON_SHEETS,
  type GearIconSheet,
} from "./gear-icon-sheets";
import iconCrops from "./inventory-icon-bounds.json";
import {
  characterComponentImageUrl,
  type EquipmentSlot,
} from "@sidereal/content/character-components";
import {
  crewWardrobeIconUrl,
  crewWardrobeItem,
  evaRating,
  isMaglockBoots,
  isPlainClothing,
  WARDROBE_DEFINITION_PREFIX,
} from "@sidereal/content/crew-wardrobe";
import {
  looseLook,
  schemeColours,
  type CrewAppearance,
} from "@sidereal/render/crew/appearance";
import { drawItemActions, type ItemAction } from "./item-actions";
import {
  canisterRefuelRefusal,
  canisterView,
  formatFuelLitres,
  shipTankNeedL,
  type ShipFuelState,
} from "./ship-refuel";
import {
  INVENTORY_DEFINITIONS,
  LIQUID_DENSITY_KG_PER_LITRE,
  inventoryDefinition,
  type InventoryDefinition,
} from "@sidereal/content/inventory";
import { fieldRecipesWith } from "@sidereal/content/field-bench";
import { strippedParts } from "@sidereal/content/taking-apart";
import { itemModel, itemModelIcon } from "@sidereal/content/item-models";
import { silencerFor, silencerItem } from "@sidereal/content/silencers";
import {
  itemDefinitionOf,
  itemHoldOf,
  itemRollOf,
  weaponDefinitionOf,
} from "@sidereal/content/item-presentation";
import {
  policyTakes,
  type ContainerSlotPolicy,
  type ContainerSlotSpec,
} from "@sidereal/sim/inventory-slot-policy";
import {
  holdsWeapons,
  carryRefusal,
  STORAGE_SHORTCUTS,
  storageShortcuts,
  type StorageShortcutId,
} from "@sidereal/sim/storage-shortcuts";
import {
  bayRefusal,
  bayView,
  bayFootprint,
  drawBay,
  hangsAt,
  layoutBays,
  type Bay,
} from "./inventory-bays";
import { askToDestroy, askToTakeApart } from "./item-binding";
import {
  compartmentError,
  compartmentAt,
  compartmentRotation,
  compartmentInterior,
  drawCompartment,
  UNAVAILABLE,
} from "./inventory-slots";
import { isCompatibleAmmoItem } from "@sidereal/content/weapon-ammunition";
import {
  inventoryMass,
  denseShells,
  stackLimit,
} from "@sidereal/sim/inventory";
import { CanvasUI, palette, type GridNavigation } from "./toolkit";
import { itemRarity, rarityLabel } from "./item-frame";
import {
  drawGridFocus,
  gridStep,
  gridNeighbor,
  itemNavigation,
  revealOffset,
  type FocusCell,
} from "./inventory-focus";
import { contains, type Rect } from "./layout";
import { WindowStack, type FloatingWindow } from "./windows";
import { workArea } from "./work-area";
import {
  createCharacterSheet,
  wornLook,
  type CharacterCosmetics,
  type CrewStatus,
} from "./character-sheet";
import { wornComparison } from "./item-compare";
import {
  drawItemTooltip,
  itemCategory,
  itemDescription,
  levelRefusal,
  supplyEffect,
  usedAtOnce,
  ITEM_CATEGORIES,
  type ItemCategory,
} from "./item-details";
import { isBulky } from "@sidereal/sim/carry-load";
import {
  actionBarRect,
  drawActionBar,
  ringBarRect,
  showsRings,
} from "./action-bar";
import type { AbilityState } from "./skills-window";
import { drawMedkitSlot, isMedkit, type MedkitHudState } from "./medkit-hud";
export interface InventoryItem {
  id: string;
  definitionId: string;
  quantity?: number;
  grade?: number;
  containerId: string;
  equipmentSlot: EquipmentSlot | "";
  x: number;
  y: number;
  rotated: boolean;
}
export interface InventoryContainer {
  /** Presentation only. The server owns the row and column counts. */
  scale?: number;
  filter?: SlotFilter;
  slotFilter?: (x: number, y: number) => SlotFilter | undefined;
  /** Includes nested cargo grids whose own placement ID is empty. */
  scopedCargo?: boolean;
  dryCargo?: boolean;
  /** Salvage or floor loot: items can only be taken out, never stored back in. */
  takeOnly?: boolean;
  salvageKind?: "corpse" | "ship_wreck";
  /** Epoch milliseconds when this salvage expires (presentation hint). */
  expiresAtMs?: number;
  /** Undefined is a free grid. Null means the policy could not be read. */
  slotPolicy?: ContainerSlotPolicy | null;
  placementId?: string;
  id: string;
  parentItemId: string;
  kind: "grid" | "liquid";
  name: string;
  width: number;
  height: number;
  maxMassKg: number;
  capacityLitres: number;
  amountLitres: number;
  liquidType: string;
  carried?: boolean;
}
export interface InventoryState {
  repairBays?: readonly RepairStock[];
  /** Present while aboard a ship so fuel canister menus can offer ship refuelling. */
  shipFuel?: ShipFuelState;
  revision: string;
  items: InventoryItem[];
  containers: InventoryContainer[];
  hotbar: { slot: number; itemId: string }[];
  carriedMassKg: number;
  carryLimitKg: number;
  medkit?: MedkitHudState;
}
export interface InventoryActions {
  transferRepairStock?(input: RepairTransfer): void;
  /** Rush Job (#471): how fast the bay works its next batches. */
  setRepairBayPace?(bay: RepairStock, pace: RepairPace): void;
  /** Optional bridge for external stack sources such as a production output. */
  receiveStack?(
    stack: SlotStack,
    containerId: string,
    x: number,
    y: number,
  ): void;
  openSupply?(itemId: string): void;
  /** Start using a medkit now. The server times it, and the player can still stop it. */
  useSupply?(itemId: string): void;
  /** Pour fuel from a reachable fuel canister into the current ship's fuel tank. */
  refuelShip?(containerId: string, litres: number): void;
  openOperation?(section: "stacks" | "liquids" | "weapon", id: string): void;
  setSuitGear?(itemId: string, slot: "helmet" | "boots", value: boolean): void;
  claimKit(): void;
  claimArmory?(): void;
  moveItem(input: {
    itemId: string;
    containerId: string;
    x: number;
    y: number;
    rotated: boolean;
  }): void;
  equipItem(itemId: string): void;
  transferItem?(itemId: string, containerId: string): void;
  /** Everything on a suit stand and everything worn change places. */
  swapOutfit?(containerId: string): void;
  /** At a tank: from the canister into the ship, or the other way. */
  useCanister?(containerId: string, shortcut: StorageShortcutId): void;
  takeAll?(containerId: string): void;
  storeAll?(containerId: string, destinationId: string): void;
  dropItem?(itemId: string): void;
  /** Out of a storage or off the floor into both arms: goods too large for a bag. */
  liftItem?(itemId: string): void;
  /** Put a silencer on a gun. Without one: take the one it has off. */
  fitSilencer?(gunId: string, silencerId?: string): void;
  /** For an item that is bound to the player, which cannot be dropped. */
  destroyItem?(itemId: string): void;
  useOrdinaryStock?(itemId: string, fromGrade: number, grade: number): void;
  /** There once Strip It is learned. `choose`: the player may pick the material. */
  takeApart?: {
    choose: boolean;
    run(itemId: string, material: string): void;
  };
  /** There once Field Bench is learned: make this out of the bag. */
  fieldBench?(productId: string): void;
  assignHotbar(slot: number, itemId: string): void;
  activateHotbar(slot: number): void;
}
/** The instance's pinned definition (X-2): two copies of one item may differ by revision. */
/** A window may outlive a cargo subscription or receive a new item before
 * its definition pin. Resolve only this grid's subtree, never other windows. */
export function inventoryPayloadKg(
  state: InventoryState,
  root: InventoryContainer,
): number | undefined {
  const containers = [root];
  const seen = new Set([root.id]);
  const items: InventoryItem[] = [];
  for (const grid of containers) {
    for (const item of state.items) {
      if (item.containerId !== grid.id) continue;
      items.push(item);
      for (const child of state.containers) {
        if (child.parentItemId !== item.id) continue;
        if (seen.has(child.id)) return undefined;
        seen.add(child.id);
        containers.push(child);
      }
    }
  }
  try {
    return inventoryMass(
      { items, containers },
      itemDefinitionOf,
      LIQUID_DENSITY_KG_PER_LITRE,
    ).containerMass(root.id);
  } catch {
    // Invalid or partial snapshots have unknown mass. Recompute on the
    // next paint, leaving server-side transfer validation untouched.
    return undefined;
  }
}
const definition = (item: InventoryItem) => itemDefinitionOf(item);
/** Why this silencer does not go on that gun: empty when it does, undefined for anything but a gun. */
function fitProblem(gun: InventoryItem, silencer: InventoryItem) {
  if (!weaponDefinitionOf(gun)) return undefined;
  const fits = silencerFor(gun.definitionId);
  return !fits
    ? "No silencer fits this gun"
    : fits.id !== silencer.definitionId
      ? `This gun takes the ${fits.name.toLowerCase()}`
      : itemRollOf(gun)?.silenced
        ? "It has a silencer already"
        : itemHoldOf(gun) === "test"
          ? "A test gun stays as it is"
          : "";
}
export function isCarried(state: InventoryState, item: InventoryItem) {
  return (
    !!item.equipmentSlot ||
    state.containers.some((c) => c.id === item.containerId && c.carried)
  );
}
/** Units of these goods that somebody has with them, not worn. */
const looseUnits = (state: InventoryState, definitionId: string) =>
  state.items
    .filter(
      (i) =>
        i.definitionId === definitionId &&
        !i.equipmentSlot &&
        itemHoldOf(i) !== "test" &&
        isCarried(state, i),
    )
    .reduce((n, i) => n + (i.quantity ?? 1), 0);
const ACTION_REQUIRES_USE = "Action slots hold what you wear or use";
/** The same rule as `assignHotbar` of the server. */
const fitsAction = (item: InventoryItem | undefined) =>
  !!item &&
  !!(itemDefinitionOf(item)?.equipSlot || supplyEffect(item.definitionId));
const QUICK_REQUIRES_CARRY = "Carry this item before binding a quick slot.";
/** Shared logical cell size; overflow scrolls instead of shrinking footprints. */
export const INVENTORY_CELL_SIZE = SLOT_SIZE;
function payload(item: InventoryItem, turned = item.rotated): SlotStack {
  const d = definition(item);
  return {
    id: item.id,
    definitionId: item.definitionId,
    quantity: item.quantity,
    width: turned ? d?.height : d?.width,
    height: turned ? d?.width : d?.height,
    tags: d ? [itemCategory(d), ...(d.equipSlot ? [d.equipSlot] : [])] : [],
  };
}
function gridRefusal(
  container: InventoryContainer,
  stack: SlotStack,
  x: number,
  y: number,
  w: number,
  h: number,
) {
  if (container.filter) {
    const reason = slotRefusal(stack, container.filter);
    if (reason) return reason;
  }
  if (container.slotFilter)
    for (let row = y; row < y + h; row++)
      for (let col = x; col < x + w; col++) {
        const rule = container.slotFilter(col, row);
        if (rule) {
          const reason = slotRefusal(stack, rule);
          if (reason) return reason;
        }
      }
}
/** Release glide into the landing spot (or back to the origin). */
const SETTLE_MS = 100;
/** Part of a stack goes into a weapon of the ship or a magazine, or out of it. How many of them, and
 * the stack they are put to; undefined where a thing moves whole. The server counts for itself. */
export function stackPart(
  state: InventoryState,
  item: InventoryItem,
  container: InventoryContainer,
  { x, y, w, h }: Rect,
): { quantity: number; onto?: InventoryItem; reason?: string } | undefined {
  const d = definition(item),
    source = state.containers.find((c) => c.id === item.containerId);
  if (
    (d?.maxStack ?? 1) <= 1 ||
    (!gradedMaterial(item.definitionId) &&
      !denseShells(source, item.definitionId) &&
      !denseShells(container, item.definitionId) &&
      !(source?.slotPolicy?.maxKgPerSlot || container.slotPolicy?.maxKgPerSlot))
  )
    return undefined;
  const onto = state.items.find((other) => {
    if (
      other.id === item.id ||
      other.containerId !== container.id ||
      other.definitionId !== item.definitionId ||
      (other.grade ?? 1) !== (item.grade ?? 1)
    )
      return false;
    const ow = other.rotated ? d!.height : d!.width,
      oh = other.rotated ? d!.width : d!.height;
    return (
      x < other.x + ow && x + w > other.x && y < other.y + oh && y + h > other.y
    );
  });
  const room = stackLimit(container, d!) - (onto?.quantity ?? 0),
    carried =
      container.carried && !isCarried(state, item)
        ? Math.floor(
            (state.carryLimitKg - state.carriedMassKg) / d!.massKg + 1e-9,
          )
        : Infinity;
  return {
    quantity: Math.max(0, Math.min(item.quantity ?? 1, room, carried)),
    onto,
    ...(room <= 0
      ? { reason: "Full" }
      : carried <= 0
        ? { reason: "Too heavy to carry" }
        : {}),
  };
}
const masses = new WeakMap<
  InventoryState,
  ReturnType<typeof inventoryMass> | null
>();
/** Weighed once for each state: a drag asks for every cell and every frame. */
function massOf(state: InventoryState, itemId: string) {
  let known = masses.get(state);
  if (known === undefined) {
    try {
      known = inventoryMass(
        state,
        itemDefinitionOf,
        LIQUID_DENSITY_KG_PER_LITRE,
      );
    } catch {
      // Partial snapshots have unknown mass. The server still checks it.
      known = null;
    }
    masses.set(state, known);
  }
  return known?.itemMass(itemId);
}
export function inventoryPlacement(
  state: InventoryState,
  item: InventoryItem,
  container: InventoryContainer,
  x: number,
  y: number,
  rotated: boolean,
): string | undefined {
  const d = definition(item);
  if (!d) return "Unknown item";
  const w = rotated ? d.height : d.width,
    h = rotated ? d.width : d.height;
  if (container.kind !== "grid")
    return "Liquid storage accepts volume, not item slots";
  if (container.takeOnly) return "Items can only be taken out of salvage";
  if (x < 0 || y < 0 || x + w > container.width || y + h > container.height)
    return "Item extends outside this container";
  if (container.filter || container.slotFilter) {
    const reason = gridRefusal(container, payload(item, rotated), x, y, w, h);
    if (reason) return reason;
  }
  const part = stackPart(state, item, container, { x, y, w, h });
  if (part?.reason) return part.reason;
  if (container.slotPolicy !== undefined && !part?.onto) {
    const reason = compartmentError(state, container, {
      ...item,
      quantity: part?.quantity ?? item.quantity,
      containerId: container.id,
      x,
      y,
      rotated,
    });
    if (reason) return reason;
  }
  // Before what is in the way: no other place helps against weight. Of a stack some still fits above.
  if (!part && container.carried && !isCarried(state, item)) {
    const reason = carryRefusal(
      massOf(state, item.id) ?? 0,
      state.carryLimitKg - state.carriedMassKg,
    );
    if (reason) return reason;
  }
  for (const other of state.items) {
    if (
      other.id === item.id ||
      other === part?.onto ||
      other.containerId !== container.id
    )
      continue;
    const o = definition(other);
    if (!o) continue;
    const ow = other.rotated ? o.height : o.width,
      oh = other.rotated ? o.width : o.height;
    if (
      x < other.x + ow &&
      x + w > other.x &&
      y < other.y + oh &&
      y + h > other.y
    )
      return "These slots are occupied";
  }
  let ancestor: InventoryContainer | undefined = container;
  const seen = new Set<string>();
  while (ancestor?.parentItemId) {
    if (ancestor.parentItemId === item.id)
      return "A container cannot hold itself";
    if (seen.has(ancestor.id)) return "Invalid container nesting";
    seen.add(ancestor.id);
    const parent = state.items.find((i) => i.id === ancestor!.parentItemId);
    ancestor = state.containers.find((c) => c.id === parent?.containerId);
  }
  return undefined;
}
/**
 * Rotation of an inventory icon inside its rect. r001 grid icons are rendered at the item's
 * footprint in its natural (unrotated) view, so they turn a quarter (muzzle up) exactly when the
 * rect's long side is the other axis: a rotated placement, or a legacy portrait footprint. Legacy
 * square catalogue icons keep their diagonal rifle presentation.
 */
export function iconAngle(
  d: Pick<InventoryDefinition, "crewItemId" | "pose"> &
    Partial<Pick<InventoryDefinition, "width" | "height">>,
  r: { w: number; h: number },
  imageW: number,
  imageH: number,
) {
  if (d.crewItemId) {
    const rectPortrait = r.h > r.w * 1.05,
      rectLandscape = r.w > r.h * 1.05;
    const imagePortrait = imageH > imageW * 1.05,
      imageLandscape = imageW > imageH * 1.05;
    return (rectPortrait && imageLandscape) || (rectLandscape && imagePortrait)
      ? -Math.PI / 2
      : 0;
  }
  if (d.pose === "rifle") return r.h > r.w * 1.15 ? -1.35 : -1.05;
  // A long thing stored on end, such as a missile, has its picture on end too,
  // nose up: the pictures have it on the left.
  const { width = 1, height = 1 } = d;
  return width > height && imageW > imageH && r.h > r.w * 1.05
    ? Math.PI / 2
    : 0;
}
// Built by scripts/build_inventory_icon_bounds.py. Different revisions and aspect
// ratios may share an asset ID, so both caches use the exact image URL.
const iconBounds: Readonly<Record<string, readonly number[]>> = iconCrops;
// Image completion belongs to the canvas that requested it. A remounted HUD
// must not wait for a callback attached to the previous (disposed) canvas.
const inventoryIcons = new WeakMap<CanvasUI, Map<string, HTMLImageElement>>();
const failures = new Map<string, number>();
export function inventoryIconUrl(d: InventoryDefinition) {
  const model = itemModelIcon(d);
  if (model) return model;
  if (d.iconUrl) return d.iconUrl;
  const wardrobe =
    d.wardrobeId ||
    (d.id.startsWith(WARDROBE_DEFINITION_PREFIX) ? d.id : undefined);
  const part = wardrobe && crewWardrobeItem(wardrobe);
  if (part) return crewWardrobeIconUrl(part.id);
  if (d.characterComponentId)
    return characterComponentImageUrl(d.characterComponentId);
  return "/assets/equipment/icons/" + encodeURIComponent(d.assetId) + ".png";
}
export function requestIcon(ui: CanvasUI, key: string) {
  if (typeof Image === "undefined") return undefined;
  let cache = inventoryIcons.get(ui);
  if (!cache) {
    cache = new Map();
    inventoryIcons.set(ui, cache);
  }
  let bitmap = cache.get(key);
  if (!bitmap) {
    bitmap = new Image();
    bitmap.decoding = "async";
    bitmap.onload = () => ui.invalidate();
    bitmap.onerror = () => {
      // A release or a dropped connection can lose one request. Ask again, ever less often.
      const wait = Math.min(60, 2 ** (failures.get(key) ?? 1));
      failures.set(key, (failures.get(key) ?? 1) + 1);
      setTimeout(() => {
        cache.delete(key);
        ui.invalidate();
      }, wait * 1000);
    };
    bitmap.src = downloads.address(key);
    cache.set(key, bitmap);
  }
  return bitmap;
}

// Different garments can share a legacy icon. Match by definition and
// preserve any explicitly pinned override from the item presentation source.
const garments = new Map<
  string,
  { source?: string; bounds: readonly number[]; sheet: GearIconSheet }
>();
for (const d of INVENTORY_DEFINITIONS) {
  const sheet = [FIRST_GEAR_ICONS, ...GEAR_ICON_SHEETS].find((s) =>
    Object.hasOwn(s.cells, d.id),
  );
  if (!sheet) continue;
  const cell = sheet.cells[d.id],
    { columns, size } = sheet;
  const x = (cell % columns) * size,
    y = Math.floor(cell / columns) * size;
  garments.set(d.id, {
    source: d.iconUrl,
    bounds: [x, y, x + size, y + size],
    sheet,
  });
}

const MAX_SCALED_ICON_CACHE = 256;
type ScaledIconSurface = OffscreenCanvas | HTMLCanvasElement;
const scaledIconCache = new Map<string, ScaledIconSurface>();
let nextIconImageId = 1;
const iconImageIds = new WeakMap<object, number>();

/** Clear the pre-scaled inventory icon cache (useful in tests and teardown). */
export function clearScaledIconCache() {
  scaledIconCache.clear();
}

function iconImageId(image: object): number {
  let id = iconImageIds.get(image);
  if (id === undefined) {
    id = nextIconImageId++;
    iconImageIds.set(image, id);
  }
  return id;
}

function resolveIconScale(ctx: CanvasRenderingContext2D): number {
  const t =
    typeof ctx.getTransform === "function" ? ctx.getTransform() : undefined;
  const raw =
    t && typeof t.a === "number" && Number.isFinite(t.a)
      ? typeof t.b === "number" && Number.isFinite(t.b)
        ? Math.hypot(t.a, t.b)
        : Math.abs(t.a)
      : 1;
  return Math.min(3, Math.max(1, Math.round(raw * 4) / 4));
}

function createIconScratch(
  width: number,
  height: number,
): {
  surface: ScaledIconSurface;
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
} | null {
  try {
    if (typeof OffscreenCanvas === "function") {
      const surface = new OffscreenCanvas(width, height);
      // Kept out of the memory of the graphics card: one picture from there makes the browser paint
      // the whole interface the slow way.
      const ctx = surface.getContext("2d", { willReadFrequently: true });
      if (ctx && typeof ctx.drawImage === "function") {
        return { surface, ctx };
      }
    }
  } catch {
    // Fall through to HTMLCanvasElement or direct draw.
  }
  try {
    if (
      typeof document !== "undefined" &&
      typeof document.createElement === "function"
    ) {
      const surface = document.createElement("canvas");
      surface.width = width;
      surface.height = height;
      // Kept out of the memory of the graphics card: one picture from there makes the browser paint
      // the whole interface the slow way.
      const ctx = surface.getContext("2d", { willReadFrequently: true });
      if (ctx && typeof ctx.drawImage === "function") {
        return { surface, ctx };
      }
    }
  } catch {
    // Fall through to direct draw.
  }
  return null;
}

function getScaledIcon(
  source: HTMLImageElement | HTMLCanvasElement,
  crop: Rect | undefined,
  w: number,
  h: number,
  dpr: number,
  tint = "",
): ScaledIconSurface | null {
  const pw = Math.max(1, Math.round(w * dpr));
  const ph = Math.max(1, Math.round(h * dpr));
  if (!Number.isFinite(pw + ph) || pw > 512 || ph > 512) return null;
  const cropKey = crop ? `${crop.x},${crop.y},${crop.w},${crop.h}` : "full";
  const cacheKey = `${iconImageId(source)}:${cropKey}:${pw}x${ph}:${tint}`;
  const cached = scaledIconCache.get(cacheKey);
  if (cached) {
    scaledIconCache.delete(cacheKey);
    scaledIconCache.set(cacheKey, cached);
    return cached;
  }
  const scratch = createIconScratch(pw, ph);
  if (!scratch) return null;
  try {
    scratch.ctx.imageSmoothingEnabled = true;
    scratch.ctx.imageSmoothingQuality = "high";
    if (crop) {
      scratch.ctx.drawImage(
        source,
        crop.x,
        crop.y,
        crop.w,
        crop.h,
        0,
        0,
        pw,
        ph,
      );
    } else {
      scratch.ctx.drawImage(source, 0, 0, pw, ph);
    }
  } catch {
    return null;
  }
  if (scaledIconCache.size >= MAX_SCALED_ICON_CACHE) {
    const oldest = scaledIconCache.keys().next().value;
    if (oldest !== undefined) scaledIconCache.delete(oldest);
  }
  scaledIconCache.set(cacheKey, fixedPicture(scratch.surface));
  return scratch.surface;
}

/** Where the bag finds the picture of a worn item: a cell of a sheet drawn from the worn models.
 * Undefined for an item with a picture file of its own (`inventoryIconUrl`). The backpack has both:
 * only the sheet can show it in the colours of the character who wears it. */
export function gearPicture(d: InventoryDefinition, worn = false) {
  if (!worn && itemModel(d)?.icon) return undefined;
  const garment = garments.get(d.id);
  return garment && (!d.iconUrl || d.iconUrl === garment.source)
    ? garment
    : undefined;
}

export { icon as drawItemPicture, drawSlot };
/** The shared atlas is baked from the worn meshes. No scene or rig is loaded by the HUD. */
function icon(
  ui: CanvasUI,
  d: InventoryDefinition,
  r: Rect,
  look?: CrewAppearance,
) {
  if (r.w <= 0 || r.h <= 0) return;
  const drawn = gearPicture(d, !!look);
  const crop = drawn?.bounds;
  const key = drawn ? drawn.sheet.url : inventoryIconUrl(d);
  const bitmap = requestIcon(ui, key);
  if (bitmap?.complete && bitmap.naturalWidth) {
    const [sx, sy, ex, ey] = crop ??
      iconBounds[key] ?? [0, 0, bitmap.naturalWidth, bitmap.naturalHeight];
    const tint =
      crop &&
      paintKey(
        look && isPlainClothing(d.id)
          ? { ...look, ...schemeColours(look) }
          : look,
      );
    const painted =
      tint &&
      drawn &&
      paintedIcon(
        ui,
        bitmap,
        requestIcon(ui, drawn.sheet.maskUrl)!,
        sx,
        sy,
        drawn.sheet.size,
        tint,
      );
    const sw = ex - sx,
      sh = ey - sy;
    const angle = iconAngle(d, r, sw, sh);
    const cosine = Math.abs(Math.cos(angle)),
      sine = Math.abs(Math.sin(angle));
    const scale =
      (crop ? 0.96 : 0.88) *
      Math.min(
        r.w / (cosine * sw + sine * sh),
        r.h / (sine * sw + cosine * sh),
      );
    // Keep rotated legacy icons on the same crop and clipping path as the gear sheet.
    const w = sw * scale,
      h = sh * scale;
    const ctx = ui.ctx;
    const source = painted || bitmap;
    const srcCrop = painted ? undefined : { x: sx, y: sy, w: sw, h: sh };
    const preScaled = getScaledIcon(
      source,
      srcCrop,
      w,
      h,
      resolveIconScale(ctx),
      // Repainting a cell reuses its canvas.
      painted ? tint : "",
    );
    ctx.save();
    ctx.translate(r.x + r.w / 2, r.y + r.h / 2);
    if (angle) ctx.rotate(angle);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = preScaled && !angle ? "low" : "high";
    drawGlassMedia(
      ui,
      { x: -w / 2, y: -h / 2, w, h },
      preScaled
        ? {
            image: preScaled,
            alt: d.name,
          }
        : {
            image: source,
            crop: srcCrop,
            alt: d.name,
          },
    );
    ctx.restore();
    return;
  }
  // Not loaded yet. A plain sign, which nobody takes for the picture of the item.
  const size = 0.5 * Math.min(r.w, r.h, 80);
  drawIcon(
    ui,
    {
      x: r.x + (r.w - size) / 2,
      y: r.y + (r.h - size) / 2,
      w: size,
      h: size,
    },
    "package",
    { color: palette.muted },
  );
}
export function createInventoryUI(
  ui: CanvasUI,
  actions: InventoryActions,
  cosmetics?: CharacterCosmetics,
  options?: {
    bounds?: () => Rect | undefined;
    hideHotbar?: boolean;
    share?: (id: string, name: string) => void;
    chatOpen?: () => boolean;
  },
) {
  const stack = new WindowStack(ui);
  // WindowStack leaves a 16px bottom margin. Keep a 4px gap above the hotbar.
  const windowHeight = () =>
    ui.height >= 500 ? actionBarRect(ui.width, ui.height).y + 12 : ui.height;
  type Filters = {
    category: ItemCategory;
    query: string;
    sort: "Name" | "Type";
    view: "icons" | "grid";
    /** Search and filters are folded away on a short screen until asked for. */
    tools: boolean;
    material?: string;
    scrollX: number;
  };
  const filtered = (f: Filters) => !!f.query.trim() || f.category !== "All";
  const filters = new Map<string, Filters>();
  const filterFor = (id: string) => {
    if (!filters.has(id))
      filters.set(id, {
        category: "All",
        query: "",
        sort: "Name",
        view: "grid",
        tools: false,
        scrollX: 0,
      });
    return filters.get(id)!;
  };
  let selected = "",
    rotated = false,
    message = "",
    activeContainer = "";
  let dragging: { id: string; source: string } | undefined;
  // Where the pointer holds the item, as a fraction of its footprint. The held item keeps this
  // point under the pointer (no pickup jump) and follows it 1:1 until a grid shows it on its cells.
  let grab = { fx: 0, fy: 0 };
  // A short release glide (landing or return) and the item whose move awaits the server.
  let settle:
    | {
        d: InventoryDefinition;
        from: Rect;
        to: Rect;
        start: number;
        fade: boolean;
      }
    | undefined;
  let inFlight:
    | { itemId: string; revision: string; rect?: Rect; until: number }
    | undefined;
  // Hover tooltips stay hidden after a drop until the pointer moves away from where it was
  // released, so the item just placed under the pointer does not pop its details over the grid.
  let tooltipQuiet: { x: number; y: number } | undefined;
  let context:
    | {
        itemId: string;
        trigger: string;
        anchor?: Rect;
        keyboard: boolean;
        revision: string;
      }
    | undefined;
  /** Item whose details a touch player opened from its menu. */
  let inspecting: { itemId: string; anchor: Rect } | undefined;
  let noticeHeight = 64;
  let current:
    | { state: InventoryState; pending: boolean; status?: CrewStatus }
    | undefined;
  let targets: {
    window: string;
    container: InventoryContainer;
    rect: Rect;
    cell: number;
    column: number;
    limitX: number;
    /** Places of a rack or stand, on the screen. */
    bays?: readonly Bay[];
    visible?: Rect;
  }[] = [];
  let panes: { window: string; container: InventoryContainer; rect: Rect }[] =
    [];
  let itemHits = new Map<
    string,
    { item: InventoryItem; rect: Rect; window: string }
  >();
  let quickBindings: (string | undefined)[] = [];
  let keyboardDrop:
    { box: Rect; viewport: Rect; reason?: string; turned: boolean } | undefined;
  let restoreSource: (() => void) | undefined;
  const invalidate = () => ui.invalidate();
  const cancelHeld = () => {
    holdStack(ui, "inventory");
    selected = "";
    restoreSource = undefined;
    dragging = undefined;
    ui.holding = false;
    invalidate();
  };
  /** Pick up an item held at (px, py) inside its drawn box; no point holds it by the corner. */
  function select(item: InventoryItem, box?: Rect, px?: number, py?: number) {
    selected = item.id;
    holdStack(ui, "inventory", payload(item));
    rotated = item.rotated;
    context = undefined;
    inspecting = undefined;
    message = "";
    grab = box ? slotGrab(box, px, py) : { fx: 0, fy: 0 };
    ui.holding = true;
    invalidate();
  }
  /** Drawn footprint of a held item at a logical cell size. */
  function footprint(d: InventoryDefinition, turned: boolean, cell: number) {
    return {
      w: (turned ? d.height : d.width) * cell - 4,
      h: (turned ? d.width : d.height) * cell - 4,
    };
  }
  /** The held item's box: the grabbed point stays exactly under the pointer. */
  function heldBox(
    d: InventoryDefinition,
    px: number,
    py: number,
    cell: number = INVENTORY_CELL_SIZE,
  ): Rect {
    const size = footprint(d, rotated, cell);
    return {
      x: px - grab.fx * size.w,
      y: py - grab.fy * size.h,
      ...size,
    };
  }
  const reducedMotion = () => cosmetics?.reducedMotion?.() ?? false;
  /** Basic clothing keeps the wearer's colours in a bag too. */
  const itemIcon: typeof icon = (ui, d, r, look) =>
    icon(
      ui,
      d,
      r,
      look ??
        (isPlainClothing(d.id)
          ? cosmetics?.appearance?.()
          : looseLook(d, cosmetics?.appearance?.())),
    );
  /** The icon of one item, in the colours it is worn in while it is equipped. */
  const iconOf =
    (state: InventoryState, item: InventoryItem): typeof icon =>
    (ui, d, r) =>
      itemIcon(
        ui,
        d,
        r,
        item.equipmentSlot ? wornLook(cosmetics, state.items) : undefined,
      );
  /** Release glide, about 100 ms, from where the item was let go to where it lands. */
  function glide(d: InventoryDefinition, from: Rect, to: Rect, fade = false) {
    settle = reducedMotion()
      ? undefined
      : {
          d,
          from,
          to,
          start: performance.now(),
          fade,
        };
  }
  function transfer(item: InventoryItem, containerId = "") {
    if (!current || current.pending) return;
    const destination = current.state.containers.find(
      (c) => c.id === containerId,
    );
    if (
      destination?.slotPolicy !== undefined &&
      compartmentError(current.state, destination)
    ) {
      message = UNAVAILABLE;
      return;
    }
    if (
      actions.transferItem &&
      !destination?.slotFilter &&
      !destination?.filter
    )
      actions.transferItem(item.id, containerId);
    else {
      const pack = current.state.items.find((i) => i.equipmentSlot === "back");
      const containers = containerId
        ? current.state.containers.filter((c) => c.id === containerId)
        : current.state.containers.filter(
            (c) =>
              c.parentItemId === pack?.id || (!c.parentItemId && c.carried),
          );
      let fit = false;
      for (const c of containers) {
        if (fit) break;
        if (c.slotPolicy !== undefined) {
          for (const slot of c.slotPolicy?.slots ?? []) {
            const turned = compartmentRotation(slot, item, item.rotated);
            if (
              inventoryPlacement(current.state, item, c, slot.x, slot.y, turned)
            )
              continue;
            actions.moveItem({
              itemId: item.id,
              containerId: c.id,
              x: slot.x,
              y: slot.y,
              rotated: turned,
            });
            fit = true;
            break;
          }
          continue;
        }
        for (let y = 0; y < c.height && !fit; y++)
          for (let x = 0; x < c.width && !fit; x++)
            if (
              !inventoryPlacement(current.state, item, c, x, y, item.rotated)
            ) {
              actions.moveItem({
                itemId: item.id,
                containerId: c.id,
                x,
                y,
                rotated: item.rotated,
              });
              fit = true;
            }
      }
      if (!fit) message = "No room in the destination";
    }
    cancelHeld();
  }
  function openTransferContainer() {
    return [...stack.windows]
      .reverse()
      .map((w) => current?.state.containers.find((c) => c.id === w.id))
      .find(
        (c) =>
          c?.kind === "grid" &&
          !c.carried &&
          !c.takeOnly &&
          !c.placementId?.startsWith("ground:"),
      );
  }
  function linkShortcut(state: InventoryState, item: InventoryItem) {
    return (
      options?.share &&
      !item.equipmentSlot &&
      isCarried(state, item) &&
      (!openTransferContainer() || options.chatOpen?.())
    );
  }
  function quickTransfer(item: InventoryItem) {
    if (!current) return;
    const source = current.state.containers.find(
      (c) => c.id === item.containerId,
    );
    const other = openTransferContainer();
    transfer(
      item,
      (item.equipmentSlot || source?.carried) && other ? other.id : "",
    );
  }
  function rotateSelected() {
    if (!selected || !current) return false;
    if (!current.pending) {
      rotated = !rotated;
      const item = current.state.items.find((i) => i.id === selected);
      if (item) holdStack(ui, "inventory", payload(item, rotated));
      // A quarter turn transposes the footprint; transposing the grab point keeps the
      // pointer on the same part of the item.
      grab = { fx: grab.fy, fy: grab.fx };
      invalidate();
    }
    return true;
  }
  function equipTarget(item: InventoryItem) {
    if (item.equipmentSlot || (item.quantity ?? 1) !== 1 || levelRefusal(item))
      return;
    return definition(item)?.equipSlot;
  }
  let compatibleSlot: ReturnType<typeof equipTarget>;
  const characterSheet = createCharacterSheet(ui, {
    cosmetics,
    icon: itemIcon,
    onPageChange: () => {
      const sheet = stack.windows.find((w) => w.id === "character");
      if (sheet) sheet.scroll = 0;
      cancelHeld();
    },
    equip: (id, revision) => {
      if (!current || current.pending || !current.status?.connected) return;
      if (
        current.state.revision !== revision ||
        !current.state.items.some((i) => i.id === id && !i.equipmentSlot)
      ) {
        message = "Gear changed. Choose again.";
        invalidate();
        return;
      }
      actions.equipItem(id);
    },
    equipment: (slot) => {
      if (!current || current.pending) return;
      const item = current.state.items.find((i) => i.equipmentSlot === slot);
      if (item && ui.phone) ui.phone.inspectWorn(ui, item);
      else if (item) select(item);
    },
    holdingItem: () => !!selected,
    compatibleSlot: () => compatibleSlot,
    equipmentFeedback: (slot) => {
      if (!selected || !current) return;
      if (current.pending || current.status?.connected === false)
        return "disabled";
      if (slot === compatibleSlot) return "accept";
      if (
        slot === "back" &&
        current.state.items.some((i) => i.equipmentSlot === "back")
      )
        return;
      return "reject";
    },
    equipmentHit: (slot, box) => {
      const item = current?.state.items.find((i) => i.equipmentSlot === slot);
      if (item && !ui.phone)
        wireItem(ui.hits[ui.hits.length - 1], item, box, "character");
    },
  });
  // A phone on its side gives windows the whole screen.
  const shortScreen = () => ui.height < 500;
  const windowBounds = () =>
    options?.bounds?.() ??
    (shortScreen() ? { x: 0, y: 0, w: ui.width, h: ui.height } : undefined);
  /** A wall holder for one thing: that thing is all there is to show. */
  const holdsOne = ({ slotPolicy }: Pick<InventoryContainer, "slotPolicy">) =>
    bayView(slotPolicy) === "rack" && slotPolicy!.slots.length === 1;
  /** Painted height of each storage window's content. */
  const contentHeights = new Map<string, number>();
  /** A storage window is as large as what it stores needs, up to the screen. */
  function storageSize(id: string) {
    const c = current?.state.containers.find((entry) => entry.id === id);
    if (!c) return { w: 620, h: 640 };
    if (c.kind === "liquid") return { w: 340, h: 68 + 78 };
    const grid = c.width * INVENTORY_CELL_SIZE;
    return {
      // A phone on its side puts the controls beside the grid, if both fit.
      w: shortScreen()
        ? Math.max(640, Math.min(ui.width - 16, grid + 262))
        : holdsOne(c)
          ? 340
          : c.slotPolicy
            ? 620
            : gridWidth(c.width),
      h: 68 + (contentHeights.get(id) ?? 142 + c.height * INVENTORY_CELL_SIZE),
    };
  }
  /** Beside the person there is room for all columns of a grid. */
  const gridWidth = (cells: number) =>
    Math.max(
      440,
      Math.min(workArea(ui) ? 820 : 620, cells * INVENTORY_CELL_SIZE + 44),
    );
  const bagWidth = () => {
    const state = workArea(ui) && current?.state,
      pack = state && state.items.find((i) => i.equipmentSlot === "back"),
      grid = pack && state.containers.find((c) => c.parentItemId === pack.id);
    return grid?.kind === "grid" ? gridWidth(grid.width) : 440;
  };
  function windowSize(id: string) {
    const repair = id.startsWith("repair-stock:");
    const sheet = id === "character";
    if (!repair && !sheet && id !== "inventory") {
      const { w, h } = storageSize(id);
      const most = shortScreen()
        ? Math.max(200, ui.height - 16)
        : Math.min(640, Math.max(290, ui.height - 178));
      return { w, h: Math.min(h, most) };
    }
    if (shortScreen())
      return { w: repair ? 460 : 640, h: Math.max(200, ui.height - 16) };
    return {
      w: repair ? 460 : id === "inventory" ? bagWidth() : 620,
      h: Math.max(
        290,
        Math.min(
          sheet ? 680 : id === "inventory" ? 566 : repair ? 776 : 640,
          ui.height - (sheet ? 128 : 178),
        ),
      ),
    };
  }
  function open(id: string) {
    const repair = id.startsWith("repair-stock:");
    stack.open(
      id,
      {
        x: repair && ui.width >= 1000 ? ui.width - 476 : 8,
        y: 64,
        ...windowSize(id),
      },
      400,
      undefined,
      id === "inventory" ? "left" : "right",
    );
    stack.clamp(ui.width, windowHeight(), windowBounds());
    invalidate();
  }
  /** The storage that brought the bag with it takes it away again. */
  let bagWith = "";
  function closeWindow(id: string) {
    if (id === bagWith || id === "inventory") {
      if (id === bagWith) stack.close("inventory");
      bagWith = "";
    }
    stack.close(id);
    contentHeights.delete(id);
    context = undefined;
    inspecting = undefined;
    if (!stack.windows.length) cancelHeld();
    invalidate();
  }
  function toggle(id: string) {
    if (stack.windows.some((w) => w.id === id)) closeWindow(id);
    else open(id);
  }
  function place(
    item: InventoryItem,
    target: (typeof targets)[number],
    x: number,
    y: number,
    turned = rotated,
  ) {
    if (!current || current.pending) return;
    message =
      inventoryPlacement(current.state, item, target.container, x, y, turned) ??
      "";
    if (!message) {
      actions.moveItem({
        itemId: item.id,
        containerId: target.container.id,
        x,
        y,
        rotated: turned,
      });
      cancelHeld();
    }
    invalidate();
  }
  /**
   * Where the held item would land if released at (px, py), and the intent that release sends.
   * The same answer draws the drop outline and performs the drop, so the outline never lies
   * about which target is chosen. It is only a prediction: the server validates every intent.
   */
  type Landing = {
    clip?: Rect;
    /** Outline target: the landing footprint in a grid, or the slot/tab/icon under the pointer. */
    rect?: Rect;
    valid: boolean;
    /** Why an invalid release is refused, shown beside the item. */
    reason?: string;
    /** Local-only binding (quick slot): the item does not leave its place. */
    bind?: boolean;
    /** The item keeps its footprint here (grid placement or equipment slot). */
    holds?: boolean;
    equipment?: boolean;
    disabled?: boolean;
    framed?: boolean;
    /** Releasing puts a click-held item back where it came from. */
    cancel?: boolean;
    label?: string;
    commit?: () => void;
  };
  function landing(item: InventoryItem, px: number, py: number): Landing {
    const state = current!.state;
    const overlay = [...ui.hits]
      .reverse()
      .find((h) => contains(h.rect, px, py));
    const d = definition(item);
    // Physical grid moves always use grab-relative placement, even before the first drag repaint.
    const destination = isTransferSlot(overlay)
      ? slotDestination(overlay, payload(item, rotated))
      : undefined;
    if (destination && overlay) {
      return {
        rect: overlay.rect,
        framed: true,
        valid: !!destination.receive,
        reason: destination.reason,
        disabled: destination.disabled,
        commit: () => {
          destination.receive?.(payload(item, rotated));
          cancelHeld();
        },
      };
    }
    if (overlay?.id.startsWith("quick-slot-")) {
      if (!isCarried(state, item))
        return {
          rect: overlay.rect,
          framed: true,
          valid: false,
          reason: QUICK_REQUIRES_CARRY,
        };
      return {
        rect: overlay.rect,
        framed: true,
        valid: true,
        bind: true,
        commit: () => {
          bindQuick(Number(overlay.id.slice(11)), item);
        },
      };
    }
    if (overlay?.id.startsWith("tool-")) {
      const n = Number(overlay.id.slice(5));
      return n < 5
        ? {
            rect: overlay.rect,
            framed: true,
            valid: fitsAction(item),
            reason: fitsAction(item) ? undefined : ACTION_REQUIRES_USE,
            bind: true,
            commit: () => {
              actions.assignHotbar(n, item.id);
              cancelHeld();
            },
          }
        : {
            rect: overlay.rect,
            framed: true,
            valid: false,
            disabled: true,
            reason: "Action slots 6 to 8 cannot hold items",
          };
    }
    const top = stack.at(px, py);
    if (overlay?.id.startsWith("storage-tab-")) {
      const target = state.containers.find(
        (c) => c.id === overlay.id.slice(12),
      );
      if (target)
        return {
          rect: overlay.rect,
          valid: true,
          commit: () => transfer(item, target.id),
        };
    }
    const onto = overlay && itemHits.get(overlay.id)?.item;
    const child =
      onto &&
      onto.id !== item.id &&
      (top?.id !== "character" || d?.equipSlot !== "back") &&
      state.containers.find(
        (c) => c.parentItemId === onto.id && c.kind === "grid",
      );
    if (child)
      return {
        rect: overlay!.rect,
        valid: true,
        commit: () => transfer(item, child.id),
      };
    if (onto && silencerItem(item.definitionId) && actions.fitSilencer) {
      const problem = fitProblem(onto, item),
        reason =
          problem === "" && !isCarried(state, onto)
            ? "Pick the gun up first"
            : problem;
      if (reason !== undefined)
        return reason
          ? { rect: overlay!.rect, framed: true, valid: false, reason }
          : {
              rect: overlay!.rect,
              valid: true,
              label: "Fit to the " + definition(onto)?.name,
              commit: () => {
                actions.fitSilencer!(onto.id, item.id);
                cancelHeld();
              },
            };
    }
    if (onto?.id === item.id && !dragging)
      return { valid: true, cancel: true, commit: cancelHeld };
    if (top?.id === "character" && overlay?.id.startsWith("equip-slot-")) {
      const slot = overlay.id.slice(11);
      if (slot === "back" && d?.equipSlot !== "back") {
        const pack = state.items.find((i) => i.equipmentSlot === "back"),
          bag = state.containers.find((c) => c.parentItemId === pack?.id);
        return bag
          ? {
              rect: overlay.rect,
              valid: true,
              commit: () => transfer(item, bag.id),
            }
          : {
              rect: overlay.rect,
              valid: false,
              reason: "Equip a backpack first",
            };
      }
      if (slot === equipTarget(item))
        return {
          rect: overlay.rect,
          valid: true,
          equipment: true,
          holds: true,
          commit: () => {
            actions.equipItem(item.id);
            cancelHeld();
          },
        };
      return {
        rect: overlay.rect,
        valid: false,
        framed: true,
        reason:
          (slot === d?.equipSlot && levelRefusal(item)) ||
          "This item does not fit that equipment slot",
      };
    }
    const grid = targets.find(
      (t) => t.window === top?.id && contains(t.visible ?? t.rect, px, py),
    );
    if (grid && d) {
      const policy = grid.container.slotPolicy;
      if (policy) {
        const { bays } = grid,
          bay = bays?.findIndex(({ box }) => contains(box, px, py)) ?? -1;
        const slot = bays
          ? policy.slots[bay]
          : compartmentAt(
              policy,
              Math.floor((px - grid.rect.x) / grid.column),
              Math.floor((py - grid.rect.y) / grid.cell),
            );
        if (!slot)
          return {
            valid: false,
            reason: bays ? "Choose a place" : "Choose a compartment",
          };
        const turned = compartmentRotation(slot, item, rotated);
        const reason = inventoryPlacement(
          state,
          item,
          grid.container,
          slot.x,
          slot.y,
          turned,
        );
        const part =
          !reason && partOf(state, item, grid.container, slot, turned);
        return {
          clip: grid.visible,
          rect:
            bays?.[bay]!.art ??
            compartmentInterior({
              x: grid.rect.x + slot.x * grid.column,
              y: grid.rect.y + slot.y * grid.cell,
              w: slot.width * grid.column,
              h: slot.height * grid.cell,
            }),
          valid: !reason,
          reason: reason && bays ? refusal(state, grid, slot, item) : reason,
          holds: true,
          label:
            part || (turned !== rotated ? "Auto-rotate to fit" : undefined),
          commit: () => place(item, grid, slot.x, slot.y, turned),
        };
      }
      // The landing cell is the one nearest the held item's top-left corner, kept inside the
      // grid; which grid is chosen still follows the pointer.
      const box = heldBox(d, px, py, grid.cell),
        w = rotated ? d.height : d.width,
        h = rotated ? d.width : d.height;
      const { x, y } = snapSlot(
        grid,
        box,
        grid.container.width,
        grid.container.height,
        w,
        h,
      );
      const reason = inventoryPlacement(
        state,
        item,
        grid.container,
        x,
        y,
        rotated,
      );
      return {
        rect: {
          x: grid.rect.x + x * grid.cell + 2,
          y: grid.rect.y + y * grid.cell + 2,
          ...footprint(d, rotated, grid.cell),
        },
        valid: !reason,
        reason,
        holds: true,
        label:
          (!reason && partOf(state, item, grid.container, { x, y }, rotated)) ||
          undefined,
        commit: () => place(item, grid, x, y),
      };
    }
    const pane = panes.find(
      (p) => p.window === top?.id && contains(p.rect, px, py),
    );
    if (pane?.container.slotPolicy !== undefined)
      return { valid: false, reason: "Choose a compartment" };
    if (pane)
      return {
        valid: true,
        label: "Store in " + pane.container.name,
        commit: () => transfer(item, pane.container.id),
      };
    const outside = !top && !ui.panels.some((r) => contains(r, px, py));
    if (outside && itemHoldOf(item) === "bound")
      return actions.destroyItem
        ? {
            valid: true,
            label: "Release to destroy it",
            commit: () => {
              askToDestroy(ui, item, () => actions.destroyItem!(item.id));
              cancelHeld();
            },
          }
        : { valid: false, reason: "It is bound to you" };
    if (outside && actions.dropItem)
      return {
        valid: true,
        label: "Release to drop on the ground",
        commit: () => {
          actions.dropItem!(item.id);
          cancelHeld();
        },
      };
    return {
      valid: false,
      reason: "Choose an item grid, backpack, equipment slot or the ground",
    };
  }
  /** The cells of a storage grid on which the held item is shown before it is let go. */
  const snappedBox = ({ holds, equipment, rect }: Landing) =>
    holds && !equipment ? rect : undefined;
  /** No item tooltip while an item is held, gliding or awaiting the server, nor after a drop
   * until the pointer moves; keyboard focus still shows details. */
  function tooltipsAllowed() {
    if (ui.keyboard) return true;
    // A finger covers what it would hover; its item menu has the details.
    if (ui.pointerType === "touch") return false;
    if (selected || dragging || settle || inFlight) return false;
    if (tooltipQuiet) {
      const p = ui.pointerPosition();
      if (Math.hypot(p.x - tooltipQuiet.x, p.y - tooltipQuiet.y) <= 3)
        return false;
      tooltipQuiet = undefined;
    }
    return true;
  }
  function dropAt(item: InventoryItem, px: number, py: number) {
    if (!current || current.pending || current.status?.connected === false)
      return;
    tooltipQuiet = { x: px, y: py };
    const d = definition(item),
      origin = [...itemHits.values()].find((e) => e.item.id === item.id)?.rect,
      revision = current.state.revision,
      result = landing(item, px, py),
      from = d && (snappedBox(result) ?? heldBox(d, px, py));
    if (!result.valid) {
      message = result.reason ?? "";
      // An invalid release glides back to where the item came from; a click-held item
      // simply stays held so the player can choose another spot.
      if (dragging) {
        if (d && from && origin) glide(d, from, origin);
        cancelHeld();
      }
    } else {
      message = "";
      if (d && from) {
        if (result.cancel) {
          if (origin) glide(d, from, origin);
        } else if (result.equipment) settle = undefined;
        else if (result.rect) glide(d, from, result.rect, !result.holds);
        else glide(d, from, from, true);
      }
      result.commit?.();
      // Until the next authoritative revision the origin draws as a ghost and a grid or
      // equipment landing draws where it was predicted; a rejection restores the server's
      // layout and its error.
      if (!result.bind && !result.cancel)
        inFlight = {
          itemId: item.id,
          revision,
          rect: result.holds ? result.rect : undefined,
          until: performance.now() + 1500,
        };
    }
    dragging = undefined;
    invalidate();
  }
  ui.pointerAction = (event) => {
    if (ui.modal || !stack.windows.length) return false;
    if (event.button === 2 && selected) {
      cancelHeld();
      return true;
    }
    if (event.button !== 0 || !selected || dragging || !current) return false;
    const hit = [...ui.hits]
      .reverse()
      .find((h) => contains(h.rect, event.x, event.y));
    if (
      hit &&
      !(
        isTransferSlot(hit) ||
        hit.id.startsWith("slot-") ||
        hit.id.startsWith("item-") ||
        hit.id.startsWith("equip-slot-") ||
        hit.id.startsWith("storage-tab-") ||
        hit.id.startsWith("quick-slot-") ||
        hit.id.startsWith("tool-") ||
        hit.id.endsWith("-surface") ||
        hit.id.endsWith("-scroll")
      )
    )
      return false;
    const item = current.state.items.find((i) => i.id === selected);
    if (item) dropAt(item, event.x, event.y);
    return true;
  };
  function wireContext(hit: CanvasUI["hits"][number], item: InventoryItem) {
    hit.context = (event) => {
      if (!current || current.pending) return;
      cancelHeld();
      context = {
        itemId: item.id,
        trigger: hit.id,
        anchor: ui.keyboard
          ? undefined
          : { x: event.x, y: event.y, w: 0, h: 0 },
        keyboard: ui.keyboard,
        revision: current.state.revision,
      };
      invalidate();
    };
  }
  function wireItem(
    hit: CanvasUI["hits"][number],
    item: InventoryItem,
    box: Rect,
    window: string,
  ) {
    itemHits.set(hit.id, { item, rect: box, window });
    hit.disabled = current?.pending;
    hit.action = (event) => {
      if (current?.pending) return;
      if (event?.shiftKey && current && linkShortcut(current.state, item))
        options?.share?.(item.id, definition(item)!.name);
      else if (event?.shiftKey) quickTransfer(item);
      else select(item, box, event?.x, event?.y);
    };
    hit.actionsOnActivate = true;
    wireContext(hit, item);
    wireSlotDrag(ui, hit, {
      held: () => !!current?.pending || !!dragging,
      grab(x, y) {
        select(item, box, x, y);
        dragging = { id: item.id, source: window };
      },
      cancel() {
        dragging = undefined;
      },
      drop: (px, py) => dropAt(item, px, py),
    });
  }
  /** "75 of 125 rounds", when only a part of the stack goes there. */
  function partOf(
    state: InventoryState,
    item: InventoryItem,
    container: InventoryContainer,
    { x, y }: { x: number; y: number },
    turned: boolean,
  ) {
    const d = definition(item)!,
      part = stackPart(state, item, container, {
        ...{ x, y },
        w: turned ? d.height : d.width,
        h: turned ? d.width : d.height,
      }),
      all = item.quantity ?? 1;
    return part && part.quantity < all
      ? `${part.quantity} of ${all}`
      : undefined;
  }
  /** In the player's words, not the policy's. */
  function refusal(
    state: InventoryState,
    { container }: { container: InventoryContainer },
    slot: ContainerSlotSpec,
    item: InventoryItem,
  ) {
    const rounds = stackPart(state, item, container, {
      ...{ x: slot.x, y: slot.y, w: slot.width, h: slot.height },
    });
    if (rounds?.reason) return rounds.reason;
    return bayRefusal(
      slot,
      state.items.some(
        (i) =>
          i.containerId === container.id &&
          i.id !== item.id &&
          compartmentAt(container.slotPolicy!, i.x, i.y) === slot,
      ),
      definition(item),
    );
  }
  function itemButton(
    state: InventoryState,
    item: InventoryItem,
    box: Rect,
    window: string,
    pending: boolean,
    dim = false,
    navigation?: GridNavigation,
    named = false,
    /** The bay around the item is already its frame. */
    framed = false,
    /** Where a gun stands on its rack, with the muzzle up as in the room. */
    hung?: Rect,
  ) {
    const d = definition(item);
    if (!d) return;
    const id = "item-" + window + "-" + item.id;
    ui.ctx.save();
    if (dim) ui.ctx.globalAlpha = 0.3;
    // The held (or just released, awaiting the server) item leaves a ghost at its origin.
    else if (item.id === selected || item.id === inFlight?.itemId)
      ui.ctx.globalAlpha = 0.34;
    if (!framed)
      drawSlot(ui, box, {
        hovered: ui.hover === id && !pending,
        selected: item.id === selected,
        rarity: itemRarity(d.id, item.id),
      });
    // An icon tile has the room to name its item; a footprint in the grid does not.
    const label = named
      ? nameLines(ui, d.name + gradeMark(d.id, item.grade), box.w - 10, 2, 13)
      : undefined;
    const art = label
      ? { ...box, h: box.h - 6 - label.lines.length * 14 }
      : box;
    iconOf(state, item)(
      ui,
      d,
      hung ?? {
        x: art.x + 5,
        y: art.y + 5,
        w: art.w - 10,
        h: art.h - 10,
      },
    );
    label?.lines.forEach((line, i) =>
      drawText(ui, line, box.x + box.w / 2, art.y + art.h + i * 14, {
        size: label.size,
        color: dim ? palette.muted : palette.text,
        align: "center",
      }),
    );
    drawStackBadge(ui, art, item.quantity);
    if (!named && gradedMaterial(d.id))
      drawText(ui, "G" + (item.grade ?? 1), art.x + 3, art.y + 2, {
        size: 12,
        color: palette.text,
      });
    ui.ctx.restore();
    if (!dim && ui.keyboard && ui.focus === id && !selected)
      drawGridFocus(ui, box);
    ui.hits.push({
      id,
      grid: !dim && !selected ? navigation : undefined,
      skipTab: !!selected,
      label:
        d.name +
        gradeMark(d.id, item.grade) +
        (item.quantity && item.quantity > 1 ? " × " + item.quantity : "") +
        rarityLabel(d.id, ", ", item.id),
      rect: box,
      disabled: pending || dim,
    });
    if (!dim) wireItem(ui.hits[ui.hits.length - 1], item, box, window);
  }
  function drawHeld(d: InventoryDefinition, box: Rect, alpha: number) {
    ui.ctx.save();
    ui.ctx.globalAlpha *= Math.max(0, Math.min(1, alpha));
    drawSlot(ui, box, { selected: true, rarity: itemRarity(d.id) });
    itemIcon(ui, d, { x: box.x + 4, y: box.y + 4, w: box.w - 8, h: box.h - 8 });
    ui.ctx.restore();
  }
  const categoryIcons: Record<ItemCategory, KitIcon> = {
    All: "grid",
    Weapons: "pistol",
    Armour: "shield",
    Tools: "wrench",
    Supplies: "medkit",
    Storage: "cargo",
  };
  const clearFilters = (window: string, f: Filters) => {
    f.category = "All";
    f.query = "";
    ui.focus = "search-" + window;
    invalidate();
  };
  /** Category, search, order and view. Returns the height used. */
  function toolbar(
    container: InventoryContainer,
    window: FloatingWindow,
    r: Rect,
    counts: ReadonlyMap<ItemCategory, number>,
    viewport: Rect,
  ) {
    const f = filterFor(container.id);
    const h = controlHeight(ui);
    const icons = f.view === "icons";
    // The order only applies to icons: the grid shows where items really are.
    const stacked = icons && r.w < 340;
    const total = h * 2 + 8 + (stacked ? h + 8 : 0);
    if (r.y + total <= viewport.y || r.y >= viewport.y + viewport.h)
      return total;
    drawCountTabs(
      ui,
      "filter-" + window.id,
      { ...r, h },
      ITEM_CATEGORIES.map((label) => ({
        label,
        glyph: categoryIcons[label],
        count: counts.get(label) ?? 0,
      })),
      f.category,
      (label) => {
        f.category = label;
        window.scroll = 0;
        invalidate();
      },
    );
    const line = { ...r, y: r.y + h + 8, h };
    const view = icons ? "Slots" : "Icons";
    const viewW = r.w < 240 ? h : buttonWidth(ui, "Icons", { icon: "grid" });
    const [search, order, toggle] =
      icons && !stacked
        ? row(line, [{ grow: 1 }, 104, viewW])
        : (([a, b]) => [a, { ...line, y: line.y + h + 8 }, b])(
            row(line, [{ grow: 1 }, viewW]),
          );
    drawSearchField(
      ui,
      "search-" + window.id,
      "Search",
      f.query,
      search,
      (value) => {
        f.query = value;
        window.scroll = 0;
        invalidate();
      },
    );
    if (icons)
      ui.select(
        "sort-" + window.id,
        "Sort by",
        ["Name", "Type"] as const,
        f.sort,
        order,
        (sort) => {
          f.sort = sort;
          window.scroll = 0;
          invalidate();
        },
      );
    const flip = () => {
      f.view = icons ? "grid" : "icons";
      window.scroll = 0;
      invalidate();
    };
    const glyph = icons ? "layers" : "grid";
    if (toggle.w <= h)
      drawIconButton(ui, "view-" + window.id, glyph, view, toggle, flip, {
        variant: "secondary",
      });
    else
      drawButton(ui, "view-" + window.id, view, toggle, flip, { icon: glyph });
    return total;
  }
  function grid(
    state: InventoryState,
    container: InventoryContainer,
    r: Rect,
    pane: FloatingWindow,
    pending: boolean,
    viewport: Rect,
    items: InventoryItem[],
    matches: ReadonlySet<string>,
  ) {
    const f = filterFor(container.id);
    const window = pane.id;
    const full = INVENTORY_CELL_SIZE * (container.scale ?? 1);
    // Every grid shares one cell size. A phone that is a few pixels short of a
    // whole backpack gets slightly smaller cells rather than sideways panning.
    const snug = Math.floor(r.w / container.width);
    const cell =
      container.slotPolicy === undefined &&
      r.w < 400 &&
      snug < full &&
      snug >= full * 0.83
        ? snug
        : full;
    if (!container.slotPolicy && filterFor(container.id).view === "grid") {
      const w = Math.min(r.w, container.width * cell);
      r = { ...r, x: r.x + Math.floor((r.w - w) / 2), w };
    }
    // A compartment is one target regardless of its stock footprint.
    // Keep two wide bays together on a phone when each still has room
    // for a thumbnail and stats. Larger grids still scroll.
    const policy = container.slotPolicy;
    const view = bayView(policy);
    const placed = policy && view && layoutBays(policy, view, r.w, full);
    const fitWidth = r.w / container.width;
    const compact =
      policy &&
      fitWidth < cell &&
      policy.slots.every((slot) => slot.width * fitWidth >= 160);
    const column = policy && (fitWidth >= cell || compact) ? fitWidth : cell;
    const limitX = Math.max(
      0,
      column === cell && !placed ? container.width * cell - r.w : 0,
    );
    const tall = placed ? placed.height : container.height * cell;
    const scrollHeight = limitX ? 34 : 0;
    const offsetY = r.y - viewport.y + pane.scroll;
    const slotPrefix = "slot-" + container.id + "-";
    const itemPrefix = "item-" + window + "-";
    const compartments = policy?.slots.map((slot, i) => ({
      id: slotPrefix + slot.x + "-" + slot.y,
      ...(placed?.bays[i]!.box ?? {
        x: slot.x * column,
        y: slot.y * cell,
        w: slot.width * column - 4,
        h: slot.height * cell - 4,
      }),
    }));
    const revision = state.revision;
    const held = selected && state.items.find((item) => item.id === selected);
    const reveal = (box: FocusCell, icons = false) => {
      if (!stack.windows.includes(pane) || current?.pending) return;
      stack.focus(window);
      ui.focus = box.id;
      if (!icons)
        f.scrollX = revealOffset(
          box.x,
          box.w + 4,
          viewport.w,
          f.scrollX,
          limitX,
        );
      pane.scroll = revealOffset(
        offsetY + (icons ? 0 : scrollHeight) + box.y,
        box.h + (icons ? 0 : 4),
        viewport.h,
        pane.scroll,
        // An icon-view pickup can jump directly into a much taller physical
        // grid. Its old scroll limit would strand the anchor out of view.
        icons
          ? pane.limit
          : Math.max(0, offsetY + scrollHeight + tall + 16 - viewport.h),
      );
      invalidate();
    };
    function physical(item: InventoryItem): FocusCell {
      if (policy && compartments) {
        const slot = compartmentAt(policy, item.x, item.y)!;
        return {
          ...compartments[policy.slots.indexOf(slot)],
          id: itemPrefix + item.id,
        };
      }
      const d = definition(item)!;
      return {
        id: itemPrefix + item.id,
        x: item.x * cell,
        y: item.y * cell,
        ...footprint(d, item.rotated, cell),
      };
    }
    const pickUp = (target: FocusCell) => {
      const item = items.find((i) => itemPrefix + i.id === target.id);
      if (
        !item ||
        current?.pending ||
        !matches.has(item.id) ||
        current?.state.revision !== revision ||
        !stack.windows.includes(pane)
      )
        return;
      select(item);
      f.view = "grid";
      const source = physical(item);
      restoreSource = () => reveal(source);
      reveal({
        ...source,
        id: policy
          ? compartments![
              policy.slots.indexOf(compartmentAt(policy, item.x, item.y)!)
            ].id
          : slotPrefix + item.x + "-" + item.y,
      });
    };
    // Keep one keyboard entry even if every matching item is offscreen. The
    // sentinel is never in the pointer surface and is never itself focused.
    function register(navigation: GridNavigation) {
      if (pending || (!held && !matches.size)) return;
      ui.hits.push({
        id: "grid-entry-" + window,
        grid: navigation,
        rect: { x: -1, y: -1, w: 0, h: 0 },
        label: container.name,
      });
    }
    const visibleBottom = viewport.y + viewport.h;
    if (
      f.view === "icons" &&
      !placed &&
      (held || !heldStack(ui)) &&
      (!held || (!ui.keyboard && !policy))
    ) {
      const cols = Math.max(2, Math.floor((r.w + 7) / 95)),
        cell = (r.w - (cols - 1) * 7) / cols;
      const visible = items
        .filter((i) => matches.has(i.id))
        .sort((a, b) => {
          const da = definition(a)!,
            db = definition(b)!;
          return (
            (f.sort === "Type"
              ? itemCategory(da).localeCompare(itemCategory(db))
              : 0) || da.name.localeCompare(db.name)
          );
        });
      const navigation = itemNavigation(
        ui,
        () =>
          visible.map((item, i) => ({
            id: itemPrefix + item.id,
            x: (i % cols) * (cell + 7),
            y: Math.floor(i / cols) * (cell + 7),
            w: cell,
            h: cell,
          })),
        (target) => reveal(target, true),
        pickUp,
      );
      register(navigation);
      const rowStride = cell + 7;
      const firstRow = Math.max(0, Math.floor((viewport.y - r.y) / rowStride));
      const lastRow = Math.ceil((visibleBottom - r.y) / rowStride);
      const startIndex = Math.min(visible.length, firstRow * cols);
      const endIndex = Math.max(
        startIndex,
        Math.min(visible.length, lastRow * cols),
      );
      for (let i = startIndex; i < endIndex; i++) {
        const item = visible[i];
        const y = r.y + Math.floor(i / cols) * rowStride;
        if (y + cell <= viewport.y || y >= visibleBottom) continue;
        itemButton(
          state,
          item,
          {
            x: r.x + (i % cols) * rowStride,
            y,
            w: cell,
            h: cell,
          },
          window,
          pending,
          false,
          navigation,
          true,
        );
      }
      if (!visible.length && !filtered(f)) {
        const h = 150;
        drawEmptyState(
          ui,
          "empty-" + window,
          { ...r, h },
          {
            icon: "package",
            title: items.length ? "Item details unavailable" : "Nothing stored",
          },
        );
        return h;
      }
      return Math.max(1, Math.ceil(visible.length / cols)) * (cell + 7) - 7;
    }
    // Keep the physical layout visible, including filtered-out occupied cells.
    f.scrollX = Math.max(0, Math.min(limitX, f.scrollX));
    if (limitX && r.y + 26 > viewport.y && r.y < visibleBottom) {
      const pan = (delta: number) => {
        f.scrollX = Math.max(0, Math.min(limitX, f.scrollX + delta));
        invalidate();
      };
      const end = (id: string, icon: KitIcon, label: string, x: number) =>
        drawIconButton(
          ui,
          id + container.id,
          icon,
          label,
          { x, y: r.y, w: 28, h: 28 },
          () => pan(id === "grid-left-" ? -cell : cell),
          { disabled: f.scrollX === (id === "grid-left-" ? 0 : limitX) },
        );
      end("grid-left-", "chevron-left", "Scroll left", r.x);
      end("grid-right-", "chevron-right", "Scroll right", r.x + r.w - 28);
      const track = { x: r.x + 34, y: r.y, w: r.w - 68, h: 28 };
      const run = track.w - 24;
      const thumb = Math.max(26, (run * r.w) / (r.w + limitX));
      ui.ctx.fillStyle = alpha(palette.line, 0.35);
      ui.ctx.fillRect(track.x + 12, track.y + 13, run, 2);
      ui.ctx.fillStyle = palette.blue;
      ui.ctx.fillRect(
        track.x + 12 + ((run - thumb) * f.scrollX) / limitX,
        track.y + 12,
        thumb,
        4,
      );
      ui.hits.push({
        id: "grid-pan-" + container.id,
        label: "Scroll grid horizontally; Shift-wheel also scrolls",
        rect: track,
        value: f.scrollX / limitX,
        change: (value) => {
          f.scrollX = Math.max(0, Math.min(1, value)) * limitX;
          invalidate();
        },
      });
    }
    const origin = { x: r.x - f.scrollX, y: r.y + scrollHeight };
    const layout = slotGrid(origin, {
      columns: container.width,
      rows: container.height,
      width: column,
      height: cell,
    });
    const move = (b: Rect) => ({ ...b, x: b.x + origin.x, y: b.y + origin.y });
    const bays = placed?.bays.map(({ box, art }) => ({
      box: move(box),
      art: move(art),
    }));
    const target = {
      window,
      container,
      bays,
      rect: placed ? { ...origin, w: r.w, h: tall } : layout.rect,
      cell,
      column,
      limitX,
    };
    targets.push(target);
    const cursor = (x: number, y: number) => {
      const d = held && definition(held);
      if (!d) return;
      message = "";
      if (policy && compartments) {
        const slot = compartmentAt(policy, x, y) ?? policy.slots[0];
        reveal(compartments[policy.slots.indexOf(slot)]);
        return;
      }
      const size = footprint(d, rotated, cell);
      x = Math.min(x, Math.max(0, container.width - Math.ceil(size.w / cell)));
      y = Math.min(y, Math.max(0, container.height - Math.ceil(size.h / cell)));
      reveal({
        id: slotPrefix + x + "-" + y,
        x: x * cell,
        y: y * cell,
        ...size,
      });
    };
    const navigation: GridNavigation = held
      ? {
          hint: "Move ↔↕   ·   Enter/A place   ·   R/X turn   ·   Esc/B cancel",
          enter: () =>
            held.containerId === container.id
              ? cursor(held.x, held.y)
              : cursor(0, 0),
          key: (code) => {
            if (
              !ui.focus.startsWith(slotPrefix) ||
              selected !== held.id ||
              current?.pending
            )
              return false;
            const [x, y] = ui.focus
              .slice(slotPrefix.length)
              .split("-")
              .map(Number);
            if (code === "Digit9" || code === "Digit0") {
              const restore = restoreSource;
              quickSlot(code === "Digit9" ? 0 : 1, state, true);
              restore?.();
              return true;
            }
            if (code === "Tab") {
              const other = ui.hits.find(
                (hit) => hit.grid && hit.grid !== navigation && !hit.disabled,
              );
              if (!other?.grid) return false;
              other.grid.enter(false);
              return true;
            }
            if (code === "Escape") {
              const restore = restoreSource;
              cancelHeld();
              message = "";
              if (restore) restore();
              else ui.focus = itemPrefix + held.id;
              return true;
            }
            if (code === "KeyR" || code === "Space") {
              rotateSelected();
              cursor(x, y);
              return true;
            }
            if (!code.startsWith("Arrow") && code !== "Home" && code !== "End")
              return false;
            if (compartments) {
              message = "";
              const next = gridNeighbor(compartments, ui.focus, code);
              if (next) reveal(next);
              return true;
            }
            const next = gridStep(
              x,
              y,
              container.width,
              container.height,
              code,
            );
            cursor(next.x, next.y);
            return true;
          },
        }
      : itemNavigation(
          ui,
          () => items.filter((item) => matches.has(item.id)).map(physical),
          reveal,
          pickUp,
        );
    register(navigation);
    if (held && ui.keyboard && ui.focus === itemPrefix + held.id)
      cursor(held.x, held.y);
    // Include partially visible cells on either edge. Keep drop coordinates
    // relative to the entire physical grid when the viewport is scrolled.
    const left = Math.max(0, Math.floor((viewport.x - origin.x) / cell));
    const top = Math.max(0, Math.floor((viewport.y - origin.y) / cell));
    const right = Math.min(
      container.width,
      Math.ceil((viewport.x + viewport.w - origin.x) / cell),
    );
    const bottom = Math.min(
      container.height,
      Math.ceil((visibleBottom - origin.y) / cell),
    );
    if (policy && compartments) {
      policy.slots.forEach((slot, i) => {
        const entry = compartments[i];
        const bay = bays?.[i];
        const box = bay?.box ?? {
          x: origin.x + entry.x,
          y: origin.y + entry.y,
          w: entry.w + 4,
          h: entry.h + 4,
        };
        if (
          box.x + box.w <= viewport.x ||
          box.x >= viewport.x + viewport.w ||
          box.y + box.h <= viewport.y ||
          box.y >= visibleBottom
        )
          return;
        const stock = items.find(
          (item) => compartmentAt(policy, item.x, item.y) === slot,
        );
        const turned = held
          ? compartmentRotation(slot, held, rotated)
          : rotated;
        const reason = held
          ? inventoryPlacement(state, held, container, slot.x, slot.y, turned)
          : undefined;
        const status = stock
          ? stock === held
            ? "Held"
            : "Occupied"
          : !held
            ? "Empty"
            : reason
              ? "Incompatible"
              : "Fits";
        const hovered =
          !!stock && !pending && ui.hover === itemPrefix + stock.id;
        const label = bay
          ? drawBay(ui, view!, slot, bay, {
              stock,
              hovered,
              held: status === "Held",
              fits: held && stock !== held ? !reason : undefined,
              most:
                stock &&
                policy.maxKgPerSlot !== undefined &&
                stackLimit(container, definition(stock)!),
            })
          : drawCompartment(ui, box, i, status, {
              slot,
              stock,
              dim: !!stock && !matches.has(stock.id),
              hovered,
            });
        const body = bay?.art ?? compartmentInterior(box);
        ui.hits.push({
          id: entry.id,
          grid: held ? navigation : undefined,
          disabled: pending || !held,
          label,
          rect: box,
          action: () => {
            if (
              held &&
              selected === held.id &&
              current?.state === state &&
              state.revision === revision &&
              stack.windows.includes(pane)
            ) {
              place(held, target, slot.x, slot.y, turned);
              if (!selected && ui.keyboard) ui.focus = itemPrefix + held.id;
            }
          },
        });
        if (held && ui.keyboard && ui.focus === entry.id)
          keyboardDrop = {
            box: body,
            viewport,
            reason: reason && bay ? refusal(state, target, slot, held) : reason,
            turned,
          };
        if (stock) {
          itemButton(
            state,
            stock,
            bay && view === "rack" ? bayFootprint(slot, bay, stock) : body,
            window,
            pending,
            !matches.has(stock.id),
            navigation,
            false,
            view !== "rack",
            bay && view === "rack" ? hangsAt(slot, bay) : undefined,
          );
          const hit = ui.hits.at(-1)!;
          hit.label = label + " · " + hit.label;
          hit.rect = box;
        }
      });
      return target.rect.h + scrollHeight;
    }
    const drag = heldStack(ui);
    // Compute mass once for the drag, not for every visible cell.
    const fromBay = drag && !held && stockSource(state, drag);
    const payloadKg =
      fromBay && container.carried
        ? inventoryPayloadKg(state, container)
        : undefined;
    function externalReason(stack: SlotStack, x: number, y: number) {
      if (
        (!actions.receiveStack && !actions.transferRepairStock) ||
        pending ||
        current?.status?.connected === false
      )
        return "Slot disabled";
      if (stack === drag ? fromBay : stockSource(state, stack)) {
        if (!actions.transferRepairStock || !container.carried)
          return "Choose carried storage";
        const d = itemDefinitionOf({ definitionId: stack.definitionId });
        const used =
          stack === drag ? payloadKg : inventoryPayloadKg(state, container);
        if (!d || used === undefined) return "Missing inventory data";
        const added = d.massKg * (stack.quantity ?? 1);
        if (
          used + added > container.maxMassKg ||
          state.carriedMassKg + added > state.carryLimitKg
        )
          return "Too heavy";
      } else if (!actions.receiveStack) return "Source unavailable";
      const { width = 1, height = 1 } = stack;
      if (
        !Number.isSafeInteger(width) ||
        !Number.isSafeInteger(height) ||
        width < 1 ||
        height < 1 ||
        x + width > container.width ||
        y + height > container.height
      )
        return "Outside inventory grid";
      if (
        items.some((other) => {
          const d = definition(other);
          return (
            !d ||
            (other.x < x + width &&
              other.y < y + height &&
              other.x + (other.rotated ? d.height : d.width) > x &&
              other.y + (other.rotated ? d.width : d.height) > y)
          );
        })
      )
        return "Occupied";
      return gridRefusal(container, stack, x, y, width, height);
    }
    for (let y = top; y < bottom; y++)
      for (let x = left; x < right; x++) {
        const box = layout.at(x, y);
        const rule = container.slotFilter?.(x, y);
        const disabled =
          pending || container.filter?.disabled || rule?.disabled;
        const feedback = disabled
          ? "disabled"
          : drag && !held
            ? externalReason(drag, x, y)
              ? "reject"
              : "accept"
            : held && (container.slotFilter || container.filter)
              ? inventoryPlacement(state, held, container, x, y, rotated)
                ? "reject"
                : "accept"
              : undefined;
        drawSlot(
          ui,
          { x: box.x + 2, y: box.y + 2, w: cell - 4, h: cell - 4 },
          { well: true, active: !!selected && !disabled, feedback },
        );
        ui.hits.push({
          id: `slot-${container.id}-${x}-${y}`,
          grid: held ? navigation : undefined,
          // Keep pointer geometry for drag targets. Empty cells become
          // keyboard/controller stops only while placing a held item.
          disabled: disabled || !selected,
          label: `${container.name} column ${x + 1} row ${y + 1}`,
          rect: box,
          action: () => {
            const item = state.items.find((i) => i.id === selected);
            if (
              item &&
              item === held &&
              current?.state === state &&
              state.revision === revision &&
              stack.windows.includes(pane)
            ) {
              place(item, target, x, y);
              if (!selected && ui.keyboard) ui.focus = itemPrefix + item.id;
            }
          },
        });
        if ((actions.receiveStack || actions.transferRepairStock) && !held) {
          const hit = ui.hits.at(-1)!;
          registerGridReceiver(hit, {
            id: hit.id,
            label: hit.label,
            disabled,
            reason: (stack) => externalReason(stack, x, y),
            receive: (stack) => {
              const request = withdrawStock(state, stack, container.id, x, y);
              if (request) actions.transferRepairStock?.(request);
              else actions.receiveStack?.(stack, container.id, x, y);
            },
          });
          if (drag && disabled && ui.hover === hit.id) drawForbidden(ui, box);
        }
        if (held && ui.keyboard && ui.focus === slotPrefix + x + "-" + y) {
          const d = definition(held);
          if (d)
            keyboardDrop = {
              box: {
                x: box.x + 2,
                y: box.y + 2,
                ...footprint(d, rotated, cell),
              },
              viewport,
              turned: rotated,
              reason: inventoryPlacement(state, held, container, x, y, rotated),
            };
        }
      }
    if (left < right && top < bottom) {
      for (const item of items) {
        const d = definition(item);
        if (!d || item.x >= right || item.y >= bottom) continue;
        const width = item.rotated ? d.height : d.width,
          height = item.rotated ? d.width : d.height;
        if (item.x + width <= left || item.y + height <= top) continue;
        itemButton(
          state,
          item,
          {
            x: origin.x + item.x * cell + 2,
            y: origin.y + item.y * cell + 2,
            w: width * cell - 4,
            h: height * cell - 4,
          },
          window,
          pending,
          !matches.has(item.id),
          navigation,
        );
      }
    }
    return target.rect.h + scrollHeight;
  }
  /** Kit tabs paint their own small icon set; this lends them the full one. */
  const kitIcon =
    (name: KitIcon) => (canvas: CanvasUI, r: Rect, color: string) =>
      drawIcon(canvas, r, name, { color });
  function storageName(state: InventoryState, entry: InventoryContainer) {
    if (!entry.parentItemId) return "Pockets";
    const worn = state.items.find((i) => i.id === entry.parentItemId);
    return worn?.equipmentSlot === "back" ? "Backpack" : entry.name;
  }
  function storage(
    state: InventoryState,
    window: FloatingWindow,
    r: Rect,
    pending: boolean,
    viewport: Rect,
  ) {
    const pack = state.items.find((i) => i.equipmentSlot === "back");
    const equippedStorage = new Set(
      state.items.filter((i) => i.equipmentSlot).map((i) => i.id),
    );
    const personal = state.containers.filter(
      (c) =>
        c.kind === "grid" &&
        (equippedStorage.has(c.parentItemId) || (!c.parentItemId && c.carried)),
    );
    const container =
      window.id === "inventory"
        ? (personal.find((c) => c.id === activeContainer) ??
          personal.find((c) => c.parentItemId === pack?.id) ??
          personal[0])
        : state.containers.find((c) => c.id === window.id);
    if (window.id === "inventory" && !personal.length) {
      drawEmptyState(
        ui,
        "claim-kit",
        { ...r, h: 210 },
        {
          icon: "backpack",
          title: "No storage yet",
          detail: "Issue a field kit to get a backpack.",
          action: {
            label: "Issue field kit",
            icon: "package",
            run: actions.claimKit,
            disabled: pending,
          },
        },
      );
      return 210;
    }
    if (!container) return 0;
    // A phone on its side has room for controls beside the grid, not above it.
    // The window fits its content, so its own height cannot decide this.
    const short = ui.height < 576;
    const gridW = container.width * INVENTORY_CELL_SIZE;
    const beside =
      short &&
      container.kind === "grid" &&
      r.w - gridW - 16 >= 170 &&
      !state.items.some(
        (i) => i.containerId === container.id && gradedMaterial(i.definitionId),
      );
    const side = beside
      ? { x: r.x, y: viewport.y, w: Math.min(260, r.w - gridW - 16), h: 0 }
      : r;
    let y = side.y;
    const h = controlHeight(ui);
    const f = filterFor(container.id);
    if (window.id === "inventory") {
      const toggle = short && !beside ? h + 6 : 0;
      drawTabs(
        ui,
        "storage-tab",
        { ...side, y, w: side.w - toggle, h },
        {
          items: personal.map((entry) => ({
            id: entry.id,
            label: storageName(state, entry),
            icon: kitIcon(entry.parentItemId ? "backpack" : "shirt"),
          })),
          value: container.id,
          change: (id) => {
            activeContainer = id;
            window.scroll = 0;
            invalidate();
          },
        },
      );
      if (toggle)
        drawIconButton(
          ui,
          "tools-" + window.id,
          "filter",
          f.tools ? "Hide search and filters" : "Search and filters",
          { x: r.x + r.w - h, y, w: h, h },
          () => {
            f.tools = !f.tools;
            invalidate();
          },
          { variant: "secondary", selected: f.tools || filtered(f) },
        );
      y += h + 12;
    }
    if (container.kind === "liquid") {
      const known = container.liquidType || "Empty";
      drawText(ui, known, r.x, y, {
        size: 21,
        color: palette.text,
        width: r.w,
      });
      drawCapacity(
        ui,
        { x: r.x, y: y + 34, w: r.w, h: 32 },
        "Volume",
        container.amountLitres,
        container.capacityLitres,
        " L",
        "gas-cylinder",
      );
      return y - r.y + 74;
    }
    if (
      container.slotPolicy !== undefined &&
      compartmentError(state, container)
    ) {
      drawEmptyState(
        ui,
        "locked-" + window.id,
        { ...r, y, h: 150 },
        {
          icon: "lock",
          title: UNAVAILABLE,
        },
      );
      return y - r.y + 158;
    }
    panes.push({
      window: window.id,
      container,
      rect: { ...window.rect, y: window.rect.y + 45, h: window.rect.h - 45 },
    });
    const items = state.items.filter((i) => i.containerId === container.id);
    const count = items.length;
    const query = f.query.trim().toLowerCase();
    const counts = new Map<ItemCategory, number>();
    const matches = new Set<string>();
    let used: number | undefined = 0;
    for (const item of items) {
      const d = definition(item);
      if (!d) {
        used = undefined;
        continue;
      }
      if (used !== undefined) used += d.width * d.height;
      if (
        query &&
        !d.name.toLowerCase().includes(query) &&
        !itemDescription(d).toLowerCase().includes(query)
      )
        continue;
      const category = itemCategory(d);
      counts.set(category, (counts.get(category) ?? 0) + 1);
      counts.set("All", (counts.get("All") ?? 0) + 1);
      if (f.category === "All" || f.category === category) matches.add(item.id);
    }
    const destination =
      window.id === "inventory" ? openTransferContainer() : undefined;
    const personalHeader = window.id === "inventory";
    const payload = personalHeader
      ? state.carriedMassKg
      : inventoryPayloadKg(state, container);
    const capacity = personalHeader ? state.carryLimitKg : container.maxMassKg;
    const view = bayView(container.slotPolicy);
    const bulk = view
      ? undefined
      : personalHeader && destination && actions.storeAll
        ? {
            id: "store-all-",
            label: "Store all",
            icon: "upload" as const,
            run: () => actions.storeAll!(container.id, destination.id),
          }
        : !container.carried && actions.takeAll
          ? {
              id: "take-all-",
              label: "Take all",
              icon: "download" as const,
              run: () => actions.takeAll!(container.id),
            }
          : undefined;
    const bulkRow = !!bulk && side.w < 392;
    const bulkW = bulk && !bulkRow ? 128 : 0;
    const stackMeters = side.w < 300;
    // The button is taller than the meters beside it.
    if (bulkW) y += (h - 32) / 2;
    const readings = {
      ...side,
      y,
      w: side.w - (bulkW ? bulkW + 16 : 0),
      h: 32,
    };
    const half = (readings.w - 18) / 2;
    const single = holdsOne(container);
    if (!single) {
      drawCapacity(
        ui,
        { ...readings, w: stackMeters ? readings.w : half },
        container.slotPolicy ? (view ? "Places" : "Bays") : "Slots",
        container.slotPolicy ? count : used,
        container.slotPolicy?.slots.length ??
          container.width * container.height,
        "",
        "grid",
        !!view,
      );
      if (stackMeters) y += 40;
      drawCapacity(
        ui,
        stackMeters
          ? { ...readings, y }
          : { ...readings, x: readings.x + half + 18, w: half },
        personalHeader ? "Carried" : "Mass",
        payload,
        capacity,
        " kg",
        personalHeader ? "backpack" : "cargo",
      );
    }
    if (bulkRow) y += 42;
    if (bulk)
      drawButton(
        ui,
        bulk.id + container.id,
        bulk.label,
        bulkRow
          ? { ...side, y, h }
          : { x: side.x + side.w - bulkW, y: y - (h - 32) / 2, w: bulkW, h },
        () => {
          bulk.run();
          cancelHeld();
        },
        { icon: bulk.icon, disabled: pending || !count },
      );
    if (!single) y += bulkRow ? h + 12 : 44;
    if (container.takeOnly) {
      const kindLabel = nameText(
        container.salvageKind === "corpse" ? "Body" : "Salvage",
      );
      let leftText = "";
      if (container.expiresAtMs !== undefined) {
        const leftSec = Math.max(
          0,
          Math.floor((container.expiresAtMs - Date.now()) / 1000),
        );
        leftText =
          leftSec >= 60
            ? ` · ${Math.ceil(leftSec / 60)} min left`
            : leftSec > 0
              ? ` · ${leftSec} s left`
              : " · Expiring";
      }
      drawText(ui, `${kindLabel}${leftText} · Take only`, side.x, y - 2, {
        size: 13,
        color: palette.muted,
        width: side.w,
      });
      y += 22;
    }
    const takes =
      container.slotPolicy &&
      !(single && count) &&
      policyTakes(container.slotPolicy);
    if (takes) {
      const { lines } = clampLines(ui, takes, side.w, 3, 14);
      for (const line of lines) {
        drawText(ui, line, side.x, y - 2, { size: 14, color: palette.muted });
        y += 18;
      }
      y += 6;
    }
    // What one press does here, in the same words as beside the thing itself.
    const shortcuts = storageShortcuts({
      ...canisterView(state),
      storage: container,
      items: state.items.filter((i) => i.containerId === container.id),
      gear: state.items.filter((i) => i.equipmentSlot),
      definitionOf: itemDefinitionOf,
      roomKg: state.carryLimitKg - state.carriedMassKg,
    });
    for (const [i, shortcut] of shortcuts.entries()) {
      const { id, itemId, refusal } = shortcut;
      const weapon = state.items.find((item) =>
          itemId ? item.id === itemId : item.equipmentSlot === "hand",
        ),
        run = id.startsWith("fill-")
          ? actions.useCanister &&
            (() => actions.useCanister!(container.id, id))
          : id.endsWith("-armour")
            ? actions.swapOutfit && (() => actions.swapOutfit!(container.id))
            : weapon &&
              (id === "equip-weapon" || id === "take-extinguisher"
                ? () => actions.equipItem(weapon.id)
                : actions.transferItem &&
                  (() => actions.transferItem!(weapon.id, container.id)));
      if (!run) continue;
      drawButton(
        ui,
        id + "-" + container.id,
        actionLabel(shortcut, container.name),
        { ...side, y, h },
        () => {
          run();
          cancelHeld();
        },
        {
          icon: id.startsWith("fill-")
            ? "fuel"
            : id.endsWith("-armour")
              ? "shirt"
              : id === "equip-weapon" || id === "take-extinguisher"
                ? "user-check"
                : "download",
          variant: i ? undefined : "primary",
          disabled: pending || !!refusal,
          reason: refusal,
          a11y: { label: actionSpoken(shortcut) },
        },
      );
      y += h + 12;
      if (refusal) {
        const { size, color } = { size: 14, color: palette.muted };
        drawText(ui, refusal, side.x, y - 2, { size, color, width: side.w });
        y += 22;
      }
    }
    // A rack or a stand is seen as a whole: nothing to search or to sort.
    if (
      !view &&
      (!short || beside || !personalHeader || f.tools || filtered(f))
    )
      y += toolbar(container, window, { ...side, y }, counts, viewport) + 12;
    if (filtered(f) && !matches.size) {
      drawText(
        ui,
        f.query ? `No matches for “${f.query}”` : "No matching items",
        side.x,
        y + (h - 15) / 2,
        { size: 15, color: palette.muted, width: side.w - 132 },
      );
      drawButton(
        ui,
        "reset-filters-" + window.id,
        "Clear filters",
        { x: side.x + side.w - 122, y, w: 122, h },
        () => clearFilters(window.id, f),
        { variant: "ghost" },
      );
      y += h + 10;
    }
    // Summaries are navigation only. Moves still target the real slot and item identity.
    const materials = new Map<string, number[]>();
    for (const item of items) {
      if (!gradedMaterial(item.definitionId) || !matches.has(item.id)) continue;
      const amounts = materials.get(item.definitionId) ?? [0, 0, 0];
      amounts[(item.grade ?? 1) - 1] += item.quantity ?? 1;
      materials.set(item.definitionId, amounts);
    }
    if (f.material && !materials.has(f.material)) f.material = undefined;
    if (materials.size) {
      for (const [id, amounts] of materials) {
        const d = definition(items.find((i) => i.definitionId === id)!);
        const label = [
          nameText(d?.name ?? id),
          ...amounts.flatMap((n, i) => (n ? ["G" + (i + 1) + " " + n] : [])),
        ].join(" · ");
        drawButton(
          ui,
          "material-" + container.id + "-" + id,
          label,
          { ...r, y, h },
          () => {
            f.material = f.material === id ? undefined : id;
            f.view = "grid";
            invalidate();
          },
          {
            variant: "secondary",
            selected: f.material === id,
            icon: f.material === id ? "layers" : "grid",
          },
        );
        y += h + 6;
      }
      if (f.material)
        for (const item of items)
          if (item.definitionId !== f.material) matches.delete(item.id);
    }
    if (beside && !materials.size) {
      const below = y;
      y = r.y;
      y += grid(
        state,
        container,
        { ...r, x: side.x + side.w + 16, w: r.w - side.w - 16, y },
        window,
        pending,
        viewport,
        items,
        matches,
      );
      return Math.max(y - r.y, below - viewport.y - 12);
    }
    y += grid(
      state,
      container,
      { ...r, y },
      window,
      pending,
      viewport,
      items,
      matches,
    );
    return y - r.y + 4;
  }
  function bindQuick(index: number, item: InventoryItem) {
    const other = 1 - index;
    if (quickBindings[other] === item.id)
      quickBindings[other] = quickBindings[index];
    quickBindings[index] = item.id;
    cancelHeld();
  }
  function quickItem(index: number, state: InventoryState) {
    const id = quickBindings[index];
    if (id) return state.items.find((i) => i.id === id && isCarried(state, i));
    const fallback = index ? "power-cell" : "medkit";
    return state.items.find(
      (item) =>
        item.definitionId === fallback &&
        item.id !== quickBindings[1 - index] &&
        isCarried(state, item),
    );
  }
  function quickSlot(
    index: number,
    state: InventoryState,
    assign = false,
    pending = false,
  ) {
    if (pending) return;
    if (assign && selected) {
      const item = state.items.find((i) => i.id === selected);
      if (item && isCarried(state, item)) bindQuick(index, item);
      else {
        message = QUICK_REQUIRES_CARRY;
        cancelHeld();
      }
      return;
    }
    const item = quickItem(index, state);
    if (item && actions.useSupply && usedAtOnce(item.definitionId)) {
      actions.useSupply(item.id);
      return;
    }
    if (item && actions.openSupply && supplyEffect(item.definitionId)) {
      actions.openSupply(item.id);
      return;
    }
    if (item?.equipmentSlot) {
      open("character");
      ui.focus = "equip-slot-" + item.equipmentSlot;
      return;
    }
    open("inventory");
    if (item) {
      activeContainer = item.containerId;
      ui.focus = "item-inventory-" + item.id;
    }
  }
  function hotbar(
    state: InventoryState,
    r: Rect,
    assign = false,
    pending = false,
    status?: CrewStatus,
    abilities?: {
      list?: readonly AbilityState[];
      use?: (id: string) => void;
    },
    look?: Pick<Parameters<typeof drawActionBar>[2], "held" | "strength">,
  ) {
    current = { state, pending, status: assign ? current?.status : status };
    const medkitTimer = (() => {
      const m = state.medkit;
      if (!m) return undefined;
      if (m.use && m.use.finishAt > m.use.startedAt)
        return { startedAt: m.use.startedAt, readyAt: m.use.finishAt };
      if (m.wait && m.wait.readyAt > m.wait.startedAt)
        return { startedAt: m.wait.startedAt, readyAt: m.wait.readyAt };
      return undefined;
    })();
    const entry = (id: string | undefined) => {
      const item = state.items.find((i) => i.id === id),
        d = item && definition(item);
      return item && d
        ? {
            id: item.id,
            definition: d,
            equipped: !!item.equipmentSlot,
            quantity: item.quantity,
            supply: !!actions.openSupply && !!supplyEffect(item.definitionId),
            timer: isMedkit(item.definitionId) ? medkitTimer : undefined,
          }
        : undefined;
    };
    // Refresh defaults only when painting. A stale shortcut must not silently
    // activate a replacement stack before the player sees its new binding.
    for (let i = 0; i < 2; i++) {
      if (quickBindings[i] && !quickItem(i, state))
        quickBindings[i] = undefined;
      quickBindings[i] ??= quickItem(i, state)?.id;
    }
    const taken = drawActionBar(ui, r, {
      ...look,
      abilities: abilities?.list,
      useAbility: abilities?.use,
      entries: Array.from({ length: 8 }, (_, n) =>
        entry(state.hotbar.find((h) => h.slot === n)?.itemId),
      ),
      quick: quickBindings.map(entry),
      pending,
      assign,
      binding: assign && !!selected,
      actionAllowed:
        !selected || fitsAction(state.items.find((i) => i.id === selected)),
      quickAllowed:
        !selected ||
        state.items.some((i) => i.id === selected && isCarried(state, i)),
      icon: itemIcon,
      activate: (n) => {
        if (assign && selected) {
          if (fitsAction(state.items.find((i) => i.id === selected))) {
            actions.assignHotbar(n, selected);
            cancelHeld();
          } else {
            message = ACTION_REQUIRES_USE;
            cancelHeld();
          }
        } else if (state.hotbar.some((h) => h.slot === n)) {
          const id = state.hotbar.find((h) => h.slot === n)?.itemId;
          const item = state.items.find((i) => i.id === id);
          // A medkit is used, not drawn: the same as on the quick keys.
          if (item && actions.useSupply && usedAtOnce(item.definitionId))
            actions.useSupply(item.id);
          else actions.activateHotbar(n);
        } else open("inventory");
      },
      clear: (n) => actions.assignHotbar(n, ""),
      activateQuick: (n) => quickSlot(n, state, assign, pending),
    });
    for (const hit of ui.hits.filter((h) => /^(tool|quick-slot)-/.test(h.id))) {
      itemHits.delete(hit.id);
      const n = Number(hit.id.split("-").at(-1)),
        id = hit.id.startsWith("tool-")
          ? state.hotbar.find((h) => h.slot === n)?.itemId
          : quickBindings[n],
        item = state.items.find((i) => i.id === id);
      if (item) {
        itemHits.set(hit.id, { item, rect: hit.rect, window: "hotbar" });
        wireContext(hit, item);
        if (actions.useSupply && usedAtOnce(item.definitionId))
          hit.label = hit.label?.replace("review supply", "use now");
        if (!showsRings(ui)) {
          const wait = drawMedkitSlot(
            ui,
            hit.rect,
            item.definitionId,
            state.medkit,
          );
          if (wait) hit.label += `; ${wait}`;
        }
      }
    }
    if (!assign && context) drawContext(state, pending);
    else if (!assign && tooltipsAllowed()) {
      const hit = ui.hits.find(
          (h) => h.id === (ui.keyboard ? ui.focus : ui.hover),
        ),
        item = hit && itemHits.get(hit.id)?.item,
        d = item && definition(item);
      if (hit && d) tooltip(state, item, d, hit.rect, false);
    }
    return taken;
  }
  function tooltip(
    state: InventoryState,
    item: InventoryItem,
    d: InventoryDefinition,
    anchor: Rect,
    acts: boolean,
  ) {
    const pad = ui.inputModality === "gamepad";
    drawItemTooltip(ui, d, anchor, {
      icon: iconOf(state, item),
      weapon: weaponDefinitionOf(item),
      itemId: item.id,
      compare: item.equipmentSlot
        ? undefined
        : wornComparison(item, state.items),
      quantity: item.quantity,
      grade: item.grade,
      hints: !acts
        ? undefined
        : pad
          ? [{ hint: { pad: "a" }, label: "Actions" }]
          : ui.keyboard
            ? [{ hint: "Enter", label: "Actions" }]
            : [
                { hint: { mouse: "right" }, label: "Actions" },
                {
                  hint: ["Shift", { mouse: "left" }],
                  label: linkShortcut(state, item)
                    ? "Link in chat"
                    : "Quick transfer",
                },
              ],
    });
  }
  function itemActions(
    state: InventoryState,
    item: InventoryItem,
    d: InventoryDefinition,
  ) {
    const child = state.containers.find((c) => c.parentItemId === item.id);
    const entries: ItemAction[] = [];
    const status = current?.status;
    const suit = status?.connected ? status.suit : undefined;
    const source = state.containers.find((c) => c.id === item.containerId);
    const carried = isCarried(state, item);
    const rating = evaRating(item.definitionId);
    if (
      suit &&
      actions.setSuitGear &&
      item.equipmentSlot === "helmet" &&
      rating?.helmet &&
      (!suit.outside || !suit.helmetSealed)
    )
      entries.push({
        id: "helmet-seal",
        icon: suit.helmetSealed ? "unlock" : "lock",
        label: suit.helmetSealed ? "Open visor" : "Close visor",
        hint: "H",
        action: () =>
          actions.setSuitGear?.(item.id, "helmet", !suit.helmetSealed),
      });
    if (
      suit?.canToggleBoots &&
      actions.setSuitGear &&
      item.equipmentSlot === "boots" &&
      isMaglockBoots(item.definitionId)
    )
      entries.push({
        id: "mag-boots",
        icon: "equipment-boots",
        label: suit.maglockRequested ? "Disable mag boots" : "Enable mag boots",
        action: () =>
          actions.setSuitGear?.(item.id, "boots", !suit.maglockRequested),
      });
    if (suit && item.equipmentSlot && rating && status?.openSuit)
      entries.push({
        id: "inspect-suit",
        icon: "suit",
        label: "EVA suit controls…",
        action: status.openSuit,
      });
    const fromGrade = item.grade ?? 1;
    if (
      carried &&
      !item.equipmentSlot &&
      gradedMaterial(item.definitionId) &&
      actions.useOrdinaryStock
    )
      for (let grade = fromGrade - 1; grade >= 1; grade--)
        entries.push({
          id: "use-grade-" + grade,
          icon: "layers",
          label: "Use as G" + grade + "…",
          action: () =>
            ui.openDialog({
              id: "use-lower-grade",
              title: "Use as G" + grade + "?",
              message:
                "Change all " +
                (item.quantity ?? 1) +
                " × " +
                d.name +
                " from G" +
                fromGrade +
                " to G" +
                grade +
                " permanently for orders, repairs or sale. Split the stack first to use fewer.",
              acceptLabel: "Use as G" + grade,
              onAccept: () =>
                actions.useOrdinaryStock!(item.id, fromGrade, grade),
            }),
        });
    if (actions.openOperation) {
      if (
        weaponDefinitionOf(item) &&
        carried &&
        state.items.some(
          (i) =>
            isCarried(state, i) &&
            supplyEffect(i.definitionId) &&
            isCompatibleAmmoItem(item.definitionId, i.definitionId),
        )
      )
        entries.push({
          id: "refill-weapon",
          icon: "ammo",
          label: "Reload or recharge…",
          action: () => actions.openOperation?.("weapon", item.id),
        });
      if (
        !child &&
        !item.equipmentSlot &&
        source?.kind === "grid" &&
        !source.scopedCargo &&
        !source.placementId?.startsWith("ground:") &&
        (d.maxStack ?? 1) > 1 &&
        ((item.quantity ?? 1) > 1 ||
          state.items.some(
            (i) =>
              i.id !== item.id &&
              i.definitionId === item.definitionId &&
              (i.grade ?? 1) === (item.grade ?? 1) &&
              !i.equipmentSlot &&
              (i.quantity ?? 1) < d.maxStack!,
          ))
      )
        entries.push({
          id: "manage-stack",
          icon: "layers",
          label: "Split or merge stack…",
          action: () => actions.openOperation?.("stacks", item.id),
        });
      if (
        child?.kind === "liquid" &&
        child.amountLitres > 0 &&
        state.containers.some(
          (t) =>
            t.kind === "liquid" &&
            t.id !== child.id &&
            t.capacityLitres > t.amountLitres &&
            (t.liquidType === child.liquidType ||
              (!t.liquidType && !t.amountLitres)),
        )
      )
        entries.push({
          id: "transfer-liquid",
          icon: "gas-cylinder",
          label: "Transfer liquid…",
          action: () => actions.openOperation?.("liquids", child.id),
        });
    }
    if (
      state.shipFuel &&
      actions.refuelShip &&
      !source?.takeOnly &&
      !source?.scopedCargo &&
      child?.kind === "liquid" &&
      (child.liquidType === "fuel" ||
        (!child.liquidType &&
          child.amountLitres <= 0 &&
          item.definitionId === "resource-canister"))
    ) {
      const refusal = canisterRefuelRefusal(state.shipFuel, child.amountLitres);
      const pourL = Math.min(child.amountLitres, shipTankNeedL(state.shipFuel));
      entries.push({
        id: "refuel-ship",
        icon: "fuel",
        label: "Refuel ship",
        hint: refusal ? undefined : formatFuelLitres(pourL),
        disabled: !!refusal,
        reason: refusal,
        action: () => {
          if (!refusal && pourL > 0) actions.refuelShip?.(child.id, pourL);
        },
      });
    }
    if (actions.fitSilencer && carried) {
      const fit = actions.fitSilencer;
      if (itemRollOf(item)?.silenced)
        entries.push({
          id: "take-silencer-off",
          icon: "ammo",
          label: "Take silencer off",
          action: () => fit(item.id),
        });
      else {
        const loose = state.items.find(
          (i) =>
            !!silencerItem(i.definitionId) &&
            isCarried(state, i) &&
            fitProblem(item, i) === "",
        );
        if (loose)
          entries.push({
            id: "fit-silencer",
            icon: "ammo",
            label: "Fit silencer",
            action: () => fit(item.id, loose.id),
          });
      }
      if (silencerItem(item.definitionId))
        for (const gun of state.items
          .filter((i) => isCarried(state, i) && fitProblem(i, item) === "")
          .slice(0, 4))
          entries.push({
            id: "fit-to-" + gun.id,
            icon: "ammo",
            label: "Fit to the " + definition(gun)?.name,
            action: () => fit(gun.id, item.id),
          });
    }
    const effect = supplyEffect(item.definitionId);
    if (
      effect &&
      actions.openSupply &&
      carried &&
      !child &&
      !(
        effect.kind === "heal_self" &&
        status?.health &&
        status.health.health >= status.health.maxHealth
      )
    )
      entries.push({
        id: "use-supply",
        icon:
          effect.kind === "heal_self"
            ? "medkit"
            : effect.kind === "substance"
              ? "bowl"
              : effect.kind === "suit_oxygen" || effect.kind === "ship_air"
                ? "oxygen"
                : "battery-charging",
        label:
          effect.kind === "heal_self"
            ? actions.useSupply
              ? "Use medkit"
              : "Use medkit…"
            : effect.kind === "substance"
              ? `Drink the ${d.name}`
              : effect.kind === "ship_air"
                ? effect.label
                : effect.kind === "suit_oxygen"
                  ? "Fill the oxygen of your suit"
                  : effect.kind === "reload_magazine"
                    ? "Reload equipment…"
                    : "Recharge equipment…",
        action: () => {
          if (!usedAtOnce(item.definitionId) || !actions.useSupply)
            return actions.openSupply?.(item.id);
          // Back to the world: the use shows there, and so does what stops it.
          for (const w of [...stack.windows]) closeWindow(w.id);
          actions.useSupply(item.id);
        },
      });
    if (d.equipSlot && (item.quantity ?? 1) === 1 && !source?.takeOnly)
      entries.push(
        item.equipmentSlot
          ? {
              id: "unequip-item",
              icon: "backpack",
              label: "Unequip to backpack",
              action: () => transfer(item),
            }
          : {
              id: "equip-item",
              icon: "user-check",
              disabled: !!levelRefusal(item),
              reason: levelRefusal(item),
              label:
                d.equipSlot === "back" &&
                state.items.some((i) => i.equipmentSlot === "back")
                  ? "Swap backpack"
                  : holdsWeapons(source?.slotPolicy) && d.equipSlot === "hand"
                    ? STORAGE_SHORTCUTS["equip-weapon"]
                    : "Equip",
              action: () => {
                actions.equipItem(item.id);
                cancelHeld();
              },
            },
      );
    if (options?.share && carried && !item.equipmentSlot)
      entries.push({
        id: "link-item",
        icon: "link",
        label: "Link in chat",
        action: () => options.share?.(item.id, d.name),
      });
    if (!item.equipmentSlot || openTransferContainer())
      entries.push({
        id: "transfer-item",
        icon: "arrow-left-right",
        label: "Quick transfer",
        action: () => quickTransfer(item),
      });
    if (child?.kind === "grid")
      entries.push({
        id: "inspect-item",
        icon: "folder",
        label: "Open storage",
        action: () => open(child.id),
      });
    if (!source?.takeOnly)
      entries.push({
        id: "rotate-item",
        icon: "rotate-cw",
        label: "Pick up and rotate",
        action: () => {
          if (!stack.windows.length) open("inventory");
          select(item);
          rotateSelected();
        },
      });
    const { takeApart } = actions;
    if (
      takeApart &&
      carried &&
      !item.equipmentSlot &&
      itemHoldOf(item) !== "test" &&
      !["legendary", "unique"].includes(itemRollOf(item)?.quality ?? "")
    )
      for (const part of strippedParts(d).slice(
        0,
        takeApart.choose ? undefined : 1,
      )) {
        const gives = `${part.units} ${nameText(inventoryDefinition(part.id).name)}`;
        entries.push({
          id: "take-apart-" + part.id,
          icon: "wrench",
          label: `Take apart for ${gives}…`,
          action: () => {
            askToTakeApart(ui, item, gives, () =>
              takeApart.run(item.id, part.id),
            );
            cancelHeld();
          },
        });
      }
    const { fieldBench } = actions;
    if (fieldBench && carried && !item.equipmentSlot)
      for (const recipe of fieldRecipesWith(item.definitionId)) {
        const missing = Object.entries(recipe.inputs).flatMap(([id, n]) => {
          const more = n - looseUnits(state, id);
          return more > 0
            ? [`${more} ${nameText(inventoryDefinition(id).name)}`]
            : [];
        });
        entries.push({
          id: "field-bench-" + recipe.id,
          icon: "wrench",
          label: `Make ${recipe.output} ${nameText(inventoryDefinition(recipe.id).name)}`,
          hint: `${recipe.ms / 1000} s`,
          disabled: missing.length > 0,
          reason: missing.length
            ? `Also needs ${missing.join(", ")}`
            : undefined,
          action: () => {
            fieldBench(recipe.id);
            cancelHeld();
          },
        });
      }
    if (
      actions.liftItem &&
      isBulky(d) &&
      (source?.scopedCargo || source?.placementId?.startsWith("ground:"))
    )
      entries.push({
        id: "lift-item",
        icon: "arrow-up",
        label: "Lift out and carry",
        action: () => {
          actions.liftItem!(item.id);
          cancelHeld();
        },
      });
    if (itemHoldOf(item) === "bound") {
      if (actions.destroyItem && !item.equipmentSlot && !source?.scopedCargo)
        entries.push({
          id: "destroy-item",
          dividerBefore: true,
          icon: "trash",
          label: "Destroy…",
          danger: true,
          action: () => {
            askToDestroy(ui, item, () => actions.destroyItem!(item.id));
            cancelHeld();
          },
        });
    } else if (
      actions.dropItem &&
      !source?.scopedCargo &&
      !source?.placementId?.startsWith("ground:") &&
      !suit?.outside &&
      status?.canDrop !== false
    )
      entries.push({
        id: "drop-item",
        dividerBefore: true,
        icon: "arrow-down",
        label: "Drop on ground",
        danger: true,
        action: () => {
          actions.dropItem!(item.id);
          cancelHeld();
        },
      });
    return entries;
  }
  function drawContext(state: InventoryState, pending: boolean) {
    if (!context) return;
    const opened = context;
    const item = state.items.find((i) => i.id === opened.itemId),
      d = item && definition(item);
    const trigger = ui.hits.find((h) => h.id === opened.trigger);
    if (
      !item ||
      !d ||
      !trigger ||
      itemHits.get(trigger.id)?.item.id !== item.id ||
      opened.revision !== state.revision ||
      current?.status?.connected === false ||
      current?.status?.health?.health === 0
    ) {
      context = undefined;
      ui.releaseActionMenu();
      return;
    }
    const entries = itemActions(state, item, d);
    const anchor = opened.anchor ?? trigger.rect;
    if (ui.pointerType === "touch" && !opened.keyboard)
      entries.unshift({
        id: "item-details",
        label: "Details",
        icon: "info",
        action: () => {
          inspecting = { itemId: item.id, anchor };
        },
      });
    drawItemActions(ui, {
      anchor,
      // A finger covers the item it opened, so name it.
      title: ui.pointerType === "touch" ? d.name : undefined,
      entries,
      pending,
      close: () => {
        context = undefined;
        ui.focus = opened.trigger;
        ui.keyboard = opened.keyboard;
      },
    });
  }
  function draw(
    state: InventoryState,
    _r: Rect,
    name: string,
    _close: () => void,
    pending = false,
    error = "",
    dismissError: () => void = () => {},
    openOperations?: () => void,
    status?: CrewStatus,
    /** Learned skills on their keys. They are shown here, not used. */
    abilities?: readonly AbilityState[],
  ) {
    const prevState = current?.state;
    current = { state, pending, status };
    keyboardDrop = undefined;
    targets = [];
    panes = [];
    itemHits = new Map();
    const heldItem = selected && state.items.find((i) => i.id === selected);
    if (selected && !heldItem) cancelHeld();
    compatibleSlot =
      heldItem && !pending && status?.connected !== false
        ? equipTarget(heldItem)
        : undefined;
    if (
      inFlight &&
      (state.revision !== inFlight.revision ||
        performance.now() > inFlight.until)
    )
      inFlight = undefined;
    if (inFlight) {
      // Keep repainting until the authoritative revision arrives or the prediction lapses.
      invalidate();
    }
    const stockFor = (id: string) =>
      status?.connected !== false && actions.transferRepairStock
        ? state.repairBays?.find(
            (b) => b.canTransfer && stockWindow(b.deviceId) === id,
          )
        : undefined;
    for (const window of [...stack.windows])
      if (
        !stockFor(window.id) &&
        !["inventory", "character"].includes(window.id) &&
        !state.containers.some((c) => c.id === window.id)
      ) {
        const gone = prevState?.containers.find((c) => c.id === window.id);
        closeWindow(window.id);
        if (gone?.takeOnly && stack.windows.length > 0 && !message) {
          const hadItems = prevState!.items.some(
            (i) => i.containerId === gone.id,
          );
          message = hadItems
            ? "Salvage is no longer in reach or has run out."
            : "Salvage emptied.";
        }
      }
    const top = stack.windows.at(-1)?.id;
    if (ui.phone && top === "character" && !ui.phone.viewingWorn(ui, state)) {
      ui.phone.character(
        ui,
        name,
        () => {
          if (!characterSheet.backGear()) closeWindow(top);
        },
        (r, visible) =>
          characterSheet.draw(state, r, name, pending, visible, status),
      );
      return;
    }
    if (
      ui.phone &&
      top &&
      (top === "inventory" ||
        top === "character" ||
        state.containers.some(
          (c) => c.id === top && c.kind === "grid" && !bayView(c.slotPolicy),
        ))
    ) {
      ui.hits.length = 0;
      ui.modal = true;
      ui.phone.bag(ui, {
        state,
        id: top,
        actions,
        open,
        close: () => closeWindow(top),
        pending:
          pending ||
          status?.connected === false ||
          status?.health?.health === 0,
        warning: error || message,
        clear: () => {
          if (error) dismissError();
          message = "";
          invalidate();
        },
        move: transfer,
        quick: (item, i) => bindQuick(i, item),
        entries: (item) => {
          const d = definition(item);
          return d ? itemActions(state, item, d) : [];
        },
        art: (item, box) => {
          const d = definition(item);
          if (d) icon(ui, d, box);
        },
      });
      return;
    }
    for (const window of stack.windows)
      stack.resize(window.id, windowSize(window.id));
    stack.clamp(ui.width, windowHeight(), windowBounds());
    const touch = ui.pointerType === "touch";
    let dock: Rect | undefined;
    for (const window of [...stack.windows]) {
      const bay = stockFor(window.id);
      const r = window.rect,
        firstHit = ui.hits.length;
      const label = r.w >= 280 ? "Operations" : "Manage";
      const operations =
        window.id === "inventory" && openOperations
          ? {
              w: textWidth(ui, label, touch ? 16 : 14) + 26,
              h: touch ? 36 : 27,
            }
          : undefined;
      ui.windowFrame(
        window.id,
        bay
          ? "REPAIR FABRICATOR"
          : window.id === "character"
            ? nameText(name)
            : window.id === "inventory"
              ? "INVENTORY"
              : nameText(
                  state.containers.find((c) => c.id === window.id)?.name ??
                    "Storage",
                ),
        r,
        stack.windows.at(-1)?.id === window.id,
        (dx, dy) => {
          stack.move(
            window.id,
            dx,
            dy,
            ui.width,
            windowHeight(),
            windowBounds(),
          );
          invalidate();
        },
        () => closeWindow(window.id),
        { touch, headerReserve: operations ? operations.w + 6 : 0 },
      );
      if (operations) {
        const box = {
          x: r.x + r.w - operations.w - (touch ? 50 : 44),
          y: r.y + (touch ? 4 : 8),
          ...operations,
        };
        drawButton(
          ui,
          "inventory-operations",
          label,
          box,
          () => {
            cancelHeld();
            openOperations!();
          },
          { disabled: pending, fontSize: touch ? 16 : 14 },
        );
        const hit = ui.hits.at(-1)!;
        hit.label = "Inventory operations";
        if (touch) hit.rect = { ...box, y: r.y, h: 44 };
      }
      const pad = r.w < 420 || shortScreen() ? 11 : 16;
      const viewport = {
          x: r.x + pad,
          y: r.y + 54,
          w: r.w - pad * 2,
          h: r.h - 54 - (shortScreen() ? 10 : 14),
        },
        start = ui.hits.length;
      // Alerts and the held item's controls dock below the front window's
      // content. Reserving the height first keeps its controls uncovered.
      const holding = touch && !!heldItem && !dragging;
      if (stack.windows.at(-1) === window && (message || error || holding)) {
        const h = message || error ? noticeHeight : 52;
        viewport.h -= h + 8;
        dock = { ...viewport, y: viewport.y + viewport.h + 8, h };
      }
      const position = {
        get offset() {
          return window.scroll;
        },
        set offset(value: number) {
          window.scroll = value;
          context = undefined;
        },
        get limit() {
          return window.limit;
        },
        set limit(value: number) {
          window.limit = value;
        },
      };
      scrollView(
        ui,
        window.id,
        // The scroll bar runs in the window's edge, so content never reflows
        // when it appears.
        { ...viewport, w: viewport.w + 8 },
        position,
        (inner) => {
          const content = { ...inner, w: viewport.w };
          // A grid that pans sideways stops short of the scroll bar.
          ui.ctx.beginPath();
          ui.ctx.rect(viewport.x - 1, viewport.y, viewport.w + 2, viewport.h);
          ui.ctx.clip();
          const used = bay
            ? drawRepairStock(
                ui,
                content,
                state,
                bay,
                pending ? undefined : actions.transferRepairStock,
                (definitionId, box) => {
                  const d = itemDefinitionOf({ definitionId });
                  if (d) itemIcon(ui, d, box);
                },
                current?.status?.progress && !pending
                  ? {
                      owned: current.status.progress.owned,
                      set: actions.setRepairBayPace,
                    }
                  : undefined,
              )
            : window.id === "character"
              ? characterSheet.draw(
                  state,
                  content,
                  name,
                  pending,
                  viewport,
                  status,
                )
              : storage(state, window, content, pending, viewport);
          if (!bay && contentHeights.get(window.id) !== used) {
            contentHeights.set(window.id, used);
            invalidate();
          }
          const end = viewport.x + viewport.w;
          for (const hit of ui.hits.slice(start))
            if (hit.rect.x + hit.rect.w > end)
              hit.rect = { ...hit.rect, w: Math.max(0, end - hit.rect.x) };
          return used;
        },
        { gutter: false },
      );
      // A keyboard drop targets the eventual item in the destination. A
      // competing transfer can remove it from our view altogether. Leave
      // pending moves, held items, background panes and modal focus alone.
      const prefix = "item-" + window.id + "-";
      if (
        ui.keyboard &&
        !pending &&
        !selected &&
        !context &&
        !ui.modal &&
        stack.windows.at(-1) === window &&
        window.id !== "character" &&
        ui.focus.startsWith(prefix) &&
        !state.items.some((item) => prefix + item.id === ui.focus)
      ) {
        const visible = ui.hits.slice(start).filter((hit) => !hit.disabled);
        const item = visible.find(
          (hit) => hit.grid && hit.rect.w > 0 && hit.rect.h > 0,
        );
        const grid = visible.find((hit) => hit.grid)?.grid;
        if (item) ui.focus = item.id;
        else if (grid)
          grid.enter(false); // Reveal the first offscreen item.
        else {
          // Empty or entirely filtered. Return to a safe, non-mutating
          // control in this pane, even when its toolbar was scrolled away.
          window.scroll = 0;
          ui.focus = "filter-" + window.id + "-All";
        }
        invalidate();
      }
      for (const target of targets.filter((t) => t.window === window.id))
        target.visible = {
          ...target.rect,
          x: Math.max(target.rect.x, viewport.x),
          w: Math.max(
            0,
            Math.min(target.rect.x + target.rect.w, viewport.x + viewport.w) -
              Math.max(target.rect.x, viewport.x),
          ),
          y: Math.max(target.rect.y, viewport.y),
          h: Math.max(
            0,
            Math.min(target.rect.y + target.rect.h, viewport.y + viewport.h) -
              Math.max(target.rect.y, viewport.y),
          ),
        };
      for (let i = firstHit; i < ui.hits.length; i++)
        ui.hits[i].press = () => {
          stack.focus(window.id);
          invalidate();
        };
    }
    // Short screens give the open inventory the available height; the normal
    // action bar returns as soon as the windows close.
    if (stack.windows.length && ui.height >= 500 && !options?.hideHotbar)
      hotbar(
        state,
        showsRings(ui)
          ? ringBarRect(
              ui.width,
              ui.height,
              abilities,
              ui.pointerType === "touch",
            )
          : actionBarRect(ui.width, ui.height),
        true,
        pending,
        undefined,
        { list: abilities },
      );
    // Predicted landing awaiting the server, then the release glide, then the held item.
    if (inFlight?.rect && !settle) {
      const item = state.items.find((i) => i.id === inFlight!.itemId),
        d = item && definition(item);
      if (d) drawHeld(d, inFlight.rect, 1);
    }
    if (settle) {
      const t = Math.min(1, (performance.now() - settle.start) / SETTLE_MS),
        k = 1 - (1 - t) ** 3,
        mix = (a: number, b: number) => a + (b - a) * k;
      const box = {
        x: mix(settle.from.x, settle.to.x),
        y: mix(settle.from.y, settle.to.y),
        w: mix(settle.from.w, settle.to.w),
        h: mix(settle.from.h, settle.to.h),
      };
      drawHeld(settle.d, box, settle.fade ? 0.92 * (1 - k) : 0.92 + 0.08 * k);
      if (t >= 1) settle = undefined;
      invalidate();
      ui.fluid = true;
    }
    const external = !selected && heldStack(ui);
    if (external && stockSource(state, external)) {
      const d = itemDefinitionOf({ definitionId: external.definitionId });
      const p = ui.pointerPosition();
      const box = { x: p.x - 22, y: p.y - 50, w: 44, h: 44 };
      if (d) drawHeld(d, box, 0.9);
      drawStackBadge(ui, box, external.quantity);
      ui.fluid = true;
    }
    if (selected && ui.keyboard && !dragging) {
      drawKeyboardPlacement(state);
    } else if (selected && touch && !dragging) {
      // No finger is down, so there is no place to preview: the held bar shows
      // the item and its slot keeps the ghost until the next tap.
    } else if (selected) {
      const item = state.items.find((i) => i.id === selected),
        d = item && definition(item),
        p = ui.pointerPosition();
      if (d && item) {
        // Over a grid the item already lies on the cells where a release puts it (green fits,
        // red does not). Everywhere else it rides the pointer where it was grabbed.
        const box = heldBox(
            d,
            p.x,
            p.y,
            targets.find(
              (t) =>
                t.window === stack.at(p.x, p.y)?.id &&
                contains(t.visible ?? t.rect, p.x, p.y),
            )?.cell,
          ),
          target = landing(item, p.x, p.y);
        const snapped = snappedBox(target);
        if (target.rect && !target.equipment && target.clip) {
          const { x, y, w, h } = target.clip;
          ui.ctx.save();
          ui.ctx.beginPath();
          ui.ctx.rect(x, y, w, h);
          ui.ctx.clip();
        }
        // A long inventory footprint can hide the entire compatible bevel.
        // Preview the item inside that slot while the pointer is over it.
        if (target.equipment && target.rect) {
          const { x, y, w, h } = target.rect;
          itemIcon(ui, d, { x: x + 6, y: y + 6, w: w - 12, h: h - 12 });
        } else drawHeld(d, snapped ?? box, 0.9);
        if (target.rect && !target.equipment) {
          if (target.disabled || target.reason === "Slot disabled")
            drawForbidden(ui, target.rect);
          else if (!target.framed)
            drawPlacementTarget(ui, target.rect, target.valid);
          if (target.clip) ui.ctx.restore();
        }
        const note = target.valid
          ? target.label
          : target.rect
            ? target.reason
            : undefined;
        if (!target.equipment && (note || !touch))
          drawHeldNote(
            note ?? "R rotate · Right-click cancel",
            snapped ?? box,
            !!note && !target.valid,
          );
        ui.fluid = true;
      }
    } else if (!context && !inspecting && tooltipsAllowed()) {
      const hit = ui.hits.find(
          (h) => h.id === (ui.keyboard ? ui.focus : ui.hover),
        ),
        entry = hit && itemHits.get(hit.id),
        d = entry && definition(entry.item);
      if (d && entry && hit) {
        const pane = stack.windows.find((w) => w.id === entry.window);
        const active = ui.keyboard && hit.grid && pane;
        if (active && hit.grid) drawFocusHint(hit.label, hit.grid.hint);
        // Beside the window when there is room, so the grid stays in view.
        const clear =
          pane &&
          stack.windows.length === 1 &&
          (pane.rect.x >= 370 || ui.width - pane.rect.x - pane.rect.w >= 370);
        // The space beside a locker may be the player's destination grid.
        // Keep both panes visible and leave full details to the item menu.
        if (
          !active ||
          (stack.windows.length === 1 &&
            (active.rect.x >= 384 ||
              ui.width - active.rect.x - active.rect.w >= 384))
        )
          tooltip(
            state,
            entry.item,
            d,
            pane && (active || clear)
              ? { ...hit.rect, x: pane.rect.x, w: pane.rect.w }
              : hit.rect,
            !!hit.actionsOnActivate,
          );
      }
    }
    drawContext(state, pending);
    if (inspecting) drawInspection(state);
    if (message || error) {
      const box = dock ?? {
        x: Math.max(12, (ui.width - 490) / 2),
        y: 66,
        w: Math.min(490, ui.width - 24),
        h: noticeHeight,
      };
      const h = drawCallout(ui, "inventory-error", box, {
        tone: error ? "danger" : "warning",
        title: error ? "Action not completed" : "Can’t place item",
        detail: error || message,
        dismiss: () => {
          message = "";
          dismissError();
          invalidate();
        },
      });
      if (h !== noticeHeight) {
        noticeHeight = h;
        invalidate();
      }
    } else if (dock && heldItem) drawHeldControls(heldItem, dock);
  }
  /** Beside the held item: where it would go, or why it cannot. */
  function drawHeldNote(text: string, box: Rect, refused: boolean) {
    const w = Math.min(ui.width - 16, textWidth(ui, text, 14) + 20);
    // Above it: what the thing is let go on, and the finger, are below.
    const above = box.y - 34;
    const r = {
      x: Math.max(8, Math.min(box.x, ui.width - w - 8)),
      y: above < 8 ? box.y + box.h + 8 : above,
      w,
      h: 26,
    };
    ui.ctx.fillStyle = alpha(uiTheme.surface.scrim, 0.88);
    ui.ctx.fillRect(r.x, r.y, r.w, r.h);
    drawText(ui, text, r.x + 10, r.y + 5, {
      size: 14,
      color: refused ? palette.red : palette.blue,
      width: w - 20,
    });
  }
  /** Touch has no R key or right button, so a picked-up item brings its own. */
  function drawHeldControls(item: InventoryItem, r: Rect) {
    const d = definition(item);
    if (!d) return;
    ui.panel(r, false);
    // Drawn in the footprint's own proportions, so a rotation shows here.
    const w = rotated ? d.height : d.width,
      h = rotated ? d.width : d.height,
      cell = 40 / Math.max(w, h);
    itemIcon(ui, d, {
      x: r.x + 30 - (w * cell) / 2,
      y: r.y + (r.h - h * cell) / 2,
      w: w * cell,
      h: h * cell,
    });
    const text = { x: r.x + 58, w: r.w - 204 };
    drawText(ui, d.name + gradeMark(d.id, item.grade), text.x, r.y + 8, {
      name: true,
      size: 16,
      color: palette.text,
      width: text.w,
    });
    drawText(ui, "Tap where it goes", text.x, r.y + 29, {
      size: 13,
      color: palette.muted,
      width: text.w,
    });
    const at = (n: number) => ({
      x: r.x + r.w - 4 - (3 - n) * 46,
      y: r.y + 4,
      w: 44,
      h: 44,
    });
    drawIconButton(ui, "held-rotate", "rotate-cw", "Rotate", at(0), () =>
      rotateSelected(),
    );
    drawIconButton(ui, "held-details", "info", "Item details", at(1), () => {
      const anchor = r;
      cancelHeld();
      inspecting = { itemId: item.id, anchor };
    });
    drawIconButton(ui, "held-cancel", "close", "Put back", at(2), cancelHeld);
  }
  function drawInspection(state: InventoryState) {
    const item = state.items.find((i) => i.id === inspecting!.itemId),
      d = item && definition(item);
    if (!item || !d) {
      inspecting = undefined;
      return;
    }
    tooltip(state, item, d, inspecting!.anchor, false);
    ui.hits.push({
      id: "item-details-close",
      label: "Close details",
      rect: { x: 0, y: 0, w: ui.width, h: ui.height },
      action: () => {
        inspecting = undefined;
        invalidate();
      },
    });
  }
  function drawFocusHint(title: string, hint: string, problem?: string) {
    const w = Math.min(460, ui.width - 16);
    const r = { x: (ui.width - w) / 2, y: 5, w, h: 54 };
    popupPanel(ui, r);
    drawText(ui, problem || title, r.x + 14, r.y + 9, {
      size: 16,
      color: problem ? palette.red : palette.text,
      width: w - 28,
    });
    // Leave room for the cancel shortcut at phone widths.
    const compact = w < 400;
    drawText(
      ui,
      compact ? hint.replaceAll("   ·   ", "  ") : hint,
      r.x + 14,
      r.y + 31,
      { size: compact ? 13 : 14, color: palette.blue, width: w - 28 },
    );
  }
  function drawKeyboardPlacement(state: InventoryState) {
    const item = state.items.find((i) => i.id === selected);
    const d = item && definition(item);
    if (!d || !keyboardDrop) return;
    const { box, viewport, reason } = keyboardDrop;
    const c = ui.ctx;
    c.save();
    c.beginPath();
    c.rect(viewport.x, viewport.y, viewport.w, viewport.h);
    c.clip();
    drawHeld(d, box, reason ? 0.56 : 0.92);
    drawPlacementTarget(ui, box, !reason);
    c.restore();
    const size = keyboardDrop.turned
      ? d.height + " × " + d.width
      : d.width + " × " + d.height;
    const switchHint = targets.length > 1 ? "   ·   Tab / LB switch" : "";
    drawFocusHint(
      nameText(d.name + gradeMark(d.id, item?.grade)) +
        "   ·   " +
        size +
        switchHint,
      ui.gridHint() ?? "",
      reason,
    );
  }
  return {
    draw,
    hotbar,
    quickItem,
    quickSlot,
    toggle,
    open,
    rotate: rotateSelected,
    dispose: () => {
      ui.pointerAction = () => false;
      for (const pane of [...stack.windows]) stack.close(pane.id);
      characterSheet.dispose();
    },
    openRepairStock(deviceId: string, state: InventoryState) {
      if (
        !actions.transferRepairStock ||
        !state.repairBays?.some((b) => b.canTransfer && b.deviceId === deviceId)
      )
        return false;
      if (ui.width >= 1000 && !stack.has("inventory")) open("inventory");
      open(stockWindow(deviceId));
      return true;
    },
    openContainer(id: string, state: InventoryState) {
      const container = state.containers.find((c) => c.id === id);
      if (!container) return false;
      const room = windowBounds()?.w ?? ui.width;
      // On a wide screen the player's own things stand on the other side.
      if (
        !stack.has("inventory") &&
        (workArea(ui) ? true : container.takeOnly && room >= 860)
      ) {
        open("inventory");
        if (workArea(ui)) bagWith = id;
      }
      open(id);
      // What goes on a rack or a stand comes from the player's own things.
      if (
        bayView(container.slotPolicy) &&
        room >= 1200 &&
        !stack.has("inventory")
      )
        open("inventory");
      return true;
    },
    isOpen: (id?: string) =>
      id ? stack.windows.some((w) => w.id === id) : stack.windows.length > 0,
    close: () => {
      if (ui.phone?.backBag(ui)) return;
      if (inspecting) {
        inspecting = undefined;
        invalidate();
        return;
      }
      if (context) {
        ui.releaseActionMenu();
        context = undefined;
        invalidate();
        return;
      }
      if (selected) {
        cancelHeld();
        return;
      }
      const id = stack.windows.at(-1)?.id;
      if (id) closeWindow(id);
    },
    scroll: (delta: number, x?: number, y?: number, horizontalDelta = 0) => {
      const w =
        x !== undefined && y !== undefined
          ? stack.at(x, y)
          : stack.windows.at(-1);
      if (w) {
        const grid = targets.find((t) => t.window === w.id);
        if (horizontalDelta && grid) {
          const f = filterFor(grid.container.id);
          f.scrollX = Math.max(
            0,
            Math.min(grid.limitX, f.scrollX + horizontalDelta),
          );
        }
        w.scroll = Math.max(0, Math.min(w.limit, w.scroll + delta));
        context = undefined;
        invalidate();
      }
    },
  };
}

export { icon as drawInventoryIcon };
/** Draws the first of these things whose picture is there, and until then nothing: on a
 * sign a plain box says less than an empty place. */
export function drawFirstPicture(
  ui: CanvasUI,
  things: readonly InventoryDefinition[],
  r: Rect,
) {
  for (const d of things) {
    const bitmap = requestIcon(
      ui,
      gearPicture(d, false)?.sheet.url ?? inventoryIconUrl(d),
    );
    if (bitmap?.complete && bitmap.naturalWidth) return icon(ui, d, r);
    // The next one stands in only for a picture that is not to be had.
    if (bitmap && !bitmap.complete) return;
  }
}
