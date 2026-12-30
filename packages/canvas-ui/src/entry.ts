import { lessMotion } from "./settings/saved";
import { entryGrid } from "./entry-grid";
import { drawHologram } from "./kit/display/hologram";
import type {
  BackgroundChoice,
  StarterOffer,
} from "@sidereal/content/backgrounds";
import { drawWaitingLine, type WaitingLine } from "./waiting-line";
import type { InventoryDefinition } from "@sidereal/content/inventory";
import type { CrewAppearance } from "@sidereal/render/crew/appearance";
import type { CharacterPreviewAppearance } from "@sidereal/render/character-preview";
import {
  createStageLayout,
  STAGE_SUBJECTS,
  type StageLayout,
} from "@sidereal/render/character-stage-layout";
import { type UiSkin, uiTheme, withSkin } from "@sidereal/ui/theme";
import { createKitGalleryWindow } from "./kit/gallery-window";
import {
  clampLines,
  drawButton,
  drawIconButton,
  drawNamePlate,
  drawStageShade,
  drawSeparator,
  drawText,
  type KitButtonOptions,
  type KitIcon,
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
  level?: number;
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
  version?: string;
  readService?: () => CanvasServiceView | undefined;
  account?: () => void;
  signIn: () => void;
  signOut: () => void;
  settings?: () => void;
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
let quiet: UiSkin | undefined;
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
    compact: true,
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
  const reduced = () => lessMotion();

  const layout: StageLayout = createStageLayout();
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
  let mode: "select" | "create" = "select";
  let roster: readonly CharacterEntry[] = [];
  /** The player's latest choice, until the server confirms or refuses it. */
  let wanted: string | undefined;
  let name = "",
    nameTouched = false;
  let look: CrewAppearance = {},
    original: CrewAppearance = {};
  let zoom = 0;
  let sawRoster = false;
  let shownSelection = "",
    /** The message that the player has closed. */
    closedProblem = "";
  const grid =
    typeof canvas.before === "function" ? entryGrid(canvas) : undefined;
  const brand = new Image();
  brand.onload = () => ui.invalidate();
  brand.src = "/brand/sidereal-dark.svg";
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
    closedProblem = "";
    void actions.create(name.trim(), previewLook(), choice).then((accepted) => {
      if (accepted && mode === "create") show("select");
    });
  };
  const back = () => {
    const state = read();
    if (state.kind === "waiting") state.cancel();
    else if (state.kind === "character" && state.busy === "enter")
      actions.cancel?.();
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
  const centreId = (state: EntryState) =>
    mode !== "select"
      ? NEW_CHARACTER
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
      if (mode !== "select") editor()?.page(delta);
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
    } else if (
      code === "Enter" &&
      (!ui.focus || ui.focus.startsWith("slot-"))
    ) {
      if (!state.characters.length && state.limit > 0 && !state.busy)
        startCreate();
      else enter();
    } else return false;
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
    return (
      layout.revision +
      (reduced() ? ":still" : "") +
      (moving ? ":" + performance.now() : "")
    );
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

  function drawBrand(l: EntryLayout, title: string) {
    const { x, y, size, w } = l.brand;
    const width = Math.min(size * 5.18, w);
    if (brand.naturalWidth)
      ui.ctx.drawImage(brand, x, y, width, (width * 112) / 580);
    else
      drawText(ui, "SIDEREAL", x, y, {
        size: size * 0.57,
        width,
        face: "display",
      });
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
  /** The pages of a new character, as the tabs of a window. An earlier one can be opened
   * again, the next one as soon as this one is complete. */
  function drawSteps(l: EntryLayout, busy: boolean) {
    const at = !choosing ? 0 : draft?.reviewing ? 2 : 1,
      w = 560,
      stop = (step: number) =>
        busy
          ? "Please wait"
          : step === 2 && !draft?.ready
            ? at
              ? "Waiting for your start"
              : "Choose your story first"
            : undefined;
    drawBrand(l, "");
    // Over the stage, or beside the sign of the game where that is wider.
    const left = l.brand.x + l.brand.size * 5.18 + 24,
      x = Math.max(left, Math.min(ui.width - l.margin - w, (ui.width - w) / 2));
    characterParts!.drawTabs(
      ...([ui, "entry-step", { x, y: 28, w, h: 44 }] as const),
      {
        ...{ even: true, size: 17 },
        items: ["Name & look", "Your story", "Review"].map((label, i) => ({
          ...{ id: String(i), label: i < at ? label : `${i + 1}   ${label}` },
          icon: i < at ? ("check" as const) : undefined,
          disabledReason: i === at ? undefined : stop(i),
        })),
        value: String(at),
        change(id) {
          const to = Number(id);
          if (to > at) {
            if (!at) create();
            if (to === 2 && choosing) draft?.forward();
            return;
          }
          draft?.toStory();
          if (!to) choosing = false;
          ui.focus = "";
          castChanged();
        },
      },
    );
  }
  function drawBar(l: EntryLayout) {
    if (l.shape !== "short") return;
    const c = ui.ctx;
    const g = c.createLinearGradient(0, l.bar.y, 0, ui.height);
    g.addColorStop(0, rgba(colors.panel, 0.9));
    g.addColorStop(1, rgba(colors.background, 0.96));
    c.fillStyle = g;
    c.fillRect(0, l.bar.y, ui.width, ui.height - l.bar.y);
    drawSeparator(ui, { x: 0, y: l.bar.y, w: ui.width, h: 1 });
  }
  /** A problem stands over the button that it stops, until it is closed or solved. */
  function drawProblem(
    target: CanvasUI,
    over: Rect,
    text: string,
    title: string,
  ) {
    if (!text) closedProblem = "";
    if (!text || text === closedProblem || !characterParts) return;
    const { bannerHeight, drawBanner } = characterParts,
      notice = {
        ...{ title, text, tone: "danger" as const, size: 18 },
        dismiss() {
          closedProblem = text;
          ui.invalidate();
        },
      },
      h = bannerHeight(target, over.w, notice);
    drawBanner(
      target,
      "entry-problem",
      { ...over, y: over.y - h - 12, h },
      notice,
    );
  }
  type BarButton = {
    id: string;
    label: string;
    icon?: KitIcon;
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
          variant: "primary",
          disabled: main.disabled,
          pending: main.pending,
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
            fontSize: 15,
            disabled: button.disabled,
            pending: button.pending,
          },
        ),
      );
      return;
    }
    if (l.shape === "wide") {
      const [main, ...rest] = buttons,
        put = (button: BarButton, x: number, w: number) =>
          drawButton(
            ui,
            button.id,
            button.label,
            { x, y: bar.y, w, h: bar.h },
            button.run,
            {
              icon: button.primary ? undefined : button.icon,
              variant: button.primary ? "primary" : "ghost",
              bare: !button.primary,
              align: button.primary ? undefined : "start",
              ...{ disabled: button.disabled, pending: button.pending },
              fontSize: 17,
            },
          );
      let left = bar.x;
      // Back stands at the edge on every page.
      for (const button of rest.reverse()) {
        const w = button.id === "entry-back" ? 112 : 200;
        put(button, button.id === "entry-back" ? left - 14 : left, w);
        left += w + 12;
      }
      put(main, bar.x + bar.w - 260, 260);
      if (tone === palette.red)
        drawProblem(
          ui,
          { ...bar, x: bar.x + bar.w - 440, w: 440 },
          message,
          "That did not work",
        );
      else {
        const { free } = l;
        drawText(ui, message, free.x + free.w / 2, bar.y + 18, {
          ...{ size: 15, color: tone, align: "center", width: free.w - 40 },
        });
      }
      return;
    }
    const gap = 8;
    const height = ui.phone ? 48 : 44;
    const end = bar.w - l.margin;
    const w = Math.min(
      400,
      (end - l.margin - gap * (buttons.length - 1)) / buttons.length,
    );
    let x = l.margin;
    const y = bar.y + (bar.h - height) / 2;
    if (message)
      ui.text(message, l.free.x + 6, bar.y - 20, 14, tone, l.free.w - 12, true);
    for (const button of buttons) {
      drawButton(
        ui,
        button.id,
        button.label,
        { x, y, w, h: height },
        button.run,
        {
          icon: button.primary ? undefined : button.icon,
          variant: button.primary ? "primary" : "secondary",
          disabled: button.disabled,
          pending: button.pending,
        },
      );
      x += w + gap;
    }
  }
  /** Name plates and actions follow the same projection as the crew. */
  function drawStage(
    l: EntryLayout,
    state: EntryState,
    id: string | undefined,
  ) {
    if (state.kind !== "character" || state.busy === "enter") return;
    const view = stage();
    const live = view?.status === "ready";
    const centre = layout.spots.find((s) => s.id && s.id === id);
    const order = [...layout.spots].sort((a, b) => a.z - b.z);
    if (mode === "select") {
      let empty = 0;
      const busy = !!state.busy || !!wanted;
      const plateFor = (spot: Pick<typeof layout.centre, "x" | "z">) => {
        const body = layout.characterRect(spot);
        const r = layout.plateRect(spot);
        const width = Math.min(
          Math.max(152, body.w * 1.32),
          ui.width / (order.length + 0.1),
          300,
        );
        const height = Math.max(35, Math.min(60, body.h * 0.15));
        return {
          x: r.x + (r.w - width) / 2,
          y: r.y + r.h * 0.5,
          w: width,
          h: height,
        };
      };
      for (const spot of order) {
        if (spot.shown < 0.5 || (ui.phone && spot.focus < 0.5)) continue;
        const body = layout.characterRect(spot),
          target = spot.id;
        if (!target) {
          if (ui.phone || roster.length >= state.limit) continue;
          drawHologram(
            ui,
            empty++ ? "new-character-" + empty : "new-character",
            body,
            "New character",
            startCreate,
            { empty: true, disabled: busy },
          );
          continue;
        }
        const person = roster.find((row) => row.id === target);
        if (!person) continue;
        const active = target === id;
        if (ui.phone) {
          // The figure and selected row remain shortcuts to the bottom action.
          if (active)
            drawHologram(
              ui,
              "enter-world",
              body,
              "Play as " + person.name,
              enter,
              { disabled: busy },
            );
          continue;
        }
        const plate = plateFor(spot);
        // The outgoing character passes behind the incoming one. Fade its
        // caption during the crossing so it cannot cover the front figure.
        const visibility = active
          ? 1
          : Math.max(0, 1 - 4 * Math.min(spot.focus, 1 - spot.focus));
        const action = active ? "enter-world" : "stage-" + target;
        const hot = !busy && (ui.hover === action || ui.focus === action);
        drawNamePlate(ui, plate, {
          name:
            person.name.toUpperCase() +
            (person.level === undefined ? "" : "  ·  LV " + person.level),
          detail: person.location?.toUpperCase(),
          emphasis: spot.focus + (hot ? 0.4 : 0),
          opacity: spot.body * spot.shown * visibility,
        });
        const label = active ? "Play as " : "Select ";
        const hit =
          active &&
          (view?.status === "error" ||
            view?.characterStatus(target) === "error")
            ? plate
            : { ...body, h: plate.y + plate.h - body.y };
        drawHologram(
          ui,
          action,
          hit,
          label + person.name,
          active ? enter : () => select(target),
          { disabled: busy && active },
        );
      }
      // The arc of a swap dips below the resting plate. Reveal the action
      // when the selected character reaches the central projector.
      const emptyRoster = !roster.length && state.limit > 0;
      const swapping = centre && centre.focus < 1;
      if (!ui.phone && !swapping && (emptyRoster || id)) {
        const plate = plateFor(layout.centre);
        const width = emptyRoster ? Math.max(240, plate.w) : plate.w;
        const y = plate.y + plate.h + (ui.height < 540 ? 6 : 12);
        const buttonH = Math.min(
          50,
          Math.max(34, ui.height - y - (state.error ? 44 : 8)),
        );
        drawButton(
          ui,
          "roster-action",
          emptyRoster ? "New character" : "Enter",
          { x: plate.x + (plate.w - width) / 2, y, w: width, h: buttonH },
          emptyRoster ? startCreate : enter,
          {
            variant: "primary",
            align: "balanced",
            hint:
              width < 144
                ? undefined
                : ui.inputModality === "gamepad"
                  ? { pad: "a" }
                  : { key: "↵" },
            disabled: busy,
            description: emptyRoster
              ? "Create a new character"
              : "Play as " + roster.find((row) => row.id === id)?.name,
          },
        );
      }
    }
    if (!centre) return;
    const status = view?.characterStatus(centre.id!);
    const broken = view?.status === "error" || status === "error";
    const middle = l.free.x + l.free.w / 2;
    if (!live || status !== "ready") {
      if (!broken) return;
      const w = Math.min(250, l.free.w - 16);
      const box = {
        x: middle - w / 2,
        y: l.free.y + l.free.h * 0.36,
        w,
        h: 118,
      };
      ui.panel(box, true);
      drawText(ui, "3D view unavailable", middle, box.y + 22, {
        size: 17,
        color: palette.red,
        tracking: 0.5,
        align: "center",
        width: w - 20,
      });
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
    if (mode === "select") return;
    stageArea = l.free;
    ui.drag("entry-preview", "Rotate character", stageArea, (dx) =>
      spin(dx * 0.012),
    );
    if (choosing) return;
    const size = ui.phone ? 48 : l.shape === "wide" ? 42 : 44;
    const y = l.free.y + l.free.h - size - (l.shape === "wide" ? 16 : 6);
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
    controls.splice(
      1,
      0,
      ["preview-out", "Zoom out", "remove", () => zoomBy(-0.25), zoom <= 0],
      ["preview-in", "Zoom in", "add", () => zoomBy(0.25), zoom >= 1],
    );
    controls.forEach(([key, label, icon, run, disabled], i) => {
      const desiredX =
        middle +
        (i - (controls.length - 1) / 2) * (size + (ui.phone ? 8 : 10)) -
        size / 2;
      const x = ui.phone
        ? Math.max(l.free.x, Math.min(l.free.x + l.free.w - size, desiredX))
        : desiredX;
      drawIconButton(ui, key, icon, label, { x, y, w: size, h: size }, run, {
        ...{ bare: true, disabled },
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
        size: 16,
        color: palette.blue,
        tracking: 0.8,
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
    const wide = l.shape === "wide";
    const busy = !!state.busy;
    if (l.shape === "tall") {
      drawStageShade(ui, l.left, "foot");
      const pad = 11;
      const inner = {
        x: l.left.x + pad,
        y: l.left.y + pad,
        w: l.left.w - pad * 2,
        h: l.left.h - pad * 2,
      };
      const used = drawName(inner, state, true) + 8;
      editor()?.draw(
        { ...inner, y: inner.y + used, h: inner.h - used },
        look,
        edit,
        { disabled: busy, compact: true },
      );
      return;
    }
    if (!wide) drawStageShade(ui, l.left, "patch");
    const pad = wide ? 0 : 10;
    editor()?.draw(
      {
        x: l.left.x + pad,
        y: l.left.y + pad,
        w: l.left.w - pad * 2,
        h: l.left.h - pad * 2,
      },
      look,
      edit,
      { disabled: busy, compact: !wide },
    );
    const side = wide ? 0 : 12;
    const x = l.right.x + side,
      w = l.right.w - side * 2;
    const r = l.right;
    if (!wide) drawStageShade(ui, r, "patch");
    if (!wide)
      drawText(ui, "New character", x, r.y + 10, {
        ...{ name: true, size: 19, width: w },
      });
    let y = r.y + (wide ? 12 : 38);
    y += drawName({ x, y, w, h: 100 }, state, !!ui.phone) + (ui.phone ? 10 : 0);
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
        disabled: disabled || busy,
      });
      y += wide ? 54 : ui.phone ? 56 : 50;
    };
    button("randomise", "Random look", "dice", randomise);
    button(
      "reset-look",
      "Reset look",
      "rotate-ccw",
      () => {
        look = original;
        castChanged();
      },
      !edited(),
    );
  }

  /** A single account action. Only errors and local development need a panel. */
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
      const x = (ui.width - w) / 2;
      const h = pad * 2 + 190;
      const y =
        l.shape === "tall"
          ? Math.min(ui.height - h - 24, ui.height * 0.46)
          : Math.max(l.brand.y + l.brand.size + 18, (ui.height - h) / 2);
      drawWaitingLine(ui, { x, y, w, h }, { ...state, cancel: back });
      return;
    }
    if (!state.development && !state.error) {
      if (!state.ready || state.pending) return;
      const width = Math.min(ui.width - 48, 330);
      drawButton(
        ui,
        "sign-in",
        "Sign in",
        { x: (ui.width - width) / 2, y: ui.height * 0.56, w: width, h: 52 },
        actions.signIn,
        { variant: "primary", uppercase: true },
      );
      return;
    }
    const buttons = 1 + (state.development ? 1 : 0);
    const lines = state.error
      ? Math.min(4, ui.wrap(state.error, w - pad * 2, 15, "body").length)
      : 0;
    const h = pad * 2 + 74 + lines * 21 + (lines ? 10 : 0) + buttons * 54 + 42;
    const x = (ui.width - w) / 2;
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
    const { compact } = l;
    const stopped = !!state.error;
    const r =
      stopped || now.stuck
        ? l.progress
        : { ...l.progress, y: ui.height - (compact ? 74 : 112) };
    const buttons: [string, string, () => void, KitButtonOptions][] = [];
    if (state.cancellable && (stopped || now.stuck))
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
    const sweep = drawLoadBar(
      ui,
      { x: r.x, y: r.y, w: r.w, h: loadBarHeight(compact) },
      {
        fraction: now.fraction,
        stepped: true,
        label: stopped ? "Loading stopped" : now.stuck ? label : "",
        detail: !stopped && now.stuck ? now.detail : undefined,
        stopped,
        compact,
      },
    );
    grid?.light(sweep?.rect, ui.scale, sweep?.span ?? 0);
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
      look: character.look,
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
    const single = solo || !!ui.phone || state.kind === "loading";
    const count = roster.length >= 3 ? 4 : 3;
    const subject = solo
      ? mix(one, head, zoom)
      : single
        ? one
        : { ...crew, w: count === 4 ? 1450 : 1110, h: 645 };
    // The four touch controls have their own band below the projector.
    const pictureH = l.free.h - (ui.phone && solo && !choosing ? 54 : 0);
    const scale = Math.max(
      0.01,
      Math.min(l.free.w / subject.w, pictureH / subject.h),
    );
    const plate = {
      scale,
      x: subject.x + subject.w / 2 - (l.free.x + l.free.w / 2) / scale,
      y: subject.y + subject.h / 2 - (l.free.y + pictureH / 2) / scale,
    };
    if (!single)
      plate.x =
        836 + (count === 4 ? 164 : 0) - (l.free.x + l.free.w / 2) / scale;
    layout.arrange({
      ids: cast.map((c) => c.id),
      selected: id ?? cast[0]?.id,
      solo: single,
      spread: 1,
      platforms: state.kind === "loading" && !cast.length ? 0 : count,
    });
    layout.aim(
      { w: ui.width, h: ui.height },
      plate,
      solo && choosing
        ? draft?.showStage()
          ? "snap"
          : "hide"
        : ui.phone && !solo
          ? "snap"
          : "glide",
    );
  }

  ui.draw = () => {
    if (gallery?.draw()) {
      grid?.hide();
      return;
    }
    const state = read();
    // After sign-in these pages wear what the windows of the player wear in the game.
    quiet ??= characterParts?.quietLook();
    if (state.kind === "character" || (state.kind === "loading" && state.error))
      withSkin(quiet, () => drawPage(state));
    else drawPage(state);
    // The settings look as they do in the game.
    if (state.kind !== "world") actions.readService?.()?.draw(ui);
  };
  function drawPage(state: EntryState) {
    if (state.kind === "world") {
      grid?.hide();
      return;
    }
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
    if (!ui.phone && state.kind === "character" && mode === "select") {
      const top = l.brand.y + l.brand.size + 22;
      l.free = {
        x: l.margin,
        y: top,
        w: ui.width - 2 * l.margin,
        h: Math.max(
          1,
          ui.height - top - (state.error ? 100 : ui.height < 560 ? 74 : 40),
        ),
      };
    }
    const id = centreId(state);
    if (state.kind === "character" && mode === "select")
      shownSelection = id ?? "";
    aim(l, state, id);
    const service = actions.readService?.();
    grid?.draw(!reduced(), !!loading && !ui.phone && !service);
    if (actions.version && (state.kind !== "character" || mode === "select"))
      drawText(ui, "v" + actions.version, l.margin, ui.height - 24, {
        size: 14,
        color: palette.muted,
        tracking: 1,
      });

    if (service) return;
    if (
      ui.phone &&
      (state.kind !== "character" || mode === "select") &&
      !(state.kind === "sign-in" && !state.development && !state.error)
    ) {
      if (state.kind !== "character" || state.busy !== "enter")
        drawBrand(l, "");
      if (state.kind === "sign-in" || state.kind === "waiting")
        return ui.phone.accountPage(ui, state, actions);
      drawStage(l, state, id);
      if (state.kind === "loading")
        return ui.phone.loadingPage(ui, state, actions, back);
      if (state.busy === "enter") return;
      ui.phone.rosterPage(ui, state, {
        quality: state.busy || wanted ? undefined : stage()?.qualityStatus,
        id,
        slots,
        portrait,
        choose: select,
        play: enter,
        create: startCreate,
        signOut: actions.signOut,
        settings: actions.settings,
        waiting: state.busy === "select" || !!wanted,
      });
      canvas.setAttribute(
        "aria-description",
        state.error || "Choose a character to play.",
      );
      return;
    }
    if (state.kind !== "character") {
      if (state.kind === "sign-in" && !state.development && !state.error) {
        const width = Math.min(560, ui.width * 0.75, ui.height * 0.85);
        l.brand = {
          x: (ui.width - width) / 2,
          y: ui.height * 0.47 - width / 5.18,
          size: width / 5.18,
          w: width,
        };
      }
      drawBrand(l, "");
      if (state.kind === "loading") {
        drawStage(l, state, id);
        drawProgress(loading!, state);
        if (state.error && !state.cancellable) drawSignOut(l);
      } else {
        drawCard(l, state);
        if (state.kind === "sign-in") drawSettings(l);
      }
      return;
    }
    const character = roster.find((c) => c.id === id);
    if (mode === "create" && choosing && draft) {
      draft.shade(l);
      if (l.shape === "wide") drawSteps(l, !!state.busy);
      if (draft.showStage()) drawStage(l, state, id);
      draft.draw(
        l,
        name.trim(),
        state.starter,
        !!state.busy,
        state.error,
        back,
        submit,
        drawProblem,
      );
      canvas.setAttribute(
        "aria-description",
        state.error || "Choose and review your background.",
      );
      return;
    }
    const canTransfer = !!actions.account && !roster.length;
    const error = state.error;
    // On short screens the heading would extend into the rising beam.
    if (mode === "select" && state.busy === "enter") return drawBrand(l, "");
    if (mode !== "select" && l.shape === "wide" && characterParts) {
      drawStageShade(ui, l.left, "patch");
      drawStageShade(ui, { ...l.right, h: 230 }, "patch");
      drawSteps(l, !!state.busy);
    } else drawBrand(l, mode === "select" ? "Character select" : "Name & look");
    drawStage(l, state, id);
    if (mode === "select") {
      drawSignOut(l);
      drawSettings(l, 1);
      if (error)
        drawText(ui, error, ui.width / 2, ui.height - 34, {
          size: 16,
          color: palette.red,
          align: "center",
          width: ui.width * 0.72,
        });
    } else {
      drawBar(l);
      drawEditor(l, state);
      const pending = !!state.busy;
      const list: BarButton[] = [
        {
          id: "create-character",
          label: "Choose your story",
          run: create,
          primary: true,
          pending,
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
      const problem = nameTouched ? characterNameProblem(name, names()) : "";
      drawActions(
        l,
        list,
        error ||
          (l.shape === "wide" && ui.pointerType !== "touch"
            ? "Drag to turn. Scroll to zoom."
            : l.shape === "wide"
              ? ""
              : problem),
        l.shape === "wide" && !error ? palette.muted : palette.red,
      );
    }
    canvas.setAttribute(
      "aria-description",
      mode === "create"
        ? "Create a character. Choose a name between 2 and 40 characters."
        : character
          ? `${character.name}. ${character.location ?? ""}. ${roster.length} of ${state.limit} crew slots in use.`
          : "Select a character.",
    );
  }
  /** The signs at the top right, counted from the edge. */
  function corner(l: EntryLayout, place = 0) {
    const w = ui.phone ? 48 : 44;
    return {
      x: ui.width - l.margin - w - place * (w + 8),
      y: l.shape === "wide" ? 30 : 3,
      w,
      h: 44,
    };
  }
  function drawSettings(l: EntryLayout, place = 0) {
    if (!actions.settings) return;
    drawIconButton(
      ...([ui, "settings", "settings", "Settings"] as const),
      ...([corner(l, place), actions.settings] as const),
      { bare: true },
    );
  }
  function drawSignOut(l: EntryLayout) {
    const box = corner(l);
    drawIconButton(
      ui,
      "sign-out",
      "sign-out",
      "Sign out",
      box,
      actions.signOut,
      { bare: true },
    );
  }
  ui.paint();
  return {
    /** Shared with the 3D stage: one projection for both. */
    layout,
    invalidate: () => {
      if (read().kind === "world") grid?.hide();
      ui.invalidate();
    },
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
      grid?.dispose();
      ui.dispose();
    },
  };
}
