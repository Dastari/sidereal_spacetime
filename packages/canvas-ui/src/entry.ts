import { createAppearancePicker } from "./appearance-controls";
import type { CrewAppearance } from "@sidereal/render/crew/appearance";
import { crewSource, crewViewport, drawCrewPreview } from "./crew-preview";
import { drawInventoryIcon } from "./inventory";
import type { InventoryDefinition } from "@sidereal/content/inventory";
import { drawMasthead, drawReadout, drawStages } from "./glass-controls";
import { uiTheme } from "@sidereal/ui/theme";
import { createComponentGallery } from "./component-gallery";
import { contains, type Rect } from "./layout";
import { CanvasUI, palette } from "./toolkit";
import type { CharacterPreviewAppearance } from "@sidereal/render/character-preview";
export type CharacterEntry = {
  id: string;
  name: string;
  shipName: string;
  appearance: CharacterPreviewAppearance;
  health?: number;
  maxHealth?: number;
  equipment: readonly {
    name: string;
    slot: string;
    definition?: InventoryDefinition;
  }[];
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
    }
  | {
      kind: "character";
      character?: CharacterEntry;
      pending: boolean;
      error: string;
    }
  | { kind: "world" };
import type { CanvasServiceView } from "./ship-systems";
export type EntryActions = {
  readService?: () => CanvasServiceView | undefined;
  account?: () => void;
  signIn: () => void;
  signOut: () => void;
  development: () => void;
  enter: () => void;
  create: (name: string, draft: CrewAppearance) => void;
  previewDraft?: () => void;
  retry: () => void;
  retryPreview: () => void;
};
export type EntryPortrait = {
  canvas: HTMLCanvasElement;
  render: (time: number, reduced: boolean) => boolean;
  resize: (w: number, h: number) => void;
  needsRender: boolean;
  presentationStatus: string;
  focusFace?: (enabled: boolean) => void;
  rotate?: (delta: number) => void;
};
const phases: Record<string, string> = {
  connecting: "Connecting to server",
  ship: "Loading ship",
  environment: "Loading environment",
  crew: "Loading character",
  equipment: "Loading equipped items",
  finishing: "Rendering first frame",
};

/** Canvas-only sign-in/loading/character screens reuse the live gameplay painter. */
export function createCanvasEntryUI(
  canvas: HTMLCanvasElement,
  read: () => EntryState,
  actions: EntryActions,
  portrait: () => { view?: EntryPortrait; failed?: boolean },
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
  let detailsScroll = 0,
    detailsLimit = 0;
  const picker = createAppearancePicker("create");
  let draft: CrewAppearance = {};
  const resetDraft = () => {
    name = "";
    draft = {};
    picker.reset();
  };
  let detailRect: Rect | undefined;
  ui.scroll = (delta, x, y) => {
    if (actions.readService?.()?.scroll(delta, x, y)) {
      ui.invalidate();
      return;
    }
    if (gallery.scroll(delta)) return;
    if (detailRect && (x === undefined || contains(detailRect, x, y ?? 0))) {
      detailsScroll = Math.max(
        0,
        Math.min(detailsLimit, detailsScroll + delta),
      );
      ui.invalidate();
    }
  };
  const changeName = (value: string) => {
    name = value;
    ui.invalidate();
  };
  let name = "",
    background: HTMLImageElement | undefined;
  let portraitSize = "";
  let lastPreview: EntryPortrait | undefined;
  let currentActor = "";
  const image = new Image();
  image.onload = () => {
    background = image;
    ui.invalidate();
  };
  image.src = "/assets/ui/hangar-r001.webp";
  ui.modal = true;
  ui.keyboard = true;
  ui.escape = () => {
    if (gallery.isOpen()) {
      gallery.close();
      return;
    }
    actions.readService?.()?.close?.();
    ui.invalidate();
  };
  ui.draw = () => {
    if (gallery.draw()) return;
    const state = read();
    const w = ui.width,
      h = ui.height;
    if (
      state.kind === "sign-in" ||
      (state.kind === "character" && state.character)
    )
      resetDraft();
    if (state.kind === "world") return;
    const ctx = ui.ctx;
    ctx.fillStyle = "#02091b";
    ctx.fillRect(0, 0, w, h);
    if (background) {
      const scale = Math.max(w / background.width, h / background.height);
      ctx.drawImage(
        background,
        (w - background.width * scale) / 2,
        (h - background.height * scale) / 2,
        background.width * scale,
        background.height * scale,
      );
      // Preserve the hangar vista. Only the controls need a shadow behind them.
      const shade = ctx.createLinearGradient(0, 0, w, 0);
      shade.addColorStop(0, "#02091ba8");
      shade.addColorStop(0.52, "#02091b30");
      shade.addColorStop(
        1,
        state.kind === "character" ? "#02091b99" : "#02091b1a",
      );
      ctx.fillStyle = shade;
      ctx.fillRect(0, 0, w, h);
    }
    detailRect = undefined;
    const service = actions.readService?.();
    if (service) {
      service.draw(ui);
      return;
    }
    const narrow = w < 600;
    const short = h < 490;
    const margin = Math.min(88, Math.max(14, w * 0.055));
    const pad = narrow || short ? 16 : 24;
    const titleSize = short ? 32 : narrow ? 36 : 44;
    const signOut = (pending = false) =>
      ui.button(
        "sign-out",
        "Sign out",
        { x: w - margin - 88, y: short ? 10 : 20, w: 88, h: 34 },
        actions.signOut,
        { variant: "ghost", disabled: pending },
      );
    if (state.kind === "sign-in" || state.kind === "loading") {
      const login = state.kind === "sign-in";
      const development = login && state.development;
      const message = login
        ? "Continue with your Dastari account."
        : state.awaitingShip
          ? "Loading your character"
          : (phases[state.stage] ?? "Loading game");
      const height =
        (login ? (short ? 180 : 221) : short ? 168 : 202) +
        (state.error ? 56 : 0) +
        (development ? 46 : 0);
      const brand = short ? 34 : narrow ? 48 : 67;
      const wCard = Math.min(426, w - margin * 2);
      const r = {
        x: narrow ? (w - wCard) / 2 : margin,
        y: Math.max(brand + 28, (h - height + brand) * 0.46),
        w: wCard,
        h: Math.min(height, h - brand - 40),
      };
      const x = r.x + pad,
        inner = r.w - 2 * pad;
      drawMasthead(
        ui,
        r.x,
        r.y - brand - (short ? 12 : 22),
        Math.min(brand, r.w / 5.65),
        r.w,
      );
      ui.panel(r, true);
      if (!login) signOut();
      const header = login
        ? "Sign in"
        : state.error
          ? "Loading failed"
          : state.shipName || "Loading game";
      ui.text(header, x, r.y + pad, short ? 25 : 32, palette.text, inner);
      ui.text(
        message,
        x,
        r.y + pad + (short ? 34 : 46),
        narrow ? 15 : 17,
        palette.muted,
        inner,
      );
      let y = r.y + pad + (short ? 66 : 88);
      if (!login) {
        drawStages(
          ui,
          { x, y, w: inner, h: 7 },
          Object.keys(phases),
          state.awaitingShip ? "" : state.stage,
          !!state.error,
        );
        y += 21;
      }
      if (state.error) {
        const room = login ? (short ? 94 : 114) + (development ? 46 : 0) : 46;
        const error = {
          x,
          y,
          w: inner,
          h: Math.max(0, Math.min(50, r.y + r.h - pad - room - y)),
        };
        ui.scrollRegion(error, () =>
          ui.paragraph(state.error, error, 14, palette.red),
        );
        y += error.h + 6;
      }
      if (login) {
        ui.button(
          "sign-in",
          state.pending
            ? "Opening sign-in…"
            : state.ready
              ? "Sign in"
              : "Preparing sign-in…",
          { x, y, w: inner, h: short ? 38 : 46 },
          actions.signIn,
          {
            variant: "primary",
            disabled: !state.ready,
            pending: state.pending,
          },
        );
        y += short ? 49 : 61;
        ui.paragraph(
          "New here? You can register on the sign-in page.",
          { x, y, w: inner, h: 40 },
          13,
          palette.muted,
        );
        if (development)
          ui.button(
            "development",
            "Continue development character",
            { x, y: r.y + r.h - pad - 34, w: inner, h: 34 },
            actions.development,
            { variant: "ghost", disabled: state.pending },
          );
      } else if (state.error) {
        ui.button(
          "retry-loading",
          "Retry loading",
          { x, y: r.y + r.h - pad - 38, w: inner, h: 38 },
          actions.retry,
          { variant: "primary" },
        );
      } else if (!state.awaitingShip && phases[state.stage]) {
        ui.text(
          "Stage " +
            (Object.keys(phases).indexOf(state.stage) + 1) +
            " of " +
            Object.keys(phases).length,
          x,
          y,
          13,
          palette.blue,
          inner,
        );
      }
      canvas.setAttribute(
        "aria-description",
        state.kind + ". " + message + ". " + state.error,
      );
      return;
    }
    drawMasthead(
      ui,
      margin,
      short ? 10 : 18,
      Math.min(titleSize, (w - margin * 2 - 103) / 5.65),
      w - margin * 2 - 103,
    );
    signOut(state.pending);
    const actor = state.character;
    if (currentActor !== (actor?.id ?? "")) {
      currentActor = actor?.id ?? "";
      detailsScroll = 0;
    }
    const top = short ? 54 : 84;
    const maxHeight = h - top - (short ? 10 : 24);
    const fullHeight = actor
      ? Math.min(
          // Stacked portraits can use the taller viewport for the loadout.
          // Four suit parts fit above the action on a 390 × 844 display.
          narrow
            ? 720
            : Math.min(634, Math.max(512, 334 + 39 * actor.equipment.length)),
          maxHeight,
        )
      : Math.min(narrow ? 756 : 564, maxHeight);
    const frameWidth = Math.min(1000, w - 2 * margin);
    const r = {
      x: (w - frameWidth) / 2,
      y: top + (maxHeight - fullHeight) * 0.45,
      w: frameWidth,
      h: fullHeight,
    };
    const compact = narrow && h > w;
    const previewHeight = compact
      ? actor
        ? Math.max(90, Math.min(243, r.h * 0.38))
        : Math.max(90, Math.min(235, r.h - 357))
      : r.h;
    const area = {
      x: r.x,
      y: r.y,
      w: compact ? r.w : r.w * 0.48 - 10,
      h: previewHeight,
    };
    const profile = compact
      ? {
          x: r.x,
          y: r.y + previewHeight + 10,
          w: r.w,
          h: r.h - previewHeight - 10,
        }
      : { x: r.x + r.w * 0.48 + 10, y: r.y, w: r.w * 0.52 - 10, h: r.h };
    const drawPortrait = () => {
      const portraitState = portrait();
      const preview = portraitState.view;
      let failed =
        !!portraitState.failed || preview?.presentationStatus === "error";
      const box = crewViewport(area);
      if (preview && !failed) {
        try {
          const key = box.w + ":" + box.h;
          if (preview !== lastPreview || key !== portraitSize) {
            preview.resize(Math.round(box.w), Math.round(box.h));
            portraitSize = key;
            lastPreview = preview;
          }
          preview.focusFace?.(!actor && picker.closeUp);
          preview.render(performance.now() / 1000, true);
        } catch {
          failed = true;
        }
        if (preview.needsRender && !failed) ui.invalidate();
      }
      const status = drawCrewPreview(
        ui,
        area,
        crewSource(preview?.canvas, preview?.presentationStatus, failed),
        true,
      );
      if (status === "ready" && preview) {
        const rotate = preview.rotate;
        if (rotate) {
          const spin = (delta: number) => {
            rotate(delta);
            ui.invalidate();
          };
          ui.drag("entry-preview", "Rotate character", box, (dx) =>
            spin(dx * 0.018),
          );
          for (const side of [-1, 1]) {
            const left = side < 0;
            ui.button(
              left ? "preview-left" : "preview-right",
              left ? "‹" : "›",
              {
                x: left ? area.x + 5 : area.x + area.w - 43,
                y: area.y + area.h / 2 - 21,
                w: 38,
                h: 42,
              },
              () => spin((side * Math.PI) / 4),
              { variant: "ghost" },
            );
            ui.hits.at(-1)!.label =
              "Rotate character " + (left ? "left" : "right");
          }
        }
      } else if (status === "error") {
        const w = Math.min(140, area.w - 12);
        ui.button(
          "retry-preview",
          "Retry preview",
          { x: area.x + (area.w - w) / 2, y: area.y + area.h - 39, w, h: 34 },
          actions.retryPreview,
        );
      }
    };
    if (!actor) {
      ui.panel(profile, true);
      const tight = profile.h < 390;
      const gutter = tight ? 10 : profile.h < 490 ? 15 : pad;
      const x = profile.x + gutter,
        inner = profile.w - gutter * 2;
      const y = profile.y + gutter;
      const clean = name.trim();
      const create = () => {
        // Typing and Enter may both arrive before the next throttled repaint.
        const value = name.trim();
        if (!state.pending && value.length >= 2 && value.length <= 40)
          actions.create(value, draft);
      };
      const transferWidth = actions.account ? Math.min(116, inner * 0.36) : 0;
      const heading = tight ? 0 : inner < 310 ? 21 : 27;
      ui.text(
        tight ? "Character name" : "Create character",
        x,
        y + 3,
        tight ? 16 : heading,
        palette.text,
        inner - transferWidth - 5,
      );
      if (!tight) {
        ui.text("Character name", x, y + 46, 15, palette.blue, inner - 60);
        ui.text(
          clean.length + " / 40",
          x + inner - 50,
          y + 46,
          14,
          palette.muted,
          50,
        );
      }
      const input = {
        x,
        y: y + (tight ? 28 : 68),
        w: inner,
        h: tight ? 31 : 39,
      };
      ui.input(
        "character-name",
        "Character name",
        name,
        input,
        changeName,
        40,
        { disabled: state.pending, submit: create },
      );
      if (actions.account)
        ui.button(
          "character-transfer",
          "Transfer",
          {
            x: x + inner - transferWidth,
            y,
            w: transferWidth,
            h: tight ? 25 : 33,
          },
          actions.account,
          {
            variant: "ghost",
            disabled: state.pending,
            a11y: { label: "Character transfer" },
          },
        );
      const bottom = profile.y + profile.h - gutter;
      const actionHeight = tight ? 31 : 43;
      const actionY = bottom - actionHeight - (state.error ? 24 : 0);
      const gap = tight ? 6 : profile.h < 490 ? 12 : 22;
      const start = input.y + input.h + gap;
      detailRect = {
        x,
        y: start,
        w: inner,
        h: Math.max(1, actionY - start - Math.max(gap, 13)),
      };
      const pickerHeight = Math.max(173, detailRect.h);
      detailsLimit = pickerHeight - detailRect.h;
      detailsScroll = Math.min(detailsScroll, detailsLimit);
      ui.scrollRegion(detailRect, () => {
        picker.draw(
          ui,
          { x, y: start - detailsScroll, w: inner, h: pickerHeight },
          draft,
          (patch) => {
            draft = { ...draft, ...patch };
            actions.previewDraft?.();
            ui.invalidate();
          },
          state.pending,
        );
      });
      ui.button(
        "create-character",
        state.pending ? "Creating…" : "Create character",
        { x, y: actionY, w: inner, h: actionHeight },
        create,
        {
          variant: "primary",
          pending: state.pending,
          disabled: clean.length < 2 || clean.length > 40,
        },
      );
      if (state.error)
        ui.scrollRegion(profile, () =>
          ui.text(state.error, x, bottom - 17, 14, palette.red, inner),
        );
      drawPortrait();
    } else {
      drawPortrait();
      ui.panel(profile, true);
      const x = profile.x + pad,
        inner = profile.w - pad * 2;
      const bottom = profile.y + profile.h - pad;
      const actionHeight = short ? 36 : 46;
      const heading = short ? 41 : 58;
      ui.text(
        actor.name,
        x,
        profile.y + pad,
        short ? 25 : 35,
        palette.text,
        inner,
      );
      detailRect = {
        x,
        y: profile.y + pad + heading,
        w: inner,
        h: Math.max(
          1,
          profile.h -
            2 * pad -
            heading -
            actionHeight -
            (state.error ? 44 : 14),
        ),
      };
      const hasHealth =
        actor.health !== undefined &&
        actor.maxHealth !== undefined &&
        actor.maxHealth > 0;
      const row = short ? 32 : 39;
      detailsLimit = Math.max(
        0,
        38 +
          (hasHealth ? 52 : 0) +
          36 +
          Math.max(1, actor.equipment.length) * row -
          detailRect.h,
      );
      detailsScroll = Math.min(detailsScroll, detailsLimit);
      const width = inner - (detailsLimit ? 12 : 0);
      let y = detailRect.y - detailsScroll;
      ui.scrollRegion(detailRect, () => {
        drawReadout(
          ui,
          { x, y, w: width, h: 30 },
          "Ship",
          actor.shipName || "No ship assigned",
          palette.blue,
        );
        y += 38;
        if (hasHealth) {
          drawReadout(
            ui,
            { x, y, w: width, h: 28 },
            "Health",
            Math.round(actor.health!) + " / " + Math.round(actor.maxHealth!),
          );
          ui.bar(
            { x, y: y + 30, w: width, h: 9 },
            actor.health! / actor.maxHealth!,
            palette.red,
          );
          y += 52;
        }
        drawReadout(
          ui,
          { x, y, w: width, h: 30 },
          "Loadout",
          actor.equipment.length + " equipped",
          palette.blue,
        );
        y += 36;
        for (const [index, item] of actor.equipment.entries()) {
          ctx.fillStyle =
            index % 2 ? uiTheme.colors.input : uiTheme.colors.raised;
          ctx.fillRect(x, y, width, row - 3);
          ctx.fillStyle = palette.line;
          ctx.fillRect(x, y, 2, row - 3);
          const size = item.definition && width >= 180 ? row - 7 : 0;
          if (size && item.definition)
            drawInventoryIcon(
              ui,
              item.definition,
              {
                x: x + 6,
                y: y + 2,
                w: size,
                h: size,
              },
              actor.appearance,
            );
          drawReadout(
            ui,
            { x: x + 11 + size, y, w: width - 20 - size, h: row - 3 },
            item.slot
              .replaceAll("-", " ")
              .replace(/^./, (c) => c.toUpperCase()),
            item.name,
          );
          y += row;
        }
        if (!actor.equipment.length)
          ui.text("No items equipped.", x, y, 15, palette.muted, width);
      });
      if (detailsLimit) {
        ui.drag("scroll-loadout", "Scroll loadout", detailRect, (_, dy) => {
          detailsScroll = Math.max(
            0,
            Math.min(detailsLimit, detailsScroll - dy),
          );
          ui.invalidate();
        });
        const thumb = Math.max(
          10,
          (detailRect.h * detailRect.h) / (detailRect.h + detailsLimit),
        );
        ctx.fillStyle = palette.line;
        ctx.fillRect(x + inner - 4, detailRect.y, 2, detailRect.h);
        ctx.fillStyle = palette.blue;
        ctx.fillRect(
          x + inner - 5,
          detailRect.y +
            ((detailRect.h - thumb) * detailsScroll) / detailsLimit,
          4,
          thumb,
        );
      }
      if (state.error)
        ui.text(
          state.error,
          x,
          bottom - actionHeight - 26,
          14,
          palette.red,
          inner,
        );
      ui.button(
        "enter-world",
        state.pending ? "Entering…" : "Enter world",
        { x, y: bottom - actionHeight, w: inner, h: actionHeight },
        actions.enter,
        { pending: state.pending, variant: "primary" },
      );
    }
    canvas.setAttribute(
      "aria-description",
      actor
        ? actor.name +
            ". " +
            actor.shipName +
            ". " +
            actor.equipment.length +
            " equipped items. Enter world is an explicit action."
        : "Create a character. Choose a name between 2 and 40 characters.",
    );
  };
  ui.paint();
  return {
    invalidate: () => ui.invalidate(),
    getDraft: () => draft,
    snapshot: () => ({
      state: read().kind,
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
