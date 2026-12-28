import type {
  BackgroundChoice,
  StarterOffer,
} from "@sidereal/content/backgrounds";
import { drawWaitingLine, type WaitingLine } from "./waiting-line";
import { nameText } from "./kit/display/text";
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
import { downloads } from "@sidereal/render/asset-downloads";
import { uiTheme } from "@sidereal/ui/theme";
import { createScrollArea } from "./kit/data/scroll-area";
import { createKitGalleryWindow } from "./kit/gallery-window";
import {
  clampLines,
  drawAddSlot,
  drawButton,
  drawCrewSlot,
  drawHoloFrame,
  drawIcon,
  drawIconButton,
  drawNamePlate,
  drawSeparator,
  drawSurface,
  drawText,
  drawTextTip,
  drawVital,
  type KitButtonOptions,
  type KitIcon,
  type Vital,
} from "./kit/display";
import { CHARACTER_NAME_MAX, characterNameProblem } from "./character-name";
import {
  entryLayout,
  entryLoadingLayout,
  entryScale,
  type EntryLayout,
  type EntryLoadingLayout,
} from "./entry-layout";
import {
  drawLoadBar,
  loadBarHeight,
  loadPercent,
} from "./kit/display/load-bar";
import type { GlassMediaSource } from "./glass-media";
import { vitalColors } from "./kit/charts/colors";
import { drawMasthead } from "./glass-controls";
import { contains, type Rect } from "./layout";
import type { CanvasServiceView } from "./ship-systems";
import { CanvasUI, palette, rgba } from "./toolkit";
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
  /** The ship, or the station, that the character is aboard. */
  shipName: string;
  onStation?: boolean;
  /** Where the character is, in words. */
  location?: string;
  /** The server has not sent the look yet. */
  unseen?: boolean;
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
  | ({ kind: "waiting" } & WaitingLine)
  | {
      kind: "sign-in";
      ready: boolean;
      pending: boolean;
      error: string;
      development: boolean;
    }
  | {
      kind: "loading";
      error: string;
      /** In play, changing decks without returning to the crew stage. */
      destination?: string;
      /** The connection dropped after the characters were on screen. */
      reconnecting?: boolean;
      /** Entering can still be called off. */
      cancellable?: boolean;
    }
  | {
      kind: "character";
      starter?: StarterOffer;
      characters: readonly CharacterEntry[];
      /** The server's active character, if any. */
      activeId?: string;
      limit: number;
      busy?: "select" | "create" | "save" | "enter";
      error: string;
      accountName?: string;
    }
  | { kind: "world" };
/** Between the lower edge of a name plate and that of its platform, in pixels of
 * the painting. */
const NAME_ABOVE_FLOOR = 26;
export type EntryProgress = {
  /** 0 to 1, over everything from sign-in to the first picture. */
  fraction: number;
  /** What happens now, in a few words. */
  label: string;
  detail?: string;
  /** It takes so long that the player may want to start again. */
  stuck?: boolean;
};
export type EntryActions = {
  readService?: () => CanvasServiceView | undefined;
  account?: () => void;
  signIn: () => void;
  signOut: () => void;
  development: () => void;
  enter: () => void;
  /** Leave the loading screen and return to the characters. */
  cancel?: () => void;
  /** How far the way into the game is; read again for every picture. */
  progress?: () => EntryProgress;
  /** These resolve to whether the server accepted the change. */
  select: (id: string) => Promise<boolean>;
  create: (
    name: string,
    look: CrewAppearance,
    choice: BackgroundChoice,
  ) => Promise<boolean>;
  customize: (look: CrewAppearance) => Promise<boolean>;
  retry: () => void;
  retryPreview: () => void;
  /** The characters or looks on the stage changed. */
  stageChanged?: () => void;
};
/** What the screen needs to know about the 3D stage behind it. */
export type EntryStage = {
  readonly status: "loading" | "ready" | "error" | "disposed";
  readonly qualityStatus?: string;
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

const { colors } = uiTheme;
const slotName = (slot: string) =>
  slot.replaceAll("-", " ").replace(/^./, (letter) => letter.toUpperCase());

/** Sign-in, character selection, creation and loading, drawn over the 3D hangar. */
let characterParts: typeof import("./entry-character") | undefined,
  loadingParts: Promise<void> | undefined;
/** Item pictures and the appearance editor know every item of the game, so they
 * come when the player is signed in and not with the sign-in screen. */
export const loadCharacterParts = () =>
  (loadingParts ??= import("./entry-character").then(
    (parts) => void (characterParts = parts),
    (error: unknown) => {
      loadingParts = undefined;
      throw error;
    },
  ));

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
  // Only a controller needs it, so the first page does not wait for it.
  void import("./kit/forms/on-screen-keyboard").then(
    ({ createOnScreenKeyboard }) => createOnScreenKeyboard(ui).attach(),
    () => {},
  );
  let gallery: ReturnType<typeof createKitGalleryWindow> | undefined;
  if (new URLSearchParams(location.search).get("ui") === "gallery") {
    gallery = createKitGalleryWindow(ui, () => {
      location.assign(location.pathname);
    });
    void gallery.open();
  }
  const drawItem = (item: InventoryDefinition, r: Rect, look: object) =>
    characterParts?.drawInventoryIcon(ui, item, r, look);
  const reduced = () =>
    globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ??
    false;

  const layout: StageLayout = createStageLayout();
  const details = createScrollArea(ui, "details", {
    label: "Character details",
  });
  const castChanged = () => {
    actions.stageChanged?.();
    ui.invalidate();
  };
  let madeEditor:
    | ReturnType<typeof import("./entry-character").createEntryEditor>
    | undefined;
  const editor = () =>
    (madeEditor ??= characterParts?.createEntryEditor(ui, () => {
      zoom = madeEditor?.closeUp ? 1 : 0;
    }));

  let draft:
    | ReturnType<typeof import("./entry-background").createBackgroundDraft>
    | undefined;
  let choosing = false;
  const previewLook = () => (choosing && draft ? draft.look(look) : look);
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
  image.src = downloads.address(HANGAR_PLATE.url);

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
    choosing = false;
    draft = undefined;
    zoom = 0;
    editor()?.reset();
    details.scrollTo({ y: 0 });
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
    draft ??= characterParts?.createBackgroundDraft(ui, castChanged);
    if (!draft) return;
    choosing = true;
    zoom = 0;
    ui.focus = "";
    castChanged();
  };
  const submit = (choice: BackgroundChoice) => {
    void actions.create(name.trim(), previewLook(), choice).then((accepted) => {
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
    if (state.kind === "waiting") state.cancel();
    else if (state.kind === "loading") {
      if (state.cancellable) actions.cancel?.();
    } else if (
      state.kind === "character" &&
      mode !== "select" &&
      state.busy !== "create" &&
      state.busy !== "save"
    ) {
      if (choosing) {
        if (!draft?.back()) {
          choosing = false;
          castChanged();
        }
      } else show("select");
    }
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
    look = { ...look, ...characterParts?.randomLook() };
    castChanged();
  };

  let stageArea: Rect | undefined;
  ui.scroll = (delta, x = -1, y = -1) => {
    if (actions.readService?.()?.scroll(delta, x, y)) {
      ui.invalidate();
      return;
    }
    if (gallery?.scroll(delta)) return;
    if (x < 0) {
      if (mode === "select") details.scrollBy(0, delta);
      else editor()?.page(delta);
    } else if (mode !== "select" && stageArea && contains(stageArea, x, y))
      zoomBy(-delta / 700);
  };
  ui.shortcut = (code) => {
    const state = read();
    if (
      gallery?.isOpen() ||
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
    if (gallery?.isOpen()) {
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
    if (gallery?.isOpen()) {
      ui.scale = 1;
      return "";
    }
    ui.scale = entryScale(canvas.clientWidth, canvas.clientHeight);
    // A phone replaces its short crew stage with a taller loading view.
    // Frame the hangar immediately, even if loading stops on the first frame.
    const moving = layout.step(
      performance.now(),
      reduced() || (!!ui.phone && read().kind === "loading"),
    );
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
      g.addColorStop(0, rgba(colors.background, from));
      g.addColorStop(1, rgba(colors.background, to));
      c.fillStyle = g;
      c.fillRect(0, Math.min(y0, y1), w, Math.abs(y1 - y0));
    };
    if (state.kind === "loading") {
      // The words under the character need a dark ground.
      const edge = l.region.h,
        from = edge - Math.min(90, h * 0.09);
      shade(from, edge, 0, 1);
      c.fillStyle = colors.background;
      c.fillRect(0, edge - 1, w, h - edge + 1);
    }
    if (l.shape === "tall") {
      shade(0, 70, 0.86, 0);
      if (state.kind === "sign-in" || state.kind === "waiting") {
        // The picture goes on behind the card and gets darker towards the end.
        shade(h * 0.55, h, 0, 0.72);
        return;
      }
      const edge = l.region.h;
      shade(edge - 60, edge, 0, 1);
      c.fillStyle = colors.background;
      c.fillRect(0, edge - 1, w, h - edge + 1);
    } else if (state.kind !== "sign-in" && state.kind !== "waiting") {
      shade(0, l.region.h * 0.2, 0.62, 0);
      // Keep the title clear of the lamps behind it.
      const x = l.brand.x + l.brand.w * 0.4,
        r = l.brand.w * 0.95;
      const g = c.createRadialGradient(x, 0, 0, x, 0, r);
      g.addColorStop(0, rgba(colors.background, 0.7));
      g.addColorStop(0.45, rgba(colors.background, 0.5));
      g.addColorStop(1, rgba(colors.background, 0));
      c.fillStyle = g;
      c.fillRect(0, 0, x + r, r);
    }
  }
  function drawBrand(l: EntryLayout, title: string) {
    const { x, y, size, w } = l.brand;
    drawMasthead(ui, x, y, size, w);
    if (l.shape === "wide")
      drawText(ui, title.toUpperCase(), x + size * 1.2, y + size + 8, {
        size: size * 0.3,
        color: palette.blue,
        tracking: size * 0.09,
      });
    else if (l.shape === "short")
      drawText(ui, title.toUpperCase(), x + size * 6.7, y + 6, {
        size: 15,
        color: palette.blue,
        tracking: 2,
        width: l.right.x + l.right.w - x - size * 6.7 - 60,
      });
  }
  function drawBar(l: EntryLayout) {
    if (l.shape === "tall") return;
    const c = ui.ctx;
    const g = c.createLinearGradient(0, l.bar.y, 0, ui.height);
    g.addColorStop(0, rgba(colors.panel, 0.9));
    g.addColorStop(1, rgba(colors.background, 0.96));
    c.fillStyle = g;
    c.fillRect(0, l.bar.y, ui.width, ui.height - l.bar.y);
    drawSeparator(ui, { x: 0, y: l.bar.y, w: ui.width, h: 1 });
    if (l.footer.h)
      drawSeparator(ui, { x: 0, y: l.footer.y, w: ui.width, h: 1 });
  }
  type BarButton = {
    id: string;
    label: string;
    icon: KitIcon;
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
      const rowHeight = ui.phone ? 48 : 44;
      const mainHeight = bar.h - rowHeight - gap - 12 - note;
      drawButton(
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
          uppercase: true,
        },
      );
      const w = (width - gap * (rest.length - 1)) / rest.length;
      rest.forEach((button, i) =>
        drawButton(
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
          {
            fontSize: 14,
            uppercase: true,
            disabled: button.disabled,
            pending: button.pending,
          },
        ),
      );
      return;
    }
    const wide = l.shape === "wide";
    const gap = wide ? Math.min(27, bar.w * 0.016) : 8;
    const height = wide ? 54 : ui.phone ? 48 : 44;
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
      drawButton(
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
          uppercase: true,
          align: wide ? "spread" : "center",
        },
      );
      x += w + gap;
    }
  }
  function drawFooter(l: EntryLayout, hint: string, account?: string) {
    if (!l.footer.h) return;
    const y = l.footer.y + 11;
    if (account)
      drawText(ui, "Signed in as " + account, l.margin + 8, y, {
        size: 14,
        color: palette.muted,
        tracking: 0.6,
        width: l.footer.w * 0.35,
      });
    drawText(ui, hint, l.footer.w - l.margin - 8, y, {
      size: 14,
      color: palette.muted,
      tracking: 0.6,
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
    if (state.kind === "loading" && state.destination) return;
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
    const behindBar = (r: Rect) =>
      state.kind === "loading" && r.y + r.h > visible.y + visible.h + 9;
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
        if (!spot.id || ((l.shape === "tall" || ui.phone) && spot.focus < 0.5))
          continue;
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
        if (cover || (ui.phone && r.y + r.h > clip.y + clip.h - 4)) continue;
        drawNamePlate(ui, r, {
          ...label,
          emphasis: spot.focus,
          // Out of sight mid-move, where a plate would cross the arrow buttons
          // or the numbers of the loading bar.
          opacity:
            live && !behindBar(r)
              ? spot.shown * Math.max(0, Math.abs(spot.focus * 4 - 2) - 1)
              : 0,
        });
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
      ui.panel(box, true);
      drawText(
        ui,
        broken ? "3D view unavailable" : "Loading 3D view",
        middle,
        box.y + 22,
        {
          size: 17,
          color: broken ? palette.red : palette.text,
          tracking: 0.5,
          align: "center",
          width: w - 20,
        },
      );
      if (broken)
        drawButton(
          ui,
          "retry-preview",
          "Retry",
          { x: box.x + 20, y: box.y + 56, w: w - 40, h: ui.phone ? 48 : 44 },
          actions.retryPreview,
          { icon: "rotate-ccw", uppercase: true },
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
    if (choosing) return;
    const plate = layout.plateRect(centre);
    const size = ui.phone ? 48 : l.shape === "wide" ? 42 : 44;
    const y =
      mode === "select"
        ? Math.min(plate.y + plate.h / 2, l.free.y + l.free.h - 28) - size / 2
        : l.free.y + l.free.h - size - (l.shape === "wide" ? 16 : 6);
    const controls: [string, string, KitIcon, () => void, boolean?][] = [
      [
        "preview-left",
        "Rotate character left",
        "chevron-left",
        () => spin(-Math.PI / 4),
      ],
      [
        "preview-right",
        "Rotate character right",
        "chevron-right",
        () => spin(Math.PI / 4),
      ],
    ];
    if (mode !== "select")
      controls.splice(
        1,
        0,
        ["preview-out", "Zoom out", "remove", () => zoomBy(-0.25), zoom <= 0],
        ["preview-in", "Zoom in", "add", () => zoomBy(0.25), zoom >= 1],
      );
    const frame = layout.frameRect();
    const spread =
      mode === "select"
        ? Math.min(l.free.w / 2 - size / 2 - 4, frame.w / 2 + size * 0.9)
        : 0;
    controls.forEach(([key, label, icon, run, disabled], i) => {
      const desiredX =
        mode === "select"
          ? frame.x + frame.w / 2 + (i ? spread : -spread) - size / 2
          : middle +
            (i - (controls.length - 1) / 2) * (size + (ui.phone ? 8 : 10)) -
            size / 2;
      const x = ui.phone
        ? Math.max(l.free.x, Math.min(l.free.x + l.free.w - size, desiredX))
        : desiredX;
      drawIconButton(ui, key, icon, label, { x, y, w: size, h: size }, run, {
        variant: "secondary",
        disabled,
      });
    });
  }

  const portrait = (id: string): GlassMediaSource | undefined => {
    const picture = stage()?.portrait(id);
    if (!picture) return;
    return {
      draw(_, r) {
        // Fill the well; what does not fit is cut at the sides.
        const side = Math.min(picture.width, picture.height);
        const k = Math.min(side / r.w, side / r.h);
        const w = r.w * k,
          h = r.h * k;
        ui.ctx.drawImage(
          picture,
          (side - w) / 2,
          (side - h) / 2,
          w,
          h,
          r.x,
          r.y,
          r.w,
          r.h,
        );
      },
    };
  };

  function drawSlots(
    l: EntryLayout,
    state: EntryState & { kind: "character" },
    id?: string,
  ) {
    const { characters, limit } = state;
    const r = l.left;
    const locked = state.busy === "create" || state.busy === "enter";
    const free = Math.max(0, limit - characters.length);
    const slot = (character: CharacterEntry, i: number, box: Rect) =>
      drawCrewSlot(
        ui,
        "slot-" + character.id,
        box,
        {
          number: i + 1,
          name: character.name,
          role: character.shipName,
          portrait: portrait(character.id),
          disabled: locked,
        },
        character.id === id,
        () => select(character.id),
        { grid: slots },
      );
    const addSlot = (box: Rect) =>
      drawAddSlot(ui, "slot-new", box, {
        label: "Create new crew",
        short: "Create",
        detail: free === 1 ? "1 free slot" : `${free} free slots`,
        disabled: !!state.busy,
        grid: slots,
        action: startCreate,
      });
    if (l.shape === "tall") {
      const count = Math.max(limit, characters.length, 1);
      const gap = 6;
      const w = (r.w - gap * (count - 1)) / count;
      for (let i = 0; i < count; i++) {
        const box = { x: r.x + i * (w + gap), y: r.y, w, h: r.h };
        const character = characters[i];
        if (character) slot(character, i, box);
        else if (i === characters.length) addSlot(box);
        else drawSurface(ui, box, { kind: "dashed", opacity: 0.2 });
      }
      return;
    }
    const wide = l.shape === "wide";
    ui.panel(r, true);
    const pad = wide ? 12 : 7;
    const head = wide ? 66 : 0;
    if (wide) {
      drawText(ui, "CREW SLOTS", r.x + 21, r.y + 16, {
        size: 22,
        color: palette.blue,
        tracking: 1.2,
        width: r.w - 40,
      });
      drawText(
        ui,
        `${characters.length} OF ${limit} IN USE`,
        r.x + 21,
        r.y + 41,
        { size: 14, color: palette.muted, tracking: 1.68, width: r.w - 40 },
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
    const box = (i: number) => ({
      x: r.x + pad,
      y: r.y + (head || pad) + i * (height + gap),
      w: r.w - pad * 2,
      h: height,
    });
    characters.forEach((character, i) => slot(character, i, box(i)));
    if (free) addSlot(box(characters.length));
  }

  function drawDetails(
    l: EntryLayout,
    state: EntryState & { kind: "character" },
    character?: CharacterEntry,
  ) {
    const r = l.right;
    const wide = l.shape === "wide";
    ui.panel(character ? r : { ...r, h: Math.min(r.h, 132) }, true);
    const pad = wide ? 23 : 13;
    const x = r.x + pad,
      w = r.w - pad * 2;
    if (!character) {
      const empty = !state.characters.length;
      drawText(
        ui,
        empty ? "No characters" : "Choose a character",
        x,
        r.y + pad,
        { size: wide ? 26 : 19, color: palette.text, width: w },
      );
      ui.paragraph(
        empty
          ? "Create a character to enter the game."
          : "Select a crew slot to load the character.",
        { x, y: r.y + pad + (wide ? 42 : 30), w, h: 60 },
        15,
      );
      return;
    }
    if (shownSelection !== character.id) {
      shownSelection = character.id;
      details.scrollTo({ y: 0 });
    }
    const active = character.id === state.activeId;
    const title = wide ? 30 : 21;
    drawText(ui, character.name, x, r.y + (wide ? 17 : 10), {
      name: true,
      size: title,
      color: palette.text,
      width: w,
    });
    let head = r.y + (wide ? 17 : 10) + title + 5;
    if (character.location) {
      ui.text(character.location, x, head, wide ? 16 : 14, palette.blue, w);
      head += wide ? 28 : 21;
    }
    drawSeparator(ui, { x: x, y: head, w: w, h: 1 });
    const view = {
      x,
      y: head + 2,
      w: r.x + r.w - (wide ? 9 : 5) - x,
      h: r.y + r.h - head - 10,
    };
    details.draw(view, ({ y: top, w: width }) => {
      const inner = Math.min(w, width);
      let y = top + (wide ? 13 : 9);
      const facts: [KitIcon, string, string][] = [
        character.onStation
          ? ["home", "Station", character.shipName]
          : ["ship", "Ship", character.shipName],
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
        drawIcon(ui, { x: fx, y: fy + 4, w: size, h: size }, icon, {
          color: rgba(colors.text, 0.86),
        });
        const room = (paired && facts.length > 1 ? column : inner) - size - 18;
        ui.text(label, fx + size + 11, fy + 1, 14, palette.muted, room);
        ui.text(
          nameText(value),
          fx + size + 11,
          fy + 19,
          wide ? 17 : 15,
          palette.blue,
          room,
        );
        if (i && paired) {
          ui.ctx.fillStyle = rgba(colors.primary, 0.3);
          ui.ctx.fillRect(fx - 9, fy + 2, 1, 36);
        }
      });
      y += factHeight * (paired ? 1 : facts.length) + (wide ? 10 : 5);
      const { suit } = character;
      const short = ui.phone && inner < 190;
      const meters: [
        KitIcon,
        string,
        { value: number; max: number } | undefined,
        string,
        Partial<Vital>?,
      ][] = [
        ["heart", "Health", character.health, vitalColors.health],
        [
          "oxygen",
          short ? "O2" : "Suit oxygen",
          suit?.oxygen,
          palette.blue,
          { unit: "L" },
        ],
        [
          "bolt",
          short ? "Power" : "Suit power",
          suit?.power,
          vitalColors.energy,
          { unit: "kJ" },
        ],
        [
          "flame",
          short ? "Fuel" : "Propellant",
          suit?.propellant,
          vitalColors.stamina,
          { unit: "kg", decimals: 1 },
        ],
      ];
      for (const [icon, label, reading, color, format] of meters) {
        if (!reading || !(reading.max > 0)) continue;
        const { value, max: maximum } = reading;
        const vital = { label, icon, value, maximum, color, ...format };
        y += drawVital(ui, { x, y, w: inner, h: 28 }, vital) + (wide ? 9 : 5);
      }
      const section = (text: string) => {
        drawSeparator(ui, { x: x, y: y + 5, w: inner, h: 1 });
        drawText(ui, text, x, y + 18, {
          size: wide ? 18 : 16,
          color: palette.blue,
          tracking: 0.8,
          width: inner,
        });
        y += wide ? 45 : 41;
      };
      if (!character.equipment) {
        drawSeparator(ui, { x: x, y: y + 5, w: inner, h: 1 });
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
        drawSurface(ui, box, { kind: "inset" });
        if (entry.definition)
          drawItem(
            entry.definition,
            { x: box.x + 5, y: box.y + 3, w: box.w - 10, h: box.h - 6 },
            character.appearance,
          );
        const tx = box.x + box.w + 14;
        ui.text(
          nameText(entry.name),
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
        drawSurface(ui, box, { kind: "inset" });
        if (entry.definition)
          drawItem(
            entry.definition,
            { x: box.x + 9, y: box.y + 6, w: tw - 18, h: th - 34 },
            character.appearance,
          );
        drawText(ui, slotName(entry.slot), box.x + tw / 2, box.y + th - 21, {
          size: 14,
          color: palette.text,
          align: "center",
          width: tw - 6,
        });
        const hint = `${slotName(entry.slot)}: ${nameText(entry.name)}`;
        if (ui.passiveHover(box) && ui.pointerType === "mouse")
          drawTextTip(ui, "equipment-tip", box, hint);
      });
      y += Math.ceil(worn.length / columns) * (th + gap);
      return y + 4 - top;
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
      drawText(ui, "CHARACTER NAME", r.x, r.y, {
        size: 15,
        color: palette.blue,
        tracking: 1.8,
        width: r.w - 70,
      });
      drawText(
        ui,
        `${name.trim().length} / ${CHARACTER_NAME_MAX}`,
        r.x + r.w,
        r.y,
        { size: 14, color: palette.muted, align: "right" },
      );
    }
    const box = { x: r.x, y: r.y + label, w: r.w, h: ui.phone ? 48 : 44 };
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
      {
        disabled: !!state.busy,
        submit: create,
        placeholder: "Enter a name",
        invalid: !!shown,
      },
    );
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
      ui.panel(l.left, true);
      const pad = 11;
      const inner = {
        x: l.left.x + pad,
        y: l.left.y + pad,
        w: l.left.w - pad * 2,
        h: l.left.h - pad * 2,
      };
      let used = 0;
      if (creating) used = drawName(inner, state, true) + 8;
      editor()?.draw(
        { ...inner, y: inner.y + used, h: inner.h - used },
        look,
        edit,
        { disabled: busy, compact: true },
      );
      return;
    }
    ui.panel(l.left, true);
    const pad = wide ? 18 : 10;
    const head = wide ? 44 : 0;
    if (wide)
      drawText(ui, "APPEARANCE", l.left.x + 21, l.left.y + 16, {
        size: 22,
        color: palette.blue,
        tracking: 1.2,
      });
    editor()?.draw(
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
    ui.panel(r, true);
    drawText(
      ui,
      creating ? "New character" : (active?.name ?? "Character"),
      x,
      r.y + (wide ? 17 : 10),
      { name: true, size: wide ? 28 : 19, color: palette.text, width: w },
    );
    let y = r.y + (wide ? 62 : 38);
    if (creating)
      y +=
        drawName({ x, y, w, h: 100 }, state, !!ui.phone) + (ui.phone ? 10 : 0);
    else {
      const text = edited() ? "Unsaved changes." : "No changes yet.";
      ui.text(text, x, y - 6, 15, edited() ? palette.gold : palette.muted, w);
      y += 26;
    }
    const button = (
      id: string,
      label: string,
      icon: KitIcon,
      run: () => void,
      disabled = false,
    ) => {
      if (y + (ui.phone ? 48 : 44) > r.y + r.h) return;
      drawButton(ui, id, label, { x, y, w, h: ui.phone ? 48 : 44 }, run, {
        icon,
        uppercase: true,
        disabled: disabled || busy,
      });
      y += wide ? 54 : ui.phone ? 56 : 50;
    };
    button("randomise", "Random look", "dice", randomise);
    button(
      "reset-look",
      creating ? "Reset look" : "Undo changes",
      "rotate-ccw",
      () => {
        look = original;
        castChanged();
      },
      !edited(),
    );
  }

  /** Sign-in: one card, everything behind it stays visible. */
  function drawCard(
    l: EntryLayout,
    state: EntryState & { kind: "sign-in" | "waiting" },
  ) {
    const pad = l.shape === "short" ? 16 : 26;
    const w =
      l.shape === "tall"
        ? Math.min(460, ui.width - l.margin * 2)
        : Math.min(420, Math.max(l.left.w, 340));
    if (state.kind === "waiting") {
      const x = l.shape === "tall" ? (ui.width - w) / 2 : l.left.x;
      const h = pad * 2 + 190;
      const y =
        l.shape === "tall"
          ? Math.min(ui.height - h - 24, ui.height * 0.46)
          : Math.max(l.brand.y + l.brand.size + 18, (ui.height - h) / 2);
      drawWaitingLine(ui, { x, y, w, h }, { ...state, cancel: back });
      return;
    }
    const buttons = 1 + (state.development ? 1 : 0);
    const lines = state.error
      ? Math.min(4, ui.wrap(state.error, w - pad * 2, 15, "body").length)
      : 0;
    const h = pad * 2 + 74 + lines * 21 + (lines ? 10 : 0) + buttons * 54 + 42;
    const x = l.shape === "tall" ? (ui.width - w) / 2 : l.left.x;
    const y =
      l.shape === "tall"
        ? Math.min(ui.height - h - 24, ui.height * 0.46)
        : l.shape === "short"
          ? Math.max(48, (ui.height - h) / 2 + 14)
          : Math.max(l.left.y, (ui.height - h) * 0.46);
    const r = { x, y, w, h };
    ui.panel(r, true);
    const ix = r.x + pad,
      iw = r.w - pad * 2;
    const message = "Continue with your Dastari account.";
    drawText(ui, "Sign in", ix, r.y + pad - 4, {
      size: 30,
      color: palette.text,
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
      options: KitButtonOptions = {},
    ) => {
      drawButton(ui, id, label, { x: ix, y: cy, w: iw, h: 46 }, run, {
        uppercase: true,
        ...options,
      });
      cy += 54;
    };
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
      });
    ui.paragraph(
      "New here? You can register on the sign-in page.",
      { x: ix, y: cy + 4, w: iw, h: 40 },
      14,
    );
    canvas.setAttribute(
      "aria-description",
      `Sign in. ${message}. ${state.error}`,
    );
  }

  /** The way into the game: one bar under the character, for its whole length. */
  function drawProgress(
    l: EntryLoadingLayout,
    state: EntryState & { kind: "loading" },
  ) {
    const now = actions.progress?.() ?? { fraction: 0, label: "Loading game" };
    const label = state.destination
      ? `Loading ${state.destination}`
      : now.label;
    const { progress: r, compact } = l;
    const stopped = !!state.error;
    const buttons: [string, string, () => void, KitButtonOptions][] = [];
    if (state.cancellable)
      buttons.push(["cancel-loading", "Back", back, { icon: "chevron-left" }]);
    if (stopped || now.stuck)
      buttons.push([
        "retry-loading",
        "Try again",
        actions.retry,
        {
          variant: stopped ? "primary" : undefined,
          icon: compact ? undefined : "rotate-ccw",
          fontSize: compact ? 14 : undefined,
        },
      ]);
    // In a low window the buttons stand beside the second line.
    const bw = compact ? 104 : 150,
      bh = compact ? 34 : 42,
      gap = 12;
    const row = buttons.length * (bw + gap) - gap;
    drawLoadBar(
      ui,
      { x: r.x, y: r.y, w: r.w, h: loadBarHeight(compact) },
      {
        fraction: now.fraction,
        label: stopped ? "Loading stopped" : label,
        detail: stopped ? undefined : now.detail,
        stopped,
        compact,
      },
    );
    if (stopped) {
      const size = compact ? 13 : 15;
      const w = compact ? r.w - row - 14 : r.w;
      clampLines(ui, state.error, w, 2, size).lines.forEach((line, i) =>
        drawText(
          ui,
          line,
          compact ? r.x : r.x + r.w / 2,
          r.y + (compact ? 45 : 101) + i * (size + 4),
          { size, align: compact ? "left" : "center", width: w },
        ),
      );
    }
    buttons.forEach(([id, label, run, options], i) =>
      drawButton(
        ui,
        id,
        label,
        {
          x:
            (compact ? r.x + r.w - row : r.x + (r.w - row) / 2) +
            i * (bw + gap),
          y: r.y + r.h - bh,
          w: bw,
          h: bh,
        },
        run,
        { uppercase: true, ...options },
      ),
    );
    // Told in steps of ten, so a screen reader is not kept talking.
    canvas.setAttribute(
      "aria-description",
      stopped
        ? `Loading stopped. ${state.error}`
        : `${label}. ${Math.floor(loadPercent(now.fraction) / 10) * 10}%`,
    );
  }

  function castOf(state: EntryState): EntryCast[] {
    if (
      state.kind === "sign-in" ||
      state.kind === "waiting" ||
      state.kind === "world"
    )
      return [];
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
    if (mode === "create")
      list.push({ id: NEW_CHARACTER, look: previewLook() });
    return list;
  }

  function sync(state: EntryState) {
    if (state.kind === "sign-in" || state.kind === "waiting") {
      roster = [];
      mode = "select";
      wanted = undefined;
      sawRoster = false;
      shownSelection = "";
      name = "";
      look = original = {};
      return;
    }
    if (!characterParts && !loadingParts)
      void loadCharacterParts().then(ui.invalidate.bind(ui), () => undefined);
    if (state.kind === "character") {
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
    // On a very wide screen the painting makes the character taller than the room
    // above the loading bar. It then moves up until its name is clear of the bar.
    const over = (subject.h * scale - l.free.h) / 2 - NAME_ABOVE_FLOOR * scale;
    const up = state.kind === "loading" ? Math.max(0, over) : 0;
    const plate = fitPlate(
        l.region,
        { ...l.free, y: l.free.y - up },
        // The crew stands around the centre character, not around the plate's middle.
        subject === crew ? { ...crew, x: 836 - crew.w / 2 } : subject,
      ),
      // The painting ends at its edges, so the crew is not always in the middle of its room.
      middle = (836 - plate.x) * plate.scale,
      beside = Math.min(
        middle - l.free.x,
        l.free.x + l.free.w - middle,
        l.free.w / 2,
      );
    layout.arrange({
      ids: cast.map((c) => c.id),
      selected: id,
      solo,
      // Neighbours close in behind the centre when there is no room beside it.
      spread: Math.max(0.5, Math.min(1, (beside * 2) / (crew.w * scale))),
      platforms: Math.max(3, roster.length),
    });
    layout.aim({ w: ui.width, h: ui.height }, plate);
  }

  ui.draw = () => {
    if (gallery?.draw()) return;
    const state = read();
    if (state.kind === "world") return;
    stageArea = undefined;
    sync(state);
    const loading =
      state.kind === "loading"
        ? entryLoadingLayout(ui.width, ui.height)
        : undefined;
    const l =
      loading ??
      entryLayout(
        ui.width,
        ui.height,
        state.kind === "character" && mode !== "select",
      );
    // Nothing stands below the sign-in card, so the picture has the whole screen.
    if (state.kind === "sign-in" || state.kind === "waiting")
      l.region = { x: 0, y: 0, w: ui.width, h: ui.height };
    if (state.kind !== "character" || mode === "select")
      ui.phone?.entrySpace(ui, l, state);
    else ui.phone?.editorSpace(ui, l);
    if (state.kind === "character" && mode === "create" && choosing)
      draft?.arrange(l);
    if (
      state.kind === "character" &&
      mode === "create" &&
      !choosing &&
      ui.phone
    ) {
      const field = ui.phone.typingName(ui);
      if (field) {
        drawName(field, state, true);
        return;
      }
    }
    const id = centreId(state);
    aim(l, state, id);
    drawBackdrop(l, state);
    const service = actions.readService?.();
    if (service) {
      service.draw(ui);
      return;
    }
    if (ui.phone && (state.kind !== "character" || mode === "select")) {
      drawBrand(l, "");
      if (state.kind === "sign-in" || state.kind === "waiting")
        return ui.phone.accountPage(ui, state, actions);
      drawStage(l, state, id);
      if (state.kind === "loading")
        return ui.phone.loadingPage(ui, state, actions, back);
      ui.phone.rosterPage(ui, state, {
        quality: state.busy || wanted ? undefined : stage()?.qualityStatus,
        id,
        slots,
        portrait,
        choose: select,
        play: enter,
        edit: startCustomize,
        create: startCreate,
        signOut: actions.signOut,
        waiting: state.busy === "select" || state.busy === "enter" || !!wanted,
        details: (c, box) => drawDetails({ ...l, right: box }, state, c),
      });
      canvas.setAttribute(
        "aria-description",
        state.error || "Choose a character to play.",
      );
      return;
    }
    if (state.kind !== "character") {
      drawBrand(l, "");
      if (state.kind === "loading") {
        drawStage(l, state, id);
        drawProgress(loading!, state);
        if (!state.cancellable) drawSignOut(l);
      } else drawCard(l, state);
      return;
    }
    const character = roster.find((c) => c.id === id);
    if (mode === "create" && choosing && draft) {
      if (draft.showStage()) drawStage(l, state, id);
      draft.draw(
        l,
        name.trim(),
        state.starter,
        !!state.busy,
        state.error,
        back,
        submit,
      );
      canvas.setAttribute(
        "aria-description",
        state.error || "Choose and review your background.",
      );
      return;
    }
    const canTransfer = !!actions.account && !roster.length;
    const error = state.error;
    drawBrand(
      l,
      mode === "select"
        ? "Character select"
        : mode === "create"
          ? "01   Name & look"
          : "Change look",
    );
    drawStage(l, state, id);
    drawBar(l);
    if (mode === "select") {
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
          icon: "add",
          run: startCreate,
          disabled: full || !!state.busy,
        },
        {
          id: "customize",
          label: "Change look",
          icon: "wrench",
          run: startCustomize,
          disabled: !ready,
        },
      ];
      if (l.shape === "wide")
        list.push({
          id: "sign-out",
          label: "Sign out",
          icon: "sign-out",
          run: actions.signOut,
          disabled: state.busy === "enter",
        });
      else drawSignOut(l);
      drawActions(
        l,
        list,
        error ||
          (!waiting && character && stage()?.qualityStatus) ||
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
          ? ui.inputModality === "gamepad"
            ? "D-pad changes character   ·   A to play"
            : ui.pointerType === "touch"
              ? "Tap a character   ·   Drag to rotate"
              : "Arrow keys change character   ·   Drag to rotate   ·   Enter to play"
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
              label: "Choose your story",
              icon: "chevron-right",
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
            label: "Random",
            icon: "dice",
            run: randomise,
            disabled: pending,
          },
          {
            id: "reset-look",
            label: "Reset",
            icon: "rotate-ccw",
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
          icon: "arrow-left-right",
          run: () => actions.account?.(),
          disabled: pending,
        });
      list.push({
        id: "entry-back",
        label: "Back",
        icon: "chevron-left",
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
    const wide = l.shape === "wide";
    const w = wide ? 130 : ui.phone ? 48 : 44;
    const box = {
      x: ui.width - l.margin - w,
      y: wide ? 30 : ui.phone ? l.brand.y - 8 : 3,
      w,
      h: wide ? 40 : ui.phone ? 48 : 42,
    };
    if (wide)
      drawButton(ui, "sign-out", "Sign out", box, actions.signOut, {
        icon: "sign-out",
        uppercase: true,
        fontSize: 15,
      });
    else
      drawIconButton(
        ui,
        "sign-out",
        "sign-out",
        "Sign out",
        box,
        actions.signOut,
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
    dispose() {
      ui.dispose();
    },
  };
}
