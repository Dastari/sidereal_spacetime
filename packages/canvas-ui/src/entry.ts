import type { InventoryDefinition } from "@sidereal/content/inventory";
import type { CrewAppearance } from "@sidereal/render/crew/appearance";
import type { CharacterPreviewAppearance } from "@sidereal/render/character-preview";
import {
  createStageLayout,
  fitPlate,
  HANGAR_PLATE,
  STAGE_SUBJECTS,
  type StageLayout,
} from "@sidereal/render/character-stage-layout";
import { uiTheme } from "@sidereal/ui/theme";
import { createComponentGallery } from "./component-gallery";
import {
  createEntryScroller,
  drawEntryButton,
  drawEntryControl,
  drawEntryIcon,
  drawEntryMeter,
  drawEntryPanel,
  drawEntryRule,
  drawHoloFrame,
  drawNamePlate,
  drawSpaced,
  tint,
} from "./entry-chrome";
import {
  CHARACTER_NAME_MAX,
  characterNameProblem,
  createEntryEditor,
  randomLook,
} from "./entry-editor";
import { entryLayout, entryScale, type EntryLayout } from "./entry-layout";
import { drawMasthead, drawStages } from "./glass-controls";
import { drawHudIcon, type HudIcon } from "./hud-icons";
import { drawInventoryIcon } from "./inventory";
import { contains, type Rect } from "./layout";
import type { CanvasServiceView } from "./ship-systems";
import { CanvasUI, palette } from "./toolkit";
import type { GridNavigation } from "./toolkit";

export type EntryItem = {
  id: string;
  name: string;
  /** Equipment slot such as "chest", or "" for a carried item. */
  slot: string;
  definition?: InventoryDefinition;
};
/** One character of the account. Optional parts are absent until the server sends
 * them, which it does only for the active character. */
export type CharacterEntry = {
  id: string;
  name: string;
  shipName: string;
  /** Where the character is, in words. */
  location?: string;
  /** Saved cosmetic choices, the starting point for editing. */
  look: CrewAppearance;
  /** The look as worn, including equipment. */
  appearance: CharacterPreviewAppearance;
  health?: { value: number; max: number };
  suit?: {
    oxygen: { value: number; max: number };
    power: { value: number; max: number };
    propellant: { value: number; max: number };
  };
  carried?: { massKg: number; limitKg: number };
  equipment?: readonly EntryItem[];
  /** Items on the action bar, in order. */
  quickSlots?: readonly (EntryItem & { index: number })[];
};
export type EntryState =
  | {
      kind: "sign-in";
      ready: boolean;
      pending: boolean;
      error: string;
      development: boolean;
    }
  | {
      kind: "loading";
      stage: string;
      shipName: string;
      error: string;
      awaitingShip: boolean;
      /** The connection dropped after the characters were on screen. */
      reconnecting?: boolean;
      /** Entering can still be called off. */
      cancellable?: boolean;
    }
  | {
      kind: "character";
      characters: readonly CharacterEntry[];
      /** The server's active character, if any. */
      activeId?: string;
      limit: number;
      busy?: "select" | "create" | "save" | "enter";
      error: string;
      accountName?: string;
    }
  | { kind: "world" };
export type EntryActions = {
  readService?: () => CanvasServiceView | undefined;
  account?: () => void;
  signIn: () => void;
  signOut: () => void;
  development: () => void;
  enter: () => void;
  /** Leave the loading screen and return to the characters. */
  cancel?: () => void;
  /** These resolve to whether the server accepted the change. */
  select: (id: string) => Promise<boolean>;
  create: (name: string, look: CrewAppearance) => Promise<boolean>;
  customize: (look: CrewAppearance) => Promise<boolean>;
  retry: () => void;
  retryPreview: () => void;
  /** The characters or looks on the stage changed. */
  stageChanged?: () => void;
};
/** What the screen needs to know about the 3D stage behind it. */
export type EntryStage = {
  readonly status: "loading" | "ready" | "error" | "disposed";
  characterStatus: (id: string) => "loading" | "ready" | "error";
  portrait: (id: string) => HTMLCanvasElement | undefined;
};
/** A character to show. `character` is absent for one that is being created. */
export type EntryCast = {
  id: string;
  look: CrewAppearance;
  character?: CharacterEntry;
};
export const NEW_CHARACTER = "new-character";

const phases: Record<string, string> = {
  connecting: "Connecting to server",
  ship: "Loading ship",
  environment: "Loading environment",
  crew: "Loading character",
  equipment: "Loading equipped items",
  finishing: "Rendering first frame",
};
const { colors } = uiTheme;
const slotName = (slot: string) =>
  slot.replaceAll("-", " ").replace(/^./, (letter) => letter.toUpperCase());

/** Sign-in, character selection, creation and loading, drawn over the 3D hangar. */
export function createCanvasEntryUI(
  canvas: HTMLCanvasElement,
  read: () => EntryState,
  actions: EntryActions,
  stage: () => EntryStage | undefined,
) {
  const ui = new CanvasUI(canvas, undefined, {
    label:
      "Sidereal entry. F6 focuses controls. Tab moves between controls. Enter activates the focused control.",
  });
  const gallery = createComponentGallery(ui, () => {
    location.assign(location.pathname);
  });
  if (new URLSearchParams(location.search).get("ui") === "gallery")
    gallery.open();
  const reduced = () =>
    globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ??
    false;

  const layout: StageLayout = createStageLayout();
  const details = createEntryScroller(ui);
  const castChanged = () => {
    actions.stageChanged?.();
    ui.invalidate();
  };
  const editor = createEntryEditor(ui, () => {
    zoom = editor.closeUp ? 1 : 0;
  });

  let mode: "select" | "create" | "customize" = "select";
  let roster: readonly CharacterEntry[] = [];
  /** The player's latest choice, until the server confirms or refuses it. */
  let wanted: string | undefined;
  let name = "",
    nameTouched = false;
  let look: CrewAppearance = {},
    original: CrewAppearance = {};
  let zoom = 0;
  let sawRoster = false;
  let shownSelection = "";
  let background: HTMLImageElement | undefined;
  const image = new Image();
  image.onload = () => {
    background = image;
    ui.invalidate();
  };
  image.src = HANGAR_PLATE.url;

  const selectedId = (state: EntryState & { kind: "character" }) => {
    if (wanted && state.characters.some((c) => c.id === wanted)) return wanted;
    return state.characters.some((c) => c.id === state.activeId)
      ? state.activeId
      : undefined;
  };
  const select = (id: string) => {
    const state = read();
    if (state.kind !== "character" || mode !== "select") return;
    if (state.busy === "create" || state.busy === "enter") return;
    if (id === selectedId(state)) return;
    wanted = id;
    layout.resetTurn(id);
    ui.invalidate();
    const settle = (accepted: boolean) => {
      // Only the latest choice may clear itself.
      if (wanted !== id) return;
      const now = read();
      if (!accepted || (now.kind === "character" && now.activeId === id))
        wanted = undefined;
      ui.invalidate();
    };
    void actions.select(id).then(settle, () => settle(false));
  };
  const step = (delta: number) => {
    const state = read();
    if (state.kind !== "character" || !state.characters.length) return;
    const ids = state.characters.map((c) => c.id);
    const at = ids.indexOf(selectedId(state) ?? "");
    select(ids[(Math.max(0, at) + delta + ids.length) % ids.length]);
  };
  const enter = () => {
    const state = read();
    if (
      state.kind === "character" &&
      mode === "select" &&
      !state.busy &&
      !!state.activeId &&
      state.activeId === selectedId(state)
    )
      actions.enter();
  };
  const show = (next: typeof mode) => {
    mode = next;
    zoom = 0;
    editor.reset();
    details.reset();
    ui.focus = "";
    castChanged();
  };
  const startCreate = () => {
    name = "";
    nameTouched = false;
    look = original = {};
    layout.resetTurn(NEW_CHARACTER);
    show("create");
  };
  const startCustomize = () => {
    const state = read();
    if (state.kind !== "character" || state.busy) return;
    const active = state.characters.find((c) => c.id === state.activeId);
    if (!active || active.id !== selectedId(state)) return;
    look = original = { ...active.look };
    show("customize");
  };
  const edit = (patch: CrewAppearance) => {
    look = Object.fromEntries(
      Object.entries({ ...look, ...patch }).filter(([, v]) => v !== undefined),
    );
    castChanged();
  };
  const edited = () => JSON.stringify(look) !== JSON.stringify(original);
  const names = () => roster.map((c) => c.name);
  const create = () => {
    const state = read();
    if (state.kind !== "character" || state.busy) return;
    nameTouched = true;
    ui.invalidate();
    if (characterNameProblem(name, names())) return;
    void actions.create(name.trim(), look).then((accepted) => {
      if (accepted && mode === "create") show("select");
    });
  };
  const save = () => {
    const state = read();
    if (state.kind !== "character" || state.busy || !edited()) return;
    void actions.customize(look).then((accepted) => {
      if (accepted && mode === "customize") show("select");
    });
  };
  const back = () => {
    const state = read();
    if (state.kind === "loading") {
      if (state.cancellable) actions.cancel?.();
    } else if (
      state.kind === "character" &&
      mode !== "select" &&
      state.busy !== "create" &&
      state.busy !== "save"
    )
      show("select");
  };
  const editing = () =>
    mode === "customize"
      ? (wanted ?? activeOf(read()) ?? NEW_CHARACTER)
      : NEW_CHARACTER;
  const activeOf = (state: EntryState) =>
    state.kind === "character" ? state.activeId : undefined;
  const centreId = (state: EntryState) =>
    mode !== "select"
      ? editing()
      : state.kind === "character"
        ? selectedId(state)
        : (wanted ?? shownSelection);
  const spin = (delta: number) => {
    const id = centreId(read());
    if (id) layout.turn(id, delta);
    ui.invalidate();
  };
  const zoomBy = (delta: number) => {
    zoom = Math.max(0, Math.min(1, zoom + delta));
    ui.invalidate();
  };
  const randomise = () => {
    look = { ...look, ...randomLook() };
    castChanged();
  };

  let stageArea: Rect | undefined;
  ui.scroll = (delta, x = -1, y = -1) => {
    if (actions.readService?.()?.scroll(delta, x, y)) {
      ui.invalidate();
      return;
    }
    if (gallery.scroll(delta)) return;
    if (x < 0) {
      if (mode === "select") details.by(delta);
      else editor.page(delta);
    } else if (details.contains(x, y)) details.by(delta);
    else if (mode !== "select" && !editor.scroll(delta, x, y)) {
      if (stageArea && contains(stageArea, x, y)) zoomBy(-delta / 700);
    }
  };
  ui.shortcut = (code) => {
    const state = read();
    if (
      gallery.isOpen() ||
      actions.readService?.() ||
      state.kind !== "character"
    )
      return false;
    if (code === "KeyQ" || code === "KeyE") {
      spin(code === "KeyQ" ? -0.4 : 0.4);
      return true;
    }
    if (mode !== "select") return false;
    if (code === "ArrowUp" || code === "ArrowLeft") step(-1);
    else if (code === "ArrowDown" || code === "ArrowRight") step(1);
    else if (/^Digit[1-9]$/.test(code)) {
      const target = state.characters[Number(code.slice(5)) - 1];
      if (!target) return false;
      select(target.id);
    } else if (code === "Enter" && (!ui.focus || ui.focus.startsWith("slot-")))
      enter();
    else return false;
    return true;
  };
  ui.modal = true;
  ui.escape = () => {
    if (gallery.isOpen()) {
      gallery.close();
      return;
    }
    const service = actions.readService?.();
    if (service) service.close?.();
    else back();
    ui.invalidate();
  };
  // Name plates follow the characters, so a moving stage repaints every frame.
  ui.frameRevision = () => {
    if (gallery.isOpen()) {
      ui.scale = 1;
      return "";
    }
    ui.scale = entryScale(canvas.clientWidth, canvas.clientHeight);
    const moving = layout.step(performance.now(), reduced());
    return layout.revision + (moving ? ":" + performance.now() : "");
  };

  /** One arrow-key group for the crew list. */
  const slots: GridNavigation = {
    hint: "Arrow keys choose a character. Enter selects",
    enter(backward) {
      const list = ui.hits.filter((h) => h.grid === slots && !h.disabled);
      ui.focus = (backward ? list.at(-1) : list[0])?.id ?? "";
    },
    key(code) {
      const list = ui.hits.filter((h) => h.grid === slots && !h.disabled);
      const at = list.findIndex((h) => h.id === ui.focus);
      if (at < 0) return false;
      if (code === "Enter" || code === "Space") {
        list[at].action?.();
        return true;
      }
      const delta = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[
        code
      ];
      if (!delta) return false;
      ui.focus = list[(at + delta + list.length) % list.length].id;
      return true;
    },
  };

  function drawBackdrop(l: EntryLayout, state: EntryState) {
    const c = ui.ctx,
      w = ui.width,
      h = ui.height;
    const live = stage()?.status === "ready";
    if (!live) {
      c.fillStyle = colors.background;
      c.fillRect(0, 0, w, h);
      if (background) {
        const { scale, x, y } = layout.view;
        c.drawImage(
          background,
          -x * scale,
          -y * scale,
          HANGAR_PLATE.width * scale,
          HANGAR_PLATE.height * scale,
        );
      }
    }
    const shade = (y0: number, y1: number, from: number, to: number) => {
      const g = c.createLinearGradient(0, y0, 0, y1);
      g.addColorStop(0, tint(colors.background, from));
      g.addColorStop(1, tint(colors.background, to));
      c.fillStyle = g;
      c.fillRect(0, Math.min(y0, y1), w, Math.abs(y1 - y0));
    };
    if (l.shape === "tall") {
      shade(0, 70, 0.86, 0);
      const edge = l.region.h;
      shade(edge - 60, edge, 0, 1);
      c.fillStyle = colors.background;
      c.fillRect(0, edge - 1, w, h - edge + 1);
    } else if (state.kind !== "sign-in") {
      shade(0, l.region.h * 0.2, 0.62, 0);
      // Keep the title clear of the lamps behind it.
      const x = l.brand.x + l.brand.w * 0.4,
        r = l.brand.w * 0.95;
      const g = c.createRadialGradient(x, 0, 0, x, 0, r);
      g.addColorStop(0, tint(colors.background, 0.7));
      g.addColorStop(0.45, tint(colors.background, 0.5));
      g.addColorStop(1, tint(colors.background, 0));
      c.fillStyle = g;
      c.fillRect(0, 0, x + r, r);
    }
  }
  function drawBrand(l: EntryLayout, title: string) {
    const { x, y, size, w } = l.brand;
    drawMasthead(ui, x, y, size, w);
    if (l.shape === "wide")
      drawSpaced(
        ui,
        title.toUpperCase(),
        x + size * 1.2,
        y + size + 8,
        size * 0.3,
        palette.blue,
        { spacing: size * 0.09 },
      );
    else if (l.shape === "short")
      drawSpaced(
        ui,
        title.toUpperCase(),
        x + size * 6.7,
        y + 6,
        15,
        palette.blue,
        { spacing: 2, width: l.right.x + l.right.w - x - size * 6.7 - 60 },
      );
  }
  function drawBar(l: EntryLayout) {
    if (l.shape === "tall") return;
    const c = ui.ctx;
    const g = c.createLinearGradient(0, l.bar.y, 0, ui.height);
    g.addColorStop(0, tint(colors.panel, 0.9));
    g.addColorStop(1, tint(colors.background, 0.96));
    c.fillStyle = g;
    c.fillRect(0, l.bar.y, ui.width, ui.height - l.bar.y);
    drawEntryRule(ui, 0, l.bar.y, ui.width);
    if (l.footer.h) drawEntryRule(ui, 0, l.footer.y, ui.width);
  }
  type BarButton = {
    id: string;
    label: string;
    icon: Parameters<typeof drawEntryIcon>[2];
    run: () => void;
    primary?: boolean;
    disabled?: boolean;
    pending?: boolean;
  };
  /** The first button is the main action. */
  function drawActions(
    l: EntryLayout,
    buttons: BarButton[],
    message: string,
    tone: string,
  ) {
    const { bar } = l;
    if (l.shape === "tall") {
      const gap = 8;
      const width = bar.w - l.margin * 2;
      const [main, ...rest] = buttons;
      const note = message ? 20 : 0;
      if (note) ui.text(message, l.margin + 2, bar.y - 4, 14, tone, width - 4);
      const rowHeight = 44;
      const mainHeight = bar.h - rowHeight - gap - 12 - note;
      drawEntryButton(
        ui,
        main.id,
        main.label,
        { x: l.margin, y: bar.y + note, w: width, h: mainHeight },
        main.run,
        {
          icon: main.icon,
          variant: "primary",
          disabled: main.disabled,
          pending: main.pending,
        },
      );
      const w = (width - gap * (rest.length - 1)) / rest.length;
      rest.forEach((button, i) =>
        drawEntryButton(
          ui,
          button.id,
          button.label,
          {
            x: l.margin + i * (w + gap),
            y: bar.y + note + mainHeight + gap,
            w,
            h: rowHeight,
          },
          button.run,
          { size: 14, disabled: button.disabled, pending: button.pending },
        ),
      );
      return;
    }
    const wide = l.shape === "wide";
    const gap = wide ? Math.min(27, bar.w * 0.016) : 8;
    const height = wide ? 54 : 44;
    // The buttons start where the stage does, as in the reference layout.
    const start = wide
      ? Math.max(l.left.x + l.left.w + 24, bar.w * 0.24)
      : l.margin;
    const end = bar.w - l.margin - (wide ? 8 : 0);
    const limit = wide ? 290 : 400;
    const w = Math.min(
      limit,
      (end - start - gap * (buttons.length - 1)) / buttons.length,
    );
    let x = wide
      ? end - w * buttons.length - gap * (buttons.length - 1)
      : start;
    if (wide && (bar.w > 2000 || buttons.length < 4))
      x = (bar.w - w * buttons.length - gap * (buttons.length - 1)) / 2;
    const y = bar.y + (bar.h - height) / 2;
    if (wide && message)
      ui.wrap(message, start - l.margin - 40, 16)
        .slice(0, 3)
        .forEach((line, i, all) =>
          ui.text(
            line.trimEnd(),
            l.margin + 8,
            bar.y + (bar.h - all.length * 21) / 2 + i * 21,
            16,
            tone,
            Math.max(start, x) - l.margin - 30,
          ),
        );
    else if (message)
      ui.text(message, l.free.x + 6, bar.y - 20, 14, tone, l.free.w - 12, true);
    for (const button of buttons) {
      drawEntryButton(
        ui,
        button.id,
        button.label,
        { x, y, w, h: height },
        button.run,
        {
          icon: button.icon,
          variant: button.primary ? "primary" : "secondary",
          disabled: button.disabled,
          pending: button.pending,
          cut: 11,
        },
      );
      x += w + gap;
    }
  }
  function drawFooter(l: EntryLayout, hint: string, account?: string) {
    if (!l.footer.h) return;
    const y = l.footer.y + 11;
    if (account)
      drawSpaced(
        ui,
        "Signed in as " + account,
        l.margin + 8,
        y,
        14,
        palette.muted,
        { spacing: 0.6, width: l.footer.w * 0.35 },
      );
    drawSpaced(ui, hint, l.footer.w - l.margin - 8, y, 14, palette.muted, {
      spacing: 0.6,
      align: "right",
      width: l.footer.w * 0.55,
    });
  }

  /** Plates, frame and hand controls over the 3D characters. */
  function drawStage(
    l: EntryLayout,
    state: EntryState,
    id: string | undefined,
  ) {
    const view = stage();
    const live = view?.status === "ready";
    const cast = castOf(state);
    const nameOf = (key: string) =>
      key === NEW_CHARACTER
        ? { name: name.trim() || "New character", detail: "" }
        : {
            name: cast.find((c) => c.id === key)?.character?.name ?? "",
            detail: cast.find((c) => c.id === key)?.character?.shipName ?? "",
          };
    const clip =
      l.shape === "tall" ? l.region : { x: 0, y: 0, w: ui.width, h: l.bar.y };
    const visible = l.free;
    ui.ctx.save();
    ui.ctx.beginPath();
    ui.ctx.rect(clip.x, clip.y, clip.w, clip.h);
    ui.ctx.clip();
    const centre = layout.spots.find((s) => s.id && s.id === id);
    const arrived = centre
      ? Math.max(0, centre.focus * 2 - 1) * centre.shown
      : 0;
    if (mode === "select" || zoom < 0.35)
      drawHoloFrame(
        ui,
        layout.frameRect(),
        arrived * (1 - Math.min(1, zoom * 3)),
      );
    const order = [...layout.spots].sort((a, b) => a.z - b.z);
    if (mode === "select")
      for (const spot of order) {
        // The crew strip names the others where the stage is narrow.
        if (!spot.id || (l.shape === "tall" && spot.focus < 0.5)) continue;
        const label = nameOf(spot.id);
        const r = { ...layout.plateRect(spot) };
        // Keep the plates of the outer characters clear of the panels.
        if (l.shape !== "tall")
          r.x = Math.max(
            visible.x + 6,
            Math.min(visible.x + visible.w - r.w - 6, r.x),
          );
        const cover = layout.spots.some(
          (other) =>
            other !== spot &&
            other.focus > 0.5 &&
            spot.focus <= 0.5 &&
            Math.abs(
              layout.plateRect(other).x +
                layout.plateRect(other).w / 2 -
                r.x -
                r.w / 2,
            ) <
              (r.w + layout.plateRect(other).w) / 2,
        );
        if (cover) continue;
        drawNamePlate(
          ui,
          r,
          label.name,
          label.detail,
          spot.focus,
          // Out of sight mid-move, where a plate would cross the arrow buttons.
          live ? spot.shown * Math.max(0, Math.abs(spot.focus * 4 - 2) - 1) : 0,
        );
      }
    ui.ctx.restore();
    if (state.kind !== "character") return;
    if (mode === "select" && live)
      for (const spot of order) {
        if (!spot.id || spot.id === id || spot.shown < 0.5) continue;
        const target = spot.id;
        const body = layout.characterRect(spot);
        const x = Math.max(body.x, visible.x),
          right = Math.min(body.x + body.w, visible.x + visible.w);
        if (right - x < 24) continue;
        const rect = { x, y: body.y, w: right - x, h: body.h };
        const label = "Select " + nameOf(target).name;
        ui.hits.push({
          id: "stage-" + target,
          label,
          skipTab: true,
          rect,
          action: () => select(target),
        });
        if (ui.hover === "stage-" + target && ui.pointerType === "mouse")
          drawHoloFrame(ui, rect, 0.4);
      }
    if (!centre) return;
    const status = view?.characterStatus(centre.id!);
    const broken = view?.status === "error" || status === "error";
    const middle = l.free.x + l.free.w / 2;
    if (!live || status !== "ready") {
      const w = Math.min(250, l.free.w - 16);
      const box = {
        x: middle - w / 2,
        y: l.free.y + l.free.h * 0.36,
        w,
        h: broken ? 118 : 62,
      };
      drawEntryPanel(ui, box);
      drawSpaced(
        ui,
        broken ? "3D view unavailable" : "Loading 3D view",
        middle,
        box.y + 22,
        17,
        broken ? palette.red : palette.text,
        { align: "center", spacing: 0.5, width: w - 20 },
      );
      if (broken)
        drawEntryButton(
          ui,
          "retry-preview",
          "Retry",
          { x: box.x + 20, y: box.y + 56, w: w - 40, h: 44 },
          actions.retryPreview,
          { icon: "undo", size: 16 },
        );
      return;
    }
    // The whole free area turns the character; the hits above keep priority.
    const body = layout.characterRect(centre);
    const top = Math.max(l.free.y, body.y - 20);
    stageArea =
      mode === "select"
        ? {
            x: Math.max(l.free.x, body.x - body.w * 0.2),
            y: top,
            w: Math.min(body.w * 1.4, l.free.w),
            h: Math.min(body.h + 20, l.free.y + l.free.h - top),
          }
        : l.free;
    ui.drag("entry-preview", "Rotate character", stageArea, (dx) =>
      spin(dx * 0.012),
    );
    const plate = layout.plateRect(centre);
    const size = l.shape === "wide" ? 42 : 44;
    const y =
      mode === "select"
        ? Math.min(plate.y + plate.h / 2, l.free.y + l.free.h - 28) - size / 2
        : l.free.y + l.free.h - size - (l.shape === "wide" ? 16 : 6);
    const controls: [
      string,
      string,
      "left" | "right" | "minus" | "plus",
      () => void,
      boolean?,
    ][] = [
      [
        "preview-left",
        "Rotate character left",
        "left",
        () => spin(-Math.PI / 4),
      ],
      [
        "preview-right",
        "Rotate character right",
        "right",
        () => spin(Math.PI / 4),
      ],
    ];
    if (mode !== "select")
      controls.splice(
        1,
        0,
        ["preview-out", "Zoom out", "minus", () => zoomBy(-0.25), zoom <= 0],
        ["preview-in", "Zoom in", "plus", () => zoomBy(0.25), zoom >= 1],
      );
    const frame = layout.frameRect();
    const spread =
      mode === "select"
        ? Math.min(l.free.w / 2 - size / 2 - 4, frame.w / 2 + size * 0.9)
        : 0;
    controls.forEach(([key, label, icon, run, disabled], i) => {
      const x =
        mode === "select"
          ? frame.x + frame.w / 2 + (i ? spread : -spread) - size / 2
          : middle + (i - (controls.length - 1) / 2) * (size + 10) - size / 2;
      drawEntryButton(ui, key, label, { x, y, w: size, h: size }, run, {
        icon,
        compact: true,
        disabled,
      });
    });
  }

  function drawPortrait(r: Rect, id: string, dim = false) {
    const c = ui.ctx;
    c.fillStyle = tint(colors.background, 0.9);
    c.fillRect(r.x, r.y, r.w, r.h);
    const glow = c.createLinearGradient(0, r.y, 0, r.y + r.h);
    glow.addColorStop(0, tint("#1b2f7a", 0.55));
    glow.addColorStop(1, tint(colors.glow, 0.3));
    c.fillStyle = glow;
    c.fillRect(r.x, r.y, r.w, r.h);
    const picture = stage()?.portrait(id);
    if (picture) {
      const side = Math.min(picture.width, picture.height);
      c.drawImage(picture, 0, 0, side, side, r.x, r.y, r.w, r.h);
    } else
      drawEntryIcon(
        ui,
        { x: r.x + r.w * 0.2, y: r.y + r.h * 0.2, w: r.w * 0.6, h: r.h * 0.6 },
        "person",
        tint(colors.primary, 0.5),
      );
    c.strokeStyle = tint(colors.primary, dim ? 0.3 : 0.5);
    c.lineWidth = 1;
    c.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
  }

  function drawSlots(
    l: EntryLayout,
    state: EntryState & { kind: "character" },
    id?: string,
  ) {
    const { characters, limit } = state;
    const r = l.left;
    const locked = state.busy === "create" || state.busy === "enter";
    const free = Math.max(0, limit - characters.length);
    if (l.shape === "tall") {
      const count = Math.max(limit, characters.length, 1);
      const gap = 6;
      const w = (r.w - gap * (count - 1)) / count;
      for (let i = 0; i < count; i++) {
        const box = { x: r.x + i * (w + gap), y: r.y, w, h: r.h };
        const character = characters[i];
        const side = Math.min(w - 14, r.h - 28);
        if (!character) {
          if (i > characters.length) {
            ui.ctx.strokeStyle = tint(colors.primary, 0.16);
            ui.ctx.strokeRect(box.x + 0.5, box.y + 0.5, box.w - 1, box.h - 1);
            continue;
          }
          drawEntryControl(
            ui,
            "slot-new",
            "Create new crew",
            box,
            startCreate,
            { dashed: true, grid: slots, disabled: !!state.busy },
            () => {
              drawEntryIcon(
                ui,
                { x: box.x + w / 2 - 11, y: box.y + r.h * 0.22, w: 22, h: 22 },
                "plus",
              );
              drawSpaced(
                ui,
                "Create",
                box.x + w / 2,
                box.y + r.h - 21,
                13,
                palette.text,
                { align: "center", spacing: 0, width: w - 6 },
              );
            },
          );
          continue;
        }
        drawEntryControl(
          ui,
          "slot-" + character.id,
          `Slot ${i + 1}: ${character.name}, ${character.shipName}`,
          box,
          () => select(character.id),
          {
            selected: character.id === id,
            grid: slots,
            disabled: locked,
            cut: 7,
          },
          () => {
            drawPortrait(
              { x: box.x + (w - side) / 2, y: box.y + 6, w: side, h: side },
              character.id,
            );
            drawSpaced(
              ui,
              character.name,
              box.x + w / 2,
              box.y + r.h - 19,
              13,
              palette.text,
              { align: "center", spacing: 0, width: w - 8 },
            );
          },
        );
      }
      return;
    }
    const wide = l.shape === "wide";
    drawEntryPanel(ui, r);
    const pad = wide ? 12 : 7;
    const head = wide ? 66 : 0;
    if (wide) {
      drawSpaced(ui, "CREW SLOTS", r.x + 21, r.y + 16, 22, palette.blue, {
        spacing: 1.2,
        width: r.w - 40,
      });
      drawSpaced(
        ui,
        `${characters.length} OF ${limit} IN USE`,
        r.x + 21,
        r.y + 41,
        14,
        palette.muted,
        { width: r.w - 40 },
      );
    }
    const rows = characters.length + (free ? 1 : 0);
    const gap = wide ? 9 : 5;
    const height = Math.min(
      wide ? 84 : 66,
      (r.h -
        head -
        pad -
        (wide ? 4 : pad) -
        gap * (Math.max(rows, limit) - 1)) /
        Math.max(rows, limit),
    );
    characters.forEach((character, i) => {
      const box = {
        x: r.x + pad,
        y: r.y + (head || pad) + i * (height + gap),
        w: r.w - pad * 2,
        h: height,
      };
      const selected = character.id === id;
      drawEntryControl(
        ui,
        "slot-" + character.id,
        `Slot ${i + 1}: ${character.name}, ${character.shipName}`,
        box,
        () => select(character.id),
        { selected, grid: slots, disabled: locked, cut: 9 },
        (control) => {
          const narrow = box.w < 290;
          const number = wide ? (narrow ? 25 : 31) : 0;
          if (number) {
            const badge = {
              x: box.x + (narrow ? 7 : 12),
              y: box.y + 10,
              w: number,
              h: number - 3,
            };
            ui.ctx.strokeStyle = selected
              ? palette.blue
              : tint(colors.primary, 0.42);
            ui.ctx.lineWidth = 1;
            ui.ctx.strokeRect(
              badge.x + 0.5,
              badge.y + 0.5,
              badge.w - 1,
              badge.h - 1,
            );
            drawSpaced(
              ui,
              "0" + (i + 1),
              badge.x + badge.w / 2,
              badge.y + 6,
              17,
              selected ? palette.blue : palette.text,
              { align: "center", spacing: 0 },
            );
          }
          const side = height - (wide ? (narrow ? 22 : 12) : 8);
          const px = box.x + (number ? number + (narrow ? 13 : 25) : 5);
          drawPortrait(
            { x: px, y: box.y + (height - side) / 2, w: side, h: side },
            character.id,
          );
          const tx = px + side + (wide && !narrow ? 16 : 9);
          const room = box.x + box.w - tx - 8;
          const size = wide ? (narrow ? 18 : 21) : 16;
          const sub = wide ? 15 : 13;
          const ty = box.y + (height - size - sub - 7) / 2;
          drawSpaced(
            ui,
            character.name,
            tx,
            ty,
            size,
            selected || control.hovered
              ? palette.text
              : tint(colors.text, 0.92),
            { spacing: 0, width: room },
          );
          drawSpaced(
            ui,
            character.shipName.toUpperCase(),
            tx,
            ty + size + 7,
            sub,
            palette.blue,
            { spacing: 0.4, width: room },
          );
        },
      );
    });
    if (!free) return;
    const box = {
      x: r.x + pad,
      y: r.y + (head || pad) + characters.length * (height + gap),
      w: r.w - pad * 2,
      h: height,
    };
    drawEntryControl(
      ui,
      "slot-new",
      "Create new crew",
      box,
      startCreate,
      { dashed: true, grid: slots, disabled: !!state.busy },
      (control) => {
        const side = wide ? 24 : 18;
        drawEntryIcon(
          ui,
          {
            x: box.x + (wide ? 25 : 12),
            y: box.y + (height - side) / 2,
            w: side,
            h: side,
          },
          "plus",
          palette.blue,
        );
        const tx = box.x + (wide ? 74 : 42);
        const size = wide ? 16 : 13;
        drawSpaced(
          ui,
          "CREATE NEW CREW",
          tx,
          box.y + height / 2 - (wide ? 19 : 15),
          size,
          control.hovered ? palette.text : tint(colors.text, 0.9),
          { spacing: wide ? 1.4 : 0.3, width: box.x + box.w - tx - 8 },
        );
        drawSpaced(
          ui,
          free === 1 ? "1 free slot" : `${free} free slots`,
          tx,
          box.y + height / 2 + 4,
          size - 1,
          palette.muted,
          { spacing: 0.4, width: box.x + box.w - tx - 8 },
        );
      },
    );
  }

  function drawDetails(
    l: EntryLayout,
    state: EntryState & { kind: "character" },
    character?: CharacterEntry,
  ) {
    const r = l.right;
    const wide = l.shape === "wide";
    drawEntryPanel(ui, character ? r : { ...r, h: Math.min(r.h, 132) });
    const pad = wide ? 23 : 13;
    const x = r.x + pad,
      w = r.w - pad * 2;
    if (!character) {
      const empty = !state.characters.length;
      drawSpaced(
        ui,
        empty ? "No characters" : "Choose a character",
        x,
        r.y + pad,
        wide ? 26 : 19,
        palette.text,
        { spacing: 0, width: w },
      );
      ui.paragraph(
        empty
          ? "Create a character to enter the game."
          : "Select a crew slot to load the character.",
        { x, y: r.y + pad + (wide ? 42 : 30), w, h: 60 },
        15,
      );
      details.clear();
      return;
    }
    if (shownSelection !== character.id) {
      shownSelection = character.id;
      details.reset();
    }
    const active = character.id === state.activeId;
    const title = wide ? 30 : 21;
    drawSpaced(
      ui,
      character.name,
      x,
      r.y + (wide ? 17 : 10),
      title,
      palette.text,
      { spacing: 0, width: w },
    );
    let head = r.y + (wide ? 17 : 10) + title + 5;
    if (character.location) {
      ui.text(character.location, x, head, wide ? 16 : 14, palette.blue, w);
      head += wide ? 28 : 21;
    }
    drawEntryRule(ui, x, head, w);
    const view = {
      x,
      y: head + 2,
      w: r.x + r.w - (wide ? 9 : 5) - x,
      h: r.y + r.h - head - 10,
    };
    details.draw("details", view, (top, width) => {
      const inner = Math.min(w, width);
      let y = top + (wide ? 13 : 9);
      const facts: [HudIcon, string, string][] = [
        ["ship", "Ship", character.shipName],
      ];
      if (character.carried)
        facts.push([
          "cargo",
          "Carried",
          `${character.carried.massKg.toFixed(1)} / ${Math.round(character.carried.limitKg)} kg`,
        ]);
      const paired = inner >= 290;
      const column = inner / 2;
      const factHeight = wide ? 46 : 41;
      facts.forEach(([icon, label, value], i) => {
        const fx = x + (paired ? i * column : 0);
        const fy = y + (paired ? 0 : i * factHeight);
        const size = wide ? 30 : 20;
        drawHudIcon(ui, { x: fx, y: fy + 4, w: size, h: size }, icon, {
          color: tint(colors.text, 0.86),
        });
        const room = (paired && facts.length > 1 ? column : inner) - size - 18;
        ui.text(label, fx + size + 11, fy + 1, 14, palette.muted, room);
        ui.text(
          value,
          fx + size + 11,
          fy + 19,
          wide ? 17 : 15,
          palette.blue,
          room,
        );
        if (i && paired) {
          ui.ctx.fillStyle = tint(colors.primary, 0.3);
          ui.ctx.fillRect(fx - 9, fy + 2, 1, 36);
        }
      });
      y += factHeight * (paired ? 1 : facts.length) + (wide ? 10 : 5);
      const meters: [
        HudIcon,
        string,
        { value: number; max: number } | undefined,
        string,
        string,
      ][] = [
        ["heart", "Health", character.health, colors.signalRed, ""],
        ["oxygen", "Suit oxygen", character.suit?.oxygen, palette.blue, " L"],
        ["bolt", "Suit power", character.suit?.power, colors.warning, " kJ"],
        [
          "flame",
          "Propellant",
          character.suit?.propellant,
          colors.success,
          " kg",
        ],
      ];
      const rowHeight = wide ? 37 : 32;
      for (const [icon, label, reading, color, unit] of meters) {
        if (!reading || !(reading.max > 0)) continue;
        drawHudIcon(ui, { x, y: y + 2, w: 23, h: 23 }, icon, {
          color,
          filled: true,
        });
        const mx = x + 37,
          mw = inner - 37;
        const figure = (n: number) =>
          unit === " kg" ? n.toFixed(1) : String(Math.round(n));
        const value = `${figure(reading.value)} / ${figure(reading.max)}${unit}`;
        const used = drawSpaced(ui, value, mx + mw, y, 16, palette.text, {
          align: "right",
          spacing: 0,
        });
        ui.text(label, mx, y, 16, tint(colors.text, 0.9), mw - used - 8);
        drawEntryMeter(
          ui,
          { x: mx, y: y + 20, w: mw, h: 6 },
          reading.value / reading.max,
          color,
        );
        y += rowHeight;
      }
      const section = (text: string) => {
        drawEntryRule(ui, x, y + 5, inner);
        drawSpaced(ui, text, x, y + 18, wide ? 18 : 16, palette.blue, {
          spacing: 0.8,
          width: inner,
        });
        y += wide ? 45 : 41;
      };
      if (!character.equipment) {
        drawEntryRule(ui, x, y + 5, inner);
        ui.paragraph(
          active || character.id === wanted
            ? "Loading vitals and equipment."
            : "Select this character to load vitals and equipment.",
          { x, y: y + 18, w: inner, h: 60 },
          15,
        );
        return y + 76 - top;
      }
      const item = (entry: EntryItem, note: string) => {
        const side = wide ? 48 : 40;
        const box = { x, y, w: side + 8, h: side };
        ui.ctx.fillStyle = tint(colors.background, 0.7);
        ui.ctx.fillRect(box.x, box.y, box.w, box.h);
        ui.ctx.strokeStyle = tint(colors.primary, 0.4);
        ui.ctx.lineWidth = 1;
        ui.ctx.strokeRect(box.x + 0.5, box.y + 0.5, box.w - 1, box.h - 1);
        if (entry.definition)
          drawInventoryIcon(
            ui,
            entry.definition,
            { x: box.x + 5, y: box.y + 3, w: box.w - 10, h: box.h - 6 },
            character.appearance,
          );
        const tx = box.x + box.w + 14;
        ui.text(
          entry.name,
          tx,
          y + side / 2 - 18,
          17,
          palette.text,
          x + inner - tx,
        );
        ui.text(note, tx, y + side / 2 + 3, 14, palette.muted, x + inner - tx);
        y += side + 9;
      };
      const held = character.equipment.find((e) => e.slot === "hand");
      const quick = (character.quickSlots ?? []).filter(
        (e) => e.id !== held?.id,
      );
      if (held || quick.length) {
        section("LOADOUT");
        if (held) item(held, "In hand");
        for (const entry of quick.slice(0, held ? 3 : 4))
          item(entry, "Action slot " + entry.index);
        y += 3;
      }
      const worn = character.equipment.filter((e) => e.slot !== "hand");
      section(worn.length ? "EQUIPMENT" : "EQUIPMENT: NONE WORN");
      const columns = inner >= 300 ? 4 : inner >= 200 ? 3 : 2;
      const gap = 9;
      const tw = (inner - gap * (columns - 1)) / columns;
      const th = tw * 0.72 + 26;
      worn.forEach((entry, i) => {
        const box = {
          x: x + (i % columns) * (tw + gap),
          y: y + Math.floor(i / columns) * (th + gap),
          w: tw,
          h: th,
        };
        ui.ctx.fillStyle = tint(colors.background, 0.62);
        ui.ctx.fillRect(box.x, box.y, box.w, box.h);
        ui.ctx.strokeStyle = tint(colors.primary, 0.4);
        ui.ctx.lineWidth = 1;
        ui.ctx.strokeRect(box.x + 0.5, box.y + 0.5, box.w - 1, box.h - 1);
        if (entry.definition)
          drawInventoryIcon(
            ui,
            entry.definition,
            { x: box.x + 9, y: box.y + 6, w: tw - 18, h: th - 34 },
            character.appearance,
          );
        drawSpaced(
          ui,
          slotName(entry.slot),
          box.x + tw / 2,
          box.y + th - 21,
          14,
          palette.text,
          { align: "center", spacing: 0, width: tw - 6 },
        );
        const hint = `${slotName(entry.slot)}: ${entry.name}`;
        if (ui.passiveHover(box) && ui.pointerType === "mouse")
          tooltip = { text: hint, box };
      });
      y += Math.ceil(worn.length / columns) * (th + gap);
      return y + 4 - top;
    });
  }
  let tooltip: { text: string; box: Rect } | undefined;
  function drawTooltip() {
    if (!tooltip) return;
    const { text, box } = tooltip;
    const w = Math.min(260, ui.measureWidth(ui.ctx.font, text) + 60);
    const r = {
      x: Math.max(6, Math.min(ui.width - w - 6, box.x + box.w / 2 - w / 2)),
      y: box.y - 36,
      w,
      h: 30,
    };
    drawEntryPanel(ui, r);
    drawSpaced(ui, text, r.x + w / 2, r.y + 8, 14, palette.text, {
      align: "center",
      spacing: 0,
      width: w - 14,
    });
  }

  function drawName(
    r: Rect,
    state: EntryState & { kind: "character" },
    compact: boolean,
  ) {
    const problem = characterNameProblem(name, names());
    const shown = nameTouched && problem;
    const label = compact ? 0 : 28;
    if (!compact) {
      drawSpaced(ui, "CHARACTER NAME", r.x, r.y, 15, palette.blue, {
        width: r.w - 70,
      });
      drawSpaced(
        ui,
        `${name.trim().length} / ${CHARACTER_NAME_MAX}`,
        r.x + r.w,
        r.y,
        14,
        palette.muted,
        { align: "right", spacing: 0 },
      );
    }
    const box = { x: r.x, y: r.y + label, w: r.w, h: 44 };
    ui.input(
      "character-name",
      "Character name",
      name,
      box,
      (value) => {
        name = value;
        ui.invalidate();
      },
      CHARACTER_NAME_MAX,
      { disabled: !!state.busy, submit: create },
    );
    if (!name && ui.focus !== "character-name")
      ui.text(
        "Enter a name",
        box.x + 13,
        box.y + 14,
        16,
        palette.muted,
        box.w - 24,
      );
    if (shown) {
      ui.ctx.strokeStyle = palette.red;
      ui.ctx.lineWidth = 1.5;
      ui.ctx.strokeRect(box.x + 1, box.y + 1, box.w - 2, box.h - 2);
    }
    if (compact) return box.h;
    ui.paragraph(
      shown || `2 to ${CHARACTER_NAME_MAX} characters.`,
      { x: r.x, y: box.y + box.h + 9, w: r.w, h: 40 },
      14,
      shown ? palette.red : palette.muted,
    );
    return label + box.h + 52;
  }

  function drawEditor(
    l: EntryLayout,
    state: EntryState & { kind: "character" },
  ) {
    const creating = mode === "create";
    const active = state.characters.find((c) => c.id === state.activeId);
    const wide = l.shape === "wide";
    const busy = !!state.busy;
    if (l.shape === "tall") {
      drawEntryPanel(ui, l.left);
      const pad = 11;
      const inner = {
        x: l.left.x + pad,
        y: l.left.y + pad,
        w: l.left.w - pad * 2,
        h: l.left.h - pad * 2,
      };
      let used = 0;
      if (creating) used = drawName(inner, state, true) + 8;
      editor.draw(
        { ...inner, y: inner.y + used, h: inner.h - used },
        look,
        edit,
        { disabled: busy, compact: true },
      );
      return;
    }
    drawEntryPanel(ui, l.left);
    const pad = wide ? 18 : 10;
    const head = wide ? 44 : 0;
    if (wide)
      drawSpaced(
        ui,
        "APPEARANCE",
        l.left.x + 21,
        l.left.y + 16,
        22,
        palette.blue,
        { spacing: 1.2 },
      );
    editor.draw(
      {
        x: l.left.x + pad,
        y: l.left.y + (head || pad) + (wide ? 6 : 0),
        w: l.left.w - pad * 2,
        h: l.left.h - (head || pad) - pad - (wide ? 6 : 0),
      },
      look,
      edit,
      { disabled: busy, compact: !wide },
    );
    const side = wide ? 23 : 12;
    const x = l.right.x + side,
      w = l.right.w - side * 2;
    const tools = wide ? 2 * 54 : 2 * 46;
    const r = {
      ...l.right,
      h: Math.min(
        l.right.h,
        creating
          ? (wide ? 260 : l.right.h) + (wide ? tools - 52 : 0)
          : wide
            ? 210
            : l.right.h,
      ),
    };
    drawEntryPanel(ui, r);
    drawSpaced(
      ui,
      creating ? "New character" : (active?.name ?? "Character"),
      x,
      r.y + (wide ? 17 : 10),
      wide ? 28 : 19,
      palette.text,
      { spacing: 0, width: w },
    );
    let y = r.y + (wide ? 62 : 38);
    if (creating) y += drawName({ x, y, w, h: 100 }, state, false);
    else {
      const text = edited() ? "Unsaved changes." : "No changes yet.";
      ui.text(text, x, y - 6, 15, edited() ? palette.gold : palette.muted, w);
      y += 26;
    }
    const button = (
      id: string,
      label: string,
      icon: "dice" | "undo" | "transfer",
      run: () => void,
      disabled = false,
    ) => {
      if (y + 44 > r.y + r.h) return;
      drawEntryButton(ui, id, label, { x, y, w, h: 44 }, run, {
        icon,
        size: 16,
        disabled: disabled || busy,
      });
      y += wide ? 54 : 50;
    };
    button("randomise", "Randomize", "dice", randomise);
    button(
      "reset-look",
      creating ? "Reset look" : "Undo changes",
      "undo",
      () => {
        look = original;
        castChanged();
      },
      !edited(),
    );
  }

  /** Sign-in and loading: one card, everything behind it stays visible. */
  function drawCard(
    l: EntryLayout,
    state: EntryState & { kind: "sign-in" | "loading" },
  ) {
    const login = state.kind === "sign-in";
    const pad = l.shape === "short" ? 16 : 26;
    const w =
      l.shape === "tall"
        ? Math.min(460, ui.width - l.margin * 2)
        : Math.min(420, Math.max(l.left.w, 340));
    const buttons = login
      ? 1 + (state.development ? 1 : 0)
      : (state.error ? 1 : 0) + (state.cancellable ? 1 : 0);
    const lines = state.error
      ? Math.min(4, ui.wrap(state.error, w - pad * 2, 15, "body").length)
      : 0;
    const h =
      pad * 2 +
      74 +
      lines * 21 +
      (lines ? 10 : 0) +
      buttons * 54 +
      (login ? 42 : state.error ? 0 : 34);
    const x = l.shape === "tall" ? (ui.width - w) / 2 : l.left.x;
    const y =
      l.shape === "tall"
        ? Math.min(ui.height - h - 24, ui.height * (login ? 0.46 : 0.6))
        : l.shape === "short"
          ? Math.max(48, (ui.height - h) / 2 + 14)
          : Math.max(l.left.y, (ui.height - h) * 0.46);
    const r = { x, y, w, h };
    drawEntryPanel(ui, r);
    const ix = r.x + pad,
      iw = r.w - pad * 2;
    const title = login
      ? "Sign in"
      : state.error
        ? "Loading failed"
        : state.reconnecting
          ? "Reconnecting"
          : state.shipName || "Loading game";
    const message = login
      ? "Continue with your Dastari account."
      : state.reconnecting && !state.error
        ? "Connection lost. Trying again."
        : state.awaitingShip
          ? "Loading your character"
          : (phases[state.stage] ?? "Loading game");
    drawSpaced(ui, title, ix, r.y + pad - 4, 30, palette.text, {
      spacing: 0,
      width: iw,
    });
    ui.text(message, ix, r.y + pad + 38, 17, palette.muted, iw);
    let cy = r.y + pad + 74;
    if (lines) {
      ui.scrollRegion({ x: ix, y: cy, w: iw, h: lines * 21 }, () =>
        ui.paragraph(
          state.error,
          { x: ix, y: cy, w: iw, h: lines * 21 },
          15,
          palette.red,
        ),
      );
      cy += lines * 21 + 10;
    }
    const button = (
      id: string,
      label: string,
      run: () => void,
      options: Parameters<typeof drawEntryButton>[5] = {},
    ) => {
      drawEntryButton(ui, id, label, { x: ix, y: cy, w: iw, h: 46 }, run, {
        size: 17,
        ...options,
      });
      cy += 54;
    };
    if (login) {
      button(
        "sign-in",
        state.pending
          ? "Opening sign-in"
          : state.ready
            ? "Sign in"
            : "Preparing sign-in",
        actions.signIn,
        {
          variant: "primary",
          disabled: !state.ready,
          pending: state.pending || !state.ready,
        },
      );
      if (state.development)
        button("development", "Development character", actions.development, {
          disabled: state.pending,
          size: 15,
        });
      ui.paragraph(
        "New here? You can register on the sign-in page.",
        { x: ix, y: cy + 4, w: iw, h: 40 },
        14,
      );
    } else {
      if (state.error)
        button("retry-loading", "Retry", actions.retry, {
          variant: "primary",
          icon: "undo",
        });
      else {
        const known = Object.keys(phases);
        const at = known.indexOf(state.stage);
        drawStages(
          ui,
          { x: ix, y: cy + 2, w: iw, h: 7 },
          known,
          state.awaitingShip || state.reconnecting ? "" : state.stage,
          false,
        );
        if (!state.awaitingShip && !state.reconnecting && at >= 0)
          ui.text(
            `Step ${at + 1} of ${known.length}`,
            ix,
            cy + 16,
            14,
            palette.blue,
            iw,
          );
        cy += 40;
      }
      if (state.cancellable)
        button("cancel-loading", "Back", back, { icon: "back", size: 15 });
    }
    canvas.setAttribute(
      "aria-description",
      `${title}. ${message}. ${state.error}`,
    );
  }

  function castOf(state: EntryState): EntryCast[] {
    if (state.kind === "sign-in" || state.kind === "world") return [];
    // The stage asks as soon as a state arrives, before it has been painted.
    const people = state.kind === "character" ? state.characters : roster;
    const list: EntryCast[] = people.map((character) => ({
      id: character.id,
      look:
        mode === "customize" && character.id === editing()
          ? look
          : character.look,
      character,
    }));
    if (mode === "create") list.push({ id: NEW_CHARACTER, look });
    return list;
  }

  function sync(state: EntryState) {
    if (state.kind === "sign-in") {
      roster = [];
      mode = "select";
      wanted = undefined;
      sawRoster = false;
      shownSelection = "";
      name = "";
      look = original = {};
    } else if (state.kind === "character") {
      const before = roster;
      roster = state.characters;
      if (
        wanted &&
        (wanted === state.activeId || !roster.some((c) => c.id === wanted))
      )
        wanted = undefined;
      if (mode === "customize" && !roster.some((c) => c.id === state.activeId))
        mode = "select";
      if (!sawRoster) {
        sawRoster = true;
        // A new account starts by making its first character.
        if (!roster.length) startCreate();
      }
      if (
        before !== roster &&
        before.map((c) => c.id).join() !== roster.map((c) => c.id).join()
      )
        actions.stageChanged?.();
    }
  }
  function aim(l: EntryLayout, state: EntryState, id?: string) {
    const cast = castOf(state);
    const solo = mode !== "select" && state.kind === "character";
    const crew = STAGE_SUBJECTS.crew,
      one = STAGE_SUBJECTS.one,
      head = STAGE_SUBJECTS.head;
    const mix = (a: Rect, b: Rect, t: number): Rect => ({
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      w: a.w * Math.pow(b.w / a.w, t),
      h: a.h * Math.pow(b.h / a.h, t),
    });
    const subject = solo
      ? mix(one, head, zoom)
      : l.shape === "tall"
        ? one
        : crew;
    const cover = Math.max(
      l.region.w / HANGAR_PLATE.width,
      l.region.h / HANGAR_PLATE.height,
    );
    const scale = Math.max(
      cover,
      Math.min(l.free.w / subject.w, l.free.h / subject.h),
    );
    layout.arrange({
      ids: cast.map((c) => c.id),
      selected: id,
      solo,
      // Neighbours close in behind the centre when there is no room beside it.
      spread: Math.max(0.5, Math.min(1, l.free.w / (crew.w * scale))),
      platforms: Math.max(3, roster.length),
    });
    layout.aim(
      { w: ui.width, h: ui.height },
      // The crew stands around the centre character, not around the plate's middle.
      fitPlate(
        l.region,
        l.free,
        subject === crew ? { ...crew, x: 836 - crew.w / 2 } : subject,
      ),
    );
  }

  ui.draw = () => {
    if (gallery.draw()) return;
    const state = read();
    if (state.kind === "world") return;
    tooltip = undefined;
    stageArea = undefined;
    sync(state);
    const l = entryLayout(
      ui.width,
      ui.height,
      state.kind === "character" && mode !== "select",
    );
    const id = centreId(state);
    aim(l, state, id);
    drawBackdrop(l, state);
    const service = actions.readService?.();
    if (service) {
      service.draw(ui);
      return;
    }
    if (state.kind !== "character") {
      drawBrand(l, "");
      if (state.kind === "loading") {
        drawStage(l, state, id);
        if (!state.cancellable) drawSignOut(l);
      }
      drawCard(l, state);
      return;
    }
    const character = roster.find((c) => c.id === id);
    const canTransfer = !!actions.account && !roster.length;
    const error = state.error;
    drawBrand(
      l,
      mode === "select"
        ? "Character select"
        : mode === "create"
          ? "Create character"
          : "Customize character",
    );
    drawStage(l, state, id);
    drawBar(l);
    if (mode === "select") {
      details.clear();
      drawSlots(l, state, id);
      drawDetails(l, state, character);
      const ready =
        !!character && character.id === state.activeId && !state.busy;
      const waiting =
        state.busy === "select" || state.busy === "enter" || !!wanted;
      const full = roster.length >= state.limit;
      const list: BarButton[] = [
        {
          id: "enter-world",
          label: "Play",
          icon: "play",
          run: enter,
          primary: true,
          disabled: !ready && !waiting,
          pending: waiting,
        },
        {
          id: "new-character",
          label: "New character",
          icon: "plus",
          run: startCreate,
          disabled: full || !!state.busy,
        },
        {
          id: "customize",
          label: "Customize",
          icon: "wrench",
          run: startCustomize,
          disabled: !ready,
        },
      ];
      if (l.shape === "wide")
        list.push({
          id: "sign-out",
          label: "Sign out",
          icon: "exit",
          run: actions.signOut,
          disabled: state.busy === "enter",
        });
      else drawSignOut(l);
      drawActions(
        l,
        list,
        error ||
          (l.shape !== "wide"
            ? ""
            : waiting
              ? "Selecting character"
              : !roster.length
                ? "Create a character to continue."
                : character
                  ? full
                    ? "All crew slots are in use."
                    : ""
                  : "Select a character to continue."),
        error ? palette.red : palette.muted,
      );
      drawFooter(
        l,
        roster.length
          ? "Arrow keys change character   ·   Drag to rotate   ·   Enter to play"
          : "",
        state.accountName,
      );
    } else {
      drawEditor(l, state);
      const creating = mode === "create";
      const pending = state.busy === "create" || state.busy === "save";
      const list: BarButton[] = [
        creating
          ? {
              id: "create-character",
              label: pending ? "Creating" : "Create character",
              icon: "check",
              run: create,
              primary: true,
              pending,
            }
          : {
              id: "save-look",
              label: pending ? "Saving" : "Save changes",
              icon: "check",
              run: save,
              primary: true,
              pending,
              disabled: !edited(),
            },
      ];
      if (l.shape === "tall")
        list.push(
          {
            id: "randomise",
            label: "Randomize",
            icon: "dice",
            run: randomise,
            disabled: pending,
          },
          {
            id: "reset-look",
            label: "Reset",
            icon: "undo",
            run: () => {
              look = original;
              castChanged();
            },
            disabled: pending || !edited(),
          },
        );
      if (canTransfer)
        list.push({
          id: "character-transfer",
          label: l.shape === "tall" ? "Transfer" : "Transfer character",
          icon: "transfer",
          run: () => actions.account?.(),
          disabled: pending,
        });
      list.push({
        id: "entry-back",
        label: "Back",
        icon: "back",
        run: back,
        disabled: pending,
      });
      const problem =
        creating && nameTouched ? characterNameProblem(name, names()) : "";
      drawActions(
        l,
        list,
        error || (l.shape === "wide" ? "" : problem),
        palette.red,
      );
      drawFooter(
        l,
        "Drag to rotate   ·   Scroll to zoom   ·   Escape to go back",
        state.accountName,
      );
    }
    drawTooltip();
    canvas.setAttribute(
      "aria-description",
      mode === "create"
        ? "Create a character. Choose a name between 2 and 40 characters."
        : character
          ? `${character.name}. ${character.shipName}. ${roster.length} of ${state.limit} crew slots in use.`
          : "Select a character.",
    );
  };
  function drawSignOut(l: EntryLayout) {
    const w = l.shape === "wide" ? 130 : 44;
    drawEntryButton(
      ui,
      "sign-out",
      "Sign out",
      {
        x: ui.width - l.margin - w,
        y: l.shape === "wide" ? 30 : 3,
        w,
        h: l.shape === "wide" ? 40 : 42,
      },
      actions.signOut,
      {
        icon: "exit",
        compact: l.shape !== "wide",
        bare: l.shape !== "wide",
        size: 15,
      },
    );
  }
  ui.paint();
  return {
    /** Shared with the 3D stage: one projection for both. */
    layout,
    invalidate: () => ui.invalidate(),
    /** Who stands on the stage, with unsaved edits applied. */
    cast: () => castOf(read()),
    snapshot: () => ({
      state: read().kind,
      mode,
      controls: ui.hits.map(({ id, label, rect, disabled }) => ({
        id,
        label,
        rect,
        disabled,
      })),
    }),
    dispose: () => ui.dispose(),
  };
}
