/**
 * Model-agnostic, DB-agnostic reusable media, icon and preview frame primitives
 * for Sidereal's canvas UI kit.
 *
 * Handles `empty`, `pending`, `ready`, and `error` media states cleanly with
 * opt-in custom canvas drawing hooks, deterministic aspect fitting (`contain` /
 * `cover`), safe clipping, disabled dimming, and narrow-layout fallbacks.
 */
import { uiTheme } from "@sidereal/ui/theme";
import type { Rect } from "./layout";
import type { CanvasUI } from "./toolkit";

const colors = uiTheme.colors;

export type GlassMediaStatus = "empty" | "pending" | "ready" | "error";

/** Minimal duck-typed image/canvas surface so browser elements and test doubles both work. */
export interface GlassImageLike {
  readonly width?: number;
  readonly height?: number;
  readonly naturalWidth?: number;
  readonly naturalHeight?: number;
  readonly complete?: boolean;
}

export interface GlassMediaDrawContext {
  readonly status: GlassMediaStatus;
  readonly disabled: boolean;
  readonly tone: string;
  readonly reducedMotion: boolean;
}

/** Opt-in icon or preview drawing hook, clipped to the media slot bounds. */
export type GlassMediaDrawHook = (
  ui: CanvasUI,
  rect: Rect,
  context: GlassMediaDrawContext,
) => void;

export interface GlassMediaSource {
  /** Explicit lifecycle state; inferred safely from `image` / `draw` when omitted. */
  readonly status?: GlassMediaStatus;
  /** Optional raster/canvas image source (thumbnail, portrait, atlas sheet, etc.). */
  readonly image?: GlassImageLike | null;
  /** Optional source crop rectangle in pixels for sprite/icon sheets. */
  readonly crop?: Rect;
  /** Opt-in custom canvas drawing hook (runs clipped inside the fitted media bounds). */
  readonly draw?: GlassMediaDrawHook;
  /** Aspect-ratio fitting mode when drawing raster images (default `"contain"`). */
  readonly fit?: "contain" | "cover";
  /** Accessible description of the icon or preview. */
  readonly alt?: string;
  /** Compact fallback glyph or initials shown in `empty` or `error` states. */
  readonly fallback?: string;
  /** Optional short status label shown in `pending` / `error` frames when space allows. */
  readonly statusLabel?: string;
  /** Optional semantic accent color override. */
  readonly tone?: string;
}

export interface GlassMediaOptions {
  readonly disabled?: boolean;
  readonly padding?: number;
  readonly tone?: string;
  readonly reducedMotion?: boolean;
  readonly phase?: number;
}

export interface GlassMediaFrameOptions extends GlassMediaOptions {
  readonly title?: string;
  readonly badge?: string;
  readonly strong?: boolean;
  readonly focused?: boolean;
}

function imageDimensions(
  image: GlassImageLike | null | undefined,
): [number, number] {
  if (!image) return [0, 0];
  const w = image.naturalWidth ?? image.width ?? 0;
  const h = image.naturalHeight ?? image.height ?? 0;
  return [Number.isFinite(w) ? w : 0, Number.isFinite(h) ? h : 0];
}

/**
 * Safely resolve the effective media status without throwing on incomplete or broken images.
 * Broken images (`complete === true` with zero natural dimensions) downgrade to `"error"`.
 */
export function resolveGlassMediaStatus(
  source: GlassMediaSource | null | undefined,
): GlassMediaStatus {
  if (!source) return "empty";
  const hasImage = source.image !== undefined && source.image !== null;
  const [w, h] = imageDimensions(source.image);
  const imageLoading = hasImage && source.image!.complete === false;
  const imageBroken = hasImage && !imageLoading && (w <= 0 || h <= 0);

  if (source.status === "error") return "error";
  if (source.status === "pending") return "pending";
  if (source.status === "empty") return "empty";
  if (source.status === "ready") {
    if (source.draw) return "ready";
    if (imageLoading) return "pending";
    if (imageBroken) return "error";
    return hasImage ? "ready" : "empty";
  }

  if (source.draw && !hasImage) return "ready";
  if (!hasImage) return "empty";
  if (imageLoading) return "pending";
  if (imageBroken) return "error";
  return "ready";
}

/** Pure deterministic aspect-ratio fitting inside `bounds` (`contain` or `cover`). */
export function fitMediaRect(
  bounds: Rect,
  sourceWidth: number,
  sourceHeight: number,
  fit: "contain" | "cover" = "contain",
): Rect {
  if (
    bounds.w <= 0 ||
    bounds.h <= 0 ||
    sourceWidth <= 0 ||
    sourceHeight <= 0 ||
    !Number.isFinite(sourceWidth) ||
    !Number.isFinite(sourceHeight)
  ) {
    return {
      x: bounds.x,
      y: bounds.y,
      w: Math.max(0, bounds.w),
      h: Math.max(0, bounds.h),
    };
  }
  const scaleX = bounds.w / sourceWidth;
  const scaleY = bounds.h / sourceHeight;
  const scale =
    fit === "cover" ? Math.max(scaleX, scaleY) : Math.min(scaleX, scaleY);
  const w = sourceWidth * scale;
  const h = sourceHeight * scale;
  return {
    x: bounds.x + (bounds.w - w) / 2,
    y: bounds.y + (bounds.h - h) / 2,
    w,
    h,
  };
}

function drawErrorGlyph(
  ui: CanvasUI,
  r: Rect,
  tone: string,
  fallback?: string,
  statusLabel?: string,
) {
  const c = ui.ctx;
  c.fillStyle = "#2b0d1888";
  c.fillRect(r.x, r.y, r.w, r.h);
  c.strokeStyle = tone;
  c.lineWidth = 1.5;
  c.beginPath();
  c.rect(
    r.x + 0.75,
    r.y + 0.75,
    Math.max(0, r.w - 1.5),
    Math.max(0, r.h - 1.5),
  );
  c.stroke();

  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  const showLabel = r.w >= 72 && r.h >= 48 && !!statusLabel;
  const glyphY = showLabel ? cy - 8 : cy;
  const radius = Math.max(5, Math.min(13, Math.min(r.w, r.h) * 0.24));

  c.strokeStyle = tone;
  c.lineWidth = 1.6;
  c.beginPath();
  c.moveTo(cx, glyphY - radius);
  c.lineTo(cx + radius, glyphY + radius * 0.85);
  c.lineTo(cx - radius, glyphY + radius * 0.85);
  c.closePath();
  c.stroke();

  c.textAlign = "center";
  ui.text(
    fallback ?? "!",
    cx,
    glyphY - Math.min(6, radius * 0.55),
    Math.max(10, Math.min(13, Math.round(radius * 1.1))),
    tone,
    Math.max(0, r.w - 8),
  );
  if (showLabel) {
    ui.text(
      statusLabel,
      cx,
      glyphY + radius + 4,
      11,
      colors.textSecondary,
      r.w - 10,
    );
  }
}

function drawPendingGlyph(
  ui: CanvasUI,
  r: Rect,
  tone: string,
  phase: number,
  statusLabel?: string,
) {
  const c = ui.ctx;
  c.fillStyle = colors.input;
  c.fillRect(r.x, r.y, r.w, r.h);
  c.strokeStyle = colors.border;
  c.lineWidth = 1;
  c.beginPath();
  c.rect(r.x + 0.5, r.y + 0.5, Math.max(0, r.w - 1), Math.max(0, r.h - 1));
  c.stroke();

  // Discrete segmented loading bars (never a simulated percentage).
  const segCount = r.w >= 48 ? 3 : 2;
  const barW = Math.max(
    4,
    Math.min(12, Math.floor((r.w - 12 - (segCount - 1) * 4) / segCount)),
  );
  const totalW = segCount * barW + (segCount - 1) * 4;
  const startX = r.x + (r.w - totalW) / 2;
  const showLabel = r.w >= 68 && r.h >= 46 && !!statusLabel;
  const barY = r.y + (showLabel ? r.h * 0.4 : r.h / 2) - 2;
  const activeSeg = Math.abs(Math.floor(phase)) % segCount;
  for (let i = 0; i < segCount; i++) {
    c.fillStyle = i === activeSeg ? tone : colors.raised;
    c.fillRect(startX + i * (barW + 4), barY, barW, 4);
  }
  if (showLabel) {
    c.textAlign = "center";
    ui.text(
      statusLabel,
      r.x + r.w / 2,
      barY + 10,
      11,
      colors.textSecondary,
      r.w - 10,
    );
  }
}

function drawEmptyGlyph(ui: CanvasUI, r: Rect, fallback?: string) {
  const c = ui.ctx;
  c.fillStyle = colors.input;
  c.fillRect(r.x, r.y, r.w, r.h);
  c.strokeStyle = colors.border;
  c.lineWidth = 1;
  const tick = Math.min(6, r.w / 4, r.h / 4);
  c.beginPath();
  c.moveTo(r.x + 1, r.y + tick);
  c.lineTo(r.x + 1, r.y + 1);
  c.lineTo(r.x + tick, r.y + 1);
  c.moveTo(r.x + r.w - tick, r.y + r.h - 1);
  c.lineTo(r.x + r.w - 1, r.y + r.h - 1);
  c.lineTo(r.x + r.w - 1, r.y + r.h - tick);
  c.stroke();
  if (fallback && r.w >= 16 && r.h >= 14) {
    c.textAlign = "center";
    const size = Math.max(
      10,
      Math.min(14, Math.floor(Math.min(r.w, r.h) * 0.45)),
    );
    ui.text(
      fallback,
      r.x + r.w / 2,
      r.y + (r.h - size) / 2,
      size,
      colors.textMuted,
      r.w - 4,
    );
  }
}

/**
 * Draw a reusable icon or preview slot with full `empty` / `pending` / `ready` / `error`
 * lifecycle handling, safe clipping, aspect fitting, and opt-in custom drawing hooks.
 * Returns the resolved `GlassMediaStatus`.
 */
export function drawGlassMedia(
  ui: CanvasUI,
  rect: Rect,
  source: GlassMediaSource | null | undefined,
  options: GlassMediaOptions = {},
): GlassMediaStatus {
  const resolved = resolveGlassMediaStatus(source);
  const padding = Math.max(0, options.padding ?? 0);
  const inner: Rect = {
    x: rect.x + padding,
    y: rect.y + padding,
    w: Math.max(0, rect.w - padding * 2),
    h: Math.max(0, rect.h - padding * 2),
  };
  if (inner.w < 2 || inner.h < 2) return resolved;

  const disabled = !!options.disabled;
  const reducedMotion = !!options.reducedMotion;
  const tone = disabled
    ? colors.textMuted
    : (options.tone ?? source?.tone ?? colors.primary);
  const c = ui.ctx;
  let finalStatus: GlassMediaStatus = resolved;

  c.save();
  c.beginPath();
  c.rect(inner.x, inner.y, inner.w, inner.h);
  c.clip();
  if (disabled) c.globalAlpha = 0.45;

  if (resolved === "ready" && source) {
    if (source.draw) {
      try {
        source.draw(ui, inner, {
          status: resolved,
          disabled,
          tone,
          reducedMotion,
        });
      } catch {
        finalStatus = "error";
        drawErrorGlyph(
          ui,
          inner,
          disabled ? colors.textMuted : colors.danger,
          source.fallback,
          source.statusLabel ?? "Preview error",
        );
      }
    } else if (source.image) {
      const [srcW, srcH] = source.crop
        ? [source.crop.w, source.crop.h]
        : imageDimensions(source.image);
      const dest = fitMediaRect(inner, srcW, srcH, source.fit ?? "contain");
      try {
        if (typeof c.drawImage !== "function") {
          throw new Error("drawImage unavailable");
        }
        if (source.crop) {
          c.drawImage(
            source.image as unknown as CanvasImageSource,
            source.crop.x,
            source.crop.y,
            source.crop.w,
            source.crop.h,
            dest.x,
            dest.y,
            dest.w,
            dest.h,
          );
        } else {
          c.drawImage(
            source.image as unknown as CanvasImageSource,
            dest.x,
            dest.y,
            dest.w,
            dest.h,
          );
        }
      } catch {
        finalStatus = "error";
        drawErrorGlyph(
          ui,
          inner,
          disabled ? colors.textMuted : colors.danger,
          source.fallback,
          source.statusLabel ?? "Unavailable",
        );
      }
    }
  } else if (resolved === "pending") {
    const phase = reducedMotion
      ? 0
      : (options.phase ??
        Math.floor(
          (typeof performance !== "undefined" ? performance.now() : 0) / 360,
        ));
    drawPendingGlyph(ui, inner, tone, phase, source?.statusLabel ?? "Loading");
  } else if (resolved === "error") {
    drawErrorGlyph(
      ui,
      inner,
      disabled ? colors.textMuted : colors.danger,
      source?.fallback,
      source?.statusLabel ?? "Unavailable",
    );
  } else {
    drawEmptyGlyph(ui, inner, source?.fallback);
  }

  c.restore();
  return finalStatus;
}

/**
 * Framed glass preview container with optional title header, status badge, and
 * responsive narrow-width truncation. Accepts raster images or opt-in preview draw hooks.
 */
export function drawGlassMediaFrame(
  ui: CanvasUI,
  r: Rect,
  source: GlassMediaSource | null | undefined,
  options: GlassMediaFrameOptions = {},
): GlassMediaStatus {
  if (r.w <= 0 || r.h <= 0) return resolveGlassMediaStatus(source);
  ui.panel(r, !!options.strong);

  const compact = r.w < 140 || r.h < 72;
  const pad = compact ? 6 : 10;
  const hasHeader = !!options.title && r.h >= 54;
  const headerH = hasHeader ? (compact ? 20 : 24) : 0;

  if (hasHeader) {
    const badgeW = options.badge && r.w >= 132 ? Math.min(72, r.w * 0.36) : 0;
    ui.text(
      options.title!,
      r.x + pad,
      r.y + (compact ? 6 : 8),
      compact ? 12 : 14,
      options.disabled ? colors.textMuted : colors.text,
      Math.max(0, r.w - pad * 2 - (badgeW ? badgeW + 6 : 0)),
    );
    if (badgeW > 0) {
      const c = ui.ctx;
      c.save();
      c.textAlign = "right";
      ui.text(
        options.badge!,
        r.x + r.w - pad,
        r.y + (compact ? 6 : 9),
        11,
        options.disabled ? colors.textMuted : (options.tone ?? colors.primary),
        badgeW,
      );
      c.restore();
    }
  }

  const mediaRect: Rect = {
    x: r.x + pad,
    y: r.y + pad + headerH,
    w: Math.max(0, r.w - pad * 2),
    h: Math.max(0, r.h - pad * 2 - headerH),
  };

  return drawGlassMedia(ui, mediaRect, source, {
    disabled: options.disabled,
    tone: options.tone,
    reducedMotion: options.reducedMotion,
    phase: options.phase,
    padding: compact ? 2 : 4,
  });
}
