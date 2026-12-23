import type { Rect } from "./layout";

/** Bounds of the planning deck and of the systems map. A wide screen puts the equipment, the 3D view
 * and the details side by side. An upright phone stacks the view over one pane
 * that shows either the equipment or the details. */
export function planningDeckLayout(
  width: number,
  height: number,
  noticeRows = 0,
) {
  const w = Math.max(200, width),
    h = Math.max(240, height);
  const frame: Rect = { x: 8, y: 8, w: w - 16, h: h - 16 };
  const x = 20,
    room = w - 40,
    gap = 8;
  const stacked = w < 640;
  const one = w >= 1000;
  const control = h < 480 ? 32 : 36;
  const top = 60;
  // Deck mode and fit, then the channels: beside them, or on rows of their own.
  const mode: Rect = {
    x,
    y: top,
    w: Math.min(one ? 210 : stacked ? 230 : 190, room - 92 - gap),
    h: control,
  };
  const fit: Rect = {
    x: mode.x + mode.w + gap,
    y: top,
    // A landscape phone keeps this to an icon, so the channels have names.
    w: stacked || one ? Math.min(110, room - mode.w - gap) : 40,
    h: control,
  };
  const channels: readonly Rect[] = !stacked
    ? [
        {
          x: fit.x + fit.w + 20,
          y: top,
          w: x + room - fit.x - fit.w - 20,
          h: control,
        },
      ]
    : [0, 1].map((row) => ({
        x,
        y: top + (row + 1) * (control + 6),
        w: room,
        h: control,
      }));
  const last = channels[channels.length - 1];
  const footer: Rect = { x, y: h - 40, w: room, h: 20 };
  const bodyY = last.y + last.h + 10;
  const body: Rect = {
    x,
    y: bodyY,
    w: room,
    h: Math.max(80, footer.y - noticeRows * 19 - 8 - bodyY),
  };
  if (stacked) {
    const view = Math.round(body.h * 0.44);
    const pane = {
      ...body,
      y: body.y + view + gap + 44,
      h: body.h - view - gap - 44,
    };
    return {
      frame,
      mode,
      fit,
      channels,
      footer,
      stacked,
      viewport: { ...body, h: view },
      switcher: { ...body, y: body.y + view + gap, h: 36 } as Rect | undefined,
      equipment: pane,
      inspector: pane,
    };
  }
  const left = Math.min(270, Math.max(190, body.w * 0.24)),
    right = Math.min(330, Math.max(230, body.w * 0.27));
  return {
    frame,
    mode,
    fit,
    channels,
    footer,
    stacked,
    viewport: {
      ...body,
      x: body.x + left + gap,
      w: body.w - left - right - gap * 2,
    },
    switcher: undefined as Rect | undefined,
    equipment: { ...body, w: left },
    inspector: { ...body, x: body.x + body.w - right, w: right },
  };
}
