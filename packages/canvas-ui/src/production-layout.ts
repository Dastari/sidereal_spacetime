import type { Rect } from "./layout";

/** Use the logical client area after window chrome, independent of pixel ratio. */
export function productionLayout({ x, y, w, h }: Rect) {
  const portrait = w < 570;
  const historyInline = portrait ? h >= 718 : h >= 524;
  const compact = h < 390;
  const gap = 8;
  const tab = historyInline ? 0 : 48;
  const graphTop = historyInline
    ? portrait
      ? h - 234
      : h - Math.min(212, h * 0.29)
    : tab;
  const dashboard = {
    x,
    y: y + tab,
    w,
    h: (historyInline ? graphTop : h) - tab - gap,
  };
  const graphs = [0, 1].map((i) => {
    const stacked = portrait && h - graphTop >= 200;
    const width = stacked ? w : (w - gap) / 2;
    const height = stacked ? (h - graphTop - gap) / 2 : h - graphTop;
    return {
      x: x + (stacked ? 0 : i * (width + gap)),
      y: y + graphTop + (stacked ? i * (height + gap) : 0),
      w: width,
      h: height,
    };
  });
  return { portrait, historyInline, compact, dashboard, graphs };
}
