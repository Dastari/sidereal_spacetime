import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import type { EquipmentSlot } from "@sidereal/content/character-components";
import type { CrewAppearance } from "@sidereal/render/crew/appearance";
import type { InventoryState } from "./inventory";
import {
  type InventoryDefinition,
  characterEquipmentFromInventory,
} from "../../content/src/inventory";
import { CanvasUI, palette } from "./toolkit";
import type { Rect } from "./layout";

import { CHARACTER_PREVIEW, STAT_GROUPS, itemRarity } from "./character-data";
import {
  drawItemFrame,
  ITEM_RARITY_PALETTES,
  type ItemRarity,
} from "./item-frame";
import { drawHudIcon, type HudIconKind } from "./hud-icons";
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
/** Live authoritative health (own_character_vitals); other rows stay visual-study preview. */
export type LiveHealth = { health: number; maxHealth: number };
export function drawVitalBars(
  ui: CanvasUI,
  r: Rect,
  compact = false,
  live?: LiveHealth,
) {
  const rows = vitalRows(live),
    row = compact ? 25 : 40;
  rows.forEach((v, i) => {
    const y = r.y + i * row;
    // Rows without an authoritative source are drawn dimmed so a placeholder
    // number never reads as a live value.
    ui.ctx.save();
    if (!v.live) ui.ctx.globalAlpha *= 0.42;
    drawHudIcon(
      ui,
      { x: r.x, y, w: compact ? 19 : 23, h: compact ? 19 : 23 },
      v.icon,
      { color: v.color, glow: true },
    );
    ui.text(v.label, r.x + 29, y, compact ? 10 : 12, palette.muted);
    ui.text(
      `${v.current} / ${v.max}`,
      r.x + r.w - 69,
      y,
      compact ? 10 : 12,
      palette.text,
      69,
    );
    const b = {
      x: r.x + 29,
      y: y + (compact ? 15 : 22),
      w: r.w - 31,
      h: compact ? 5 : 9,
    };
    const c = ui.ctx;
    c.save();
    c.fillStyle = "#030b19";
    c.fillRect(b.x, b.y, b.w, b.h);
    c.strokeStyle = "#346487";
    c.lineWidth = 1;
    c.strokeRect(b.x - 0.5, b.y - 0.5, b.w + 1, b.h + 1);
    c.shadowColor = v.color;
    c.shadowBlur = 8;
    c.fillStyle = v.color;
    c.fillRect(
      b.x + 1,
      b.y + 1,
      ((b.w - 2) * v.current) / v.max,
      Math.max(2, b.h - 2),
    );
    c.fillStyle = "#ffffff66";
    c.fillRect(b.x + 1, b.y + 1, ((b.w - 2) * v.current) / v.max, 1);
    c.restore();
    ui.ctx.restore();
  });
}
/** The vitals rows with their source: only health is authoritative today. */
export function vitalRows(live?: LiveHealth) {
  return CHARACTER_PREVIEW.vitals.map((v) =>
    live && v.label === "Health"
      ? {
          ...v,
          current: Math.max(0, Math.ceil(live.health)),
          max: live.maxHealth,
          live: true,
        }
      : { ...v, live: false },
  );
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
export function createCharacterSheet(
  ui: CanvasUI,
  options: {
    cosmetics?: CharacterCosmetics;
    icon: (ui: CanvasUI, d: InventoryDefinition, r: Rect) => void;
    equipment: (slot: EquipmentSlot) => void;
    equipmentHit?: (slot: EquipmentSlot, box: Rect) => void;
  },
) {
  // An outfit proof PNG cannot represent this actor's body, cosmetics or gear.
  const placeholder = (r: Rect, failed = false) => {
    ui.text(
      failed ? "Character preview unavailable" : "Loading character…",
      r.x + 8,
      r.y + r.h / 2,
      12,
      palette.muted,
      r.w - 16,
    );
    if (failed && staleClient)
      ui.text(
        "The game was updated. Reload to restore it.",
        r.x + 8,
        r.y + r.h / 2 + 18,
        11,
        palette.gold,
        r.w - 16,
      );
  };
  let preview: ReturnType<typeof createCharacterPreview> | undefined;
  let loading = false,
    disposed = false,
    previewFailed = false,
    staleClient = false,
    retryAt = 0,
    reportedError = "",
    rotation = -0.3,
    statsTab = "Overview",
    page = "Equipment",
    previewGeneration = 0;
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
    cancelIdleInvalidation();
    if (!preview && !loading) return;
    previewGeneration++;
    loading = false;
    reportedError = "";
    const current = preview;
    preview = undefined;
    current?.dispose();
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
        loading = false;
        previewFailed = true;
        staleClient = previewNeedsReload(reason);
        retryAt = performance.now() + 5000;
        ui.invalidate();
      });
  };
  function identity(r: Rect, name: string, state: InventoryState) {
    section(ui, { ...r, h: 142 }, "CREW MEMBER");
    ui.text(name, r.x + 12, r.y + 39, 25, palette.text, r.w - 24);
    ui.text(
      "Explorer · Human Federation",
      r.x + 12,
      r.y + 72,
      11,
      palette.blue,
      r.w - 24,
    );
    ui.text("LEVEL 12", r.x + 12, r.y + 94, 13, palette.blue);
    ui.text("3,450 / 6,000 XP", r.x + r.w - 105, r.y + 96, 10, palette.muted);
    ui.bar(
      { x: r.x + 12, y: r.y + 116, w: r.w - 24, h: 9 },
      3450 / 6000,
      "#9f64ff",
    );
    const v = { x: r.x, y: r.y + 152, w: r.w, h: 199 };
    section(ui, v, "CORE STATS");
    drawVitalBars(ui, { x: v.x + 10, y: v.y + 38, w: v.w - 20, h: 160 });
    const a = { x: r.x, y: r.y + 361, w: r.w, h: 167 };
    section(ui, a, "ATTRIBUTES");
    CHARACTER_PREVIEW.attributes.forEach(([label, value], i) => {
      const y = a.y + 38 + i * 24;
      drawHudIcon(
        ui,
        { x: a.x + 10, y, w: 17, h: 17 },
        (["cargo", "stamina", "scan", "heart", "gear"] as HudIconKind[])[i],
        { color: palette.blue },
      );
      ui.text(label, a.x + 35, y + 1, 12, palette.muted);
      ui.text(String(value), a.x + a.w - 32, y + 1, 13, palette.text);
    });
    ui.text(
      `${state.carriedMassKg.toFixed(1)} / ${state.carryLimitKg} kg carried`,
      r.x + 8,
      r.y + 530,
      12,
      palette.muted,
      r.w - 16,
    );
  }
  function equipment(r: Rect, state: InventoryState, pending: boolean) {
    section(ui, { ...r, h: 490 }, "EQUIPMENT");
    const cardW = Math.min(59, Math.max(40, Math.floor(r.w * 0.245)));
    const view = {
      x: r.x + cardW + 4,
      y: r.y + 36,
      w: r.w - 2 * cardW - 8,
      h: Math.min(383, Math.max(96, (viewport?.h ?? 546) - 130)),
    };
    const visible =
      !viewport ||
      (view.y + view.h > viewport.y && view.y < viewport.y + viewport.h);
    if (visible) ensurePreview();
    const preset = options.cosmetics?.selected() ?? "crew";
    const held = state.items.find((i) => i.equipmentSlot === "hand");
    const heldDef = itemDefinitionOf(held);
    if (preview && visible) {
      const now = performance.now() / 1000;
      const reducedMotion = options.cosmetics?.reducedMotion?.() ?? false;
      preview.resize(Math.round(view.w * 1.5), Math.round(view.h * 1.5));
      preview.setAppearance(preset, {
        ...options.cosmetics?.appearance?.(),
        equippedComponents: characterEquipmentFromInventory(state.items),
        weapon: heldDef?.pose ?? "none",
        backpack: state.items.some((i) => i.equipmentSlot === "back"),
        backpackStyle: "utility",
        equipmentAsset: heldDef?.assetId,
        equipmentItem: heldDef?.crewItemId,
      });
      if (preview.render(now, reducedMotion)) cancelIdleInvalidation();
      if (preview.presentationStatus === "ready")
        ui.ctx.drawImage(preview.canvas, view.x, view.y, view.w, view.h);
      else placeholder(view, preview.presentationStatus === "error");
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
    } else {
      cancelIdleInvalidation();
      placeholder(view, previewFailed);
    }
    ui.drag("character-rotate", "Rotate character preview", view, (dx) => {
      cancelIdleInvalidation();
      rotation += dx * 0.015;
      preview?.setRotation(rotation);
      ui.invalidate();
    });
    const slots: [string, ItemRarity, EquipmentSlot][] = [
      ["Helmet", "epic", "helmet"],
      ["Shoulders", "rare", "shoulders"],
      ["Primary weapon", "legendary", "hand"],
      ["Gloves", "rare", "gloves"],
      ["Legs", "rare", "legs"],
      ["Uniform", "uncommon", "uniform"],
      ["Visor", "rare", "visor"],
      ["Chest armor", "uncommon", "chest"],
      ["Backpack", "rare", "back"],
      ["Belt", "common", "belt"],
      ["Boots", "uncommon", "boots"],
    ];
    // Two columns of cards in the same 395 px band (six rows since the uniform slot).
    const rows = Math.ceil(slots.length / 2),
      step = Math.min(79, Math.floor(395 / rows));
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
          action: () => options.equipment(slot),
        });
      options.equipmentHit?.(slot, box);
      if (d)
        options.icon(ui, d, {
          x: box.x + 7,
          y: box.y + 7,
          w: box.w - 14,
          h: box.h - 14,
        });
      else
        ui.text(
          label,
          box.x + 7,
          box.y + box.h - 19,
          10,
          palette.muted,
          box.w - 14,
        );
    });
    ui.text(
      "Drag to rotate",
      r.x + cardW + 3,
      view.y + view.h + 9,
      10,
      palette.blue,
      r.w - 2 * cardW,
    );
    const compactPreview = view.h < 383;
    const controlsY = compactPreview ? view.y + view.h + 26 : r.y + 450;
    const controlsX = compactPreview ? view.x + 8 : r.x + 12;
    const controlsWidth = compactPreview ? view.w - 16 : r.w - 24;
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
  function statistics(r: Rect) {
    section(ui, { ...r, h: 528 }, "STATS & DETAILS");
    const tabs = ["Overview", "Combat", "Explore", "Crafting", "Resists"];
    const tw = (r.w - 22) / 5;
    tabs.forEach((tab, i) => {
      const b = { x: r.x + 10 + i * tw, y: r.y + 37, w: tw - 3, h: 25 };
      ui.button(
        "character-stat-" + tab,
        "",
        b,
        () => {
          statsTab = tab;
          ui.invalidate();
        },
        { selected: statsTab === tab },
      );
      ui.hits[ui.hits.length - 1].label = "Character statistics: " + tab;
      ui.text(
        tab,
        b.x + 5,
        b.y + 6,
        10,
        statsTab === tab ? palette.text : palette.muted,
        b.w - 10,
      );
    });
    const top = r.y + 74;
    const groups =
      statsTab === "Overview"
        ? STAT_GROUPS
        : statsTab === "Combat"
          ? [STAT_GROUPS[1], STAT_GROUPS[0]]
          : statsTab === "Explore"
            ? [STAT_GROUPS[2]]
            : statsTab === "Crafting"
              ? [
                  {
                    name: "Workshop",
                    rows: [
                      ["Fabrication speed", "+20%", "gear"],
                      ["Material efficiency", "+12%", "cargo"],
                      ["Repair speed", "+40%", "repair"],
                      ["Salvage recovery", "+18%", "scan"],
                      ["Research speed", "+15%", "emp"],
                      ["Blueprint quality", "Rare", "gear"],
                      ["Tech affinity", "14", "bolt"],
                    ],
                  },
                ]
              : [];
    const gw =
      (r.w - 20 - 6 * (groups.length - 1)) / Math.max(1, groups.length);
    groups.forEach((group, col) => {
      const box = { x: r.x + 10 + col * (gw + 6), y: top, w: gw, h: 251 };
      section(ui, box, group.name.toUpperCase());
      group.rows.forEach(([label, value, kind], i) => {
        const y = box.y + 37 + i * 30;
        const clr =
          kind === "heart"
            ? "#ff5279"
            : kind === "bolt"
              ? "#ffe56b"
              : kind === "emp"
                ? "#c67aff"
                : palette.blue;
        drawHudIcon(
          ui,
          { x: box.x + 6, y, w: 18, h: 18 },
          kind as HudIconKind,
          { color: clr },
        );
        if (gw >= 155) {
          ui.ctx.font = "500 11px Barlow, sans-serif";
          const valueWidth = ui.ctx.measureText(value).width;
          ui.text(
            label,
            box.x + 29,
            y + 2,
            10,
            palette.muted,
            gw - 38 - Math.max(40, valueWidth),
          );
          ui.text(value, box.x + gw - 9 - valueWidth, y + 2, 11, palette.text);
        } else {
          ui.text(
            label === "Armor penetration" ? "Armor pen." : label,
            box.x + 29,
            y + 1,
            10,
            palette.muted,
            gw - 35,
          );
          ui.text(value, box.x + 29, y + 14, 10, palette.text, gw - 35);
        }
        ui.ctx.fillStyle = "#2676a833";
        ui.ctx.fillRect(box.x + 6, y + 26, gw - 12, 1);
      });
    });
    const ry = groups.length ? top + 264 : top;
    ui.text("RESISTANCES", r.x + 12, ry, 14, palette.blue);
    const cols = r.w > 450 ? 6 : 3,
      cw = (r.w - 24 - 5 * (cols - 1)) / cols;
    CHARACTER_PREVIEW.resistances.forEach((v, i) => {
      const b = {
        x: r.x + 12 + (i % cols) * (cw + 5),
        y: ry + 24 + Math.floor(i / cols) * 69,
        w: cw,
        h: 63,
      };
      drawItemFrame(ui, b, { rarity: "common" });
      drawHudIcon(ui, { x: b.x + 8, y: b.y + 8, w: 21, h: 21 }, v.icon, {
        color: v.color,
        glow: true,
      });
      ui.text(v.label, b.x + 5, b.y + 35, 9, v.color, b.w - 10);
      ui.text(v.value + "%", b.x + b.w - 31, b.y + 12, 12, palette.text);
    });
    if (statsTab === "Resists")
      ui.paragraph(
        "Environmental protection\nA balanced explorer loadout with additional resistance to electromagnetic interference.",
        { x: r.x + 16, y: ry + 180, w: r.w - 32, h: 110 },
        14,
        palette.muted,
      );
    ui.text(
      "Preview statistics · mock values",
      r.x + 10,
      r.y + 530,
      11,
      palette.gold,
      r.w - 20,
    );
  }
  return {
    draw(
      state: InventoryState,
      r: Rect,
      name: string,
      pending: boolean,
      visibleViewport?: Rect,
    ) {
      viewport = visibleViewport
        ? {
            ...visibleViewport,
            y: visibleViewport.y + 40,
            h: visibleViewport.h - 40,
          }
        : undefined;
      ["Equipment", "Stats & details"].forEach((label, i) =>
        ui.button(
          "character-page-" + i,
          label,
          { x: r.x + i * 156, y: r.y, w: 148, h: 30 },
          () => {
            page = label;
            ui.invalidate();
          },
          { selected: page === label },
        ),
      );
      const body = { ...r, y: r.y + 40 };
      if (page === "Equipment") {
        equipment({ ...body, h: 490 }, state, pending);
        return 538;
      }
      cancelIdleInvalidation();
      if (r.w >= 570) {
        const left = Math.max(190, r.w * 0.34);
        identity({ ...body, w: left, h: 558 }, name, state);
        statistics({
          ...body,
          x: body.x + left + 12,
          w: r.w - left - 12,
          h: 558,
        });
        return 586;
      }
      identity({ ...body, h: 558 }, name, state);
      statistics({ ...body, y: body.y + 570, h: 558 });
      return 1156;
    },
    dispose() {
      disposed = true;
      previewGeneration++;
      releasePreview();
    },
  };
}
