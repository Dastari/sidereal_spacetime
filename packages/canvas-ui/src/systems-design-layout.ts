import { grid, type Rect } from "./layout";
/** Logical-pixel workspace bounds; the kit applies scale/DPR exactly once. */
export function systemsDesignLayout(
  width: number,
  height: number,
  noticeRows = 0,
) {
  const w = Math.max(200, width),
    h = Math.max(240, height);
  const frame: Rect = { x: 8, y: 8, w: w - 16, h: h - 16 };
  const narrow = w < 850 && h >= 560;
  const toolbar: Rect = {
    x: 20,
    y: 60,
    w: w - 40,
    h: 64 + Math.ceil(5 / (w < 340 ? 2 : w < 600 ? 3 : 5)) * 34,
  };
  const footer: Rect = { x: 20, y: h - 62, w: w - 40, h: 42 };
  const body: Rect = {
    x: 20,
    y: toolbar.y + toolbar.h + 8,
    w: w - 40,
    h: Math.max(40, footer.y - noticeRows * 17 - toolbar.y - toolbar.h - 16),
  };
  const left = narrow
    ? Math.min(160, Math.max(86, body.w * 0.38))
    : Math.min(230, body.w * 0.22);
  const inspectorHeight = narrow ? Math.min(190, body.h * 0.38) : body.h;
  const right = narrow ? 0 : Math.min(270, body.w * 0.25);
  const equipment: Rect = {
    ...body,
    w: left,
    h: narrow ? body.h - inspectorHeight - 8 : body.h,
  };
  const viewport: Rect = {
    x: body.x + left + 8,
    y: body.y,
    w: body.w - left - right - (narrow ? 8 : 16),
    h: equipment.h,
  };
  const inspector: Rect = narrow
    ? { x: body.x, y: body.y + equipment.h + 8, w: body.w, h: inspectorHeight }
    : { x: viewport.x + viewport.w + 8, y: body.y, w: right, h: body.h };
  const deckButtons = grid(
    { x: toolbar.x, y: toolbar.y + 24, w: Math.min(360, toolbar.w), h: 28 },
    3,
    3,
    6,
  );
  const channelColumns = w < 340 ? 2 : w < 600 ? 3 : 5;
  const channelButtons = grid(
    {
      x: toolbar.x,
      y: toolbar.y + 58,
      w: toolbar.w,
      h: Math.ceil(5 / channelColumns) * 34 - 6,
    },
    channelColumns,
    5,
    6,
  );
  return {
    frame,
    toolbar,
    deckButtons,
    channelButtons,
    equipment,
    viewport,
    inspector,
    footer,
    narrow,
  };
}

/** Bounds of the planning deck. A wide screen puts the equipment, the 3D view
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
