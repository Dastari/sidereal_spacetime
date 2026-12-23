type Rect = { x: number; y: number; w: number; h: number };
type ItemFrameSurface = { ctx: CanvasRenderingContext2D };

/** Presentation rarity. The server-owned item definition remains the authority. */
export type ItemRarity = "common" | "uncommon" | "rare" | "epic" | "legendary";

export interface ItemRarityPalette {
  label: string;
  edge: string;
  bright: string;
  shade: string;
  glow: string;
  wash: string;
}

/** Common is deliberately neutral silver; blue is reserved for rare equipment. */
export const ITEM_RARITY_PALETTES: Readonly<
  Record<ItemRarity, ItemRarityPalette>
> = {
  common: {
    label: "Common",
    edge: "#9db5d0",
    bright: "#e3ecfa",
    shade: "#31485f",
    glow: "rgba(159,186,221,0.28)",
    wash: "rgba(157,181,208,0.08)",
  },
  uncommon: {
    label: "Uncommon",
    edge: "#33e894",
    bright: "#b4ffdc",
    shade: "#12573e",
    glow: "rgba(26,235,137,0.48)",
    wash: "rgba(33,209,117,0.13)",
  },
  rare: {
    label: "Rare",
    edge: "#27cfff",
    bright: "#c1f7ff",
    shade: "#155b93",
    glow: "rgba(0,148,255,0.64)",
    wash: "rgba(0,116,250,0.14)",
  },
  epic: {
    label: "Epic",
    edge: "#c065ff",
    bright: "#f1ccff",
    shade: "#622791",
    glow: "rgba(161,45,255,0.58)",
    wash: "rgba(149,36,222,0.15)",
  },
  legendary: {
    label: "Legendary",
    edge: "#ffcc42",
    bright: "#fff4b0",
    shade: "#786024",
    glow: "rgba(255,193,35,0.58)",
    wash: "rgba(221,156,18,0.15)",
  },
};

const equipHighlight = {
  edge: "#ffe251",
  bright: "#fffac3",
  shade: "#af8313",
  glow: "rgba(255,215,36,0.85)",
  wash: "rgba(255,215,36,0.10)",
};
const rejectedHighlight = {
  edge: "#ff5a7a",
  bright: "#ffd7dc",
  shade: "#92223c",
  glow: "rgba(255,60,98,0.72)",
  wash: "rgba(255,60,98,0.12)",
};
export interface ItemFrameOptions {
  rejected?: boolean;
  /** A compatible drop temporarily lights the existing bevel, including on empty slots. */
  compatible?: boolean;
  rarity: ItemRarity;
  selected?: boolean;
  hovered?: boolean;
  focused?: boolean;
  disabled?: boolean;
  empty?: boolean;
  /** Optional elapsed seconds, supplied only by a caller that permits animation. */
  time?: number;
}

function chamfer(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  cut: number,
) {
  c.beginPath();
  c.moveTo(x + cut, y);
  c.lineTo(x + w - cut, y);
  c.lineTo(x + w, y + cut);
  c.lineTo(x + w, y + h - cut);
  c.lineTo(x + w - cut, y + h);
  c.lineTo(x + cut, y + h);
  c.lineTo(x, y + h - cut);
  c.lineTo(x, y + cut);
  c.closePath();
}

const STAMP_PAD = 10;
const MAX_ITEM_FRAME_STAMPS = 128;

type ItemFrameStampSurface = OffscreenCanvas | HTMLCanvasElement;
interface ItemFrameStamp {
  surface: ItemFrameStampSurface;
  drawW: number;
  drawH: number;
}

const itemFrameStampCache = new Map<string, ItemFrameStamp>();

/** Clear the offscreen item-frame stamp cache (useful in tests and teardown). */
export function clearItemFrameStampCache() {
  itemFrameStampCache.clear();
}

function resolveCanvasScale(c: CanvasRenderingContext2D): number {
  const t = typeof c.getTransform === "function" ? c.getTransform() : undefined;
  const raw =
    t && typeof t.a === "number" && Number.isFinite(t.a)
      ? typeof t.b === "number" && Number.isFinite(t.b)
        ? Math.hypot(t.a, t.b)
        : Math.abs(t.a)
      : 1;
  return Math.min(3, Math.max(1, Math.round(raw * 4) / 4));
}

function isUsableStampContext(ctx: unknown): ctx is CanvasRenderingContext2D {
  if (!ctx || typeof ctx !== "object") return false;
  const candidate = ctx as Partial<CanvasRenderingContext2D>;
  return (
    typeof candidate.save === "function" &&
    typeof candidate.restore === "function" &&
    typeof candidate.beginPath === "function" &&
    typeof candidate.rect === "function" &&
    typeof candidate.clip === "function" &&
    typeof candidate.createLinearGradient === "function" &&
    typeof candidate.fill === "function" &&
    typeof candidate.stroke === "function" &&
    typeof candidate.fillRect === "function" &&
    typeof candidate.moveTo === "function" &&
    typeof candidate.lineTo === "function" &&
    typeof candidate.closePath === "function" &&
    typeof candidate.setLineDash === "function"
  );
}

function createStampSurface(
  width: number,
  height: number,
): { surface: ItemFrameStampSurface; ctx: CanvasRenderingContext2D } | null {
  try {
    if (typeof OffscreenCanvas === "function") {
      const surface = new OffscreenCanvas(width, height);
      const ctx = surface.getContext("2d");
      if (isUsableStampContext(ctx)) return { surface, ctx };
    }
  } catch {
    // Fall through to HTMLCanvasElement or direct drawing.
  }
  try {
    if (
      typeof document !== "undefined" &&
      typeof document.createElement === "function"
    ) {
      const surface = document.createElement("canvas");
      surface.width = width;
      surface.height = height;
      const ctx = surface.getContext("2d");
      if (isUsableStampContext(ctx)) return { surface, ctx };
    }
  } catch {
    // Fall through to direct drawing.
  }
  return null;
}

function drawItemFrameDirect(
  c: CanvasRenderingContext2D,
  rect: Rect,
  options: ItemFrameOptions,
) {
  const compatible =
    (options.compatible || options.rejected) && !options.disabled;
  const p = compatible
    ? options.rejected
      ? rejectedHighlight
      : equipHighlight
    : ITEM_RARITY_PALETTES[options.rarity];
  const unit = Math.min(1.35, Math.max(0.8, Math.min(rect.w, rect.h) / 50));
  const cut = Math.min(9, Math.max(4, Math.min(rect.w, rect.h) * 0.11));
  const x = rect.x + 0.5;
  const y = rect.y + 0.5;
  const w = rect.w - 1;
  const h = rect.h - 1;
  const inset = 3 * unit;
  const innerCut = Math.max(2, cut - inset * 0.58);
  const empty = !!options.empty && !compatible;
  const active =
    !options.disabled &&
    (compatible || options.selected || options.hovered || options.focused);

  c.save();
  // Keep a hotbar halo out of neighbouring slots and numerical labels.
  c.beginPath();
  c.rect(rect.x - 3, rect.y - 3, rect.w + 6, rect.h + 6);
  c.clip();
  const inheritedAlpha = c.globalAlpha;
  if (options.disabled) c.globalAlpha *= 0.46;
  c.lineJoin = "miter";
  c.shadowOffsetX = 0;
  c.shadowOffsetY = 0;

  chamfer(c, x, y, w, h, cut);
  const shell = c.createLinearGradient(x, y, x, y + h);
  shell.addColorStop(0, empty ? "rgba(16,41,68,0.86)" : "rgba(20,40,64,0.97)");
  shell.addColorStop(1, "rgba(3,12,26,0.94)");
  c.fillStyle = shell;
  c.fill();
  c.strokeStyle = empty ? "#274f76" : p.shade;
  c.lineWidth = 1;
  c.stroke();

  // Outer luminous trace, then a dark separation before the second inset trace.
  const rimInset = 1.2 * unit;
  chamfer(
    c,
    x + rimInset,
    y + rimInset,
    w - rimInset * 2,
    h - rimInset * 2,
    cut - rimInset * 0.5,
  );
  c.strokeStyle = empty ? "#35638e" : p.edge;
  c.lineWidth = compatible ? 2.5 : active ? 1.55 : 1.05;
  if (!empty) {
    c.shadowColor = p.glow;
    c.shadowBlur = active ? 7 : 3;
  }
  c.stroke();
  c.shadowBlur = 0;

  chamfer(c, x + inset, y + inset, w - inset * 2, h - inset * 2, innerCut);
  const well = c.createLinearGradient(x, y, x + w * 0.35, y + h);
  well.addColorStop(0, "rgba(2,12,25,0.94)");
  well.addColorStop(0.55, "rgba(4,15,29,0.96)");
  well.addColorStop(1, empty ? "rgba(6,23,43,0.96)" : p.wash);
  c.fillStyle = well;
  c.fill();
  c.strokeStyle = empty ? "rgba(55,92,126,0.42)" : p.shade;
  c.lineWidth = 1;
  c.stroke();

  // A separate highlight inside the inset: the reference's paired chiseled edge.
  if (!empty) {
    const a = inset + 1.55 * unit;
    const b = Math.max(2, cut - a * 0.45);
    chamfer(c, x + a, y + a, w - a * 2, h - a * 2, b);
    const inner = c.createLinearGradient(x, y, x + w, y + h);
    inner.addColorStop(0, p.edge);
    inner.addColorStop(0.28, p.shade);
    inner.addColorStop(0.7, p.shade);
    inner.addColorStop(1, p.edge);
    c.strokeStyle = inner;
    c.lineWidth = 0.8;
    c.stroke();

    // Two opposed beveled corner shoulders catch the light without a broad blur.
    const shoulder = Math.min(12 * unit, w * 0.2, h * 0.2);
    const aX = x + rimInset,
      aY = y + rimInset;
    const bX = x + w - rimInset,
      bY = y + h - rimInset;
    const bevel = cut - rimInset * 0.5;
    c.beginPath();
    c.moveTo(aX, aY + bevel + shoulder);
    c.lineTo(aX, aY + bevel);
    c.lineTo(aX + bevel, aY);
    c.lineTo(aX + bevel + shoulder, aY);
    c.moveTo(bX, bY - bevel - shoulder);
    c.lineTo(bX, bY - bevel);
    c.lineTo(bX - bevel, bY);
    c.lineTo(bX - bevel - shoulder, bY);
    c.strokeStyle = active ? "#f4fcff" : p.bright;
    c.lineWidth = active ? 1.7 : 1.35;
    c.stroke();
  } else {
    // Quiet empty-slot diagonals stop well before the inset, like the references.
    const d = Math.min(w, h) * 0.25;
    c.beginPath();
    c.moveTo(x + w / 2 - d, y + h / 2 - d);
    c.lineTo(x + w / 2 + d, y + h / 2 + d);
    c.moveTo(x + w / 2 + d, y + h / 2 - d);
    c.lineTo(x + w / 2 - d, y + h / 2 + d);
    c.strokeStyle = "rgba(51,99,142,0.34)";
    c.lineWidth = 0.8;
    c.stroke();
  }

  if (options.selected && !options.disabled) {
    // Colour remains the item's rarity; selection is also indicated by a bright tab.
    const tab = Math.min(16, w * 0.3);
    c.fillStyle = p.bright;
    c.globalAlpha *=
      options.time === undefined
        ? 1
        : 0.88 + Math.sin(options.time * 2.5) * 0.12;
    c.fillRect(x + (w - tab) / 2, y + h - 2.4 * unit, tab, 1.5 * unit);
  }
  if (options.focused && !options.disabled && !compatible) {
    c.globalAlpha = inheritedAlpha;
    c.setLineDash([3, 2]);
    chamfer(c, x - 1.5, y - 1.5, w + 3, h + 3, cut + 0.5);
    c.strokeStyle = "#f4fcff";
    c.lineWidth = 1;
    c.stroke();
  }
  c.restore();
}

/**
 * Reference-led, clipped-corner equipment chrome. Draw before the item image.
 * The well, narrow dark gutter and second inset remain distinct at a 40 px size.
 * This function creates no hit regions and changes no inventory/game state.
 */
export function drawItemFrame(
  ui: ItemFrameSurface,
  rect: Rect,
  options: ItemFrameOptions,
) {
  if (
    !Number.isFinite(rect.x + rect.y + rect.w + rect.h) ||
    rect.w < 10 ||
    rect.h < 10
  )
    return;
  const c = ui.ctx;
  const rarity: ItemRarity =
    options.rarity in ITEM_RARITY_PALETTES ? options.rarity : "common";
  const animated =
    !!options.selected && !options.disabled && options.time !== undefined;

  if (!animated && typeof c.drawImage === "function") {
    const rw = Math.round(rect.w * 2) / 2;
    const rh = Math.round(rect.h * 2) / 2;
    const cut = Math.min(9, Math.max(4, Math.min(rw, rh) * 0.11));
    const cutKey = Math.round(cut * 100) / 100;
    const dpr = resolveCanvasScale(c);
    const empty = !!options.empty;
    const selected = !!options.selected;
    const hovered = !!options.hovered;
    const focused = !!options.focused;
    const disabled = !!options.disabled;
    const compatible = !!options.compatible;
    const rejected = !!options.rejected;
    const key = `${rejected ? 2 : compatible ? 1 : 0}|${rw}|${rh}|${rarity}|${empty ? 1 : 0}|${selected ? 1 : 0}|${hovered ? 1 : 0}|${focused ? 1 : 0}|${disabled ? 1 : 0}|${cutKey}|${dpr}`;

    let stamp = itemFrameStampCache.get(key);
    if (stamp) {
      itemFrameStampCache.delete(key);
      itemFrameStampCache.set(key, stamp);
    } else {
      const stampLogicalW = rw + STAMP_PAD * 2;
      const stampLogicalH = rh + STAMP_PAD * 2;
      const physW = Math.max(1, Math.ceil(stampLogicalW * dpr));
      const physH = Math.max(1, Math.ceil(stampLogicalH * dpr));
      const created = createStampSurface(physW, physH);
      if (created) {
        const { surface, ctx: stampCtx } = created;
        stampCtx.globalAlpha = 1;
        if (typeof stampCtx.setTransform === "function") {
          stampCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        } else if (dpr !== 1 && typeof stampCtx.scale === "function") {
          stampCtx.scale(dpr, dpr);
        }
        drawItemFrameDirect(
          stampCtx,
          { x: STAMP_PAD, y: STAMP_PAD, w: rw, h: rh },
          {
            rarity,
            empty,
            selected,
            hovered,
            focused,
            disabled,
            compatible,
            rejected,
          },
        );
        stamp = {
          surface,
          drawW: physW / dpr,
          drawH: physH / dpr,
        };
        if (itemFrameStampCache.size >= MAX_ITEM_FRAME_STAMPS) {
          const oldest = itemFrameStampCache.keys().next().value;
          if (oldest !== undefined) itemFrameStampCache.delete(oldest);
        }
        itemFrameStampCache.set(key, stamp);
      }
    }

    if (stamp) {
      c.drawImage(
        stamp.surface as CanvasImageSource,
        rect.x - STAMP_PAD,
        rect.y - STAMP_PAD,
        stamp.drawW,
        stamp.drawH,
      );
      return;
    }
  }

  drawItemFrameDirect(c, rect, { ...options, rarity });
}

/** Looks of the first items. Everything newer carries its quality in its id. */
export const ITEM_PRESENTATION: Readonly<
  Record<string, { rarity: ItemRarity }>
> = {
  "compact-pistol": { rarity: "common" },
  "heavy-handgun": { rarity: "rare" },
  carbine: { rarity: "epic" },
  "long-rifle": { rarity: "legendary" },
  scanner: { rarity: "rare" },
  "plasma-cutter": { rarity: "legendary" },
  medkit: { rarity: "common" },
  "power-cell": { rarity: "rare" },
  "field-pack": { rarity: "uncommon" },
  "resource-canister": { rarity: "common" },
};
/** Arsenal ids name their set (`wardrobe-epic-…`, `wardrobe-legend-…`), are the
 * Unique of a faction (`wardrobe-unique-…`), or end in their quality. A superior piece is an
 * ordinary one with epic statistics. The `legend-…` and `unique-…` guns are Uniques: one design
 * from one source, always of epic quality. Their live ids keep the old word. */
function arsenalRarity(definitionId: string): ItemRarity | undefined {
  if (definitionId.startsWith("wardrobe-legend-")) return "legendary";
  if (/^(wardrobe-epic|legend|(wardrobe-)?unique)-/.test(definitionId))
    return "epic";
  const quality = /^wardrobe-.+-(uncommon|rare|superior)$/.exec(
    definitionId,
  )?.[1];
  return quality === "superior"
    ? "epic"
    : (quality as "uncommon" | "rare" | undefined);
}
export function itemRarity(definitionId: string): ItemRarity {
  const archetype = definitionId.startsWith("crew-")
    ? definitionId.split("-")[1]
    : "";
  const armor: Record<string, ItemRarity> = {
    captain: "legendary",
    marine: "epic",
    security: "rare",
    medic: "rare",
    engineer: "uncommon",
    recon: "rare",
    salvage: "uncommon",
    pilot: "rare",
    scientist: "epic",
  };
  return (
    ITEM_PRESENTATION[definitionId]?.rarity ??
    armor[archetype] ??
    arsenalRarity(definitionId) ??
    "common"
  );
}
/** The rarity in words, for a card or a spoken name. Nothing for a common item. */
export function rarityLabel(definitionId: string, before = "") {
  const rarity = itemRarity(definitionId);
  return rarity === "common" ? "" : before + ITEM_RARITY_PALETTES[rarity].label;
}
