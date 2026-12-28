import { drawWaitingLine } from "../waiting-line";
import type { EntryLayout } from "../entry-layout";
import type { EntryActions, EntryState, CharacterEntry } from "../entry";
import type { Rect } from "../layout";
import { palette, type CanvasUI } from "../toolkit";
import { room } from "../kit/phone/frame";
import { drawButton, drawIconButton } from "../kit/display/button";
import { drawPlate } from "../kit/display/hud";
import { drawCrewSlot } from "../kit/display/composed";
import type { GridNavigation } from "../toolkit";
import type { GlassMediaSource } from "../glass-media";
import { drawText } from "../kit/display/text";
import { drawMeterBar } from "../kit/charts/meters";
import { scrollView, scrollState, local } from "../kit/overlays/parts";
import { rect } from "./play";
export function entryBoxes(a: Rect) {
  const tall = a.h > a.w,
    b = a.y + a.h;
  const bar = rect(a.x, b - (tall ? 116 : 56), a.w, tall ? 116 : 56);
  const w = tall ? a.w : Math.min(248, a.w * 0.31);
  const list = rect(
    a.x,
    tall ? bar.y - Math.min(a.h * 0.33, 260) - 12 : a.y + 64,
    w,
    0,
  );
  list.h = bar.y - list.y - 12;
  const stage = tall
    ? rect(a.x, a.y + 58, a.w, list.y - a.y - 68)
    : rect(a.x + w + 10, a.y + 50, a.w - w - 10, bar.y - a.y - 60);
  return { bar, list, stage, tall };
}
export function entrySpace(ui: CanvasUI, l: EntryLayout, state: EntryState) {
  const a = room(ui),
    { bar, list, stage, tall } = entryBoxes(a);
  l.brand = { x: a.x, y: a.y + 6, size: 26, w: Math.min(a.w - 160, 216) };
  l.margin = a.x;
  if (state.kind === "character") {
    l.left = list;
    l.bar = bar;
    l.free = stage;
    l.right = rect(a.x + a.w, stage.y, 0, stage.h);
    if (tall) l.region = { x: 0, y: 0, w: ui.width, h: list.y + 6 };
  } else if (state.kind === "loading") {
    const h = tall ? 158 : 98;
    l.free = rect(a.x, a.y + (tall ? 56 : 8), a.w, a.h - h - (tall ? 66 : 12));
    l.bar = rect(a.x, a.y + a.h - h, a.w, h);
    l.region.h = l.bar.y + 20;
  }
}
export function accountPage(
  ui: CanvasUI,
  s: Extract<EntryState, { kind: "waiting" | "sign-in" }>,
  actions: EntryActions,
) {
  const a = room(ui),
    w = Math.min(a.w, 408),
    x = a.x + (a.w - w) / 2,
    b = a.y + a.h;
  if (s.kind === "waiting") {
    const h = Math.min(224, a.h - 44);
    return drawWaitingLine(ui, rect(x, b - h, w, h), s);
  }
  const title = "Sign in",
    note = s.error || "Continue with your Dastari account.";
  const reserved = s.development ? 130 : 66;
  const top = Math.max(a.y + 54, b - reserved - 142),
    h = b - reserved - top;
  ui.canvas.setAttribute("aria-description", title + ". " + note);
  drawPlate(ui, rect(x, top, w, h), { passive: true, opacity: 0.96 });
  drawText(ui, title, x + 16, top + 10, { size: 23, width: w - 32 });
  scrollView(
    ui,
    "login-note",
    rect(x + 14, top + 42, w - 28, h - 50),
    local(ui, "login-note", scrollState),
    (r) => {
      const text =
        note + (!s.error ? " Register on the sign-in page if you’re new." : "");
      const n = ui.wrap(text, r.w, 16, "body").length * 23;
      ui.paragraph(
        text,
        { ...r, h: n },
        16,
        s.error ? palette.red : palette.text,
      );
      return n;
    },
  );
  drawButton(
    ui,
    "sign-in",
    s.pending ? "Opening sign-in" : s.ready ? "Sign in" : "Preparing sign-in",
    rect(x, b - reserved + 10, w, 54),
    actions.signIn,
    {
      pending: s.pending || !s.ready,
      disabled: s.pending || !s.ready,
      variant: "primary",
      icon: "key",
      fontSize: 19,
    },
  );
  if (s.development)
    drawButton(
      ui,
      "development",
      "Development character",
      rect(x, b - 54, w, 54),
      actions.development,
      { disabled: s.pending, fontSize: 17 },
    );
}
export function loadingPage(
  ui: CanvasUI,
  s: Extract<EntryState, { kind: "loading" }>,
  actions: EntryActions,
  back: () => void,
) {
  const a = room(ui),
    b = a.y + a.h,
    row = a.w > a.h;
  const now = actions.progress?.() ?? { fraction: 0, label: "Loading game" },
    retry = !!s.error || now.stuck;
  const label = s.error
    ? "Loading stopped"
    : s.reconnecting
      ? "Reconnecting"
      : s.destination
        ? `Loading ${s.destination}`
        : now.label;
  const tools = retry ? 240 : 126,
    w = row ? a.w - tools - 10 : Math.min(a.w, 570),
    x = row ? a.x : a.x + (a.w - w) / 2,
    y = b - (row ? 92 : 158);
  drawPlate(ui, rect(x, y, w, 92), { passive: true, opacity: 0.96 });
  drawText(ui, label, x + 14, y + 10, { size: 18, width: w - 92 });
  drawText(ui, Math.round(now.fraction * 100) + "%", x + w - 12, y + 10, {
    size: 18,
    align: "right",
    color: palette.blue,
  });
  drawMeterBar(
    ui,
    rect(x + 14, y + 38, w - 28, 8),
    now.fraction,
    palette.blue,
    { segments: 20 },
  );
  const text = s.error || now.detail || "";
  if (text)
    scrollView(
      ui,
      "load-note",
      rect(x + 14, y + 51, w - 28, 36),
      local(ui, "load-note", scrollState),
      (r) => {
        const h = ui.wrap(text, r.w, 14, "body").length * 20;
        ui.paragraph(
          text,
          { ...r, h },
          14,
          s.error ? palette.red : palette.text,
        );
        return h;
      },
    );
  const area = row ? tools : w,
    bw = retry ? (area - 10) / 2 : area,
    bx = row ? x + w + 10 : x,
    by = row ? y + 19 : b - 54;
  drawButton(
    ui,
    s.cancellable ? "cancel-loading" : "sign-out",
    s.cancellable ? "Back" : "Sign out",
    rect(bx, by, bw, 54),
    s.cancellable ? back : actions.signOut,
    { icon: "arrow-left", fontSize: 17 },
  );
  if (retry)
    drawButton(
      ui,
      "retry-loading",
      "Try again",
      rect(bx + bw + 10, by, bw, 54),
      actions.retry,
      { variant: "primary", fontSize: 17 },
    );
  ui.canvas.setAttribute("aria-description", label + ". " + text);
}
export function readyToPlay(
  state: Extract<EntryState, { kind: "character" }>,
  id: string | undefined,
  waiting: boolean,
) {
  return (
    !!id &&
    state.activeId === id &&
    !state.busy &&
    !waiting &&
    state.characters.some((c) => c.id === id)
  );
}
export function rosterPage(
  ui: CanvasUI,
  state: Extract<EntryState, { kind: "character" }>,
  p: {
    id?: string;
    slots: GridNavigation;
    portrait: (id: string) => GlassMediaSource | undefined;
    choose: (id: string) => void;
    play: () => void;
    create: () => void;
    edit: () => void;
    signOut: () => void;
    details: (c: CharacterEntry, box: Rect) => void;
    waiting: boolean;
    quality?: string;
  },
) {
  const a = room(ui),
    { bar, list, tall } = entryBoxes(a),
    right = a.x + a.w;
  const nav = local(ui, "roster", () => ({
    details: false,
    scroll: scrollState(),
  }));
  const c = state.characters.find((c) => c.id === p.id),
    ready = readyToPlay(state, p.id, p.waiting);
  drawIconButton(
    ui,
    "sign-out",
    "sign-out",
    "Sign out",
    rect(right - 48, a.y, 48),
    p.signOut,
    { disabled: !!state.busy },
  );
  if (c)
    drawButton(
      ui,
      "roster-info",
      nav.details ? "Crew" : "Details",
      rect(right - 148, a.y, 92, 48),
      () => {
        nav.details = !nav.details;
        ui.invalidate();
      },
      { fontSize: 16 },
    );
  const message = state.error || p.quality;
  if (message) list.h -= 28;
  if (c && nav.details) p.details(c, list);
  else
    scrollView(ui, "roster-choices", list, nav.scroll, (r) => {
      state.characters.forEach((actor, i) => {
        const at = rect(r.x, r.y + i * 76, r.w, 66);
        drawCrewSlot(
          ui,
          "slot-" + actor.id,
          at,
          {
            number: i + 1,
            name: actor.name,
            role: actor.location || actor.shipName,
            portrait: p.portrait(actor.id),
            disabled: state.busy === "enter" || state.busy === "create",
          },
          actor.id === p.id,
          () => p.choose(actor.id),
          { grid: p.slots },
        );
      });
      return state.characters.length * 76;
    });
  const w = tall ? (bar.w - 10) / 2 : (bar.w - 20) / 3,
    y = bar.y + bar.h - 52;
  if (message)
    drawText(ui, message, list.x, list.y + list.h + 4, {
      size: 15,
      color: state.error ? palette.red : palette.muted,
      width: list.w,
    });
  drawButton(
    ui,
    "new-character",
    "New character",
    rect(bar.x, y, w, 52),
    p.create,
    {
      disabled: state.characters.length >= state.limit || !!state.busy,
      fontSize: 16,
    },
  );
  drawButton(
    ui,
    "customize",
    "Change look",
    rect(bar.x + w + 10, y, w, 52),
    p.edit,
    { disabled: !ready, fontSize: 16 },
  );
  drawButton(
    ui,
    "enter-world",
    "Play",
    tall ? rect(bar.x, bar.y, bar.w, 54) : rect(right - w, y, w, 52),
    p.play,
    {
      variant: "primary",
      pending: p.waiting,
      disabled: !ready,
      icon: "play",
      fontSize: 19,
    },
  );
}
// Keep the same editor, character projection and name validation as desktop.
// Editor bounds reserve space for the browser edges and the action rows.
export function editorSpace(ui: CanvasUI, l: EntryLayout) {
  const a = room(ui),
    b = a.y + a.h;
  l.margin = a.x;
  l.brand = { x: a.x, y: a.y + 8, size: 24, w: 150 };
  if (l.shape === "tall") {
    l.bar = rect(0, b - 136, ui.width, 136);
    const stageH = Math.max(154, Math.round(a.h * 0.34));
    l.free = rect(a.x, a.y + 52, a.w, stageH);
    l.region = rect(0, 0, ui.width, l.free.y + stageH + 10);
    const top = l.free.y + stageH + 8;
    l.left = l.right = rect(a.x, top, a.w, l.bar.y - top - 10);
  } else {
    l.bar = rect(0, b - 52, ui.width, 52);
    const top = a.y + 42,
      h = l.bar.y - top - 8;
    const left = Math.min(288, Math.round(a.w * 0.345)),
      right = Math.min(242, Math.round(a.w * 0.3));
    l.left = rect(a.x, top, left, h);
    l.right = rect(a.x + a.w - right, top, right, h);
    l.free = rect(l.left.x + left, top, l.right.x - l.left.x - left, h);
  }
}

/** Keep the character in view beside the story when held across. The whole
 * safe width belongs to the list of choices and to the final review. */
export function storySpace(ui: CanvasUI, l: EntryLayout, preview: boolean) {
  const a = room(ui),
    side = a.w > a.h;
  const h = Math.max(0, a.h - 124);
  const area = rect(a.x, a.y + 58, a.w, h);
  l.brand.y = a.y;
  l.bar = rect(a.x, a.y + a.h - 56, a.w, 56);
  l.free = preview
    ? side
      ? rect(area.x, area.y, Math.floor(a.w * 0.34), h)
      : rect(area.x, area.y, a.w, Math.floor(h * 0.34))
    : area;
  const offset = preview ? (side ? l.free.w : l.free.h) + 8 : 0;
  l.left = l.right = side
    ? rect(area.x + offset, area.y, area.w - offset, h)
    : rect(area.x, area.y + offset, a.w, h - offset);
  l.region = rect(0, 0, ui.width, preview && !side ? l.left.y : ui.height);
}
export function typingName(ui: CanvasUI) {
  if (ui.focus !== "character-name") return;
  ui.wake(120);
  const vv = globalThis.visualViewport;
  if (!vv || vv.height >= ui.height * ui.scale - 48) return;
  const a = room(
    ui,
    rect(0, vv.offsetTop / ui.scale, ui.width, vv.height / ui.scale),
  );
  return rect(a.x, a.y, a.w, 48);
}
