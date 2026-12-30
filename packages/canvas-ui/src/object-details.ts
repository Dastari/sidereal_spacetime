import {
  drawLockPanel,
  lockPanelHeight,
  type AccessInspection,
} from "./lock-panel";
import { helmStripRect } from "./helm-strip";
import { downloads } from "@sidereal/render/asset-downloads";
import type { TargetVitals } from "./target-reticle";
import { drawItemActions } from "./item-actions";
import { drawGroupPicker, drawGroupMode, type GroupMode } from "./fire-control";
import { drawMeter } from "./kit/charts/meters";
import { drawFactList, type Fact } from "./kit/data/facts";
import { drawButton, type KitButtonOptions } from "./kit/display/button";
import { drawCallout, drawSurface } from "./kit/display/card";
import type { KitIcon } from "./kit/display/icon";
import { drawImage } from "./kit/display/media";
import { createDockingPanel } from "./docking-panel";
import {
  cardActions,
  drawTargetCard,
  fitTargetCard,
  targetCard,
  type AimedTargetPart,
} from "./target-card";
import {
  drawTargetKind,
  drawTargetNote,
  drawTargetReadings,
  readingsRevision,
  type TargetActions,
  type TargetView,
} from "./target-window";
import {
  alpha,
  chamfer,
  clampLines,
  drawSeparator,
  drawText,
  nameText,
  textWidth,
} from "./kit/display/text";
import { drawActionRows, type ActionTipRow } from "./kit/overlays/action-tip";
import {
  measureHeight,
  scrollState,
  scrollView,
  type ScrollState,
} from "./kit/overlays/parts";
import { CanvasUI, palette } from "./toolkit";
import { WIDE_ROOM } from "./input/touch-controls";
import { around, WindowStack } from "./windows";
import type { Rect } from "./layout";

export interface ObjectPlacementState {
  crate?: boolean;
  pending: boolean;
  snap: boolean;
  wall: boolean;
  issue: string;
  error: string;
}
interface Control {
  id: string;
  label: string;
  enabled: boolean;
  options?: KitButtonOptions;
}
/** The controls of a held object, by row. After a refusal only the ways out are left. */
export function placementActionRows(
  state: ObjectPlacementState,
  touch = false,
): Control[][] {
  const enabled = !state.pending;
  const hint = (key: string) => (touch ? undefined : { key });
  const cancel: Control = {
    id: "placement-cancel",
    label: "Cancel",
    enabled,
    options: { hint: hint("Escape") },
  };
  if (state.error)
    return [
      [
        {
          id: "placement-retry",
          label: "Try again",
          enabled,
          options: { variant: "primary" },
        },
        { id: "placement-reset", label: "Start over", enabled },
      ],
      [cancel],
    ];
  const rows: Control[][] = [];
  if (!state.wall)
    rows.push([
      {
        id: "placement-left",
        label: "Turn left",
        enabled,
        options: {
          icon: "rotate-ccw",
          hint: state.crate ? hint("Q") : undefined,
        },
      },
      {
        id: "placement-right",
        label: "Turn right",
        enabled,
        options: { icon: "rotate-cw", hint: hint(state.crate ? "E" : "R") },
      },
    ]);
  if (!state.crate)
    rows.push([
      {
        id: "placement-snap",
        label: `Snap to grid: ${state.snap ? "on" : "off"}`,
        enabled,
        options: {
          selected: state.snap,
          icon: state.snap ? "check" : undefined,
          a11y: { role: "toggle", checked: state.snap },
        },
      },
    ]);
  rows.push([
    {
      id: "placement-place",
      label: state.pending ? "Placing" : "Place",
      enabled: enabled && !state.issue,
      options: { variant: "primary", pending: state.pending },
    },
    cancel,
  ]);
  return rows;
}
export interface ObjectDetailsState {
  access?: AccessInspection;
  fireGroup?: number;
  groupMode?: GroupMode;
  barrelMode?: "rotating" | "salvo";
  /** Barrels of the gun, and the time between two rounds. */
  barrels?: { count: number; periodS: number };
  canChangeMode?: boolean;
  placement?: ObjectPlacementState;
  placementId: string;
  name: string;
  image?: string;
  /** Measured bounds (metres) drawn as a schematic when there is no rendered image. */
  schematic?: { widthM: number; depthM: number; heightM: number };
  category: string;
  /** Its sign, and its class and side in a few words, for the card in flight. */
  brief?: { readonly icon: KitIcon; readonly line: string };
  /** A sentence or two about it, under what it is. */
  about?: string;
  stats: readonly {
    label: string;
    value: string;
    meter?: number;
    /** Not known yet: listed together instead of taking a row each. */
    unknown?: boolean;
  }[];
  relativePosition?: { x: number; y: number };
  /** World position of a space contact, for its on-screen reticle. */
  position?: { x: number; y: number };
  vitals?: TargetVitals;
  distance?: number;
  reachable?: boolean;
  status?: string;
  /** Compact text-only inspection with a contextual footer in place of a model preview. */
  summary?: string;
  /** Something in space: its numbers, its state and its actions come from `target` of the
   * actions while the window is open. */
  target?: boolean;
  /** Many things at once have no picture, as an asteroid field. */
  noPicture?: boolean;
  /** Commands of the thing itself. The window shows the rows of its tooltip, made from these. */
  actions: readonly {
    id: string;
    label: string;
    object?: string;
    detail?: string;
    spoken?: string;
    enabled: boolean;
    /** Done over the ship's network, from a console or the helm. */
    remote?: boolean;
    /** Why not, where it is not the distance. */
    why?: string;
  }[];
}
export interface ObjectDetailsActions {
  preview?(
    placementId: string,
    refresh: () => void,
  ): HTMLCanvasElement | undefined;
  /** Shows the thing itself behind this part of the window, in CSS pixels, of which `seen` is
   * not scrolled away. False: it cannot be shown now. */
  live?(placementId: string, at: Rect, seen: Rect): boolean;
  /** Whether it could be shown now. */
  sees?(placementId: string): boolean;
  fireMode?: (placement: string, mode: "rotating" | "salvo") => void;
  setGroupMode?: (placement: string, group: number, mode: GroupMode) => void;
  assignGroup?: (placement: string, group: number) => void;
  inspect?(): void;
  /** A row of the tooltip, pressed in the window. */
  choose?(rowId: string): void;
  action(actionId: string): void;
  close(): void;
}
export function objectActionEnabled(
  state: ObjectDetailsState,
  actionId: string,
  pending = false,
) {
  return (
    !pending &&
    state.reachable !== false &&
    state.actions.some((action) => action.id === actionId && action.enabled)
  );
}
export function drawObjectActions(
  ui: CanvasUI,
  state: ObjectDetailsState,
  anchor: { x: number; y: number },
  pending: boolean,
  actions: ObjectDetailsActions,
) {
  drawItemActions(ui, {
    id: "object-context-surface",
    title: state.name,
    anchor: { x: anchor.x / ui.scale, y: anchor.y / ui.scale, w: 0, h: 0 },
    close: actions.close,
    pending,
    entries: [
      ...state.actions.map((entry) => ({
        id: "object-context-" + entry.id,
        label: entry.label,
        object: entry.object,
        detail: entry.detail,
        spoken: entry.spoken,
        disabled: !objectActionEnabled(state, entry.id),
        danger: entry.id === "furnishing-delete",
        action: () => actions.action(entry.id),
      })),
      {
        id: "object-context-inspect",
        label: "Inspect",
        object: state.name,
        action: () => actions.inspect?.(),
      },
    ],
    keepSelection: true,
  });
}

const isMeter = (row: ObjectDetailsState["stats"][number]) =>
  row.meter !== undefined && !row.unknown;
const metres = ({
  widthM,
  depthM,
  heightM,
}: NonNullable<ObjectDetailsState["schematic"]>) =>
  `${widthM.toFixed(2)} × ${depthM.toFixed(2)} × ${heightM.toFixed(2)} m`;
/** Head of the window and the space under the last row. */
/** The card in flight: a part of its own. */
const CARD = "target-card";
const TOP = 52,
  PAD = 14;

/** One nonmodal canvas window. All displayed state and actions come from the caller. */
export function createObjectDetailsUI(
  ui: CanvasUI,
  actions: ObjectDetailsActions,
  /** For things in space. */
  target: () => TargetActions | undefined = () => undefined,
) {
  /** The window of a target opens under the strip of the ship. */
  const targetTop = () => {
    const strip = helmStripRect(ui.width, ui.pointerType === "touch");
    return strip.y + strip.h + 8;
  };
  const stack = new WindowStack(ui),
    images = new Map<string, HTMLImageElement>(),
    failedImages = new Set<string>();
  let selectedId = "",
    dismissedId = "",
    current: ObjectDetailsState | undefined,
    pending = false,
    rows: readonly ActionTipRow[] = [],
    disposed = false,
    /** The window is measured, not painted. */
    measuring = false,
    view: TargetView | undefined,
    /** Where the numbers of a target stand, and what they say. */
    numbers: { at: Rect; shown: string; read: number } | undefined,
    seen: Rect | undefined,
    /** The thing itself stands in the picture. */
    inSight = false,
    scroll: ScrollState = scrollState(),
    /** Of the buttons, where they stand beside the facts. */
    side: ScrollState = scrollState(),
    sideX = Infinity;
  /** Where the card of a target stands while the window is folded. */
  let card: Rect | undefined, cardNote: string | undefined;
  /** Folds the window back into the card, where there may be one. */
  let fold: (() => void) | undefined;
  const docking = createDockingPanel();
  /** The berths were listed in the last picture. */
  let listed = false;
  const invalidate = () => ui.invalidate();
  const measure = (width: number, draw: (r: Rect) => number) => {
    measuring = true;
    try {
      return measureHeight(ui, width, draw);
    } finally {
      measuring = false;
    }
  };
  function close() {
    if (current?.placement?.pending) return;
    dismissedId = selectedId;
    stack.close("object-details");
    card = undefined;
    if (current?.access) current.access.choose("Dismiss");
    else actions.close();
    invalidate();
  }
  function bitmap(url: string) {
    let image = images.get(url);
    if (!image) {
      image = new Image();
      image.decoding = "async";
      image.onload = invalidate;
      image.onerror = () => {
        failedImages.add(url);
        invalidate();
      };
      image.src = downloads.address(url);
      images.set(url, image);
    }
    return image.complete && image.naturalWidth ? image : undefined;
  }
  /** A hole in the window, with the thing itself behind it. */
  function drawLive(r: Rect, state: ObjectDetailsState) {
    if (!state.target || measuring || !actions.live) return false;
    inSight = false;
    const css = (box: Rect) => ({
      x: box.x * ui.scale,
      y: box.y * ui.scale,
      w: box.w * ui.scale,
      h: box.h * ui.scale,
    });
    if (!actions.live(state.placementId, css(r), css(seen ?? r))) return false;
    inSight = true;
    const c = ui.ctx;
    c.save();
    chamfer(ui, r, 8);
    c.save();
    c.clip();
    c.clearRect(r.x, r.y, r.w, r.h);
    c.restore();
    c.strokeStyle = palette.line;
    c.lineWidth = 1;
    c.stroke();
    c.restore();
    return true;
  }
  function drawPicture(r: Rect, state: ObjectDetailsState) {
    if (measuring || drawLive(r, state)) return;
    if (seen && (r.y + r.h <= seen.y || r.y >= seen.y + seen.h)) return;
    const id = "object-details-image";
    const refresh = () => ui.repaint(id, 0, r);
    const preview = actions.preview?.(state.placementId, refresh);
    if (preview) {
      // The portrait has transparent margins. Leave the bevel outside
      // the repaint, using the spare space on the letterboxed axis.
      const wide = r.w / r.h > preview.width / preview.height;
      const dx = wide ? 8 : 2,
        dy = wide ? 2 : 8;
      const y = Math.max(r.y + dy, seen?.y ?? r.y);
      const bottom = Math.min(
        r.y + r.h - dy,
        seen ? seen.y + seen.h : Infinity,
      );
      if (bottom <= y) return;
      ui.piece(
        id,
        () => {
          drawImage(ui, id, r, {
            image: actions.preview?.(state.placementId, refresh) ?? preview,
            alt: state.name,
          });
        },
        { x: r.x + dx, y, w: r.w - 2 * dx, h: bottom - y },
      );
      return;
    }
    const image = state.image ? bitmap(state.image) : undefined;
    const failed = !state.image || failedImages.has(state.image);
    if (!image && failed && state.schematic) {
      drawSurface(ui, r, { kind: "inset" });
      drawSchematic(ui, r, state.schematic);
      return;
    }
    drawImage(ui, "object-details-image", r, {
      image,
      status: image ? "ready" : failed ? "empty" : "pending",
      alt: state.name,
      statusLabel: !failed
        ? undefined
        : state.target
          ? "Too far away to see"
          : "No picture",
    });
  }
  /** What it is, how far away, and what state it is in. */
  function drawFacts(
    r: Rect,
    state: ObjectDetailsState,
    picture: "large" | "small" | "none",
  ) {
    let y = r.y;
    const away =
      state.distance !== undefined && Number.isFinite(state.distance)
        ? `${Math.max(0, state.distance).toFixed(1)} m away`
        : "";
    // A contact's state sits with its missing readings instead.
    const status =
      state.status && state.status !== state.category && !state.summary
        ? state.status
        : "";
    const identity = (box: Rect) => {
      const side = away && box.w >= 220 ? textWidth(ui, away, 14) + 12 : 0;
      let at = box.y;
      const line = (text: string, color: string, lines = 1) => {
        for (const row of clampLines(ui, text, box.w - side, lines, 15).lines) {
          drawText(ui, row, box.x, at, { size: 15, color });
          at += 20;
        }
      };
      if (state.target) at += drawTargetKind(ui, box, state.category, view);
      else line(state.category, palette.blue, 2);
      if (side)
        drawText(ui, away, box.x + box.w, box.y, {
          size: 14,
          color: palette.muted,
          align: "right",
        });
      else if (away) line(away, palette.muted);
      const words = (text: string, color: string, lines: number) => {
        for (const row of clampLines(ui, text, box.w, lines, 14).lines) {
          drawText(ui, row, box.x, at, { size: 14, face: "body", color });
          at += 19;
        }
      };
      if (state.about) {
        words(state.about, palette.text, 4);
        if (status) at += 4;
      }
      if (status) words(status, palette.muted, 2);
      return at - box.y;
    };
    if (
      picture === "none" ||
      (state.summary && !state.target) ||
      state.noPicture
    )
      y += identity({ ...r, y }) + 6;
    else if (picture === "small") {
      // A low window keeps the picture small, beside the words.
      const w = 104,
        h = 72;
      drawPicture({ x: r.x, y, w, h }, state);
      y +=
        Math.max(
          h,
          identity({ x: r.x + w + 12, y: y + 2, w: r.w - w - 12, h }),
        ) + 10;
    } else {
      drawPicture({ x: r.x, y, w: r.w, h: 150 }, state);
      y += 162;
      y += identity({ ...r, y }) + 6;
    }
    if (picture === "none" && !measuring)
      inSight = !!actions.sees?.(state.placementId);
    if (state.target && target()) {
      const readings = target()!.readings(),
        at = { ...r, y };
      if (readings.length) y += drawTargetReadings(ui, at, readings) + 6;
      if (!measuring)
        numbers = {
          at: { ...at, h: y - at.y },
          shown: readingsRevision(readings),
          read: performance.now(),
        };
    }
    for (const row of state.stats.filter(isMeter))
      y +=
        drawMeter(
          ui,
          { x: r.x, y, w: r.w, h: 28 },
          {
            label: row.label,
            value: row.meter,
            max: 1,
            valueText: row.value,
            warnAt: 0.45,
            dangerAt: 0.2,
            direction: "low-bad",
          },
        ) + 10;
    const facts: Fact[] = state.stats.filter(
      (row) => !isMeter(row) && !row.unknown,
    );
    if (state.schematic)
      facts.push({ label: "Size", value: metres(state.schematic) });
    if (facts.length) y += drawFactList(ui, { ...r, y }, facts);
    if (state.summary) {
      const unknown = state.stats.filter((row) => row.unknown);
      y +=
        drawCallout(
          ui,
          "object-details-scan",
          { x: r.x, y: y + 10, w: r.w, h: 0 },
          {
            title: state.status ?? "Contact",
            icon: unknown.length ? "lock" : "signal",
            detail: [
              state.summary,
              unknown.length
                ? `Not known yet: ${unknown.map((row) => row.label.toLowerCase()).join(", ")}.`
                : "",
            ]
              .filter(Boolean)
              .join(" "),
          },
        ) + 10;
    }
    if (state.target) {
      if (view?.note || view?.error) y += 8;
      y += drawTargetNote(ui, { ...r, y }, view);
    }
    return y - r.y + 4;
  }
  function drawControls(
    x: number,
    y: number,
    w: number,
    rows: readonly (readonly Control[])[],
    run: (id: string) => void,
  ) {
    const h = ui.pointerType === "touch" ? 44 : 34;
    for (const row of rows) {
      const each = (w - (row.length - 1) * 8) / row.length;
      row.forEach((control, i) =>
        drawButton(
          ui,
          "object-action-" + control.id,
          nameText(control.label),
          { x: x + i * (each + 8), y, w: each, h },
          () => run(control.id),
          {
            fontSize: 15,
            ...control.options,
            a11y: { label: control.label, ...control.options?.a11y },
            disabled: !control.enabled,
          },
        ),
      );
      y += h + 8;
    }
    return rows.length * (h + 8) - 8;
  }
  function drawPlacement(r: Rect, placement: ObjectPlacementState) {
    const touch = ui.pointerType === "touch";
    const message = (placement.error || placement.issue).replace(
      /^(SenderError|Error):\s*/,
      "",
    );
    let y = r.y;
    if (message)
      y += drawCallout(ui, "object-placement", r, {
        tone: placement.error ? "danger" : "warning",
        title: placement.error ? "Not placed" : "It does not fit here",
        detail: message,
      });
    else {
      const help = placement.wall
        ? "Drag it onto a wall and let go."
        : touch
          ? "Drag it where you want it, then press Place."
          : "Drag it where you want it.";
      for (const line of clampLines(ui, help, r.w, 2, 14).lines) {
        drawText(ui, line, r.x, y, {
          size: 14,
          face: "body",
          color: palette.muted,
        });
        y += 20;
      }
    }
    y += 12;
    y += drawControls(
      r.x,
      y,
      r.w,
      placementActionRows(placement, touch),
      (id) => {
        const latest = current?.placement;
        if (
          latest &&
          placementActionRows(latest)
            .flat()
            .some((a) => a.id === id && a.enabled)
        )
          actions.action(id);
      },
    );
    return y - r.y;
  }
  function drawGun(r: Rect, state: ObjectDetailsState) {
    const h = ui.pointerType === "touch" ? 44 : 34;
    let y = r.y;
    const heading = (label: string) => {
      drawText(ui, label, r.x, y, { size: 14, color: palette.muted });
      y += 21;
    };
    heading("Fire group");
    drawGroupPicker(ui, { x: r.x, y, w: r.w, h }, state.fireGroup!, (n) => {
      if (current?.placementId === state.placementId && current.fireGroup)
        actions.assignGroup?.(state.placementId, n);
    });
    y += h;
    const group = state.fireGroup;
    if (group && state.groupMode && actions.setGroupMode) {
      y += 12;
      heading("Group " + group + " firing mode");
      drawGroupMode(
        ui,
        { x: r.x, y, w: r.w, h },
        group,
        state.groupMode,
        (mode) => {
          if (
            current?.placementId === state.placementId &&
            current.fireGroup === group &&
            current.groupMode !== mode
          )
            actions.setGroupMode?.(state.placementId, group, mode);
        },
      );
      y += h;
    }
    if (!state.barrelMode) return y - r.y;
    y += 12;
    heading("Barrels");
    const { count, periodS } = state.barrels ?? { count: 3, periodS: 0.75 };
    const w = (r.w - 8) / 2;
    (["rotating", "salvo"] as const).forEach((mode, i) => {
      const modeLabel = i ? `Salvo ×${count}` : "Rotating";
      drawButton(
        ui,
        "fire-mode-" + mode,
        nameText(modeLabel),
        { x: r.x + (w + 8) * i, y, w, h },
        () => {
          if (
            current?.placementId === state.placementId &&
            current.canChangeMode &&
            current.barrelMode !== mode
          )
            actions.fireMode?.(state.placementId, mode);
        },
        {
          fontSize: 15,
          selected: state.barrelMode === mode,
          disabled: !state.canChangeMode,
          reason: state.canChangeMode
            ? undefined
            : "Take the helm to change this",
          a11y: {
            label: modeLabel,
            description: i
              ? `${count} rounds every ${+(count * periodS).toFixed(2)} s`
              : `One round every ${periodS} s`,
          },
        },
      );
    });
    return y + h - r.y;
  }
  function drawFooter(
    r: Rect,
    state: ObjectDetailsState,
    busy: boolean,
    touchRow = 44,
  ) {
    if (state.placement) return drawPlacement(r, state.placement);
    let h = 0;
    if (state.fireGroup && actions.assignGroup) h = drawGun(r, state);
    if (view?.docking && target())
      h = docking.draw(
        ui,
        { ...r, h: Infinity },
        view.docking,
        target()!.docking,
        invalidate,
        true,
      ).h;
    // The rows of the tooltip beside it, with the same keys and refusals.
    if (rows.length) {
      const touch = ui.pointerType === "touch";
      if (h) h += 12;
      h += drawActionRows(
        ui,
        "object-action",
        { x: r.x, y: r.y + h, w: r.w },
        rows,
        {
          row: touch ? touchRow : 34,
          gap: 6,
          heading: state.name,
          outline: true,
          pending: busy,
          choose: (id) => {
            if (pending || current?.placementId !== state.placementId) return;
            if (state.target) target()?.choose(id);
            else actions.choose?.(id);
          },
        },
      );
    }
    return h;
  }
  function frame(
    state: ObjectDetailsState,
    size: { w: number; h: number },
    bounds: Rect | undefined,
  ) {
    stack.resize("object-details", size);
    stack.clamp(ui.width, ui.height, bounds);
    const r = stack.windows[0]!.rect;
    ui.windowFrame(
      "object-details",
      state.name,
      r,
      true,
      (dx, dy) => {
        stack.move("object-details", dx, dy, ui.width, ui.height, bounds);
        invalidate();
      },
      close,
      {
        touch: ui.pointerType === "touch",
        headerReserve: fold ? 38 : 0,
      },
    );
    if (fold) {
      const touch = ui.pointerType === "touch",
        at = touch
          ? { x: r.x + r.w - 88, y: r.y, w: 42, h: 44 }
          : { x: r.x + r.w - 80, y: r.y + 6, w: 34, h: 32 };
      drawButton(ui, "target-less", "", at, fold, {
        variant: "ghost",
        icon: "chevron-up",
        a11y: { label: "Less" },
        description: "Only what one needs in flight",
      });
    }
    return r;
  }
  /** A phone held across: the facts on the left, the buttons on the right. */
  function drawWide(room: Rect, state: ObjectDetailsState, busy: boolean) {
    const compact = room.h < 143,
      head = compact ? 46 : TOP,
      foot = compact ? 3 : 5,
      row = compact ? 32 : 40,
      inner = room.w - PAD * 2,
      footer = (box: Rect) => drawFooter(box, state, busy, row),
      facts = (box: Rect) => drawFacts(box, state, "none"),
      // Reserve the width of the three readings plus their scroll bar.
      w = state.placement
        ? inner
        : Math.min((inner - PAD) / 2, inner - PAD - 226),
      footerH = measure(w, footer),
      // Without buttons the facts have the whole width.
      factsW = footerH ? inner - PAD - w : inner,
      factsH = state.placement ? 0 : measure(factsW, facts),
      r = frame(
        state,
        {
          w: room.w,
          h: Math.min(room.h, head + Math.max(footerH, factsH) + foot),
        },
        around(room),
      ),
      body = { x: r.x + PAD, y: r.y + head, w, h: r.h - head - foot };
    if (factsH)
      scrollView(ui, "object-details", { ...body, w: factsW }, scroll, facts);
    if (!footerH) return;
    sideX = r.x + r.w - PAD - w;
    if (factsH)
      drawSeparator(
        ui,
        { x: body.x + factsW + PAD / 2 - 1, y: body.y, w: 2, h: body.h },
        { vertical: true },
      );
    scrollView(
      ui,
      "object-details-actions",
      { ...body, x: sideX },
      side,
      footer,
    );
  }
  return {
    isOpen: () => !!card || stack.windows.length > 0,
    /** It is the small card in flight, which leaves the rest of the game as it is. */
    folded: () => !!card,
    /** A small card drops its advice first when space runs out. */
    cardNote: () => card && cardNote,
    /** Where it is, while it is open. */
    bounds: () => card ?? stack.windows[0]?.rect,
    close,
    /** Every frame: paints the numbers of a target again when they changed, five times a
     * second at most, and nothing else of the window. */
    refreshNumbers() {
      const now = performance.now();
      if (
        !numbers ||
        !(card || stack.windows.length) ||
        now - numbers.read < 200
      )
        return;
      numbers.read = now;
      // It came near enough to be drawn, or it left.
      if (!card && actions.sees && actions.sees(selectedId) !== inSight)
        return invalidate();
      const next = readingsRevision(target()?.readings() ?? []);
      if (next === numbers.shown) return;
      // With the first number or without the last one the rest of the window moves.
      if (!next || !numbers.shown) invalidate();
      else if (card) ui.repaint(CARD);
      else ui.invalidatePart(numbers.at);
    },
    /** The wheel over this window never reaches the world behind it. */
    scroll(delta: number, x?: number, y?: number) {
      const window =
        x !== undefined && y !== undefined ? stack.at(x, y) : undefined;
      if (!window) return false;
      const part = x! >= sideX ? side : scroll;
      part.offset = Math.max(0, Math.min(part.limit, part.offset + delta));
      invalidate();
      return true;
    },
    /** Another window stands at its place now. */
    hideCard() {
      card = undefined;
    },
    /** In flight: a card at `y` under the strip of the ship. Returns where it stands, or nothing
     * when there is no room above `floor`: then the window has to do. */
    drawCard(
      state: ObjectDetailsState,
      y: number,
      floor: number,
      unfold: () => void,
      aim?: { readonly part?: AimedTargetPart },
    ): Rect | undefined {
      card = undefined;
      const orders = target();
      if (disposed || !orders) return;
      if (state.placementId !== selectedId) {
        selectedId = state.placementId;
        dismissedId = "";
        scroll = scrollState();
        side = scrollState();
      }
      stack.close("object-details");
      if (dismissedId === selectedId) return;
      const live = orders.read();
      view = live?.id === state.placementId ? live : undefined;
      current = state;
      const model = targetCard(
          state,
          view,
          cardActions(
            view,
            (id) => target()?.choose(id),
            orders.docking,
            state.name,
          ),
          aim,
        ),
        fit = fitTargetCard(ui, model, y, floor);
      if (!fit) return;
      const { r } = fit;
      card = r;
      cardNote = fit.model.note;
      ui.piece(CARD, () => {
        const readings = orders.readings();
        numbers = {
          at: drawTargetCard(ui, r, fit.model, readings, {
            more: unfold,
            close,
          }),
          shown: readingsRevision(readings),
          read: performance.now(),
        };
      });
      return r;
    },
    /** `offers`: what the tooltip of this object says now. `floor`: the top of the panel
     * under the window of a target, which it leaves free. `room`: where it may stand while
     * thumbs steer. */
    draw(
      state: ObjectDetailsState | undefined,
      busy = false,
      offers: readonly ActionTipRow[] = [],
      floor = ui.height - 125,
      room?: Rect,
      /** Back to the card of the flight. */
      less?: () => void,
    ) {
      if (disposed) return;
      fold = less;
      card = undefined;
      const live = state?.target ? target()?.read() : undefined;
      view = live?.id === state?.placementId ? live : undefined;
      rows = view?.rows ?? offers;
      current = state;
      pending = busy;
      numbers = undefined;
      if (!state) {
        stack.close("object-details");
        selectedId = "";
        dismissedId = "";
        return;
      }
      if (
        state.placementId !== selectedId ||
        // The card has just been opened.
        (state.target && !stack.windows.length && dismissedId !== selectedId)
      ) {
        selectedId = state.placementId;
        dismissedId = "";
        scroll = scrollState();
        side = scrollState();
        // Clear of the flight controls, where there is room for both.
        const top = state.target ? targetTop() : undefined;
        stack.open(
          "object-details",
          { x: 8, y: top ?? 82, w: 340, h: 300 },
          undefined,
          top,
        );
      }
      if (dismissedId === selectedId) return;
      const window = stack.windows[0];
      if (!window) return;
      sideX = Infinity;
      if (state.access) {
        const { panel, choose, options } = state.access;
        const w = Math.min(504, (room?.w ?? ui.width) - 16);
        const h = Math.min(
          ui.height - 16,
          room?.h ?? 740,
          TOP + lockPanelHeight(ui, panel, w - 2 * PAD),
        );
        const r = frame(state, { w, h }, room);
        drawLockPanel(
          ui,
          { x: r.x + PAD, y: r.y + TOP, w: r.w - PAD * 2, h: r.h - TOP - PAD },
          panel,
          choose,
          { ...options, embedded: true },
        );
        return;
      }
      if (room && room.w >= WIDE_ROOM) {
        const h = Math.min(room.h, Math.max(120, floor - room.y - 3));
        return drawWide({ ...room, h }, state, busy);
      }
      // Everything that sets the height is known before painting, so the
      // window opens at its size and does not grow while it is read.
      const width = (room?.w ?? Math.min(340, ui.width - 16)) - PAD * 2;
      const short = ui.height < 560;
      // Keep two touch actions whole even when a large interface leaves
      // only a short strip. The rest of the facts scroll below them.
      const compact = room && room.h < 260;
      const head = compact ? 46 : TOP,
        bottom = compact ? 3 : PAD;
      const row = compact
        ? Math.max(
            28,
            Math.min(40, Math.floor((room.h - head - bottom - 6) / 2)),
          )
        : 44;
      const footerH = measure(width, (box) =>
        drawFooter(box, state, busy, row),
      );
      const facts = (small: boolean) => (r: Rect) =>
        drawFacts(r, state, room ? "none" : small ? "small" : "large");
      // Nothing to look at yet needs no big frame.
      const blank =
        !!state.target &&
        !state.image &&
        !!actions.sees &&
        !actions.sees(state.placementId);
      let content = facts(short || blank),
        contentH = state.placement ? 0 : measure(width, content);
      const tail = footerH ? footerH + bottom + (contentH ? PAD : 0) : PAD;
      // The picture is small where the window would lie over the instruments.
      if (
        state.target &&
        !short &&
        !room &&
        targetTop() + head + contentH + tail > floor - 4
      ) {
        content = facts(true);
        contentH = measure(width, content);
      }
      // On a low screen the action bar would cover the buttons at the bottom.
      const r = frame(
        state,
        {
          w: room?.w ?? 340,
          h: Math.min(
            room?.h ??
              (state.target && !short
                ? Math.max(260, floor - 4 - targetTop())
                : 660),
            head + contentH + tail,
          ),
        },
        room
          ? around(room)
          : short
            ? { x: 0, y: 0, w: ui.width, h: ui.height - 90 }
            : undefined,
      );
      const body = { x: r.x + PAD, y: r.y + head, w: r.w - PAD * 2 };
      const space = r.h - head - tail;
      const footer = (y: number, w: number) =>
        drawFooter({ x: body.x, y, w, h: footerH }, state, busy, row);
      if (!contentH && space >= 0) {
        footer(body.y, body.w);
        return;
      }
      // The controls stay in view while the facts scroll. In a window too low
      // for both they follow the facts, or lead them where thumbs leave little room.
      const pinned = footerH > 0 && space >= Math.min(room ? 44 : 90, contentH);
      const listing = !!view?.docking && docking.choosing();
      // A list that has just been opened comes into view, on either side of the facts.
      if (listing && !listed && !pinned)
        scroll.offset = room ? 0 : contentH + PAD;
      listed = listing;
      seen = { ...body, h: pinned ? space : r.h - head - bottom };
      // Reserve the gutter on the first draw. Otherwise the facts and
      // picture change width and the entire window is sent a second time.
      if (!scroll.limit && contentH > seen.h && (pinned || !footerH))
        scroll.limit = Math.ceil(contentH - seen.h);
      scrollView(
        ui,
        "object-details",
        { ...body, h: pinned ? space : r.h - head - bottom },
        scroll,
        (view) => {
          if (!footerH || pinned) return contentH ? content(view) : 0;
          if (room) {
            const h = footer(view.y, view.w) + PAD;
            return h + (contentH ? content({ ...view, y: view.y + h }) : 0);
          }
          const h = contentH ? content(view) : 0;
          return h + PAD + footer(view.y + h + PAD, view.w);
        },
      );
      if (!pinned) return;
      const line = body.y + space + PAD / 2;
      drawSeparator(ui, { x: body.x, y: line - 1, w: body.w, h: 2 });
      footer(body.y + space + PAD, body.w);
    },
    dispose() {
      disposed = true;
      for (const image of images.values()) {
        image.onload = null;
        image.onerror = null;
      }
      images.clear();
      stack.close("object-details");
    },
  };
}

/**
 * Isometric wireframe of an object's measured bounds, for objects that have no rendered image
 * (prefab ship components, furniture and doors). Proportions come from the real bounds.
 */
export function drawSchematic(
  ui: CanvasUI,
  r: Rect,
  size: { widthM: number; depthM: number; heightM: number },
) {
  const c = ui.ctx;
  const w = Math.max(0.05, size.widthM),
    d = Math.max(0.05, size.depthM),
    h = Math.max(0.05, size.heightM);
  const cos = Math.cos(Math.PI / 6),
    sin = Math.sin(Math.PI / 6);
  // World (x across, y deep, z up) to an isometric plane, then fit and centre the box in the
  // frame.
  const iso = (x: number, y: number, z: number) => ({
    x: (x - y) * cos,
    y: (x + y) * sin - z,
  });
  const corners = [
    iso(0, 0, 0),
    iso(w, 0, 0),
    iso(w, d, 0),
    iso(0, d, 0),
    iso(0, 0, h),
    iso(w, 0, h),
    iso(w, d, h),
    iso(0, d, h),
  ];
  const minX = Math.min(...corners.map((q) => q.x)),
    maxX = Math.max(...corners.map((q) => q.x)),
    minY = Math.min(...corners.map((q) => q.y)),
    maxY = Math.max(...corners.map((q) => q.y));
  const pad = Math.min(20, r.h * 0.14);
  const frame = {
    x: r.x + pad,
    y: r.y + pad,
    w: r.w - pad * 2,
    h: r.h - pad * 2,
  };
  const scale = Math.min(frame.w / (maxX - minX), frame.h / (maxY - minY));
  const ox = frame.x + (frame.w - (maxX - minX) * scale) / 2 - minX * scale,
    oy = frame.y + (frame.h - (maxY - minY) * scale) / 2 - minY * scale;
  const v = corners.map((q) => ({ x: ox + q.x * scale, y: oy + q.y * scale }));
  const face = (ids: number[], fill: string) => {
    c.beginPath();
    ids.forEach((i, n) =>
      n ? c.lineTo(v[i].x, v[i].y) : c.moveTo(v[i].x, v[i].y),
    );
    c.closePath();
    c.fillStyle = fill;
    c.fill();
  };
  c.save();
  // Hidden edges first, dashed and dim.
  c.setLineDash([3, 3]);
  c.strokeStyle = alpha(palette.blue, 0.33);
  c.lineWidth = 1;
  c.beginPath();
  for (const [a, b] of [
    [0, 1],
    [0, 3],
    [0, 4],
  ]) {
    c.moveTo(v[a].x, v[a].y);
    c.lineTo(v[b].x, v[b].y);
  }
  c.stroke();
  c.setLineDash([]);
  face([3, 2, 6, 7], alpha(palette.blue, 0.1));
  face([1, 2, 6, 5], alpha(palette.blue, 0.16));
  face([4, 5, 6, 7], alpha(palette.blue, 0.26));
  c.strokeStyle = palette.blue;
  c.lineWidth = 1.5;
  c.beginPath();
  for (const [a, b] of [
    [1, 2],
    [2, 3],
    [1, 5],
    [2, 6],
    [3, 7],
    [4, 5],
    [5, 6],
    [6, 7],
    [7, 4],
  ]) {
    c.moveTo(v[a].x, v[a].y);
    c.lineTo(v[b].x, v[b].y);
  }
  c.stroke();
  c.restore();
}
