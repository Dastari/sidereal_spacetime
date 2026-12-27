import type { CanvasUI } from "../toolkit";
import { palette } from "../toolkit";
import { drawButton } from "../kit/display/button";
import { frame } from "../kit/phone/frame";
import { scrollView, scrollState } from "../kit/overlays/parts";
import type { Rect } from "../layout";

export function coreSteps(ui: CanvasUI) {
  const scroll = scrollState();
  let review = false;
  const step = (next: boolean) => {
    review = next;
    scroll.offset = 0;
    ui.focus = "";
    ui.keyboard = false;
    ui.invalidate();
  };
  return (p: {
    map: (r: Rect) => void;
    place: string;
    wrong?: string;
    error?: string;
    name: string;
    badName?: string;
    change: (v: string) => void;
    block?: string;
    pending: boolean;
    back: () => void;
    submit: () => void;
  }) => {
    const vv = globalThis.visualViewport;
    if (review && ui.focus === "own-station-name") ui.wake(100);
    const bounds =
      review && vv
        ? {
            x: 0,
            y: vv.offsetTop / ui.scale,
            w: ui.width,
            h: vv.height / ui.scale,
          }
        : undefined;
    const r = frame(
      ui,
      {
        id: "core",
        title: review ? "Review anchor" : "Place station core",
        closeDisabled: p.pending,
      },
      () => (review ? step(false) : p.back()),
      bounds,
    );
    const bottom = r.y + r.h - 48;
    const action = { ...r, y: bottom, h: 48 };
    if (!review) {
      const compact = r.h < 268;
      const box = { ...r, h: r.h - (compact ? 56 : 88) };
      p.map(box);
      const message = p.wrong ?? p.place;
      if (compact) action.w = Math.min(172, r.w * 0.43);
      action.x = r.x + r.w - action.w;
      ui.paragraph(
        message,
        {
          x: r.x,
          y: compact ? bottom : bottom - 30,
          w: compact ? r.w - action.w - 10 : r.w,
          h: compact ? 48 : 26,
        },
        15,
        p.wrong ? palette.red : palette.green,
      );
      drawButton(
        ui,
        "core-review",
        "Name and review",
        action,
        () => step(true),
        { disabled: !!p.wrong || p.pending, variant: "primary", fontSize: 16 },
      );
      return;
    }
    const problem = p.block ?? p.wrong ?? p.badName;
    ui.input(
      "own-station-name",
      "Station name",
      p.name,
      { ...r, y: Math.min(r.y, bottom), h: 48 },
      p.change,
      16,
      { placeholder: "Station name", invalid: !!p.badName },
    );
    if (r.h < 130) return;
    scrollView(
      ui,
      "core-terms",
      { ...r, y: r.y + 56, h: r.h - 112 },
      scroll,
      (area) => {
        let y = area.y;
        const words = (message: string, color: string) => {
          const h = ui.wrap(message, area.w, 16, "body").length * 23;
          ui.paragraph(message, { ...area, y, h }, 16, color);
          y += h + 8;
        };
        if (p.error) words(p.error, palette.red);
        if (problem) words(problem, palette.gold);
        words(p.place, palette.text);
        words(
          "Uses one packed core. The collar opens after unfolding. You can change the name later. The anchor stays here.",
          palette.muted,
        );
        return y - area.y;
      },
    );
    drawButton(ui, "own-station-deploy", "Confirm anchor", action, p.submit, {
      disabled: !!problem,
      pending: p.pending,
      variant: "primary",
      icon: "station",
    });
  };
}
