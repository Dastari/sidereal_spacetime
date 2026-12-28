import {
  drawGlassMedia,
  type GlassMediaSource,
  resolveGlassMediaStatus,
} from "../../glass-media";
import type { Rect } from "../../layout";
import type { CanvasKey, CanvasUI } from "../../toolkit";
import {
  alpha,
  clamp,
  colors,
  drawIcon,
  iconButton,
  inset,
  interaction,
  type KitIcon,
  narrow,
  plate,
  press,
  rowHeight,
  textCentre,
  textRight,
  textWidth,
} from "./parts";
import { drawMenu, toggleMenu } from "./menu";
import { framed } from "../../later-builds";
import { popupPanel } from "./place";

export interface ViewerImage {
  readonly id: string;
  readonly title: string;
  readonly detail?: string;
  readonly media: GlassMediaSource;
  /** Natural size. Taken from the image when left out. */
  readonly width?: number;
  readonly height?: number;
  readonly retry?: () => void;
}
export interface ViewerProps {
  readonly images: readonly ViewerImage[];
  readonly index: number;
  readonly change: (index: number) => void;
  /** Name the picture beside the tools (default true). */
  readonly caption?: boolean;
}
const MAX_ZOOM = 4;

/** Pictures with zoom, pan, rotation and thumbnails, inside any panel. */
export function createImageViewer(ui: CanvasUI, id: string) {
  let zoom = 1,
    x = 0,
    y = 0,
    turns = 0,
    flipped = false;
  let shown = "",
    fit = 1,
    stage: Rect = { x: 0, y: 0, w: 1, h: 1 },
    size = { w: 1, h: 1 },
    lastPress = -1e9;
  let props: ViewerProps | undefined;
  const reset = () => {
    zoom = 1;
    x = y = 0;
  };
  const bound = () => {
    const side = turns % 2;
    const w = (side ? size.h : size.w) * fit * zoom,
      h = (side ? size.w : size.h) * fit * zoom;
    const mx = Math.max(0, (w - stage.w) / 2),
      my = Math.max(0, (h - stage.h) / 2);
    x = clamp(x, -mx, mx);
    y = clamp(y, -my, my);
    ui.invalidate();
  };
  /** Zoom about a point on screen, so what is under the pointer stays there. */
  const zoomTo = (to: number, px?: number, py?: number) => {
    const next = clamp(to, 1, Math.max(1, MAX_ZOOM / Math.min(1, fit)));
    const cx = (px ?? stage.x + stage.w / 2) - stage.x - stage.w / 2,
      cy = (py ?? stage.y + stage.h / 2) - stage.y - stage.h / 2;
    x = cx - ((cx - x) * next) / zoom;
    y = cy - ((cy - y) * next) / zoom;
    zoom = next;
    bound();
  };
  const go = (by: number) => {
    if (!props) return;
    const next = clamp(props.index + by, 0, props.images.length - 1);
    if (next !== props.index) props.change(next);
    ui.invalidate();
  };
  const rotate = (by: number) => {
    turns = (turns + by + 4) % 4;
    reset();
    ui.invalidate();
  };
  const key = (e: CanvasKey) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    const far = e.shiftKey ? 150 : 50;
    const arrows: Record<string, [number, number]> = {
      ArrowLeft: [far, 0],
      ArrowRight: [-far, 0],
      ArrowUp: [0, far],
      ArrowDown: [0, -far],
    };
    const by = arrows[e.key];
    if (by && zoom > 1) {
      x += by[0];
      y += by[1];
      bound();
    } else if (e.key === "ArrowLeft") go(-1);
    else if (e.key === "ArrowRight") go(1);
    else if (e.key === "Home") go(-1e9);
    else if (e.key === "End") go(1e9);
    else if (e.key === "+" || e.key === "=") zoomTo(zoom * 1.5);
    else if (e.key === "-") zoomTo(zoom / 1.5);
    else if (e.key === "0") zoomTo(1);
    else if (e.key === "1") zoomTo(1 / fit);
    else if (e.key.toLowerCase() === "r") rotate(e.shiftKey ? -1 : 1);
    else return false;
    ui.invalidate();
    return true;
  };
  return {
    key,
    reset,
    get zoom() {
      return zoom;
    },
    draw(r: Rect, p: ViewerProps) {
      props = p;
      const image = p.images[p.index];
      if (!image) return;
      if (shown !== image.id) {
        shown = image.id;
        turns = 0;
        flipped = false;
        reset();
      }
      const many = p.images.length > 1;
      const bar = rowHeight(ui, 34) + 10;
      const strip = many && r.h > 260 ? 62 : 0;
      stage = { x: r.x, y: r.y, w: r.w, h: r.h - bar - strip };
      const source = image.media.image;
      size = {
        w: image.width ?? source?.naturalWidth ?? source?.width ?? 3,
        h: image.height ?? source?.naturalHeight ?? source?.height ?? 2,
      };
      const side = turns % 2;
      fit = Math.min(
        stage.w / (side ? size.h : size.w),
        stage.h / (side ? size.w : size.h),
        // Small pictures are not blown up, unless they carry no real size.
        image.width || source ? 1 : 1e9,
      );
      const c = ui.ctx;
      c.save();
      c.beginPath();
      c.rect(stage.x, stage.y, stage.w, stage.h);
      c.clip();
      c.fillStyle = alpha(colors.background, 0.75);
      c.fillRect(stage.x, stage.y, stage.w, stage.h);
      const status = resolveGlassMediaStatus(image.media);
      if (status === "ready") {
        c.translate(stage.x + stage.w / 2 + x, stage.y + stage.h / 2 + y);
        c.rotate((turns * Math.PI) / 2);
        const k = fit * zoom;
        c.scale(flipped ? -k : k, k);
        const box = { x: -size.w / 2, y: -size.h / 2, w: size.w, h: size.h };
        if (source)
          c.drawImage(source as CanvasImageSource, box.x, box.y, box.w, box.h);
        else
          image.media.draw?.(ui, box, {
            status,
            disabled: false,
            tone: colors.primary,
            reducedMotion: ui.still(),
          });
      }
      c.restore();
      const middle = stage.y + stage.h / 2;
      if (status !== "ready") {
        const failed = status === "error";
        drawIcon(
          ui,
          { x: stage.x + stage.w / 2 - 14, y: middle - 44, w: 28, h: 28 },
          failed ? "warning" : "clock",
          failed ? colors.danger : colors.textMuted,
        );
        textCentre(
          ui,
          failed
            ? `${image.title} could not be loaded`
            : status === "pending"
              ? `Loading ${image.title}…`
              : "No picture",
          stage.x + stage.w / 2,
          middle - 6,
          15,
          failed ? colors.text : colors.textSecondary,
          stage.w - 40,
        );
      }
      press(
        ui,
        `${id}-stage`,
        stage,
        {
          role: "region",
          label: image.title,
          valueText: `${Math.round(zoom * 100)}%`,
          position: { index: p.index, total: p.images.length },
        },
        () => {
          const now = performance.now();
          const at = ui.pointerPosition();
          if (now - lastPress < 350)
            zoomTo(zoom > 1.01 ? 1 : Math.max(2, 1 / fit), at.x, at.y);
          lastPress = now;
        },
        {
          key,
          cursor: zoom > 1 ? "move" : "default",
          wheel: (dy) => {
            const at = ui.pointerPosition();
            zoomTo(zoom * Math.exp(-dy / 400), at.x, at.y);
            return true;
          },
          drag: (dx, dy) => {
            x += dx;
            y += dy;
            if (zoom > 1.01) bound();
            ui.invalidate();
          },
          drop: () => {
            // A fitted picture has nothing to pan, so a sideways drag changes it.
            if (zoom <= 1.01 && Math.abs(x) > 60) go(x > 0 ? -1 : 1);
            bound();
          },
        },
      );
      if (interaction(ui, `${id}-stage`).focused)
        plate(ui, stage, { focused: true });
      if (status === "error" && image.retry)
        ui.button(
          `${id}-retry`,
          "Retry",
          {
            x: stage.x + stage.w / 2 - 50,
            y: middle + 22,
            w: 100,
            h: rowHeight(ui, 32),
          },
          image.retry,
          { variant: "secondary" },
        );
      if (many) {
        const s = ui.pointerType === "touch" ? 48 : 40;
        for (const by of [-1, 1] as const) {
          const off = by < 0 ? p.index === 0 : p.index === p.images.length - 1;
          const box = {
            x: by < 0 ? stage.x + 10 : stage.x + stage.w - s - 10,
            y: middle - s / 2,
            w: s,
            h: s,
          };
          if (off) continue;
          c.fillStyle = alpha(colors.panel, 0.8);
          c.fillRect(box.x, box.y, s, s);
          iconButton(
            ui,
            `${id}-${by < 0 ? "previous" : "next"}`,
            by < 0 ? "Previous picture" : "Next picture",
            by < 0 ? "chevron-left" : "chevron-right",
            box,
            () => go(by),
          );
        }
      }
      if (strip)
        thumbnails(ui, id, { ...r, y: stage.y + stage.h, h: strip }, p);
      const b = bar - 10;
      let left = r.x;
      const by = r.y + r.h - b;
      const tool = (
        name: string,
        label: string,
        icon: KitIcon,
        run: () => void,
        off = false,
      ) => {
        iconButton(
          ui,
          `${id}-${name}`,
          label,
          icon,
          { x: left, y: by, w: b, h: b },
          run,
          {
            disabled: off,
          },
        );
        left += b + 2;
      };
      const off = status !== "ready";
      tool(
        "out",
        "Zoom out",
        "minus",
        () => zoomTo(zoom / 1.5),
        off || zoom <= 1.001,
      );
      const readout =
        zoom <= 1.001 ? "Fit" : `${Math.round(zoom * fit * 100)}%`;
      textCentre(ui, readout, left + 24, by + b / 2 - 7, 14, colors.text, 48);
      left += 50;
      tool("in", "Zoom in", "plus", () => zoomTo(zoom * 1.5), off);
      const flip = () => {
        flipped = !flipped;
        ui.invalidate();
      };
      if (r.w > 420) {
        tool(
          "fit",
          "Fit to view",
          "maximise",
          () => zoomTo(1),
          off || zoom <= 1.001,
        );
        tool("rotate", "Rotate right", "rotate", () => rotate(1), off);
        tool("flip", "Flip", "flip", flip, off);
      } else {
        const menu = `${id}-tools`;
        tool(
          "more",
          "View tools",
          "more",
          () => toggleMenu(ui, menu, `${id}-more`),
          off,
        );
        drawMenu(ui, menu, [
          {
            id: "fit",
            label: "Fit to view",
            icon: "maximise",
            action: () => zoomTo(1),
          },
          {
            id: "rotate",
            label: "Rotate right",
            icon: "rotate",
            action: () => rotate(1),
          },
          { id: "flip", label: "Flip", icon: "flip", action: flip },
        ]);
      }
      const caption = many
        ? `${image.title}  ·  ${p.index + 1} of ${p.images.length}`
        : image.title;
      if (p.caption === false) return;
      const right = r.x + r.w - 4;
      const width = right - left - 12;
      const natural = Math.min(width, textWidth(ui, caption, 14));
      if (width > 60)
        ui.text(
          caption,
          right - natural,
          by + b / 2 - (image.detail ? 14 : 7),
          14,
          colors.text,
          width,
        );
      if (width > 60 && image.detail) {
        const dw = Math.min(width, textWidth(ui, image.detail, 12));
        ui.text(
          image.detail,
          right - dw,
          by + b / 2 + 3,
          12,
          colors.textMuted,
          width,
        );
      }
    },
  };
}

function thumbnails(ui: CanvasUI, id: string, r: Rect, p: ViewerProps) {
  const w = 66,
    gap = 8;
  const per = Math.max(1, Math.floor((r.w + gap) / (w + gap)));
  // Keep the current picture in the middle of a strip that does not fit.
  const from = clamp(
    p.index - Math.floor(per / 2),
    0,
    Math.max(0, p.images.length - per),
  );
  const count = Math.min(per, p.images.length);
  const left = r.x + (r.w - count * (w + gap) + gap) / 2;
  for (let i = from; i < from + count; i++) {
    const image = p.images[i];
    const box = {
      x: left + (i - from) * (w + gap),
      y: r.y + 8,
      w,
      h: r.h - 14,
    };
    const hit = `${id}-thumb-${image.id}`;
    const s = interaction(ui, hit);
    const picture = () => drawGlassMedia(ui, inset(box, 2), image.media),
      edge = { ...s, hovered: false, selected: i === p.index, outline: true };
    // A plate without a border is all ground, so there the picture lies on it.
    if (framed()) picture();
    plate(ui, box, edge);
    if (!framed()) picture();
    press(
      ui,
      hit,
      box,
      {
        role: "tab",
        label: image.title,
        selected: i === p.index,
        position: { index: i, total: p.images.length },
      },
      () => p.change(i),
    );
  }
}

/** The image viewer at full size over everything else. */
export function createLightbox(ui: CanvasUI, id: string) {
  const viewer = createImageViewer(ui, id);
  let open = false,
    index = 0;
  const close = () => {
    open = false;
    ui.invalidate();
  };
  return {
    isOpen: () => open,
    open(at = 0) {
      open = true;
      index = at;
      viewer.reset();
      ui.invalidate();
    },
    close,
    draw(images: readonly ViewerImage[]) {
      if (!open || !images.length) return;
      index = clamp(index, 0, images.length - 1);
      const margin = narrow(ui) ? 0 : 28;
      const r = inset({ x: 0, y: 0, w: ui.width, h: ui.height }, margin);
      ui.overlay({
        id,
        rect: r,
        backdrop: true,
        motion: "fade",
        initialFocus: `${id}-stage`,
        dismiss: close,
        key: viewer.key,
        draw: () => {
          popupPanel(ui, r);
          const size = rowHeight(ui, 30);
          viewer.draw(
            {
              x: r.x + 12,
              y: r.y + size + 14,
              w: r.w - 24,
              h: r.h - size - 24,
            },
            {
              images,
              index,
              caption: false,
              change: (i) => {
                index = i;
              },
            },
          );
          const image = images[index];
          const count =
            images.length > 1 ? `${index + 1} of ${images.length}` : "";
          const w = r.w - size - 40;
          ui.text(
            image.title,
            r.x + 16,
            r.y + (image.detail ? 7 : 12),
            17,
            colors.text,
            w - 60,
          );
          if (image.detail)
            ui.text(image.detail, r.x + 16, r.y + 26, 12, colors.textMuted, w);
          textRight(
            ui,
            count,
            r.x + r.w - size - 20,
            r.y + 13,
            14,
            colors.textSecondary,
          );
          iconButton(
            ui,
            `${id}-close`,
            "Close pictures",
            "close",
            { x: r.x + r.w - size - 8, y: r.y + 7, w: size, h: size },
            close,
          );
        },
      });
    },
  };
}
